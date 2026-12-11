import fsp from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import logger from '../logger';
import { isTapeReplaySource } from '../tapeReplaySource';
import { createDebouncedAtomicWriter } from './debouncedAtomicWriter';

export interface PersonalBestEntry {
  trackId: string | number;
  carName: string;
  time: number;
  timestamp: number; // When this PB was set
}

export interface PersonalBestData {
  version: number;
  bests: Record<string, number>; // key: "${trackId}:${carName}", value: time
}

const DATA_VERSION = 1;

export class PersonalBestLapTimesDatabase {
  private filePath: string;
  private data: PersonalBestData = this.createEmptyData();
  /**
   * False while a tape plays. Its best lap is somebody's old session: it is
   * held here for the run, so the lap log shows it as it would live, and the
   * file is left as it was.
   */
  private readonly keepsOnDisk = !isTapeReplaySource();
  private readonly writer: ReturnType<typeof createDebouncedAtomicWriter>;
  /**
   * Resolves once the saved bests are in memory. A lap can be reported before
   * that read finishes; `setPersonalBest` waits for it so the read cannot
   * replace the lap it just added.
   */
  public readonly ready: Promise<void>;

  constructor() {
    this.filePath = path.join(
      app.getPath('userData'),
      'personalBestLapTimes.json'
    );
    this.writer = createDebouncedAtomicWriter({
      filePath: this.filePath,
      serialize: () => JSON.stringify(this.data, null, 2),
      onSuccess: () => undefined,
      onError: (error) =>
        logger.error(
          `[PersonalBestDatabase] Failed to save personal best data`,
          error
        ),
    });
    this.ready = this.load();
  }

  private async load(): Promise<void> {
    try {
      const fileContent = await fsp.readFile(this.filePath, 'utf-8');
      const loaded = JSON.parse(fileContent) as Partial<PersonalBestData>;

      const isValid =
        loaded?.version === DATA_VERSION &&
        loaded?.bests != null &&
        typeof loaded.bests === 'object' &&
        !Array.isArray(loaded.bests);

      if (!isValid) {
        logger.warn(
          `[PersonalBestDatabase] Invalid or mismatched data, resetting`
        );
        return;
      }
      this.data = loaded as PersonalBestData;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return;
      logger.error(
        `[PersonalBestDatabase] Failed to load personal best data`,
        error
      );
    }
  }

  private createEmptyData(): PersonalBestData {
    return {
      version: DATA_VERSION,
      bests: {},
    };
  }

  private save(): void {
    if (!this.keepsOnDisk) return;
    this.writer.schedule();
  }

  /** Awaited by the before-quit coordinator. */
  public flush(): Promise<void> {
    return this.writer.flush();
  }

  private generateKey(trackId: string | number, carName: string): string {
    return `${trackId}:${carName}`;
  }

  public getPersonalBest(
    trackId: string | number,
    carName: string
  ): number | null {
    const key = this.generateKey(trackId, carName);
    return this.data.bests[key] ?? null;
  }

  public async setPersonalBest(
    trackId: string | number,
    carName: string,
    time: number
  ): Promise<void> {
    await this.ready;
    const key = this.generateKey(trackId, carName);
    const currentBest = this.data.bests[key];

    // Only update if it's a new PB (lower time)
    if (currentBest == null || time < currentBest) {
      this.data.bests[key] = time;

      this.save();
      logger.info(
        `[PersonalBestDatabase] New PB: ${carName} at track ${trackId} - ${time.toFixed(3)}s`
      );
    }
  }
}

export const personalBestDatabase = new PersonalBestLapTimesDatabase();
