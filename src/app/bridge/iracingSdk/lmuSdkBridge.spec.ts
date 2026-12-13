import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import logger from '../../logger';
import type { OverlayManager } from '../../overlayManager';
import type { SessionLifecycle } from '../../sessionLifecycle';
import type { ChannelBus } from '../channelBridge';
import { SdkBridgeBuildCancelled } from './buildCancellation';

/**
 * The LMU bridge's telemetry loop is the only thing that ever reports the sim
 * going away -- unlike the iRacing bridge, it has no running-state poll outside
 * the loop. These specs cover what the loop failing outright does, because that
 * is the path that decides whether a crashed LMU leaves the overlays (and the
 * auto-detector looking for another simulator) believing it is still alive.
 */

const sdkState = vi.hoisted(() => ({
  running: true,
  /** The sim's EndSession counter, so a spec can end a session. */
  sessionEndEvents: 0,
  /** Makes every shared-memory read throw, as a vanished mapping would. */
  readThrows: false,
  /** Whether the sim names a player vehicle, and in which slot. */
  playerHasVehicle: true,
  playerVehicleIdx: 0,
  /** The circuit the sim says it is on, so a spec can change tracks. */
  trackName: 'Test Track',
  /** The grid a session poll reports, so a spec can choose its names. */
  drivers: [] as {
    id: number;
    name: string;
    vehicleName?: string;
    control?: number;
    isPlayer?: boolean;
  }[],
  /**
   * Every shared-memory read, in order: the slot it asked the block of, and
   * whether the sim named a player vehicle when it was made.
   */
  reads: [] as { blockSlot: unknown; playerHasVehicle: boolean }[],
}));

/** Shared so a spec can read the arguments the session mapper was given. */
const mapSessionSpy = vi.hoisted(() =>
  vi.fn<(...args: unknown[]) => { drivers: []; DriverInfo: { Drivers: [] } }>(
    () => ({ drivers: [], DriverInfo: { Drivers: [] } })
  )
);

/**
 * The REST state the bridge would create for itself, held here so a spec can
 * bump its revision, or say where the player is, without any HTTP.
 */
const restState = vi.hoisted(() => ({
  data: {
    revision: 0,
    cells: {},
    session: {} as Record<string, unknown>,
    gameState: undefined as string | undefined,
  },
  poller: {
    setActive: vi.fn(),
    beginSession: vi.fn(),
    retryGivenUp: vi.fn(),
    stop: vi.fn(),
  },
}));

/** Shared so the specs can observe how the bridge drives them. */
const builderUpdate = vi.hoisted(() => vi.fn((): unknown => null));
const lapDistanceSpies = vi.hoisted(() => ({
  create: vi.fn(() => ({ marker: 'lap-distance-state' })),
  reset: vi.fn(),
}));
/** Whether the frame mapping should throw, and for how many frames. */
const mapTelemetryState = vi.hoisted(() => ({ failNext: 0 }));
/** The track map's disk and TinyPedal paths, held so a spec can delay them. */
const trackMapSpies = vi.hoisted(() => ({
  load: vi.fn((): unknown => null),
  save: vi.fn(async (): Promise<void> => undefined),
}));
/** The penalty feed, held so a spec can see it stop with the bridge. */
const liveStandingsSpies = vi.hoisted(() => ({
  setActive: vi.fn(),
  state: vi.fn(() => ({ revision: -1, entries: undefined })),
  stop: vi.fn(),
}));

const rawFrame = (blockSlot?: unknown) => {
  if (sdkState.readThrows) throw new Error('shared memory read failed');
  sdkState.reads.push({
    blockSlot,
    playerHasVehicle: sdkState.playerHasVehicle,
  });
  return {
    running: sdkState.running,
    // As the addon answers: the slot asked for, or the player's own.
    blockSlot:
      typeof blockSlot === 'number'
        ? blockSlot
        : sdkState.playerHasVehicle
          ? sdkState.playerVehicleIdx
          : -1,
    gameVersion: 1,
    trackName: sdkState.trackName,
    session: 1,
    gamePhase: 5,
    numVehicles: 2,
    activeVehicles: 2,
    playerVehicleIdx: sdkState.playerVehicleIdx,
    playerHasVehicle: sdkState.playerHasVehicle,
    sessionEndEvents: sdkState.sessionEndEvents,
    lapDist: 5000,
    speed: 0,
    speedLimiter: 0,
    unfilteredThrottle: 0,
    unfilteredBrake: 1,
    vehInPits: [0, 0],
    sectorFlags: new Uint8Array([0, 0, 0]),
    vehSector: [1, 1],
    vehLastSector1: [0, 0],
    vehLastSector2: [0, 0],
    vehLastLapTime: [0, 0],
  };
};

vi.mock('../../lmu/native', () => ({
  NativeLmu: class {
    start = vi.fn(() => true);
    stop = vi.fn(() => true);
    isRunning = vi.fn(() => sdkState.running);
    read = vi.fn(rawFrame);
    readSession = vi.fn((blockSlot?: unknown) => ({
      ...rawFrame(blockSlot),
      classes: [],
      drivers: sdkState.drivers,
    }));
  },
}));

// Only ever referenced as a type by the bridge, but stubbed so the spec does
// not drag the real window manager in.
vi.mock('../../overlayManager', () => ({ OverlayManager: vi.fn() }));

