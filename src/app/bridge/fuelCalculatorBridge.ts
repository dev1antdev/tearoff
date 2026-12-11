import { app, ipcMain } from 'electron';
import path from 'node:path';
import fsp from 'node:fs/promises';
import { FuelDatabase } from '../storage/fuelDatabase';
import type { FuelLapData } from '@irdashies/types';
import logger from '../logger';

/**
 * A track or a car as the fuel history files it: both are keys into the
 * stored laps, so neither is taken as it comes from a renderer.
 */
const trackIdOrThrow = (value: unknown, channel: string): string | number => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.length > 0 && value.length <= 64) {
    return value;
  }
  throw new TypeError(`Invalid track id for ${channel}`);
};

const carNameOrThrow = (value: unknown, channel: string): string => {
  if (typeof value !== 'string' || value.length === 0 || value.length > 256) {
    throw new TypeError(`Invalid car name for ${channel}`);
  }
  return value;
};

export const setupFuelCalculatorBridge = async () => {
  // Initialize Fuel Database
  const fuelDb = new FuelDatabase();
  // The history is read from disk once; no handler may answer from the empty
  // object that is there before it lands.
  await fuelDb.ready;

  ipcMain.handle(
    'fuel:getHistoricalLaps',
    (_, trackId: unknown, carName: unknown) => {
      const track = trackIdOrThrow(trackId, 'fuel:getHistoricalLaps');
      const car = carNameOrThrow(carName, 'fuel:getHistoricalLaps');
      logger.info(
        `[Main] Fetching historical laps for ${car} at track ${track}`
      );
      return fuelDb.getLaps(track, car);
    }
  );

  ipcMain.handle(
    'fuel:saveLap',
    (_, trackId: unknown, carName: unknown, lap: unknown) => {
      const track = trackIdOrThrow(trackId, 'fuel:saveLap');
      const car = carNameOrThrow(carName, 'fuel:saveLap');
      if (
        lap === null ||
        typeof lap !== 'object' ||
        typeof (lap as FuelLapData).lapNumber !== 'number' ||
        !Number.isFinite((lap as FuelLapData).lapNumber)
      ) {
        throw new TypeError('Invalid lap for fuel:saveLap');
      }
      const checked = lap as FuelLapData;
      // The history is the user's own driving. A lap a team-mate drove any
      // part of is counted while the session runs and is not kept, whatever
      // sends it here.
      if (checked.wasWatched) return;
      logger.info(
        `[Main] Saving lap ${checked.lapNumber} for ${car} at track ${track}`
      );
      return fuelDb.saveLap(track, car, checked);
    }
  );

  ipcMain.handle(
    'fuel:clearHistory',
    (_, trackId: unknown, carName: unknown) => {
      const track = trackIdOrThrow(trackId, 'fuel:clearHistory');
      const car = carNameOrThrow(carName, 'fuel:clearHistory');
      logger.info(`[Main] Clearing history for ${car} at track ${track}`);
      return fuelDb.clearLaps(track, car);
    }
  );

  ipcMain.handle('fuel:clearAllHistory', () => {
    logger.info('[Main] Received fuel:clearAllHistory request');
    try {
      fuelDb.clearAllLaps();
      logger.info('[Main] fuel:clearAllHistory successful');
      return true;
    } catch (e) {
      logger.error('[Main] fuel:clearAllHistory failed:', e);
      throw e;
    }
  });

  ipcMain.handle(
    'fuel:getQualifyMax',
    (_, trackId: unknown, carName: unknown) => {
      const track = trackIdOrThrow(trackId, 'fuel:getQualifyMax');
      const car = carNameOrThrow(carName, 'fuel:getQualifyMax');
      logger.info(`[Main] Fetching QualifyMax for ${car} at track ${track}`);
      return fuelDb.getQualifyMax(track, car);
    }
  );

  ipcMain.handle(
    'fuel:saveQualifyMax',
    (_, trackId: unknown, carName: unknown, val: unknown) => {
      const track = trackIdOrThrow(trackId, 'fuel:saveQualifyMax');
      const car = carNameOrThrow(carName, 'fuel:saveQualifyMax');
      if (val !== null && (typeof val !== 'number' || !Number.isFinite(val))) {
        throw new TypeError('Invalid value for fuel:saveQualifyMax');
      }
      logger.info(
        `[Main] Saving QualifyMax (${val}) for ${car} at track ${track}`
      );
      return fuelDb.saveQualifyMax(track, car, val);
    }
  );

  let currentLogPath: string | null = null;

  ipcMain.handle('fuel:startNewLog', () => {
    currentLogPath = null;
    logger.info(
      '[Main] Log rotation requested. Next log will be in a new file.'
    );
    return Promise.resolve();
  });

  /**
   * Opens the next log file, creating the folder if needed. `wx` makes the
   * create exclusive, so a name taken by another run is skipped without a
   * separate existence check.
   */
  const startLog = async (): Promise<string> => {
    const logsDir = path.join(app.getPath('userData'), 'logs');
    await fsp.mkdir(logsDir, { recursive: true });

    const now = new Date();
    // Format: fuel_YYYY-MM-DD_HH-mm-ss-ms.log
    const dateStr =
      now.getFullYear() +
      '-' +
      String(now.getMonth() + 1).padStart(2, '0') +
      '-' +
      String(now.getDate()).padStart(2, '0') +
      '_' +
      String(now.getHours()).padStart(2, '0') +
      '-' +
      String(now.getMinutes()).padStart(2, '0') +
      '-' +
      String(now.getSeconds()).padStart(2, '0') +
      '-' +
      String(now.getMilliseconds()).padStart(3, '0');

    for (let counter = 0; ; counter += 1) {
      const candidate = path.join(
        logsDir,
        counter === 0 ? `fuel_${dateStr}.log` : `fuel_${dateStr}_${counter}.log`
      );
      try {
        const handle = await fsp.open(candidate, 'wx');
        await handle.close();
        logger.info(`[Main] Starting new fuel log: ${candidate}`);
        return candidate;
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') throw error;
      }
    }
  };

  ipcMain.handle('fuel:logData', async (_, data: unknown) => {
    try {
      currentLogPath ??= await startLog();
      const timestamp = new Date().toISOString();
      const logEntry = `[${timestamp}] ${JSON.stringify(data)}\n`;
      await fsp.appendFile(currentLogPath, logEntry);
    } catch (err) {
      logger.error('Failed to write to fuel log:', err);
    }
  });
  return fuelDb;
};
