import { describe, it, expect, beforeEach, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
  rename: vi.fn(),
  unlink: vi.fn(),
}));

const mockLoggerInfo = vi.hoisted(() => vi.fn());
const mockLoggerError = vi.hoisted(() => vi.fn());

vi.mock('../logger', () => ({
  default: {
    info: mockLoggerInfo,
    warn: vi.fn(),
    error: mockLoggerError,
    debug: vi.fn(),
  },
}));

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => '/mock/user/data'),
  },
}));

vi.mock('node:fs/promises', () => ({
  default: mocks,
  readFile: mocks.readFile,
  writeFile: mocks.writeFile,
  rename: mocks.rename,
  unlink: mocks.unlink,
}));

import {
  getReferenceLap,
  saveReferenceLap,
  flushReferenceLapsOnShutdown,
  validateReferenceLapFile,
  __awaitPendingWrite,
  __resetForTests,
} from './referenceLaps';
import type { ReferenceLap } from '@irdashies/types';

const makeLap = (finishTime: number): ReferenceLap => ({
  startTime: 0,
  finishTime,
  times: new Float32Array([0.1, 0.2]),
  pointPos: new Float32Array([0.0, 0.5]),
  tangents: new Float32Array([1.0, 1.0]),
  interval: 0.0025,
  pointsCount: 2,
  lastTrackedPct: 1.0,
  isCleanLap: true,
});

const asStored = (lap: ReferenceLap): Record<string, unknown> => ({
  ...lap,
  times: Array.from(lap.times),
  pointPos: Array.from(lap.pointPos),
  tangents: Array.from(lap.tangents),
});

const storedFile = (
  laps: Record<string, unknown>,
  version: unknown = '1.0.0'
): string => JSON.stringify({ ...laps, version });

/** The startup read: the file as given, or no file at all. */
const load = async (content?: string): Promise<void> => {
  if (content === undefined) {
    mocks.readFile.mockRejectedValue(
      Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    );
  } else {
    mocks.readFile.mockResolvedValue(content);
  }
  await validateReferenceLapFile();
  await __awaitPendingWrite();
};