vi.mock('../../logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/irdashies-spec' },
}));

vi.mock('../../perfRunConfig', () => ({
  getPerfRunConfig: () => ({ enabled: false }),
}));

vi.mock('../../perfMetrics', () => ({
  TelemetryPerfMetrics: class {
    startReporting = vi.fn();
    stopReporting = vi.fn();
    markStart = vi.fn();
    markEnd = vi.fn();
    tick = vi.fn();
  },
}));

vi.mock('../../processors/processorRegistry', () => ({
  createDefaultProcessorHost: vi.fn(),
}));

// What the bridge loads for its processors once it is given a channel bus.
vi.mock('../../storage/referenceLaps', () => ({
  getReferenceLap: vi.fn(),
  saveReferenceLap: vi.fn(),
}));
vi.mock('../../storage/lapLibrary', () => ({ getLapLibrary: () => null }));
vi.mock('../../storage/flagTuning', () => ({ getFlagTuning: vi.fn() }));

// Keeps the track-map work off the filesystem.
vi.mock('../../lmu/trackMap', () => ({
  loadLmuTrackMap: trackMapSpies.load,
  tinyPedalTrackMapDirectories: () => [],
  LmuTrackMapBuilder: class {
    reset = vi.fn();
    progress = () => 0;
    update = builderUpdate;
  },
  LmuTrackMapStorage: class {
    save = trackMapSpies.save;
  },
}));

// Mapping is covered by its own specs; here it only has to not be the thing
// that throws, unless a spec says it should.
vi.mock('../../lmu/mapTelemetry', () => ({
  mapLmuTelemetry: () => {
    if (mapTelemetryState.failNext > 0) {
      mapTelemetryState.failNext -= 1;
      throw new Error('frame mapping failed');
    }
    return {};
  },
  mapLmuCarLeftRight: () => 0,
}));

// The penalty feed opens a socket of its own; here only that the bridge lets
// go of it matters.
vi.mock('../../lmu/liveStandings/client', () => ({
  createLmuLiveStandings: () => liveStandingsSpies,
}));

// The estimator has its own specs; here only the bridge's use of it matters --
// that it is threaded into the mapper and reset at the right moments.
vi.mock('../../lmu/lapDistance', () => ({
  createLmuLapDistanceState: lapDistanceSpies.create,
  resetLmuLapDistanceState: lapDistanceSpies.reset,
}));

vi.mock('../../lmu/mapSession', () => ({
  mapLmuSession: mapSessionSpy,
}));

vi.mock('../../lmu/sessionSignature', () => ({
  lmuSessionSignature: () => 'signature',
  // Constant too, so the roster gate sees a grid that never changes and never
  // holds a rebuild back. The gate has its own specs; here it must only not
  // be the thing that interferes.
  lmuRosterSignature: () => 'roster',
}));

// The poller has its own specs; here only the bridge's use of it matters --
// that it is started and stopped at the right moments, and that a revision
// bump forces a session republish.
vi.mock('../../lmu/rest/state', () => ({
  createLmuRestData: () => restState.data,
  resetLmuRestData: vi.fn(),
}));

vi.mock('../../lmu/rest/poller', () => ({
  createLmuRestPoller: () => restState.poller,
}));

vi.mock('../../lmu/rest/httpJson', () => ({
  createLmuRestTransport: () => vi.fn(),
}));

const createOverlayManager = () =>
  ({
    onOverlayReady: vi.fn(),
    publishMessage: vi.fn(),
    publishMessageToOverlay: vi.fn(),
    clearLatestSessionData: vi.fn(),
    hasTelemetryInspectorSubscribers: vi.fn(() => false),
  }) as unknown as OverlayManager;

const createLifecycle = () =>
  ({
    _onEnter: vi.fn(),
    _onDisconnect: vi.fn(),
    _onTelemetry: vi.fn(),
    _onSession: vi.fn(),
  }) as unknown as SessionLifecycle;

const runningStatesPublished = (overlayManager: OverlayManager) =>
  vi
    .mocked(overlayManager.publishMessage)
    .mock.calls.filter(([channel]) => channel === 'runningState')
    .map(([, value]) => value);

