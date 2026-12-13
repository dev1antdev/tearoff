import type { SessionBarConfig } from '@irdashies/types';

export const SESSION_BAR_ITEM_KEYS = [
  'sessionName',
  'strengthOfField',
  'sessionTime',
  'sessionLaps',
  'incidentCount',
  'brakeBias',
  'localTime',
  'sessionClockTime',
  'trackWetness',
  'trackState',
  'precipitation',
  'humidity',
  'airTemperature',
  'trackTemperature',
  'trackName',
  'wind',
  'fuelLevel',
  'lastLap',
  'bestLap',
  'manufacturerPosition',
  'classRank',
  'position',
  'positionChange',
  'topSpeed',
  'trackLimits',
] as const;

export type SessionBarItemKey = (typeof SESSION_BAR_ITEM_KEYS)[number];

const SESSION_BAR_ITEM_KEY_SET = new Set<string>(SESSION_BAR_ITEM_KEYS);

export const isSessionBarItemKey = (
  value: unknown
): value is SessionBarItemKey =>
  typeof value === 'string' && SESSION_BAR_ITEM_KEY_SET.has(value);

export interface SessionBarItemProps {
  settings: SessionBarConfig | undefined;
  standalone: boolean;
}
