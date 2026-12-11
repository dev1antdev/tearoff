import { app } from 'electron';
import fs from 'node:fs';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import logger from '../logger';
import { createDebouncedAtomicWriter } from './debouncedAtomicWriter';

// Resolved on first use, not at import: a module that only reads a test's
// file must not need Electron ready before it can be imported.
let configFilePath: string | undefined;
const configFile = (): string =>
  (configFilePath ??= path.join(app.getPath('userData'), 'config.json'));

type Contents = Record<string, unknown>;

// Latest known contents per file. Reads are served from here, never from the
// disk: a file is read once, at startup, and then only written.
const cache = new Map<string, Contents>();
const writers = new Map<
  string,
  ReturnType<typeof createDebouncedAtomicWriter>
>();

const backupPath = (filePath: string) => `${filePath}.bak`;

const isMissingFile = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  error.code === 'ENOENT';

/**
 * Keeps the file that was last known to parse, beside the file itself.
 *
 * A copy rather than a move: a crash while copying leaves the main file
 * untouched, so the writer never has to choose between the old file and none.
 */
const keepBackup = async (filePath: string): Promise<void> => {
  try {
    await fsp.copyFile(filePath, backupPath(filePath));
  } catch (error) {
    if (isMissingFile(error)) return;
    logger.warn('Could not keep a backup of %s', filePath, error);
  }
};

/**
 * Writes a file whole or not at all.
 *
 * The contents go to a temporary file in the same folder and are renamed into
 * place, so a crash mid-write leaves the previous file as it was instead of a
 * truncated one. The previous file is copied aside first as a last resort for
 * the read path.
 */
export const writeFileAtomically = async (
  filePath: string,
  contents: string
): Promise<void> => {
  const tempPath = `${filePath}.${process.pid}.tmp`;
  await fsp.writeFile(tempPath, contents, 'utf8');
  await keepBackup(filePath);
  await fsp.rename(tempPath, filePath);
};

/** Writes waiting behind the debounce for one file. */
const writerFor = (filePath: string) => {
  let writer = writers.get(filePath);
  if (!writer) {
    writer = createDebouncedAtomicWriter({
      filePath,
      serialize: () => JSON.stringify(cache.get(filePath) ?? {}),
      onBeforeRename: () => keepBackup(filePath),
      onSuccess: () => undefined,
      onError: (error) => logger.warn('Failed to write config file', error),
    });
    writers.set(filePath, writer);
  }
  return writer;
};

const toContents = (raw: unknown): Contents => {
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    return raw as Contents;
  }
  logger.warn('Config file does not contain an object');
  return {};
};

// Files already said to be missing. A first start reads the same file
// several times before its first value is written.
const reportedMissing = new Set<string>();

/**
 * A file that is not there yet is a first start, not a fault: one info line
 * and the defaults. Anything else, a file that cannot be read or does not
 * parse, stays a warning with its error.
 */
const reportReadFailure = (filePath: string, error: unknown): void => {
  if (isMissingFile(error)) {
    if (reportedMissing.has(filePath)) return;
    reportedMissing.add(filePath);
    logger.info(
      `No ${path.basename(filePath)} yet: starting from the defaults`
    );
    return;
  }
  logger.warn('Failed to read config file', error);
  logger.warn('Creating new config file');
};

/**
 * The last copy that still parses, when the file itself no longer does.
 *
 * A file cut short by a crash or a full disk is the case this exists for. The
 * recovered contents are written back over the broken file once, so the next
 * save starts from what the user had rather than from the defaults.
 */
const recoverFromBackupAtStartup = (filePath: string): Contents | undefined => {
  let contents: Contents;
  try {
    contents = toContents(
      JSON.parse(fs.readFileSync(backupPath(filePath), 'utf8'))
    );
  } catch {
    return undefined;
  }
  logger.warn(
    '%s could not be read: restored the last good copy from its backup',
    path.basename(filePath)
  );
  return contents;
};

/**
 * Reads a file into the cache, once.
 *
 * The only synchronous disk read left in storage, and it runs before the app
 * is ready: the Chromium switches and the overlay's visibility are decided
 * before `whenReady`, and both need config.json. Every later read is served
 * from `cache`, so nothing on a runtime path touches the disk.
 */
export const loadDataFileAtStartup = (
  filePath: string = configFile()
): void => {
  try {
    cache.set(
      filePath,
      toContents(JSON.parse(fs.readFileSync(filePath, 'utf8')))
    );
  } catch (error) {
    if (isMissingFile(error)) {
      reportReadFailure(filePath, error);
      cache.set(filePath, {});
      return;
    }
    const recovered = recoverFromBackupAtStartup(filePath);
    if (recovered) {
      cache.set(filePath, recovered);
      writerFor(filePath).schedule();
      return;
    }
    reportReadFailure(filePath, error);
    cache.set(filePath, {});
  }
};

/** Reads config.json once, before anything can ask for a setting. */
export const loadConfigFileAtStartup = (): void => loadDataFileAtStartup();

// Files read or written before they were loaded. A programming error, said
// once per file rather than on every access.
const reportedUnloaded = new Set<string>();
const reportUnloaded = (filePath: string, action: string): void => {
  if (reportedUnloaded.has(filePath)) return;
  reportedUnloaded.add(filePath);
  logger.warn(
    '%s was %s before it was loaded; will not use what was on disk',
    path.basename(filePath),
    action
  );
};

const contentsForWrite = (filePath: string): Contents => {
  const contents = cache.get(filePath);
  if (contents) return contents;
  reportUnloaded(filePath, 'written');
  return {};
};

export const writeData = (
  key: string,
  value: unknown,
  filePath: string = configFile()
): void => {
  const contents = contentsForWrite(filePath);
  contents[key] = value;
  cache.set(filePath, contents);
  writerFor(filePath).schedule();
};

/**
 * Async counterpart of writeData for writes that are awaited. Writes to the
 * same file are serialized and always persist the latest contents.
 */
export const writeDataAsync = async (
  key: string,
  value: unknown,
  filePath: string = configFile()
): Promise<void> => {
  writeData(key, value, filePath);
  await writerFor(filePath).flush();
};

/**
 * Resolves once every write started so far has reached disk. Call on
 * shutdown so the process cannot exit while config.json is mid-write.
 */
export const flushStorageWritesOnShutdown = async (): Promise<void> => {
  await Promise.all([...writers.values()].map((writer) => writer.flush()));
};

export const readData = <T>(
  key: string,
  filePath: string = configFile()
): T | undefined => {
  const contents = cache.get(filePath);
  if (!contents) {
    reportUnloaded(filePath, 'read');
    return undefined;
  }
  return contents[key] as T;
};