describe('publishLmuSDKEvents when stopped', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sdkState.running = true;
    sdkState.readThrows = false;
  });

  it('resets the shared lifecycle once, synchronously, when stopped mid-session', async () => {
    const lifecycle = createLifecycle();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(createOverlayManager(), lifecycle);
    await vi.waitFor(() => expect(lifecycle._onEnter).toHaveBeenCalled());

    bridge.stop();
    expect(lifecycle._onDisconnect).toHaveBeenCalledOnce();
    bridge.stop();
    expect(lifecycle._onDisconnect).toHaveBeenCalledOnce();
  });

  it('leaves the lifecycle alone when LMU never ran', async () => {
    sdkState.running = false;
    const lifecycle = createLifecycle();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(createOverlayManager(), lifecycle);

    bridge.stop();
    expect(lifecycle._onEnter).not.toHaveBeenCalled();
    expect(lifecycle._onDisconnect).not.toHaveBeenCalled();
  });

  it('stays out of the lifecycle when a running-state listener stops it as LMU starts', async () => {
    sdkState.running = false;
    const lifecycle = createLifecycle();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(createOverlayManager(), lifecycle);
    let stoppedOnStart = false;
    bridge.onRunningState((running) => {
      if (!running) return;
      stoppedOnStart = true;
      bridge.stop();
    });

    sdkState.running = true;
    await vi.waitFor(() => expect(stoppedOnStart).toBe(true), {
      timeout: 5000,
    });
    // Time for the stopped iteration to have run on, had it not broken off.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(lifecycle._onEnter).not.toHaveBeenCalled();
    expect(lifecycle._onTelemetry).not.toHaveBeenCalled();
  });

  it('does not leave it twice after a failure already released it', async () => {
    const lifecycle = createLifecycle();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(createOverlayManager(), lifecycle);
    await vi.waitFor(() => expect(lifecycle._onEnter).toHaveBeenCalled());
    sdkState.readThrows = true;
    await vi.waitFor(() => expect(lifecycle._onDisconnect).toHaveBeenCalled());

    bridge.stop();
    expect(lifecycle._onDisconnect).toHaveBeenCalledOnce();
  });
});

describe('publishLmuSDKEvents when the telemetry loop fails', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sdkState.running = true;
    sdkState.readThrows = false;
  });

  it('reports the sim as no longer running', async () => {
    // Otherwise a crash mid-session leaves the overlays on a running state
    // that nothing will ever correct, and auto-detect never looks elsewhere.
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    const observed: boolean[] = [];
    bridge.onRunningState((value) => observed.push(value));
    await vi.waitFor(() => expect(observed).toContain(true));

    sdkState.readThrows = true;

    await vi.waitFor(() => expect(observed).toContain(false));
    expect(runningStatesPublished(overlayManager)).toContain(false);
    bridge.stop();
  });

  it('releases the session it was holding', async () => {
    const overlayManager = createOverlayManager();
    const lifecycle = createLifecycle();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager, lifecycle);

    await vi.waitFor(() => expect(lifecycle._onEnter).toHaveBeenCalled());
    sdkState.readThrows = true;

    await vi.waitFor(() => expect(lifecycle._onDisconnect).toHaveBeenCalled());
    // New overlay windows opened after the crash must not be seeded with the
    // dead session's data.
    expect(overlayManager.clearLatestSessionData).toHaveBeenCalled();
    bridge.stop();
  });

  it('stays quiet when it fails before the sim was ever seen running', async () => {
    // The guard is on lastRunningState rather than the loop's own wasRunning,
    // so a bridge that never connected must not announce a disconnect it never
    // had.
    sdkState.running = false;
    sdkState.readThrows = true;
    const overlayManager = createOverlayManager();
    const lifecycle = createLifecycle();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager, lifecycle);

    const { default: logger } = await import('../../logger');
    await vi.waitFor(() =>
      expect(logger.error).toHaveBeenCalledWith(
        '[lmuSdkBridge] Telemetry loop failed',
        expect.anything()
      )
    );

    expect(lifecycle._onDisconnect).not.toHaveBeenCalled();
    expect(overlayManager.clearLatestSessionData).not.toHaveBeenCalled();
    // Only the seeded false from construction: publishRunningState must not
    // announce a change that did not happen.
    expect(runningStatesPublished(overlayManager)).toEqual([false]);
    bridge.stop();
  });
});

describe('publishLmuSDKEvents lap-distance wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sdkState.running = true;
    sdkState.readThrows = false;
    builderUpdate.mockReturnValue(null);
  });

  it('feeds the track-map builder every car, with the reconstructed fractions', async () => {
    // The builder samples by lap position, and raw scoring only steps at
    // 5 Hz, so without the smoothed value it collects about one point in
    // thirteen and never reaches the minimum a map needs. It therefore has to
    // run below the frame build, consuming it.
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(builderUpdate).toHaveBeenCalled());
    // Frame, fractions, and the rejection reporter.
    expect(builderUpdate.mock.calls[0]).toHaveLength(3);

    bridge.stop();
  });

  it('threads the estimator state into the mapper', async () => {
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    // One integrator for the life of the bridge, not one per frame -- it is
    // what carries the anchor between polls.
    await vi.waitFor(() => expect(builderUpdate).toHaveBeenCalled());
    expect(lapDistanceSpies.create).toHaveBeenCalledTimes(1);

    bridge.stop();
  });

  it('does not re-anchor the estimator while holding through a dropout', async () => {
    // The grace path exists to survive a transient dropout. Resetting there
    // would drop the estimate back to the frozen scoring value on every blip;
    // under MAX_BACKWARD_M that reads as a dropped sample rather than a
    // reversal, so it would cost resolution silently.
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    const observed: boolean[] = [];
    bridge.onRunningState((value) => observed.push(value));
    await vi.waitFor(() => expect(observed).toContain(true));
    // One reset has already happened: the first frame is a track change, from
    // the empty starting name, which is a genuine discontinuity.
    const resetsAfterStartup = lapDistanceSpies.reset.mock.calls.length;

    // Frames stop arriving, but well inside LMU_DISCONNECT_GRACE_MS.
    sdkState.running = false;
    await vi.waitFor(() =>
      expect(
        vi
          .mocked(overlayManager.publishMessage)
          .mock.calls.some(([channel]) => channel === 'runningState')
      ).toBe(true)
    );

    // Still held: no disconnect was confirmed, so no re-anchor.
    expect(observed).not.toContain(false);
    expect(lapDistanceSpies.reset.mock.calls.length).toBe(resetsAfterStartup);

    bridge.stop();
  });
});

