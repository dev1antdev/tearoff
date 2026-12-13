import { app } from 'electron';
import fs from 'node:fs';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import logger from '../logger';
import { storageErrorCode } from './storageStatus';
import { createDebouncedAtomicWriter } from './debouncedAtomicWriter';

// Resolved on first use, not at import: a module that only reads a test's
// file must not need Electron ready before it can be imported.
let configFilePath: string | undefined;
const configFile = (): string =>
  (configFilePath ??= path.join(app.getPath('userData'), 'config.json'));

type Contents = Record<string, unknown>;

/** The check every JSON file this module writes is held to. */
export const isJsonObject = (value: unknown): value is Contents =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * How many times a startup read is tried, and how long it waits between
 * tries.
 *
 * A file another program holds -- a virus scanner mid-scan, on Windows -- is
 * not a broken file, and replacing it with an older copy or with defaults is
 * the one thing that must not happen. Half a second in total is invisible at
 * startup and sees off every lock that clears on its own.
 */
export const STARTUP_READ_ATTEMPTS = 5;
export const STARTUP_READ_RETRY_MS = 100;

/** Runs before the app is ready, so the wait is the blocking kind. */
const waitAtStartup = (milliseconds: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
};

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
 * Only a file the reader would accept becomes the backup: after a restore,
 * the file on disk is the one that no longer parses, and copying that over
 * the good copy would leave nothing to restore from on the next start.
 *
 * The text read is what is written, not the file copied again: a file must
 * not be able to change between being checked and being kept. The copy is
 * made through a temporary file of its own, so a write that stops half-way
 * cannot cut the last good copy short; a copy that cannot be updated leaves
 * the previous one and is only a warning, because the file the user asked to
 * write is the thing that must not be lost.
 */
