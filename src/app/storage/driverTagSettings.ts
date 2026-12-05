import {
  mergeLegacyMapping,
  type DriverTagEntry,
  type DriverTagSettings,
  type TagGroup,
} from '@irdashies/types';
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { writeJsonFile } from './storage';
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

/**
 * Tags saved before the dedicated file existed, inside `config.json`.
 *
 * Read once when `driver-tags.json` cannot be read, and not written back: the
 * settings are saved into the dedicated file the next time the editor saves.
 */
const readLegacyConfig = (): DriverTagSettings | undefined => {
  try {
    const configPath = path.join(app.getPath('userData'), 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    return normalizeDriverTagSettings(config?.driverTagSettings);
  } catch {
    return undefined;
  }
};

const readBackup = (): DriverTagSettings | undefined => {
  try {
    return normalizeDriverTagSettings(
      JSON.parse(fs.readFileSync(`${getFilePath()}.bak`, 'utf8'))
    );
  } catch {
    return undefined;
  }
};

export const getDriverTagSettings = (): DriverTagSettings | undefined => {
  try {
    return normalizeDriverTagSettings(
      JSON.parse(fs.readFileSync(getFilePath(), 'utf8'))
    );
  } catch {
    // A file cut short by a crash is not an empty list of tags: the previous
    // copy beside it is what the user had.
    const recovered = readBackup();
    if (recovered) {
      logger.warn(
        'driver-tags.json could not be read: restored the last good copy'
      );
      writeJsonFile(getFilePath(), recovered);
      return recovered;
    }
    return readLegacyConfig();
  }
};

export const saveDriverTagSettings = (settings: DriverTagSettings): void => {
  writeJsonFile(getFilePath(), settings);
};