/**
 * The gate that makes REST-sourced session values visible at all.
 *
 * lmuSessionSignature only sees shared memory, so a value arriving from the
 * REST API changes nothing it hashes. The signature is pinned to a constant in
 * this file's mocks, which means a second sessionData publish here can only
 * come from the revision gate -- exactly the silent failure this guards.
 */
describe('publishLmuSDKEvents and REST-sourced session values', () => {
  const sessionPublishCount = (overlayManager: OverlayManager) =>
    vi
      .mocked(overlayManager.publishMessage)
      .mock.calls.filter(([channel]) => channel === 'sessionData').length;

  beforeEach(() => {
    vi.clearAllMocks();
    sdkState.running = true;
    sdkState.readThrows = false;
    restState.data.revision = 0;
    restState.data.session = {};
  });

  it('republishes the session when only the REST revision moved', async () => {
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(sessionPublishCount(overlayManager)).toBe(1));
    const afterFirst = sessionPublishCount(overlayManager);

    restState.data.session = { timeScale: 6 };
    restState.data.revision += 1;

    await vi.waitFor(() =>
      expect(sessionPublishCount(overlayManager)).toBeGreaterThan(afterFirst)
    );
    bridge.stop();
  });

  it('does not republish while the revision is unchanged', async () => {
    // The other half of the gate: it must not force a rebuild every poll, or
    // a whole-object broadcast rides along with it at the poll rate.
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(sessionPublishCount(overlayManager)).toBe(1));

    await new Promise((resolve) => setTimeout(resolve, 60));

    expect(sessionPublishCount(overlayManager)).toBe(1);
    bridge.stop();
  });

  it('republishes the session when the session identity moves', async () => {
    // An online practice ending bumps the EndSession counter and nothing the
    // signature hashes. The frame takes the new id at once, so the snapshot
    // must be rebuilt or its SubSessionID keeps naming the old session.
    sdkState.sessionEndEvents = 0;
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(sessionPublishCount(overlayManager)).toBe(1));

    sdkState.sessionEndEvents = 1;

    await vi.waitFor(() =>
      expect(sessionPublishCount(overlayManager)).toBeGreaterThan(1)
    );
    bridge.stop();
  });

  it('starts the poller when LMU comes up and stops it on teardown', async () => {
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() =>
      expect(restState.poller.setActive).toHaveBeenCalledWith(true)
    );

    bridge.stop();

    expect(restState.poller.stop).toHaveBeenCalled();
  });

  it('stops polling when the sim is confirmed gone', async () => {
    // Otherwise it keeps hitting a port nothing is serving any more.
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() =>
      expect(restState.poller.setActive).toHaveBeenCalledWith(true)
    );

    sdkState.readThrows = true;

    await vi.waitFor(() =>
      expect(restState.poller.setActive).toHaveBeenCalledWith(false)
    );
    bridge.stop();
  });
});

/**
 * LMU stays open across sessions for hours, and the bridge is the only thing
 * that knows where one ends and the next begins. The poller gives up on a path
 * after three failures -- which is what the garage paths do in the menus --
 * and asks again only when it is told to from here.
 */
describe('publishLmuSDKEvents and REST tasks across sessions', () => {
  const gameStatesLogged = () =>
    vi
      .mocked(logger.info)
      .mock.calls.map(([message]) => String(message))
      .filter((message) => message.includes('Game state:'));

  beforeEach(() => {
    vi.clearAllMocks();
    sdkState.running = true;
    sdkState.readThrows = false;
    sdkState.sessionEndEvents = 0;
    restState.data.gameState = undefined;
  });

  afterEach(() => {
    restState.data.gameState = undefined;
  });

  it('starts the REST tasks over when the session changes', async () => {
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(createOverlayManager());

    // The first frame names a session where there was none.
    await vi.waitFor(() =>
      expect(restState.poller.beginSession).toHaveBeenCalledTimes(1)
    );
    // After the poller was started, which ignores it while LMU is away.
    expect(restState.poller.setActive.mock.invocationCallOrder[0]).toBeLessThan(
      restState.poller.beginSession.mock.invocationCallOrder[0]
    );
    // And only that frame: a session that carries on is not begun again.
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(restState.poller.beginSession).toHaveBeenCalledTimes(1);

    // The sim ends the session, and nothing else about it moves.
    sdkState.sessionEndEvents = 1;

    await vi.waitFor(() =>
      expect(restState.poller.beginSession).toHaveBeenCalledTimes(2)
    );
    bridge.stop();
  });

  it('asks the tasks that gave up again when the player arrives in a session or gets into the car', async () => {
    // In the menus when the app finds LMU, which is where the garage paths
    // fail three times and are given up on.
    restState.data.gameState = 'notInSession';
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(createOverlayManager());
    await vi.waitFor(() => expect(gameStatesLogged()).toHaveLength(1));
    expect(restState.poller.retryGivenUp).not.toHaveBeenCalled();

    restState.data.gameState = 'monitor';
    await vi.waitFor(() =>
      expect(restState.poller.retryGivenUp).toHaveBeenCalledTimes(1)
    );

    // And once more from the car, in case the garage's paths came up after
    // the session did and the first asking was spent too soon.
    restState.data.gameState = 'driving';
    await vi.waitFor(() =>
      expect(restState.poller.retryGivenUp).toHaveBeenCalledTimes(2)
    );

    // A pause, and a trip back to the monitor, are neither: the paths that
    // answered a moment ago have no reason to answer differently.
    restState.data.gameState = 'paused';
    await vi.waitFor(() => expect(gameStatesLogged()).toHaveLength(4));
    restState.data.gameState = 'driving';
    await vi.waitFor(() => expect(gameStatesLogged()).toHaveLength(5));
    restState.data.gameState = 'monitor';
    await vi.waitFor(() => expect(gameStatesLogged()).toHaveLength(6));
    expect(restState.poller.retryGivenUp).toHaveBeenCalledTimes(2);

    // GetGameState going quiet and coming back is the REST server itself
    // having been away, which is when a task gives up.
    restState.data.gameState = undefined;
    await vi.waitFor(() => expect(gameStatesLogged()).toHaveLength(7));
    restState.data.gameState = 'monitor';
    await vi.waitFor(() =>
      expect(restState.poller.retryGivenUp).toHaveBeenCalledTimes(3)
    );
    bridge.stop();
  });
});

