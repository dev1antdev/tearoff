import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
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
  writeFileAtomically,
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
    logger.error.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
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

    it('reports a file it cannot read and starts from nothing', () => {
      // A folder where the file should be: the read fails, and not with
      // "no such file". Its state is unknown, so it is not replaced by an
      // older copy or by defaults either.
      const file = nextFile();
      fs.mkdirSync(file);

      expect(loadDataFileAtStartup(file)).toBe('unreadable');

      expect(readData('dashboards', file)).toBeUndefined();
      expect(logger.error).toHaveBeenCalledWith(
        '%s could not be read at startup (%s); leaving it as it is',
        path.basename(file),
        'EISDIR'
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

    it('keeps its good backup when it is restored and rewritten', async () => {
      const file = nextFile();
      fs.writeFileSync(file, '{"dashboards":');
      fs.writeFileSync(
        `${file}.bak`,
        JSON.stringify({ dashboards: { race: [] } })
      );

      expect(loadDataFileAtStartup(file)).toBe('loaded');
      await flushStorageWritesOnShutdown();

      // The file being replaced does not parse, so it is not the one to keep
      // beside it: the next start would have nothing to restore from.
      expect(JSON.parse(fs.readFileSync(`${file}.bak`, 'utf8'))).toEqual({
        dashboards: { race: [] },
      });
      expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({
        dashboards: { race: [] },
      });
    });

    it('does not back up a file that parses but is not one it can read', async () => {
      const file = nextFile();
      fs.writeFileSync(file, '[]');
      fs.writeFileSync(
        `${file}.bak`,
        JSON.stringify({ dashboards: { race: [] } })
      );

      expect(loadDataFileAtStartup(file)).toBe('loaded');
      expect(readData('dashboards', file)).toEqual({ race: [] });
      await flushStorageWritesOnShutdown();

      expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({
        dashboards: { race: [] },
      });
      expect(JSON.parse(fs.readFileSync(`${file}.bak`, 'utf8'))).toEqual({
        dashboards: { race: [] },
      });
    });

    /** Every write of a `.bak.<pid>.tmp` fails with ENOSPC. */
    const failBackupWrite = () => {
      const original = fs.promises.writeFile;
      return vi.spyOn(fs.promises, 'writeFile').mockImplementation(((
        target: fs.PathLike,
        data: unknown,
        options?: unknown
      ) => {
        if (
          typeof target === 'string' &&
          target.endsWith(`.bak.${process.pid}.tmp`)
        ) {
          return Promise.reject(
            Object.assign(new Error('no space'), { code: 'ENOSPC' })
          );
        }
        return original(target as never, data as never, options as never);
      }) as typeof fs.promises.writeFile);
    };

    it('still writes the file when its backup cannot be updated', async () => {
      const file = nextFile();
      fs.writeFileSync(file, JSON.stringify({ key: 'old' }));
      fs.writeFileSync(`${file}.bak`, JSON.stringify({ key: 'older' }));
      failBackupWrite();

      await writeFileAtomically(file, JSON.stringify({ key: 'new' }));

      vi.restoreAllMocks();
      // The change the user asked for is kept; the copy beside it is only
      // behind, not cut short.
      expect(fs.readFileSync(file, 'utf8')).toBe(
        JSON.stringify({ key: 'new' })
      );
      expect(fs.readFileSync(`${file}.bak`, 'utf8')).toBe(
        JSON.stringify({ key: 'older' })
      );
      expect(
        fs.readdirSync(testDir).filter((name) => name.endsWith('.tmp'))
      ).toHaveLength(0);
    });

    it('does the same on the debounced path', async () => {
      const file = nextFile();
      loadDataFileAtStartup(file);
      writeData('key', 'old', file);
      await flushStorageWritesOnShutdown();
      writeData('key', 'middle', file);
      await flushStorageWritesOnShutdown();
      failBackupWrite();

      writeData('key', 'new', file);
      await flushStorageWritesOnShutdown();

      vi.restoreAllMocks();
      expect(fs.readFileSync(file, 'utf8')).toBe(
        JSON.stringify({ key: 'new' })
      );
      expect(fs.readFileSync(`${file}.bak`, 'utf8')).toBe(
        JSON.stringify({ key: 'old' })
      );
      expect(
        fs.readdirSync(testDir).filter((name) => name.endsWith('.tmp'))
      ).toHaveLength(0);
    });

    it('keeps its backup when the repair cannot replace the file', async () => {
      const file = nextFile();
      fs.writeFileSync(file, '{"dashboards":');
      fs.writeFileSync(
        `${file}.bak`,
        JSON.stringify({ dashboards: { race: [] } })
      );
      const originalRename = fs.promises.rename;
      vi.spyOn(fs.promises, 'rename').mockImplementation(((from, to) => {
        if (to === file) {
          return Promise.reject(
            Object.assign(new Error('refused'), { code: 'EPERM' })
          );
        }
        return originalRename(from, to);
      }) as typeof fs.promises.rename);

      expect(loadDataFileAtStartup(file)).toBe('loaded');
      await flushStorageWritesOnShutdown();

      expect(JSON.parse(fs.readFileSync(`${file}.bak`, 'utf8'))).toEqual({
        dashboards: { race: [] },
      });
      expect(fs.readFileSync(file, 'utf8')).toBe('{"dashboards":');
    });
  });

  describe('a file another program is holding', () => {
    /** The sync read throws `code` for `match`, `times` times. */
    const failReads = (match: string, code: string, times: number) => {
      const original = fs.readFileSync;
      let remaining = times;
      return vi.spyOn(fs, 'readFileSync').mockImplementation(((
        filePath: fs.PathOrFileDescriptor,
        options?: unknown
      ) => {
        if (filePath === match && remaining > 0) {
          remaining -= 1;
          throw Object.assign(new Error(code), { code });
        }
        return original(filePath as never, options as never);
      }) as typeof fs.readFileSync);
    };

    it('is waited out, and the newer file is what is loaded', async () => {
      const file = nextFile();
      fs.writeFileSync(file, JSON.stringify({ key: 'new' }));
      fs.writeFileSync(`${file}.bak`, JSON.stringify({ key: 'old' }));
      failReads(file, 'EBUSY', 1);

      expect(loadDataFileAtStartup(file)).toBe('loaded');

      expect(readData('key', file)).toBe('new');
      await flushStorageWritesOnShutdown();
      expect(fs.readFileSync(file, 'utf8')).toBe(
        JSON.stringify({ key: 'new' })
      );
      expect(fs.readFileSync(`${file}.bak`, 'utf8')).toBe(
        JSON.stringify({ key: 'old' })
      );
    });

    it('is reported when it stays locked, and nothing is changed', async () => {
      const file = nextFile();
      fs.writeFileSync(file, JSON.stringify({ key: 'new' }));
      fs.writeFileSync(`${file}.bak`, JSON.stringify({ key: 'old' }));
      failReads(file, 'EBUSY', Number.POSITIVE_INFINITY);

      expect(loadDataFileAtStartup(file)).toBe('unreadable');

      expect(readData('key', file)).toBeUndefined();
      expect(logger.error).toHaveBeenCalledWith(
        '%s could not be read at startup (%s); leaving it as it is',
        path.basename(file),
        'EBUSY'
      );
      await flushStorageWritesOnShutdown();
      vi.restoreAllMocks();
      expect(fs.readFileSync(file, 'utf8')).toBe(
        JSON.stringify({ key: 'new' })
      );
      expect(fs.readFileSync(`${file}.bak`, 'utf8')).toBe(
        JSON.stringify({ key: 'old' })
      );
    });

    it('is reported when it is the backup that stays locked', async () => {
      const file = nextFile();
      fs.writeFileSync(file, '{"key":');
      fs.writeFileSync(`${file}.bak`, JSON.stringify({ key: 'old' }));
      failReads(`${file}.bak`, 'EPERM', Number.POSITIVE_INFINITY);

      expect(loadDataFileAtStartup(file)).toBe('unreadable');

      await flushStorageWritesOnShutdown();
      vi.restoreAllMocks();
      expect(fs.readFileSync(file, 'utf8')).toBe('{"key":');
      expect(fs.readFileSync(`${file}.bak`, 'utf8')).toBe(
        JSON.stringify({ key: 'old' })
      );
    });
  });
});
