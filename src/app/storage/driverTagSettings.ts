import {
  mergeLegacyMapping,
  type DriverTagEntry,
  type DriverTagSettings,
  type TagGroup,
} from '@irdashies/types';
import { app } from 'electron';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { writeFileAtomically } from './storage';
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

const readJsonFile = async (
  filePath: string
): Promise<DriverTagSettings | undefined> => {
  try {
    return normalizeDriverTagSettings(
      JSON.parse(await fsp.readFile(filePath, 'utf8'))
    );
  } catch {
    return undefined;
  }
};

/**
 * Tags saved before the dedicated file existed, inside `config.json`.
 *
 * Read once when `driver-tags.json` cannot be read, and not written back: the
 * settings are saved into the dedicated file the next time the editor saves.
 */
const readLegacyConfig = async (): Promise<DriverTagSettings | undefined> => {
  try {
    const config = JSON.parse(
      await fsp.readFile(
        path.join(app.getPath('userData'), 'config.json'),
        'utf8'
      )
    );
    return normalizeDriverTagSettings(config?.driverTagSettings);
  } catch {
    return undefined;
  }
};

const readFromDisk = async (): Promise<DriverTagSettings | undefined> => {
  const stored = await readJsonFile(getFilePath());
  if (stored) return stored;
  // A file cut short by a crash is not an empty list of tags: the previous
  // copy beside it is what the user had.
  const recovered = await readJsonFile(`${getFilePath()}.bak`);
  if (recovered) {
    logger.warn(
      'driver-tags.json could not be read: restored the last good copy'
    );
    try {
      await writeFileAtomically(getFilePath(), JSON.stringify(recovered));
    } catch (error) {
      logger.warn('Could not rewrite driver-tags.json', error);
    }
    return recovered;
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
  await writeFileAtomically(getFilePath(), JSON.stringify(settings));
};
