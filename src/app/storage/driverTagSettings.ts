import {
  mergeLegacyMapping,
  type DriverTagEntry,
  type DriverTagSettings,
  type TagGroup,
} from '@irdashies/types';
import { app } from 'electron';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  readData,
  STARTUP_READ_ATTEMPTS,
  STARTUP_READ_RETRY_MS,
  writeFileAtomically,
} from './storage';
import { storageErrorCode } from './storageStatus';
import logger from '../logger';

const getFilePath = () =>
  path.join(app.getPath('userData'), 'driver-tags.json');

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readString = (value: unknown) =>
  typeof value === 'string' ? value : undefined;

const readNumber = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const readGroupFields = (
  value: Record<string, unknown>
): Partial<TagGroup> => ({
  id: readString(value.id),
  name: readString(value.name),
  color: readNumber(value.color),
  icon: readString(value.icon),
});

const readGroup = (value: unknown): TagGroup | undefined => {
  if (!isRecord(value)) return undefined;
  const { id, name, color, icon } = readGroupFields(value);
  return id && name !== undefined && color !== undefined
    ? { id, name, color, icon }
    : undefined;
};

const readEntry = (value: unknown): DriverTagEntry | undefined => {
  if (!isRecord(value) || typeof value.groupId !== 'string' || !value.groupId) {
    return undefined;
  }
  return {
    id: readString(value.id),
    name: readString(value.name),
    label: readString(value.label),
    groupId: value.groupId,
  };
};

const readDisplay = (value: unknown): DriverTagSettings['display'] => {
  if (!isRecord(value)) return { enabled: false };
  const { displayStyle, iconWeight, nameDisplay } = value;
  const widthPx = readNumber(value.widthPx);
  const alternateFrequency = readNumber(value.alternateFrequency);
  return {
    enabled: value.enabled === true,
    displayStyle:
      displayStyle === 'badge' || displayStyle === 'tag'
        ? displayStyle
        : undefined,
    widthPx:
      displayStyle === 'tag' || (widthPx !== undefined && widthPx > 8)
        ? widthPx
        : undefined,
    iconWeight:
      iconWeight === 'fill' || iconWeight === 'regular'
        ? iconWeight
        : undefined,
    nameDisplay:
      nameDisplay === 'both' ||
      nameDisplay === 'label' ||
      nameDisplay === 'name'
        ? nameDisplay
        : undefined,
    alternateFrequency:
      alternateFrequency !== undefined &&
      alternateFrequency >= 2 &&
      alternateFrequency <= 60
        ? alternateFrequency
        : undefined,
  };
};

export const normalizeDriverTagSettings = (
  value: unknown
): DriverTagSettings | undefined => {
  if (!isRecord(value)) return undefined;
  const { groups, entries, presetOverrides, display } = value;
  if (!Array.isArray(groups) && !Array.isArray(entries)) {
    return undefined;
  }

  const readEntries = Array.isArray(entries)
    ? entries.map(readEntry).filter((entry) => entry !== undefined)
    : [];
  const mapping = isRecord(value.mapping)
    ? (Object.fromEntries(
        Object.entries(value.mapping).filter(
          (pair): pair is [string, string] => typeof pair[1] === 'string'
        )
      ) as Record<string, string>)
    : undefined;

  return {
    groups: Array.isArray(groups)
      ? groups.map(readGroup).filter((group) => group !== undefined)
      : [],
    entries: mergeLegacyMapping(readEntries, mapping),
    display: readDisplay(display),
    presetOverrides: isRecord(presetOverrides)
      ? Object.fromEntries(
          Object.entries(presetOverrides).flatMap(([key, override]) =>
            isRecord(override) ? [[key, readGroupFields(override)]] : []
          )
        )
      : undefined,
  };
};

/** What one reading of a tag file found. */
type TagFileRead =
  | { kind: 'missing' }
  | { kind: 'unreadable'; code: string }
  | { kind: 'rejected' }
  | { kind: 'accepted'; settings: DriverTagSettings };

/** What this file's readers are held to, backups included. */
const isAcceptedTags = (value: unknown): boolean =>
  normalizeDriverTagSettings(value) !== undefined;