/**
 * How long a session rebuild and its broadcast take, and that the bridge says
 * so without being asked.
 */
describe('publishLmuSDKEvents session update timing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sdkState.running = true;
    sdkState.readThrows = false;
    sdkState.drivers = [];
  });

  it('reports a slow session update without PERF_METRICS', async () => {
    // perfMetrics is opt-in: every mark returns early unless PERF_METRICS=1,
    // so on an ordinary run its spans measure nothing. Rebuilding and
    // broadcasting the snapshot is the one thing here that stalls the sim, and
    // finding that out should not need the app relaunched with a flag set.
    const slow = 25;
    mapSessionSpy.mockImplementation(() => {
      // Burns real time, since the warning is timed with performance.now().
      const until = performance.now() + slow;
      while (performance.now() < until) {
        /* spin */
      }
      return { drivers: [], DriverInfo: { Drivers: [] } };
    });

    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() =>
      expect(
        vi
          .mocked(logger.warn)
          .mock.calls.map(([m]) => String(m))
          .some((m) => m.includes('Slow session update'))
      ).toBe(true)
    );

    bridge.stop();
    mapSessionSpy.mockReset();
    mapSessionSpy.mockReturnValue({
      drivers: [],
      DriverInfo: { Drivers: [] },
    } as unknown as { drivers: []; DriverInfo: { Drivers: [] } });
  });

  it('says nothing when a session update is quick', async () => {
    // Which is every normal update. A line per rebuild at 2Hz would bury the
    // log it is meant to help read.
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(mapSessionSpy).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 60));

    expect(
      vi
        .mocked(logger.warn)
        .mock.calls.map(([m]) => String(m))
        .filter((m) => m.includes('Slow session update'))
    ).toEqual([]);

    bridge.stop();
  });
});

/**
 * This build has no driver-rating service: nothing about the grid leaves the
 * machine, so the session mapper is given no rating lookup and LmuRating can
 * only ever carry the country the sim itself reports.
 */
describe('publishLmuSDKEvents and driver ratings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sdkState.running = true;
    sdkState.readThrows = false;
    sdkState.drivers = [{ name: 'Herve Attard', id: 1 }];
  });

  it.each([
    ['a live session', undefined],
    ['a tape replay', 'session.lmudt'],
  ])('hands the session mapper no rating lookup for %s', async (_, replay) => {
    if (replay) vi.stubEnv('IRDASHIES_LMU_REPLAY', replay);
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(mapSessionSpy).toHaveBeenCalled());
    expect(mapSessionSpy.mock.calls[0][3]).toBeUndefined();

    bridge.stop();
    vi.unstubAllEnvs();
  });
});

/**
 * The session and the frame have to name the same car as the user's. The
 * bridge resolves the own entry once, on the session poll, and hands that
 * slot to both mappers; and since the session's signature sees only shared
 * memory, a change of slot has to rebuild the session by itself.
 */