describe('referenceLaps storage', () => {
  beforeEach(() => {
    __resetForTests();
    mocks.readFile.mockReset();
    mocks.writeFile.mockReset();
    mocks.writeFile.mockResolvedValue(undefined);
    mocks.rename.mockReset();
    mocks.rename.mockResolvedValue(undefined);
    mocks.unlink.mockReset();
    mocks.unlink.mockResolvedValue(undefined);
    mockLoggerInfo.mockReset();
    mockLoggerError.mockReset();
  });

  describe('getReferenceLap', () => {
    it('returns null when no data is on disk', async () => {
      await load();

      expect(getReferenceLap(1, 2, 3)).toBeNull();
    });

    it('reads the file once at startup, not on every lookup', async () => {
      await load(storedFile({ '1_2_3': asStored(makeLap(60)) }));

      const a = getReferenceLap(1, 2, 3);
      const b = getReferenceLap(1, 2, 3);
      const c = getReferenceLap(99, 99, 99);

      expect(a?.finishTime).toBe(60);
      expect(b?.finishTime).toBe(60);
      expect(c).toBeNull();
      // One read for the whole run.
      expect(mocks.readFile).toHaveBeenCalledTimes(1);
    });

    it('revives Float32Arrays for stored array fields', async () => {
      await load(
        storedFile({
          '1_2_3': {
            ...makeLap(60),
            times: [0.1, 0.2],
            pointPos: [0.0, 0.5],
            tangents: [1.0, 1.0],
          },
        })
      );

      const lap = getReferenceLap(1, 2, 3);
      expect(lap?.times).toBeInstanceOf(Float32Array);
      expect(lap?.pointPos).toBeInstanceOf(Float32Array);
      expect(lap?.tangents).toBeInstanceOf(Float32Array);
    });

    it('revives speedsKph as a Float32Array', async () => {
      // The replacer serialises any Float32Array, so without a matching reviver
      // entry a loaded lap would carry a plain number[] typed as Float32Array.
      await load(
        storedFile({
          '1_2_3': {
            ...makeLap(60),
            times: [0.1, 0.2],
            pointPos: [0.0, 0.5],
            tangents: [1.0, 1.0],
            speedsKph: [180.5, 92.25],
          },
        })
      );

      const lap = getReferenceLap(1, 2, 3);
      expect(lap?.speedsKph).toBeInstanceOf(Float32Array);
      expect(lap?.speedsKph?.[0]).toBeCloseTo(180.5);
    });

    it('loads laps saved before speedsKph existed', async () => {
      await load(
        storedFile({
          '1_2_3': {
            ...makeLap(60),
            times: [0.1, 0.2],
            pointPos: [0.0, 0.5],
            tangents: [1.0, 1.0],
          },
        })
      );

      const lap = getReferenceLap(1, 2, 3);
      expect(lap?.finishTime).toBe(60);
      expect(lap?.speedsKph).toBeUndefined();
    });
  });

  describe('saveReferenceLap', () => {
    it('updates the cache so subsequent reads see the new value immediately', async () => {
      await load(storedFile({}));
      saveReferenceLap(1, 2, 3, makeLap(60));

      const lap = getReferenceLap(1, 2, 3);
      expect(lap?.finishTime).toBe(60);
    });

    it('debounces multiple saves into a single async file write', async () => {
      await load(storedFile({}));
      saveReferenceLap(1, 2, 3, makeLap(60));
      saveReferenceLap(1, 2, 3, makeLap(60));
      saveReferenceLap(1, 2, 3, makeLap(60));

      // Within the debounce window: no write yet.
      expect(mocks.writeFile).not.toHaveBeenCalled();

      await __awaitPendingWrite();

      expect(mocks.writeFile).toHaveBeenCalledTimes(1);
    });

    it('writes the latest value when multiple distinct saves coalesce', async () => {
      await load(storedFile({}));
      saveReferenceLap(1, 2, 3, makeLap(60));
      saveReferenceLap(1, 2, 3, makeLap(58));
      saveReferenceLap(1, 2, 3, makeLap(57));

      await __awaitPendingWrite();

      expect(mocks.writeFile).toHaveBeenCalledTimes(1);
      const written = JSON.parse(mocks.writeFile.mock.calls[0][1] as string);
      expect(written['1_2_3'].finishTime).toBe(57);
    });

    it('writes a separate entry per (series, track, class) key', async () => {
      await load(storedFile({}));
      saveReferenceLap(1, 2, 3, makeLap(60));
      saveReferenceLap(1, 2, 4, makeLap(70));

      await __awaitPendingWrite();

      const written = JSON.parse(mocks.writeFile.mock.calls[0][1] as string);
      expect(written['1_2_3'].finishTime).toBe(60);
      expect(written['1_2_4'].finishTime).toBe(70);
    });
  });

  describe('flushReferenceLapsOnShutdown', () => {
    it('writes pending data through the asynchronous queue', async () => {
      await load(storedFile({}));
      saveReferenceLap(1, 2, 3, makeLap(60));
      await flushReferenceLapsOnShutdown();

      expect(mocks.writeFile).toHaveBeenCalledTimes(1);
      const written = JSON.parse(mocks.writeFile.mock.calls[0][1] as string);
      expect(written['1_2_3'].finishTime).toBe(60);
    });

    it('is a no-op when no save has happened', async () => {
      await load(storedFile({}));
      await flushReferenceLapsOnShutdown();
      expect(mocks.writeFile).not.toHaveBeenCalled();
    });
  });

  describe('post-debounce write log', () => {
    it('logs exactly once per actual file write, regardless of save count', async () => {
      await load(storedFile({}));
      saveReferenceLap(1, 2, 3, makeLap(60));
      saveReferenceLap(1, 2, 3, makeLap(58));
      saveReferenceLap(1, 2, 3, makeLap(57));

      await __awaitPendingWrite();

      const writeLogs = mockLoggerInfo.mock.calls.filter((call) =>
        (call[0] as string).startsWith('[Main] Reference laps written to disk')
      );
      expect(writeLogs).toHaveLength(1);
      expect(writeLogs[0][0]).toBe(
        '[Main] Reference laps written to disk (1 entries)'
      );
    });

    it('reports the number of cache entries written', async () => {
      await load(storedFile({}));
      saveReferenceLap(1, 2, 3, makeLap(60));
      saveReferenceLap(1, 2, 4, makeLap(70));
      saveReferenceLap(9, 9, 9, makeLap(80));

      await __awaitPendingWrite();

      const writeLogs = mockLoggerInfo.mock.calls.filter((call) =>
        (call[0] as string).startsWith('[Main] Reference laps written to disk')
      );
      expect(writeLogs[0][0]).toBe(
        '[Main] Reference laps written to disk (3 entries)'
      );
    });

    it('does not log a write line when the underlying writeFile fails', async () => {
      await load(storedFile({}));
      mocks.writeFile.mockRejectedValueOnce(new Error('disk full'));
      saveReferenceLap(1, 2, 3, makeLap(60));

      await __awaitPendingWrite();

      const writeLogs = mockLoggerInfo.mock.calls.filter((call) =>
        (call[0] as string).startsWith('[Main] Reference laps written to disk')
      );
      expect(writeLogs).toHaveLength(0);
      expect(mockLoggerError).toHaveBeenCalled();
    });
  });

  describe('overlapping writes', () => {
    it('serialises flushes so the newest snapshot wins when a write is in flight', async () => {
      await load(storedFile({}));
      let resolveFirst: (() => void) | undefined;
      const firstWrite = new Promise<void>((resolve) => {
        resolveFirst = resolve;
      });
      mocks.writeFile.mockImplementationOnce(() => firstWrite);
      mocks.writeFile.mockResolvedValue(undefined);

      saveReferenceLap(1, 2, 3, makeLap(60));
      const firstAwait = __awaitPendingWrite();

      await new Promise((resolve) => setImmediate(resolve));

      saveReferenceLap(1, 2, 3, makeLap(57));
      const secondAwait = __awaitPendingWrite();

      resolveFirst?.();
      await firstAwait;
      await secondAwait;

      expect(mocks.writeFile).toHaveBeenCalledTimes(2);
      const finalPayload = JSON.parse(
        mocks.writeFile.mock.calls[
          mocks.writeFile.mock.calls.length - 1
        ][1] as string
      );
      expect(finalPayload['1_2_3'].finishTime).toBe(57);
    });
  });
});