/**
 * Reads a tag file, giving a lock that clears in a moment the chance to.
 *
 * Only "no such file" is taken at its word: a file another program holds is
 * not a file to replace with defaults, or a brief lock would cost the user
 * every tag they had.
 */
const readTagsFile = async (filePath: string): Promise<TagFileRead> => {
  let text: string | undefined;
  let lastError: unknown;
  for (let attempt = 0; attempt < STARTUP_READ_ATTEMPTS; attempt += 1) {
    try {
      text = await fsp.readFile(filePath, 'utf8');
      break;
    } catch (error) {
      lastError = error;
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return { kind: 'missing' };
      }
      if (attempt < STARTUP_READ_ATTEMPTS - 1) {
        await new Promise((resolve) =>
          setTimeout(resolve, STARTUP_READ_RETRY_MS)
        );
      }
    }
  }
  if (text === undefined) {
    return { kind: 'unreadable', code: storageErrorCode(lastError) };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { kind: 'rejected' };
  }
  const settings = normalizeDriverTagSettings(parsed);
  return settings ? { kind: 'accepted', settings } : { kind: 'rejected' };
};

/**
 * Tags saved before the dedicated file existed, inside `config.json`.
 *
 * Read from the config already loaded into memory, not from disk again: after
 * a startup recovery the good contents are in memory while the file itself is
 * still the broken one, and reading the file would find no tags in it.
 *
 * Not written back: the settings are saved into the dedicated file the next
 * time the editor saves.
 */
const readLegacyConfig = (): DriverTagSettings | undefined =>
  normalizeDriverTagSettings(readData('driverTagSettings'));

/**
 * Set when a tag file could not be read at startup. Nothing is written for
 * the rest of the session: the file that could not be read is the one that
 * holds the user's tags, and overwriting it would destroy them.
 */
let memoryOnly = false;
let warnedMemoryOnlySave = false;

const readFromDisk = async (): Promise<DriverTagSettings | undefined> => {
  const stored = await readTagsFile(getFilePath());
  if (stored.kind === 'accepted') return stored.settings;
  if (stored.kind === 'unreadable') {
    memoryOnly = true;
    logger.error(
      'driver-tags.json could not be read at startup (%s); tags are kept in memory only this session',
      stored.code
    );
    return undefined;
  }
  // A file cut short by a crash is not an empty list of tags: the previous
  // copy beside it is what the user had.
  const recovered = await readTagsFile(`${getFilePath()}.bak`);
  if (recovered.kind === 'accepted') {
    logger.warn(
      'driver-tags.json could not be read: restored the last good copy'
    );
    try {
      await writeFileAtomically(
        getFilePath(),
        JSON.stringify(recovered.settings),
        isAcceptedTags
      );
    } catch (error) {
      logger.warn('Could not rewrite driver-tags.json', error);
    }
    return recovered.settings;
  }
  if (recovered.kind === 'unreadable') {
    memoryOnly = true;
    logger.error(
      'driver-tags.json.bak could not be read at startup (%s); tags are kept in memory only this session',
      recovered.code
    );
    return undefined;
  }
  return readLegacyConfig();
};

// The file is read once at startup, like config.json, so the dashboard merge
// that runs on every broadcast stays in memory.
let cache: DriverTagSettings | undefined;
let loaded = false;

/** Reads the saved tags once, before any dashboard asks for them. */
export const loadDriverTagSettings = async (): Promise<void> => {
  cache = await readFromDisk();
  loaded = true;
};

export const getDriverTagSettings = (): DriverTagSettings | undefined => {
  if (!loaded) {
    logger.warn('driver-tags.json was read before it was loaded');
  }
  return cache;
};

export const saveDriverTagSettings = async (
  settings: DriverTagSettings
): Promise<void> => {
  cache = settings;
  loaded = true;
  if (memoryOnly) {
    // The edit is applied in memory, and the IPC handler publishes it to the
    // overlays after this resolves, so the session behaves; it is simply not
    // written over a file that could not be read.
    if (!warnedMemoryOnlySave) {
      warnedMemoryOnlySave = true;
      logger.warn(
        'driver-tags.json was not read at startup, so it is not written; tag changes last until Tearoff closes'
      );
    }
    return;
  }
  await writeFileAtomically(
    getFilePath(),
    JSON.stringify(settings),
    isAcceptedTags
  );
};