describe('publishLmuSDKEvents and the user’s own entry', () => {
  /** The slot the session mapper was last given as the own entry. */
  const ownEntrySlotGiven = () => mapSessionSpy.mock.calls.at(-1)?.[5];

  beforeEach(() => {
    vi.clearAllMocks();
    sdkState.running = true;
    sdkState.readThrows = false;
    sdkState.playerHasVehicle = true;
    sdkState.playerVehicleIdx = 0;
    sdkState.drivers = [
      { id: 0, name: 'The User', vehicleName: 'Team X #77:LMGT3' },
      { id: 1, name: 'A Rival', vehicleName: 'Team Y #12:LMGT3' },
    ];
  });

  afterEach(() => {
    sdkState.playerHasVehicle = true;
    sdkState.playerVehicleIdx = 0;
    sdkState.drivers = [];
  });

  it('gives the session mapper the player’s slot while the player has a vehicle', async () => {
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(createOverlayManager());

    await vi.waitFor(() => expect(mapSessionSpy).toHaveBeenCalled());
    expect(ownEntrySlotGiven()).toBe(0);

    bridge.stop();
  });

  it('goes on naming the entry through a team-mate’s stint, and rebuilds the session when it moves', async () => {
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(createOverlayManager());
    await vi.waitFor(() => expect(mapSessionSpy).toHaveBeenCalled());
    const builds = mapSessionSpy.mock.calls.length;

    // The team-mate takes over: no player vehicle, and the sim hands the
    // entry another slot. Nothing the session's signature sees has moved.
    sdkState.playerHasVehicle = false;
    sdkState.playerVehicleIdx = -1;
    sdkState.drivers = [
      { id: 0, name: 'A Rival', vehicleName: 'Team Y #12:LMGT3' },
      { id: 1, name: 'The Team-mate', vehicleName: 'Team X #77:LMGT3' },
    ];

    await vi.waitFor(() =>
      expect(mapSessionSpy.mock.calls.length).toBeGreaterThan(builds)
    );
    expect(ownEntrySlotGiven()).toBe(1);

    bridge.stop();
  });

  it('does not rebuild the session while the entry stays where it is', async () => {
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(createOverlayManager());
    await vi.waitFor(() => expect(mapSessionSpy).toHaveBeenCalled());
    const builds = mapSessionSpy.mock.calls.length;

    // Remembered in the same slot: the same car, and nothing to republish.
    // Long enough for the next session poll, which is where it is looked
    // for, to have come and gone.
    sdkState.playerHasVehicle = false;
    sdkState.playerVehicleIdx = -1;
    await new Promise((resolve) => setTimeout(resolve, 700));

    expect(mapSessionSpy.mock.calls.length).toBe(builds);

    bridge.stop();
  });
});

/**
 * With a team-mate driving, the pedals, the revs and the brakes of the team
 * car are read from its telemetry block, which the addon gives when asked
 * for the car's slot. The bridge asks for the own entry's and no other, and
 * only while the sim names no player vehicle.
 */
describe('publishLmuSDKEvents and the own entry’s telemetry block', () => {
  /** The slots asked for, in order, from read number `from` on. */
  const asked = (from = 0) =>
    sdkState.reads.slice(from).map((read) => read.blockSlot);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

  beforeEach(() => {
    vi.clearAllMocks();
    sdkState.running = true;
    sdkState.readThrows = false;
    sdkState.playerHasVehicle = true;
    sdkState.playerVehicleIdx = 0;
    sdkState.reads = [];
    sdkState.drivers = [
      { id: 0, name: 'The User', vehicleName: 'Team X #77:LMGT3' },
      { id: 1, name: 'A Rival', vehicleName: 'Team Y #12:LMGT3' },
    ];
  });

  afterEach(() => {
    sdkState.playerHasVehicle = true;
    sdkState.playerVehicleIdx = 0;
    sdkState.drivers = [];
    sdkState.reads = [];
    restState.data.cells = {};
  });

  it('asks for no block while the player has a vehicle', async () => {
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(createOverlayManager());
    await vi.waitFor(() => expect(mapSessionSpy).toHaveBeenCalled());
    await settle();
    bridge.stop();

    expect(sdkState.reads.length).toBeGreaterThan(5);
    expect(asked().every((slot) => slot === undefined)).toBe(true);
  });

  it('asks for the own entry’s block through a team-mate’s stint, and never the camera’s car', async () => {
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(createOverlayManager());
    await vi.waitFor(() => expect(mapSessionSpy).toHaveBeenCalled());

    // The team-mate takes over, and the user puts the camera on a rival.
    restState.data.cells = { focusCarIdx: { value: [1] } };
    const leftAt = sdkState.reads.length;
    sdkState.playerHasVehicle = false;
    sdkState.playerVehicleIdx = -1;
    await settle();
    const backAt = sdkState.reads.length;
    sdkState.playerHasVehicle = true;
    sdkState.playerVehicleIdx = 0;
    await settle();
    bridge.stop();

    const out = sdkState.reads.slice(leftAt, backAt);
    const firstOut = out.findIndex((read) => !read.playerHasVehicle);
    const stint = out.slice(firstOut).map((read) => read.blockSlot);
    expect(stint.length).toBeGreaterThan(5);
    // The frame the user left the car on was asked for as the frame before
    // it had been, and read again for the own entry's block. From then on
    // every read asks for slot 0: the team car, not the rival in slot 1.
    expect(stint.slice(0, 2)).toEqual([undefined, 0]);
    expect(stint.slice(2).every((slot) => slot === 0)).toBe(true);

    const back = sdkState.reads.slice(backAt);
    const firstBack = back.findIndex((read) => read.playerHasVehicle);
    const after = back.slice(firstBack).map((read) => read.blockSlot);
    expect(after.length).toBeGreaterThan(5);
    // And the other way round on the frame the user is back in the car on.
    expect(after.slice(0, 2)).toEqual([0, undefined]);
    expect(after.slice(2).every((slot) => slot === undefined)).toBe(true);
  });

  it('asks for none while no own entry is known', async () => {
    // Joined as a spectator: no player vehicle from the start, and nothing
    // on the grid to say which car is the user's.
    sdkState.playerHasVehicle = false;
    sdkState.playerVehicleIdx = -1;
    sdkState.drivers = [{ id: 1, name: 'A Rival', vehicleName: 'Team Y #12' }];
    restState.data.cells = { focusCarIdx: { value: [1] } };
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(createOverlayManager());
    await vi.waitFor(() => expect(mapSessionSpy).toHaveBeenCalled());
    await settle();
    bridge.stop();

    expect(sdkState.reads.length).toBeGreaterThan(5);
    expect(asked().every((slot) => slot === undefined)).toBe(true);
  });

  it('says in the log, once, what the block holds', async () => {
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(createOverlayManager());
    await vi.waitFor(() => expect(mapSessionSpy).toHaveBeenCalled());
    const blockLines = () =>
      vi
        .mocked(logger.info)
        .mock.calls.map(([line]) => String(line))
        .filter((line) => line.includes('Own entry telemetry block'));
    expect(blockLines()).toEqual([]);

    sdkState.playerHasVehicle = false;
    sdkState.playerVehicleIdx = -1;
    await settle();
    bridge.stop();

    expect(blockLines()).toHaveLength(1);
    expect(blockLines()[0]).toContain(
      '[lmuSdkBridge] Own entry telemetry block: slot 0; control not stated'
    );
  });
});

