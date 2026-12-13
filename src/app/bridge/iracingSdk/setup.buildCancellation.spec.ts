import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActiveSimulator, IrSdkSourceBridge } from '@irdashies/types';
import type { OverlayManager } from '../../overlayManager';

const ipcMain = vi.hoisted(() => ({ on: vi.fn(), handle: vi.fn() }));
vi.mock('electron', () => ({ ipcMain }));

vi.mock('../../logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('../../overlayManager', () => ({ OverlayManager: vi.fn() }));

const storage = vi.hoisted(() => ({
  profileId: 'a',
  simulatorFor: {} as Record<string, ActiveSimulator | undefined>,
}));

vi.mock('../../storage/dashboards', () => ({
  getCurrentProfileId: () => storage.profileId,
  getDashboard: (id: string) => ({
    generalSettings: { simulator: storage.simulatorFor[id] },
  }),
}));

const built = vi.hoisted(() => ({
  simulators: [] as string[],
  stopped: [] as string[],
}));

const bridgeFor = (name: string) =>
  ({
    onTelemetry: () => () => undefined,
    onSessionData: () => () => undefined,
    onRunningState: () => () => undefined,
    stop: () => built.stopped.push(name),
  }) as unknown as IrSdkSourceBridge;

const definitionFor = (id: ActiveSimulator) => ({
  id,
  priority: 0,
  createProbe: vi.fn(),
  loadBridge: () =>
    Promise.resolve(async () => {
      built.simulators.push(id);
      return bridgeFor(id);
    }),
});

vi.mock('./sims/registry', () => ({
  getAvailableSimulators: (): ActiveSimulator[] => ['iracing', 'lmu'],
  getSimDefinition: (id: ActiveSimulator) => definitionFor(id),
}));

vi.mock('./autoDetectSdkBridge', () => ({
  publishAutoDetectedSdkEvents: async () => {
    built.simulators.push('auto');
    return bridgeFor('auto');
  },
}));

const overlayManager = {
  setActiveSimulator: vi.fn(),
  publishMessage: vi.fn(),
} as unknown as OverlayManager;

const realPlatform = process.platform;

describe('switching to a pinned simulator over a live auto-detect façade', () => {
  beforeEach(() => {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    vi.resetModules();
    built.simulators = [];
    built.stopped = [];
    storage.profileId = 'a';
    storage.simulatorFor = { a: undefined, b: 'iracing' };
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    Object.defineProperty(process, 'platform', { value: realPlatform });
  });

  it('stops the façade instead of reusing it for a matching pinned name', async () => {
    // The façade is not the pinned sim's bridge, and it may be mid-takeover
    // while still publishing the old simulator's name. Reusing it because the
    // name matches would let that takeover attach against the user's choice.
    const { iRacingSDKSetup, setActiveSimulator } = await import('./setup');
    const { emitDashboardUpdated } =
      await import('../../storage/dashboardEvents');
    await iRacingSDKSetup(overlayManager);
    expect(built.simulators).toEqual(['auto']);

    // What the real façade does once it has attached a simulator.
    setActiveSimulator(overlayManager, 'iracing');

    storage.profileId = 'b';
    emitDashboardUpdated({} as never);

    await vi.waitFor(() => expect(built.stopped).toContain('auto'));
    await vi.waitFor(() =>
      expect(built.simulators).toEqual(['auto', 'iracing'])
    );
  });
});