const keepBackup = async (
  filePath: string,
  isUsable: (value: unknown) => boolean
): Promise<void> => {
  let text: string;
  try {
    text = await fsp.readFile(filePath, 'utf8');
  } catch (error) {
    if (!isMissingFile(error)) {
      logger.warn(
        'Could not keep a backup of %s',
        path.basename(filePath),
        error
      );
    }
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    logger.warn(
      'Did not back up %s: it does not parse',
      path.basename(filePath)
    );
    return;
  }
  if (!isUsable(parsed)) {
    logger.warn(
      'Did not back up %s: it is not a file the app can read',
      path.basename(filePath)
    );
    return;
  }
  // The copy gets a file of its own before it replaces the old one: a write
  // that stops half-way must not leave the last good copy cut short. A copy
  // that cannot be updated leaves the previous one in place and does not stop
  // the save: the file being written is the one the user asked for, and
  // losing their change to keep a copy of it would be the worse trade.
  const backup = backupPath(filePath);
  const tempBackup = `${backup}.${process.pid}.tmp`;
  try {
    await fsp.writeFile(tempBackup, text, 'utf8');
    await fsp.rename(tempBackup, backup);
  } catch (error) {
    await fsp.unlink(tempBackup).catch(() => undefined);
    logger.warn(
      'Could not update the backup of %s; the previous copy is kept',
      path.basename(filePath),
      error
    );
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
  contents: string,
  isUsable: (value: unknown) => boolean = isJsonObject
): Promise<void> => {
  const tempPath = `${filePath}.${process.pid}.tmp`;
  await fsp.writeFile(tempPath, contents, 'utf8');
  await keepBackup(filePath, isUsable);
  await fsp.rename(tempPath, filePath);
};

/** Writes waiting behind the debounce for one file. */
const writerFor = (filePath: string) => {
  let writer = writers.get(filePath);
  if (!writer) {
    writer = createDebouncedAtomicWriter({
      filePath,
      serialize: () => JSON.stringify(cache.get(filePath) ?? {}),
      onBeforeRename: () => keepBackup(filePath, isJsonObject),
      onSuccess: () => undefined,
      onError: (error) => logger.warn('Failed to write config file', error),
    });
    writers.set(filePath, writer);
  }
  return writer;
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

/** What one attempt at reading a file at startup found. */
type StartupRead =
  | { kind: 'missing'; error: unknown }
  | { kind: 'unreadable'; code: string }
  | { kind: 'rejected'; error?: unknown }
  | { kind: 'accepted'; contents: Contents };

/**
 * Reads a file at startup, giving a lock that clears in a moment the chance
 * to.
 *
 * Only "no such file" is taken at its word. Any other read failure means the
 * file's state is unknown, and a file whose state is unknown is never
 * replaced with an older copy or with defaults -- that is how a brief lock
 * becomes permanent data loss.
 */
const readAtStartup = (filePath: string): StartupRead => {
  let text: string | undefined;
  let lastError: unknown;
  for (let attempt = 0; attempt < STARTUP_READ_ATTEMPTS; attempt += 1) {
    try {
      text = fs.readFileSync(filePath, 'utf8');
      break;
    } catch (error) {
      lastError = error;
      if (isMissingFile(error)) return { kind: 'missing', error };
      if (attempt < STARTUP_READ_ATTEMPTS - 1) {
        waitAtStartup(STARTUP_READ_RETRY_MS);
      }
    }
  }
  if (text === undefined) {
    return { kind: 'unreadable', code: storageErrorCode(lastError) };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { kind: 'rejected', error };
  }
  if (!isJsonObject(parsed)) return { kind: 'rejected' };
  return { kind: 'accepted', contents: parsed };
};

export type StartupLoadResult = 'loaded' | 'unreadable';

/**
 * Reads a file into the cache, once.
 *
 * The only synchronous disk read left in storage, and it runs before the app
 * is ready: the Chromium switches and the overlay's visibility are decided
 * before `whenReady`, and both need config.json. Every later read is served
 * from `cache`, so nothing on a runtime path touches the disk.
 *
 * A file that cannot be read is reported as such and left alone: the caller
 * stops the app rather than let a session of settings edits land on top of
 * whatever is out of reach.
 */
export const loadDataFileAtStartup = (
  filePath: string = configFile()
): StartupLoadResult => {
  const read = readAtStartup(filePath);
  if (read.kind === 'unreadable') {
    logger.error(
      '%s could not be read at startup (%s); leaving it as it is',
      path.basename(filePath),
      read.code
    );
    return 'unreadable';
  }
  if (read.kind === 'missing') {
    reportReadFailure(filePath, read.error);
    cache.set(filePath, {});
    return 'loaded';
  }
  if (read.kind === 'accepted') {
    cache.set(filePath, read.contents);
    return 'loaded';
  }

  // Read, and not a file this app takes: a crash cut it short, or something
  // wrote over it. The last copy beside it is what the user had.
  const backup = readAtStartup(backupPath(filePath));
  if (backup.kind === 'unreadable') {
    logger.error(
      '%s could not be read at startup (%s); leaving both files as they are',
      path.basename(backupPath(filePath)),
      backup.code
    );
    return 'unreadable';
  }
  if (backup.kind === 'accepted') {
    logger.warn(
      '%s could not be read: restored the last good copy from its backup',
      path.basename(filePath)
    );
    cache.set(filePath, backup.contents);
    // Written back over the broken file once, so the next save starts from
    // what the user had rather than from the defaults. The backup itself is
    // left alone: the file being replaced does not parse.
    writerFor(filePath).schedule();
    return 'loaded';
  }
  if (read.error !== undefined) reportReadFailure(filePath, read.error);
  else logger.warn('Config file does not contain an object');
  cache.set(filePath, {});
  return 'loaded';
};

/** Reads config.json once, before anything can ask for a setting. */
export const loadConfigFileAtStartup = (): StartupLoadResult =>
  loadDataFileAtStartup();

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