/**
 * A race plan names its drivers, team and track by iRacing ids, and the
 * stint history is kept under a session id LMU does not have. The LMU bridge
 * therefore gives the processors neither: the race plan processor then
 * reports no plan and has nowhere to write.
 */
describe('publishLmuSDKEvents and race plans', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sdkState.running = true;
    sdkState.readThrows = false;
  });

  it('hands the processors no race plan and no stint history', async () => {
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const { createDefaultProcessorHost } =
      await import('../../processors/processorRegistry');
    const bridge = await publishLmuSDKEvents(
      createOverlayManager(),
      createLifecycle(),
      {} as ChannelBus
    );
    bridge.stop();

    expect(createDefaultProcessorHost).toHaveBeenCalledOnce();
    expect(
      vi.mocked(createDefaultProcessorHost).mock.calls[0][0]
    ).not.toHaveProperty('racePlan');
  });
});

/**
 * The runtimes that record the session are subscribed to this bridge, and the
 * loop publishes from inside its own iteration. An exception from any of them,
 * or from the bridge's own mapping, must cost that call or that frame and
 * nothing else: the loop dying means every LMU overlay stays dead until the
 * app restarts, and auto-detect never looks at LMU again.
 */
describe('publishLmuSDKEvents resilience', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sdkState.running = true;
    sdkState.readThrows = false;
    sdkState.trackName = 'Test Track';
    mapTelemetryState.failNext = 0;
    trackMapSpies.load.mockImplementation(() => null);
    trackMapSpies.save.mockImplementation(async () => undefined);
    builderUpdate.mockImplementation(() => null);
  });

  const deferred = <T>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((settle) => {
      resolve = settle;
    });
    return { promise, resolve };
  };

  const sessionPublishCount = (overlayManager: OverlayManager) =>
    vi
      .mocked(overlayManager.publishMessage)
      .mock.calls.filter(([channel]) => channel === 'sessionData').length;

  it('keeps delivering to the other subscribers when one throws', async () => {
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    bridge.onTelemetry(() => {
      throw new Error('subscriber boom');
    });
    const seen: unknown[] = [];
    bridge.onTelemetry((value) => seen.push(value));

    await vi.waitFor(() => expect(seen.length).toBeGreaterThan(2));

    expect(logger.error).toHaveBeenCalledWith(
      '[lmuSdkBridge] Subscriber failed',
      expect.any(Error)
    );
    // The failing subscriber is not the sim going away.
    expect(runningStatesPublished(overlayManager)).toEqual([true]);
    bridge.stop();
  });

  it('keeps delivering telemetry when a session subscriber throws', async () => {
    const overlayManager = createOverlayManager();
    const lifecycle = createLifecycle();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager, lifecycle);

    bridge.onSessionData(() => {
      throw new Error('subscriber boom');
    });
    const seen: unknown[] = [];
    bridge.onTelemetry((value) => seen.push(value));

    await vi.waitFor(() => expect(lifecycle._onSession).toHaveBeenCalled());
    await vi.waitFor(() => expect(seen.length).toBeGreaterThan(2));

    expect(logger.error).toHaveBeenCalledWith(
      '[lmuSdkBridge] Subscriber failed',
      expect.any(Error)
    );
    expect(lifecycle._onDisconnect).not.toHaveBeenCalled();
    bridge.stop();
  });

  it('skips only the frame it cannot process and says so at most once per interval', async () => {
    const overlayManager = createOverlayManager();
    const lifecycle = createLifecycle();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager, lifecycle);
    await vi.waitFor(() => expect(lifecycle._onEnter).toHaveBeenCalled());

    const seen: unknown[] = [];
    bridge.onTelemetry((value) => seen.push(value));
    await vi.waitFor(() => expect(seen.length).toBeGreaterThan(0));
    const delivered = seen.length;

    mapTelemetryState.failNext = Number.MAX_SAFE_INTEGER;
    await vi.waitFor(() =>
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringMatching(/Frame processing failed/),
        expect.any(Error)
      )
    );
    // Long enough for many failing frames to have been passed over.
    await new Promise((resolve) => setTimeout(resolve, 100));
    mapTelemetryState.failNext = 0;

    await vi.waitFor(() => expect(seen.length).toBeGreaterThan(delivered));

    expect(
      vi
        .mocked(logger.error)
        .mock.calls.filter(([message]) =>
          String(message).includes('Frame processing failed')
        )
    ).toHaveLength(1);
    expect(logger.error).not.toHaveBeenCalledWith(
      '[lmuSdkBridge] Telemetry loop failed',
      expect.anything()
    );
    expect(lifecycle._onDisconnect).not.toHaveBeenCalled();
    expect(runningStatesPublished(overlayManager)).toEqual([true]);
    bridge.stop();
  });

  it('publishes a session built in an iteration that failed', async () => {
    const lifecycle = createLifecycle();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(createOverlayManager(), lifecycle);
    await vi.waitFor(() => expect(lifecycle._onSession).toHaveBeenCalled());
    const published = vi.mocked(lifecycle._onSession).mock.calls.length;

    // The signatures are constant, so without forgetting the one committed
    // before the failure, the poll would never rebuild this session.
    mapTelemetryState.failNext = 1;

    await vi.waitFor(
      () =>
        expect(
          vi.mocked(lifecycle._onSession).mock.calls.length
        ).toBeGreaterThan(published),
      { timeout: 3000 }
    );
    bridge.stop();
  });

  it('lets go of the penalty feed when it stops', async () => {
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(createOverlayManager());
    await vi.waitFor(() =>
      expect(liveStandingsSpies.setActive).toHaveBeenCalledWith(true)
    );

    bridge.stop();

    expect(liveStandingsSpies.stop).toHaveBeenCalledOnce();
  });

  it('does not save a map lookup that resolves after it was stopped', async () => {
    const overlayManager = createOverlayManager();
    const lifecycle = createLifecycle();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager, lifecycle);
    await vi.waitFor(() => expect(lifecycle._onEnter).toHaveBeenCalled());

    const lookup = deferred<{
      map: unknown;
      source: string;
      filePath?: string;
    }>();
    trackMapSpies.load.mockImplementationOnce(() => lookup.promise);
    sdkState.trackName = 'Other Track';
    await vi.waitFor(() => expect(trackMapSpies.load).toHaveBeenCalled());

    bridge.stop();
    const telemetryCalls = vi.mocked(lifecycle._onTelemetry).mock.calls.length;
    const sessionCalls = vi.mocked(lifecycle._onSession).mock.calls.length;
    const sessionsPublished = sessionPublishCount(overlayManager);

    lookup.resolve({ map: {}, source: 'tinyPedal', filePath: 'maps/a.svg' });
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(trackMapSpies.save).not.toHaveBeenCalled();
    expect(lifecycle._onTelemetry).toHaveBeenCalledTimes(telemetryCalls);
    expect(lifecycle._onSession).toHaveBeenCalledTimes(sessionCalls);
    expect(sessionPublishCount(overlayManager)).toBe(sessionsPublished);
  });

  it('publishes nothing more when it is stopped during a map save', async () => {
    const overlayManager = createOverlayManager();
    const lifecycle = createLifecycle();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager, lifecycle);
    await vi.waitFor(() => expect(lifecycle._onEnter).toHaveBeenCalled());

    const save = deferred<undefined>();
    trackMapSpies.save.mockImplementationOnce(() => save.promise);
    builderUpdate.mockReturnValueOnce({});
    await vi.waitFor(() => expect(trackMapSpies.save).toHaveBeenCalled());

    bridge.stop();
    const sessionCalls = vi.mocked(lifecycle._onSession).mock.calls.length;
    const sessionsPublished = sessionPublishCount(overlayManager);

    save.resolve(undefined);
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(lifecycle._onSession).toHaveBeenCalledTimes(sessionCalls);
    expect(sessionPublishCount(overlayManager)).toBe(sessionsPublished);
  });
});

describe('publishLmuSDKEvents stopped while it is being built', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sdkState.running = true;
    sdkState.readThrows = false;
    sdkState.trackName = 'Test Track';
  });

  it('publishes nothing when it is stopped before the build starts', async () => {
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');

    await expect(
      publishLmuSDKEvents(overlayManager, undefined, undefined, () => true)
    ).rejects.toBeInstanceOf(SdkBridgeBuildCancelled);

    expect(overlayManager.publishMessage).not.toHaveBeenCalled();
    expect(overlayManager.onOverlayReady).not.toHaveBeenCalled();
  });

  it('releases what a later boundary had acquired', async () => {
    const overlayManager = createOverlayManager();
    let checks = 0;
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');

    await expect(
      publishLmuSDKEvents(overlayManager, undefined, undefined, () => {
        checks += 1;
        return checks > 1;
      })
    ).rejects.toBeInstanceOf(SdkBridgeBuildCancelled);

    expect(overlayManager.publishMessage).not.toHaveBeenCalled();
    expect(overlayManager.onOverlayReady).not.toHaveBeenCalled();
    expect(restState.poller.stop).toHaveBeenCalled();
    expect(liveStandingsSpies.stop).toHaveBeenCalled();
  });
});
