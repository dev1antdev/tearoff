import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const { testDir, logger } = vi.hoisted(() => ({
  testDir: `./tmp-data/storage-spec-${process.pid}`,
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('../logger', () => ({ default: logger }));

vi.mock('electron', () => ({
  app: { getPath: vi.fn().mockReturnValue(testDir) },
}));

import {
  flushStorageWritesOnShutdown,
  loadDataFileAtStartup,
  readData,
  writeData,
  writeDataAsync,
} from './storage';

let fileNumber = 0;
/** A file of its own for each case: the module caches what it has loaded. */
const nextFile = (): string => {
  fileNumber += 1;
  return path.join(testDir, `config-${fileNumber}.json`);
};

describe('storage', () => {
  beforeEach(() => {
    fs.mkdirSync(testDir, { recursive: true });
    logger.info.mockReset();
    logger.warn.mockReset();
  });

  afterAll(() => {
    fs.rmSync(testDir, { recursive: true, force: true });
  });

  describe('a file that is not there yet', () => {
    it('reads as empty with one info line, however often it is read', () => {
      const file = nextFile();
      loadDataFileAtStartup(file);
      for (let read = 0; read < 5; read += 1) {
        expect(readData('dashboards', file)).toBeUndefined();
      }

      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalledTimes(1);
      // The name alone: no path, no error, no stack.
      expect(logger.info).toHaveBeenCalledWith(
        `No ${path.basename(file)} yet: starting from the defaults`
      );
    });

    it('is created by the first write without a warning', async () => {
      const file = nextFile();
      loadDataFileAtStartup(file);
      writeData('key', 1, file);

      expect(readData('key', file)).toBe(1);
      await flushStorageWritesOnShutdown();
      expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ key: 1 });
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('is created by the first async write without a warning', async () => {
      const file = nextFile();
      loadDataFileAtStartup(file);
      await writeDataAsync('key', 2, file);

      expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ key: 2 });
      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalledTimes(1);
    });

    it('says so once for each file', () => {
      const first = nextFile();
      const second = nextFile();
      loadDataFileAtStartup(first);
      loadDataFileAtStartup(second);
      readData('key', first);
      readData('key', second);
      readData('key', first);

      expect(logger.info).toHaveBeenCalledTimes(2);
    });
  });

  describe('a file that is there and cannot be used', () => {
    it('warns with the error when it does not parse', () => {
      const file = nextFile();
      fs.writeFileSync(file, '{"dashboards": ');

      loadDataFileAtStartup(file);

      expect(readData('dashboards', file)).toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(
        'Failed to read config file',
        expect.any(SyntaxError)
      );
      expect(logger.warn).toHaveBeenCalledWith('Creating new config file');
      expect(logger.info).not.toHaveBeenCalled();
    });

    it('warns with the error when it cannot be read', () => {
      // A folder where the file should be: the read fails, and not with
      // "no such file".
      const file = nextFile();
      fs.mkdirSync(file);

      loadDataFileAtStartup(file);

      expect(readData('dashboards', file)).toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(
        'Failed to read config file',
        expect.objectContaining({ code: expect.not.stringMatching('ENOENT') })
      );
      expect(logger.info).not.toHaveBeenCalled();
    });

    it('warns when it holds something other than an object', () => {
      const file = nextFile();
      fs.writeFileSync(file, '[1, 2]');

      loadDataFileAtStartup(file);

      expect(readData('key', file)).toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(
        'Config file does not contain an object'
      );
    });
  });

  describe('a file cut short by a crash', () => {
    it('is written through a temporary file that does not outlive the write', async () => {
      const file = nextFile();
      loadDataFileAtStartup(file);

      writeData('key', { a: 1 }, file);
      await flushStorageWritesOnShutdown();

      expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({
        key: { a: 1 },
      });
      expect(
        fs.readdirSync(testDir).filter((name) => name.includes('.tmp'))
      ).toHaveLength(0);
    });

    it('keeps the previous contents beside it before replacing them', async () => {
      const file = nextFile();
      loadDataFileAtStartup(file);
      writeData('key', 1, file);
      await flushStorageWritesOnShutdown();

      writeData('key', 2, file);
      await flushStorageWritesOnShutdown();

      expect(JSON.parse(fs.readFileSync(`${file}.bak`, 'utf8'))).toEqual({
        key: 1,
      });
      expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ key: 2 });
    });

    it('is restored from the last copy that still parsed', async () => {
      const file = nextFile();
      fs.writeFileSync(file, '{"dashboards":');
      fs.writeFileSync(
        `${file}.bak`,
        JSON.stringify({ dashboards: { race: [] } })
      );

      loadDataFileAtStartup(file);

      expect(readData('dashboards', file)).toEqual({ race: [] });
      // The broken file is repaired, so the next save starts from the data
      // the user had rather than from what the backup happened to hold.
      await flushStorageWritesOnShutdown();
      expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({
        dashboards: { race: [] },
      });
      expect(logger.warn).toHaveBeenCalled();
    });

    it('is not invented from a stale backup when it was deliberately removed', () => {
      const file = nextFile();
      fs.writeFileSync(`${file}.bak`, JSON.stringify({ dashboards: 'old' }));

      loadDataFileAtStartup(file);

      expect(readData('dashboards', file)).toBeUndefined();
    });
  });
});
