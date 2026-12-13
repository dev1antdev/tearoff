import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DriverTagSettings } from '@irdashies/types';

let userData: string;
vi.mock('electron', () => ({ app: { getPath: () => userData } }));

const savedTags: DriverTagSettings = {
  groups: [{ id: 'team', name: 'Team', color: 0xff0000 }],
  entries: [
    { name: 'Morgan Lee', groupId: 'friend', label: 'Captain' },
    { id: '789', groupId: 'friend' },
  ],
  display: { enabled: true, displayStyle: 'tag' },
};

const tags = () => import('./driverTagSettings');
const storage = () => import('./storage');

describe('normalizeDriverTagSettings', () => {
  it.each([
    [1, undefined],
    [2, 2],
    [60, 60],
    [61, undefined],
    [Number.MAX_VALUE, undefined],
  ])(
    'normalizes a saved alternation frequency of %s to %s',
    async (frequency, expected) => {
      const { normalizeDriverTagSettings } = await tags();

      const settings = normalizeDriverTagSettings({
        ...savedTags,
        display: { ...savedTags.display, alternateFrequency: frequency },
      });

      expect(settings).toEqual({
        ...savedTags,
        display: { ...savedTags.display, alternateFrequency: expected },
      });
    }
  );
});

describe('driver tag storage', () => {
  beforeEach(async () => {
    // Fresh module state for every case: the cache, and whether the session
    // is memory-only, are module-level facts.
    vi.resetModules();
    userData = await fs.mkdtemp(join(tmpdir(), 'irdashies-driver-tags-'));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(userData, { recursive: true, force: true });
  });

  it('keeps tags from driver-tags.json when adding a driver', async () => {
    const storedTags = { ...savedTags, mapping: { '123': 'team' } };
    await fs.writeFile(
      join(userData, 'driver-tags.json'),
      JSON.stringify(storedTags)
    );
    const {
      getDriverTagSettings,
      loadDriverTagSettings,
      saveDriverTagSettings,
    } = await tags();

    await loadDriverTagSettings();
    const settings = getDriverTagSettings();
    expect(settings).toEqual({
      ...savedTags,
      entries: [...(savedTags.entries ?? []), { id: '123', groupId: 'team' }],
    });
    if (!settings) throw new Error('Expected saved driver tags');

    const updated = {
      ...settings,
      entries: [...(settings.entries ?? []), { id: '456', groupId: 'team' }],
    };
    await saveDriverTagSettings(updated);
    expect(getDriverTagSettings()).toEqual(updated);
  });

  it('reads tags saved inside config.json when the dedicated file is missing', async () => {
    const configPath = join(userData, 'config.json');
    await fs.writeFile(
      configPath,
      JSON.stringify({
        driverTagSettings: { ...savedTags, mapping: { '123': 'team' } },
      })
    );
    // As main.ts does before anything asks for the tags.
    const { loadDataFileAtStartup } = await storage();
    expect(loadDataFileAtStartup(configPath)).toBe('loaded');

    const { getDriverTagSettings, loadDriverTagSettings } = await tags();
    await loadDriverTagSettings();

    expect(getDriverTagSettings()).toEqual({
      ...savedTags,
      entries: [...(savedTags.entries ?? []), { id: '123', groupId: 'team' }],
    });
  });

  it('prefers the dedicated file over the older config.json copy', async () => {
    await fs.writeFile(
      join(userData, 'driver-tags.json'),
      JSON.stringify(savedTags)
    );
    await fs.writeFile(
      join(userData, 'config.json'),
      JSON.stringify({ driverTagSettings: { ...savedTags, entries: [] } })
    );

    const { getDriverTagSettings, loadDriverTagSettings } = await tags();
    await loadDriverTagSettings();
    expect(getDriverTagSettings()).toEqual(savedTags);
  });

  it('reads legacy tags from the recovered config while the file is still broken', async () => {
    const configPath = join(userData, 'config.json');
    await fs.writeFile(configPath, '{"driverTagSettings":');
    await fs.writeFile(
      `${configPath}.bak`,
      JSON.stringify({ driverTagSettings: savedTags })
    );
    const { loadDataFileAtStartup } = await storage();
    // Recovered into memory; the file on disk is still the broken one.
    expect(loadDataFileAtStartup(configPath)).toBe('loaded');

    const {
      getDriverTagSettings,
      loadDriverTagSettings,
      saveDriverTagSettings,
    } = await tags();
    await loadDriverTagSettings();

    expect(getDriverTagSettings()).toEqual(savedTags);
    await saveDriverTagSettings(savedTags);
    expect(
      JSON.parse(await fs.readFile(join(userData, 'driver-tags.json'), 'utf8'))
    ).toEqual(savedTags);
  });

  it('keeps its good backup when the tags are restored and rewritten', async () => {
    await fs.writeFile(join(userData, 'driver-tags.json'), '{"groups":');
    await fs.writeFile(
      join(userData, 'driver-tags.json.bak'),
      JSON.stringify(savedTags)
    );

    const { loadDriverTagSettings } = await tags();
    await loadDriverTagSettings();

    expect(
      JSON.parse(
        await fs.readFile(join(userData, 'driver-tags.json.bak'), 'utf8')
      )
    ).toEqual(savedTags);
    expect(
      JSON.parse(await fs.readFile(join(userData, 'driver-tags.json'), 'utf8'))
    ).toEqual(savedTags);
  });

  it('does not back up a file it cannot read as tags', async () => {
    await fs.writeFile(join(userData, 'driver-tags.json'), '{}');
    await fs.writeFile(
      join(userData, 'driver-tags.json.bak'),
      JSON.stringify(savedTags)
    );

    const { getDriverTagSettings, loadDriverTagSettings } = await tags();
    await loadDriverTagSettings();
    expect(getDriverTagSettings()).toEqual(savedTags);

    expect(
      JSON.parse(
        await fs.readFile(join(userData, 'driver-tags.json.bak'), 'utf8')
      )
    ).toEqual(savedTags);
  });

  it('waits out a lock that clears, and keeps the file it found', async () => {
    const file = join(userData, 'driver-tags.json');
    const newer = { ...savedTags, entries: [] };
    await fs.writeFile(file, JSON.stringify(newer));
    await fs.writeFile(
      join(userData, 'driver-tags.json.bak'),
      JSON.stringify(savedTags)
    );
    const original = fs.readFile;
    let failures = 1;
    vi.spyOn(fs, 'readFile').mockImplementation(((
      path: string,
      options?: unknown
    ) => {
      if (path === file && failures > 0) {
        failures -= 1;
        return Promise.reject(
          Object.assign(new Error('busy'), { code: 'EBUSY' })
        );
      }
      return original(path as never, options as never);
    }) as unknown as typeof fs.readFile);

    const { getDriverTagSettings, loadDriverTagSettings } = await tags();
    await loadDriverTagSettings();

    expect(getDriverTagSettings()).toEqual(newer);
  });

  it('keeps tags in memory only when the file stays locked', async () => {
    const file = join(userData, 'driver-tags.json');
    const onDisk = { ...savedTags, entries: [] };
    await fs.writeFile(file, JSON.stringify(onDisk));
    const original = fs.readFile;
    vi.spyOn(fs, 'readFile').mockImplementation(((
      path: string,
      options?: unknown
    ) => {
      if (path === file) {
        return Promise.reject(
          Object.assign(new Error('busy'), { code: 'EBUSY' })
        );
      }
      return original(path as never, options as never);
    }) as unknown as typeof fs.readFile);

    const {
      getDriverTagSettings,
      loadDriverTagSettings,
      saveDriverTagSettings,
    } = await tags();
    await loadDriverTagSettings();
    expect(getDriverTagSettings()).toBeUndefined();

    const edited = { ...savedTags, display: { enabled: false } };
    await saveDriverTagSettings(edited);

    // The session behaves: the edit is what the overlays are shown.
    expect(getDriverTagSettings()).toEqual(edited);
    vi.restoreAllMocks();
    expect(await fs.readFile(file, 'utf8')).toBe(JSON.stringify(onDisk));
  });

  it('keeps tags in memory only when the backup stays locked', async () => {
    const file = join(userData, 'driver-tags.json');
    const backup = `${file}.bak`;
    await fs.writeFile(file, '{"groups":');
    await fs.writeFile(backup, JSON.stringify(savedTags));
    const original = fs.readFile;
    vi.spyOn(fs, 'readFile').mockImplementation(((
      path: string,
      options?: unknown
    ) => {
      if (path === backup) {
        return Promise.reject(
          Object.assign(new Error('busy'), { code: 'EBUSY' })
        );
      }
      return original(path as never, options as never);
    }) as unknown as typeof fs.readFile);

    const {
      getDriverTagSettings,
      loadDriverTagSettings,
      saveDriverTagSettings,
    } = await tags();
    await loadDriverTagSettings();
    expect(getDriverTagSettings()).toBeUndefined();

    await saveDriverTagSettings(savedTags);

    vi.restoreAllMocks();
    expect(await fs.readFile(file, 'utf8')).toBe('{"groups":');
    expect(await fs.readFile(backup, 'utf8')).toBe(JSON.stringify(savedTags));
  });
});
