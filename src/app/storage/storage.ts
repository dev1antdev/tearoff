import { app } from 'electron';
import fs from 'node:fs';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import logger from '../logger';

// Resolved on first use, not at import: a module that only reads a test's
// file must not need Electron ready before it can be imported.
let configFilePath: string | undefined;
const configFile = (): string =>
  (configFilePath ??= path.join(app.getPath('userData'), 'config.json'));

type Contents = Record<string, unknown>;

// Latest known contents per file, so a stale disk snapshot never overwrites a
// newer value written by another writer. Writes are serialized per file.
const cache = new Map<string, Contents>();
const writeQueue = new Map<string, Promise<void>>();
// writeDataAsync calls that have not finished yet, including ones still
// reading the file and so not yet in writeQueue.
const pendingAsyncWrites = new Set<Promise<void>>();

const backupPath = (filePath: string) => `${filePath}.bak`;

/**
 * Keeps the file that was last known to parse, beside the file itself.
 *
 * A copy rather than a move: a crash while copying leaves the main file
 * untouched, so the writer never has to choose between the old file and none.
 */
const keepBackupSync = (filePath: string): void => {
  try {
    if (fs.existsSync(filePath))
      fs.copyFileSync(filePath, backupPath(filePath));
  } catch (error) {
    logger.warn('Could not keep a backup of %s', filePath, error);
  }
};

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
export const writeFileAtomicallySync = (
  filePath: string,
  contents: string
): void => {
  const tempPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tempPath, contents, 'utf8');
  keepBackupSync(filePath);
  fs.renameSync(tempPath, filePath);
};

export const writeJsonFile = (filePath: string, value: unknown): void =>
  writeFileAtomicallySync(filePath, JSON.stringify(value));

export const writeFileAtomically = async (
  filePath: string,
  contents: string
): Promise<void> => {
  const tempPath = `${filePath}.${process.pid}.tmp`;
  await fsp.writeFile(tempPath, contents, 'utf8');
  await keepBackup(filePath);
  await fsp.rename(tempPath, filePath);
};

const persist = (filePath: string): Promise<void> =>
  writeFileAtomically(filePath, JSON.stringify(cache.get(filePath)));

export const writeData = (
  key: string,
  value: unknown,
  filePath: string = configFile()
) => {
  const contents = cache.get(filePath) ?? parseData(filePath);
  contents[key] = value;
  cache.set(filePath, contents);
  writeFileAtomicallySync(filePath, JSON.stringify(contents));
  // An async write still in flight may land after this one with older data;
  // queue a rewrite of the latest contents behind it.
  if (writeQueue.has(filePath)) {
    persist(filePath).catch((error) =>
      logger.warn('Failed to rewrite config file', error)
    );
  }
};

/**
 * Async counterpart of writeData for writes that are not on a startup path.
 * Writes to the same file are serialized and always persist the latest
 * contents, so only `key` changes.
 */
export const writeDataAsync = (
  key: string,
  value: unknown,
  filePath: string = configFile()
): Promise<void> => {
  const pending = writeDataAsyncInner(key, value, filePath);
  const tracked = pending.catch(() => undefined);
  pendingAsyncWrites.add(tracked);
  void tracked.then(() => pendingAsyncWrites.delete(tracked));
  return pending;
};

/**
 * Resolves once every writeDataAsync started so far has reached disk. Call on
 * shutdown so the process cannot exit while config.json is mid-write.
 */
export const flushStorageWritesOnShutdown = async (): Promise<void> => {
  while (pendingAsyncWrites.size > 0) {
    await Promise.all([...pendingAsyncWrites]);
  }
  await Promise.all([...writeQueue.values()]);
};

const writeDataAsyncInner = async (
  key: string,
  value: unknown,
  filePath: string
): Promise<void> => {
  const loaded = cache.has(filePath)
    ? undefined
    : await parseDataAsync(filePath);
  // Re-check after the await: another writer may have populated the cache.
  const contents = cache.get(filePath) ?? loaded ?? {};
  contents[key] = value;
  cache.set(filePath, contents);
  await persist(filePath);
};

export const readData = <T>(
  key: string,
  filePath: string = configFile()
): T | undefined => {
  const contents = cache.get(filePath) ?? parseData(filePath);
  return contents[key] as T;
};

const toContents = (raw: unknown): Contents => {
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    return raw as Contents;
  }
  logger.warn('Config file does not contain an object');
  return {};
};

const isMissingFile = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  error.code === 'ENOENT';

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
 * recovered contents are written back over the broken file, so the next save
 * starts from what the user had rather than from the defaults.
 */
const recoverFromBackup = (filePath: string): Contents | undefined => {
  try {
    const contents = toContents(
      JSON.parse(fs.readFileSync(backupPath(filePath), 'utf8'))
    );
    logger.warn(
      '%s could not be read: restored the last good copy from its backup',
      path.basename(filePath)
    );
    writeFileAtomicallySync(filePath, JSON.stringify(contents));
    return contents;
  } catch {
    return undefined;
  }
};

const recoverFromBackupAsync = async (
  filePath: string
): Promise<Contents | undefined> => {
  try {
    const contents = toContents(
      JSON.parse(await fsp.readFile(backupPath(filePath), 'utf8'))
    );
    logger.warn(
      '%s could not be read: restored the last good copy from its backup',
      path.basename(filePath)
    );
    await writeFileAtomically(filePath, JSON.stringify(contents));
    return contents;
  } catch {
    return undefined;
  }
};

const parseDataAsync = async (filePath: string): Promise<Contents> => {
  try {
    const data = await fsp.readFile(filePath, 'utf8');
    return toContents(JSON.parse(data));
  } catch (error) {
    if (isMissingFile(error)) {
      reportReadFailure(filePath, error);
      return {};
    }
    const recovered = await recoverFromBackupAsync(filePath);
    if (recovered) return recovered;
    reportReadFailure(filePath, error);
    return {};
  }
};

const parseData = (filePath: string): Contents => {
  try {
    const data = fs.readFileSync(filePath, 'utf8');
    return toContents(JSON.parse(data));
  } catch (error) {
    if (isMissingFile(error)) {
      reportReadFailure(filePath, error);
      return {};
    }
    const recovered = recoverFromBackup(filePath);
    if (recovered) return recovered;
    reportReadFailure(filePath, error);
    return {};
  }
};
