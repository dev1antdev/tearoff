import { OverlayManager } from '../../overlayManager';
import { TelemetryPerfMetrics } from '../../perfMetrics';
import { getPerfRunConfig } from '../../perfRunConfig';
import {
  TELEMETRY_INSPECTOR_RATE_HZ,
  type IrSdkSourceBridge,
  type LmuTrackMap,
  type Session,
  type Telemetry,
} from '@irdashies/types';
import logger from '../../logger';
import type { SessionLifecycle } from '../../sessionLifecycle';
import type { ChannelBus } from '../channelBridge';
import { createDefaultProcessorHost } from '../../processors/processorRegistry';
import { livePlayerStintSource } from '../../processors/livePlayerStint';
import { sessionSecondsFrameClock } from '../../processors/ProcessorHost';
import { getSystemLoadSampler } from '../../services/systemLoadSampler';
import { mapLmuSession } from '../../lmu/mapSession';
import {
  lmuRosterSignature,
  lmuSessionSignature,
} from '../../lmu/sessionSignature';
import { createRosterGate } from '../../lmu/rosterSettle';
import { createLmuSessionIdentity } from '../../lmu/sessionIdentity';
import {
  createLmuSessionClockState,
  resetLmuSessionClockState,
} from '../../lmu/sessionClock';
import {
  createLmuLapStartState,
  resetLmuLapStartState,
} from '../../lmu/lapStartTiming';
import { createLmuDataFreeze } from '../../lmu/dataFreeze';
import {
  createLmuEnergyState,
  resetLmuEnergyState,
} from '../../lmu/fuelEnergy';
import {
  describeLmuGameState,
  lmuInCar,
  lmuInSession,
  type LmuGameState,
} from '../../lmu/gameState';
import {
  createLmuNationalityWatch,
  NATIONALITY_JOIN_DELAY_MS,
} from '../../lmu/nationalityWatch';
import {
  LMU_DISCONNECT_GRACE_MS,
  shouldHoldLmuRunningState,
} from '../../lmu/runningState';
import { mapLmuTelemetry } from '../../lmu/mapTelemetry';
import {
  createLmuOwnEntryState,
  describeLmuOwnEntry,
  describeLmuWatchedCar,
  lmuOwnEntrySlot,
  lmuWatchedSlot,
  lmuWatchedSource,
  observeLmuOwnEntry,
  resetLmuOwnEntryState,
  type LmuWatchedSource,
} from '../../lmu/ownEntry';
import {
  describeLmuOwnEntryBlock,
  lmuBlockSlotToRead,
  lmuOwnEntryBlockStatus,
} from '../../lmu/ownEntryBlock';
import { lmuRelativePositionsAvailable } from '../../lmu/proximity';
import {
  createLmuLapDistanceState,
  resetLmuLapDistanceState,
} from '../../lmu/lapDistance';
import {
  createLmuOpponentLapDistanceState,
  resetLmuOpponentLapDistanceState,
} from '../../lmu/opponentLapDistance';
import { lmuRestOrigin } from '../../lmu/rest/constants';
import { createLmuRestTransport } from '../../lmu/rest/httpJson';
import { createLmuRestPoller } from '../../lmu/rest/poller';
import { createLmuRestData } from '../../lmu/rest/state';
import { LMU_TEAMS_TASK_ID } from '../../lmu/rest/tasks';
import { createLmuTapeRestTransport } from '../../lmu/rest/tapeTransport';
import { createLmuLiveStandings } from '../../lmu/liveStandings/client';
import { lmuLivePenaltyChannels } from '../../lmu/liveStandings/penalties';
import { createLmuWebSocket } from '../../lmu/liveStandings/socket';
import type { LmuLivePenaltyChannels } from '../../lmu/liveStandings/penalties';
import {
  loadLmuTrackMap,
  LmuTrackMapBuilder,
  LmuTrackMapStorage,
  tinyPedalTrackMapDirectories,
} from '../../lmu/trackMap';
import { app } from 'electron';
import path from 'node:path';
import { createSubscriberNotifier } from './subscriberNotifier';
import {
  SdkBridgeBuildCancelled,
  type BridgeBuildGuard,
} from './buildCancellation';

/**
 * Poll cadence for the LMU shared-memory frame.
 *
 * LMU publishes telemetry at 100 Hz -- measured, not assumed: 999 frames in
 * 10 s against LMU 14150, median gap 9.92 ms. Not the ~60 Hz this once
 * claimed, which is where the 16 ms came from.
 *
 * 16 ms was close to the worst value available. The Windows timer tick is
 * ~15.6 ms, so a 16 ms request cannot be met by the next tick and waits for
 * the second one: measured in the Electron main process, setTimeout(16)
 * delivered a 30.7 ms median -- 37 Hz against a 100 Hz writer, dropping ~60%
 * of frames. 8 ms rounds to a single tick, 15.5 ms, 64 Hz.
 *
 * 64 Hz is the JS ceiling here. setTimeout(4) measured identically, and
 * reaching 100 Hz needs a native capture thread.
 *
 * There is deliberately no gate on delivery. Because the poll is slower than
 * the writer, nearly every poll carries a new frame -- the measured duplicate
 * rate is 0.3% -- so a gate saves almost nothing while sitting in front of
 * every telemetry consumer in the app, where it can silence all of them at
 * once.
 */
const TELEMETRY_POLL_INTERVAL = 8;
// Session snapshots are rebuilt from shared memory on demand; 2 Hz is plenty
// for driver-grid changes and mirrors the iRacing bridge's session poll rate.
const SESSION_POLL_INTERVAL = 500;
// How often to re-check the shared-memory map's existence when LMU is closed.
const RETRY_INTERVAL = 1000;
/**
 * How slow a session rebuild has to be before it is worth a line in the log.
 *
 * perfMetrics is the proper instrument, but it is opt-in -- every mark returns
 * early unless PERF_METRICS=1 -- so on an ordinary run its spans measure
 * nothing. Rebuilding the snapshot and broadcasting it is the one thing in
 * this loop that happens in bursts and can stall the sim, and finding that out
 * should not require relaunching the app with an environment variable set.
 *
 * 20 ms is two and a half telemetry polls: long enough that the frame budget
 * has been missed and short enough to catch it before it is visible.
 */
const SLOW_SESSION_MS = 20;

/**
 * The quietest this warning can be while still being useful.
 *
 * A grid filling in produces a run of slow rebuilds, and twenty lines saying
 * so is no more informative than one. Rate limited rather than deduped on the
 * message, because the number is the point and it differs every time.
 */
const SLOW_SESSION_LOG_INTERVAL_MS = 10_000;

/**
 * How often a frame that could not be processed is reported.
 *
 * The loop skips a frame it cannot process and carries on. A failure that
 * lasts -- a mapping bug on a new build of the sim, say -- would otherwise
 * write a line 125 times a second, so the line is one per interval and
 * carries how many frames went unprocessed since the last one.
 */
const FRAME_FAILURE_LOG_INTERVAL_MS = 10_000;

/**
 * When a whole loop iteration is worth reporting.
 *
 * The loop aims for an 8 ms period, so an iteration that takes longer than
 * this has eaten the next one and is holding the main process. Everything
 * else in this file is measured behind PERF_METRICS, which is off in the
 * builds anybody actually runs -- so the native reads, the per-car array
 * building and the telemetry publish have never been measured in the field at
 * all. The session build and broadcast were, and have never once exceeded
 * their own threshold, which is exactly why the rest needs covering before
 * anyone concludes anything about where a stutter comes from.
 */
const SLOW_ITERATION_MS = 12;

/**
 * How often to look while the data is frozen.
 *
 * Slow enough to cost nothing, quick enough that coming back from the menus
 * feels immediate. TinyPedal uses 500 ms for the same state.
 */
const FROZEN_POLL_INTERVAL = 250;

/**
 * The least time between two lines about the watched car.
 *
 * The line is written when the watched car changes, which is a handful of
 * times a stint as long as a person is moving the camera. Whether LMU moves
 * it by itself at the monitor is not known, and a sim cutting between cars
 * every few seconds for two hours should not fill the log: the changes inside
 * this window are passed over and the state at the end of it is what is
 * written.
 */
const WATCHED_CAR_LOG_INTERVAL_MS = 2_000;

/**
 * How long after the own entry's telemetry block is first read it is
 * described in the log once more. The first line is written as the user
 * leaves the car, which is standing in its pit box with nobody on the
 * pedals; by now it is out on the circuit, and the line says whether the
 * sim fills in what a team-mate is doing with it.
 */
const OWN_ENTRY_BLOCK_SAMPLE_MS = 60_000;

const perfRunConfig = getPerfRunConfig();
const perfTelemetryDeliveryEnabled =
  !perfRunConfig.enabled || perfRunConfig.telemetryDelivery === 'on';

/**
 * Starts the Le Mans Ultimate bridge: reads shared memory and the REST API,
 * maps both into iRacing-shaped telemetry and session data, and publishes
 * them to the overlays. Resolves to the bridge the app drives, as for iRacing.
 */
export async function publishLmuSDKEvents(
  overlayManager: OverlayManager,
  lifecycle?: SessionLifecycle,
  channelBus?: ChannelBus,
  aborted?: BridgeBuildGuard
): Promise<IrSdkSourceBridge> {
  logger.info(
    '[lmuSdkBridge] Loading Le Mans Ultimate shared-memory bridge...'
  );
  const { NativeLmu } = await import('../../lmu/native');
  // Nothing is acquired yet, so a build stopped here has nothing to release.
  if (aborted?.()) throw new SdkBridgeBuildCancelled();
  const sdk = new NativeLmu();
  const mapBuilder = new LmuTrackMapBuilder();
  const mapStorage = new LmuTrackMapStorage(
    path.join(app.getPath('userData'), 'lmu-track-maps.json')
  );

  // Properties LMU serves over its local REST API. The poller runs on its own
  // timers; this loop only ever reads the object it fills, synchronously. See
  // lmu/rest/poller.ts for why that separation is structural rather than a
  // matter of discipline.
  const restData = createLmuRestData();
  // A tape carries its own recorded REST responses, so a replay must read them
  // rather than hit a port the sim is not serving. Everything above the
  // transport is identical either way, which is the point of injecting it:
  // a replay exercises the real poller, not a shortcut around it.
  const isTapeReplay = Boolean(process.env.IRDASHIES_LMU_REPLAY);
  const restTransport = isTapeReplay
    ? createLmuTapeRestTransport(sdk)
    : createLmuRestTransport(lmuRestOrigin());
  const restPoller = createLmuRestPoller({
    data: restData,
    transport: restTransport,
    logger: {
      info: (message) => logger.info(message),
      warn: (message) => logger.warn(message),
    },
  });
  let lastRestRevision = restData.revision;

  // Which penalty each car is serving, from LMU's UI websocket -- the only
  // source that names a kind, and the only one that names it for a car other
  // than the player. Not created for a tape replay: a tape records shared
  // memory and REST, so there is no recorded socket to replay and the badges
  // fall back to the player-only estimate exactly as they did before.
  const liveStandings = isTapeReplay
    ? undefined
    : createLmuLiveStandings({
        connect: createLmuWebSocket,
        logger: {
          info: (message) => logger.info(message),
          warn: (message) => logger.warn(message),
        },
      });
  /**
   * Per-car penalty cells, rebuilt only when the feed or the grid changes.
   *
   * Cells rather than arrays so the frame build assigns a reference: the loop
   * runs every 8 ms and these change a handful of times a session.
   */
  let penaltyChannels: LmuLivePenaltyChannels | undefined;
  let penaltyRoster: readonly { id: number; name: string }[] = [];
  let lastPenaltyRosterSignature: string | null = null;
  let lastPenaltyRevision = -1;

  const perfMetrics = new TelemetryPerfMetrics(undefined, channelBus);
  perfMetrics.startReporting();
  const referenceLapStorage = channelBus
    ? await import('../../storage/referenceLaps')
    : undefined;
  const lapLibrary = channelBus
    ? (await import('../../storage/lapLibrary')).getLapLibrary()
    : null;
  const sectorBests =
    channelBus && !isTapeReplay
      ? (await import('../../storage/sectorBestsStore')).getSectorBestsStore()
      : null;
  const flagTuningStorage = channelBus
    ? await import('../../storage/flagTuning')
    : undefined;
  const trackProfiles = channelBus
    ? (await import('../../trackProfileRecording')).getTrackProfileSource()
    : null;
  // Nor are a tape's metres the player's to add to their own.
  const drivingTotals =
    channelBus && !isTapeReplay
      ? (await import('../../storage/drivingTotals')).getDrivingTotalsStore()
      : null;
  // A tape is somebody's old session: the pit lane it shows is learned for
  // the run and not kept.
  const pitLaneStorage =
    channelBus && !isTapeReplay
      ? await import('../../storage/pitLaneData')
      : undefined;
  const processorHost =
    channelBus && referenceLapStorage
      ? createDefaultProcessorHost({
          bus: channelBus,
          lifecycle,
          metrics: perfMetrics,
          aggregateReplay: false,
          // The LMU mapping puts session seconds into SessionTick.
          frameClock: sessionSecondsFrameClock,
          logError: (message, error) => logger.error(message, error),
          referenceLapPersistence: {
            load: referenceLapStorage.getReferenceLap,
            save: referenceLapStorage.saveReferenceLap,
          },
          // The one stored reference that works here: the class store above
          // is keyed by a series id, and LMU has none.
          playerReferenceLaps: lapLibrary
            ? {
                load: (trackId, carKey, pointsCount) =>
                  lapLibrary.referenceLap('lmu', trackId, carKey, pointsCount),
                revision: () => lapLibrary.referenceRevision(),
              }
            : undefined,
          playerStints: livePlayerStintSource,
          // A tape is somebody's old session: its sectors are not kept.
          sectorBests: sectorBests
            ? { store: sectorBests, simulator: 'lmu' }
            : undefined,
          flagTuning: flagTuningStorage?.getFlagTuning,
          systemLoad: getSystemLoadSampler(),
          trackProfiles: trackProfiles
            ? { source: trackProfiles, simulator: 'lmu' }
            : undefined,
          drivingTotals: drivingTotals
            ? { persistence: drivingTotals, simulator: 'lmu' }
            : undefined,
          pitLaneModel: pitLaneStorage && {
            get: pitLaneStorage.peekPitLaneDataForTrack,
            save: pitLaneStorage.savePitLaneModelForTrack,
            revision: pitLaneStorage.pitLaneDataRevision,
          },
        })
      : undefined;

  /**
   * Stops a build the caller no longer wants, before anything of this bridge
   * reaches a window: releases only what this build acquired.
   */
  const abortBuild = (): never => {
    processorHost?.dispose();
    restPoller.stop();
    liveStandings?.stop();
    perfMetrics.stopReporting();
    sdk.stop();
    throw new SdkBridgeBuildCancelled();
  };
  if (aborted?.()) abortBuild();

  let shouldStop = false;
  let lastRunningState: boolean | undefined = undefined;
  /** Whether this bridge has entered the shared lifecycle and not left it. */
  let isLifecycleEntered = false;
  /** Leaves the shared lifecycle, once. */
  const leaveLifecycle = () => {
    if (!isLifecycleEntered) return;
    isLifecycleEntered = false;
    lifecycle?._onDisconnect();
  };
  let latestSession: Session | null = null;
  let lastSessionSignature: string | null = null;
  /** When a slow rebuild was last reported, for the rate limit. */
  let lastSlowSessionLog = Number.NEGATIVE_INFINITY;
  /** Set by the rebuild, read by the publish below, so both are timed once. */
  let mapSessionMs = 0;
  /**
   * Holds a rebuild back while the grid is filling.
   *
   * LMU admits drivers one per session poll, so a grid loading in was twenty
   * full rebuilds and twenty whole-snapshot broadcasts in ten seconds, which
   * is where the sim hitched. See rosterSettle.ts.
   */
  const rosterGate = createRosterGate();
  /**
   * Which session this is. Observed once per iteration below and read by both
   * mappers, so the frame and the snapshot cannot disagree about it.
   *
   * Stateful because LMU gives no unique id and the only way to tell a server
   * rolling its practice session from the same session continuing is that the
   * clock and the lap count go backwards. See sessionIdentity.ts.
   */
  const sessionIdentity = createLmuSessionIdentity();
  /**
   * Whether the sim has stopped writing shared memory.
   *
   * Two jobs. It slows the loop while there is nothing new to read. And it is
   * the fallback for in-session and in-car while GetGameState has not
   * answered: ending a session leaves the block readable and stale, so without
   * this the last snapshot was taken at face value forever. See dataFreeze.ts
   * and gameState.ts.
   */
  const dataFreeze = createLmuDataFreeze();
  /** The game state last logged, so each change is one line. */
  let lastGameState: LmuGameState | undefined;
  /**
   * Which drivers an online grid has shown, so a burst of teams polls starts
   * only when one arrives. See nationalityWatch.ts.
   */
  const nationalityWatch = createLmuNationalityWatch();
  let activeTrackName = '';
  let trackMap: LmuTrackMap | null = null;
  /** The half-built line has been logged for the track being built. */
  let mapHalfLogged = false;
  let lastBlindSpotDataIssue: string | null | undefined;
  // Lifts the player's lap fraction from LMU's 5 Hz scoring block to the poll
  // rate. Held across frames, and reset only at the two real discontinuities
  // below -- never on the grace-hold path, where re-anchoring mid-lap would
  // drop the estimate back a few centimetres and silently cost a sample.
  const lapDistanceState = createLmuLapDistanceState();
  // Per-car integrators, so opponents get a poll-rate lap position too rather
  // than the 5 Hz scoring steps everything downstream would differentiate.
  const opponentLapDistanceState = createLmuOpponentLapDistanceState();
  // Which cars have been seen running on virtual energy, so one that has run
  // dry reads 0 rather than its fuel. Reset with the session: slots are
  // reused, and a car's class says nothing about the next car to hold its
  // slot.
  const energyState = createLmuEnergyState();
  // The session clock's memory. The clock has three sources under LMU and
  // the best one goes away whenever the player leaves the car; this is what
  // stops it stepping back when that happens, which every processor reads
  // as a restarted session. See sessionClock.ts.
  const sessionClockState = createLmuSessionClockState();
  // When each car's lap began, so a lap the sim would not time -- a track
  // limit takes the time away -- still has one. See lapStartTiming.ts.
  const lapStartState = createLmuLapStartState();
  // The car the user is entered in, whoever is driving it. The sim names the
  // player's vehicle only while the player is in it, so through a team-mate's
  // stint this is what the overlays fall back to. Observed on each session
  // poll, the one read that carries entry names; forgotten when LMU goes
  // away and when the track changes, and kept across a session change, as
  // practice, qualifying and the race of one event are the same entry. See
  // ownEntry.ts.
  const ownEntryState = createLmuOwnEntryState();
  /** The own-entry line last logged, so each change is one line. */
  let lastOwnEntryLine: string | null = null;
  /** The own entry's slot the session was last built with. */
  let lastOwnEntrySlot = -1;
  /** The watched car last logged, for the same reason. */
  let lastWatchedSlot: number | null = null;
  let lastWatchedSource: LmuWatchedSource | null = null;
  let lastWatchedFocus: number | undefined;
  let lastWatchedLog = Number.NEGATIVE_INFINITY;
  /**
   * Whether the last snapshot named a player vehicle. While it does not, and
   * an own entry is known, the read asks for that entry's telemetry block,
   * so the pedals, the revs and the brakes of the team car go on being read
   * with a team-mate driving it. See ownEntryBlock.ts.
   */
  let playerHadVehicle = true;
  /** What the own entry's block was last logged as, so a change is a line. */
  let lastBlockStatus = -1;
  let lastBlockLog = Number.NEGATIVE_INFINITY;
  /** When the block is described once more, or never. */
  let blockSampleDueAt = Number.POSITIVE_INFINITY;

  const telemetryCallbacks = new Set<(value: Telemetry) => void>();
  const sessionCallbacks = new Set<(value: Session) => void>();
  const runningStateCallbacks = new Set<(value: boolean) => void>();
  // One subscriber throwing is not the sim going away: the runtimes that
  // record the session are subscribed here, and the loop below publishes from
  // inside its own iteration, so an exception would otherwise end the loop.
  const notify = createSubscriberNotifier('lmuSdkBridge');

  const publishRunningState = (isSimRunning: boolean) => {
    if (isSimRunning === lastRunningState) return;
    lastRunningState = isSimRunning;
    logger.info('[lmuSdkBridge] Sending running state to window', isSimRunning);
    overlayManager.publishMessage('runningState', isSimRunning);
    runningStateCallbacks.forEach((callback) => notify(callback, isSimRunning));
  };

  // Held so stop() can let go of it. setupBridge rebuilds this bridge on every
  // source change, and auto-detect rebuilds it on every sim takeover, so a
  // listener left registered belongs to a bridge that has stopped -- and it
  // kept answering, handing the dead bridge's running state and session to
  // every overlay opened afterwards. A stale `true` would overwrite the real
  // state. The iRacing bridge already does this.
  const unsubscribeOverlayReady = overlayManager.onOverlayReady((id) => {
    if (lastRunningState !== undefined)
      overlayManager.publishMessageToOverlay(
        id,
        'runningState',
        lastRunningState
      );
    if (latestSession)
      overlayManager.publishMessageToOverlay(id, 'sessionData', latestSession);
  });

  // Try to connect to the shared-memory map immediately so the renderer isn't
  // left on a stale running state while LMU loads.
  sdk.start();
  if (aborted?.()) abortBuild();
  const initialRunningState = sdk.isRunning();
  lastRunningState = initialRunningState;
  overlayManager.publishMessage('runningState', initialRunningState);

  (async () => {
    let lastInspectorTelemetryPublishTime = Number.NEGATIVE_INFINITY;
    let lastSessionPollTime = Number.NEGATIVE_INFINITY;
    let wasRunning = false;
    let unavailableSince: number | null = null;
    let lastSlowIterationLog = Number.NEGATIVE_INFINITY;
    let worstIteration = 0;
    let worstRead = 0;
    let iterations = 0;
    /** Frames skipped since the last failure line, for the rate limit. */
    let failedFrames = 0;
    let lastFrameFailureLog = Number.NEGATIVE_INFINITY;
    /** Chosen inside the iteration; read by its sleep, on both paths. */
    let pollInterval = TELEMETRY_POLL_INTERVAL;

    while (!shouldStop) {
      const pollStartedAt = performance.now();
      const shouldPollSession =
        pollStartedAt - lastSessionPollTime >= SESSION_POLL_INTERVAL;
      perfMetrics.markStart('processTelemetry');
      perfMetrics.markStart(
        shouldPollSession ? 'sdkSessionRead' : 'sdkTelemetryRead'
      );
      const readStartedAt = performance.now();
      // The own entry's block, and only while the sim names no player
      // vehicle: never the car the camera is on. Asked for by what the last
      // snapshot said, and read again on the one frame where this snapshot
      // says otherwise -- the frame the user leaves the car on, and the one
      // they are back in it on -- so that every frame is built from the
      // block that goes with it.
      const ownEntrySlotAtRead = lmuOwnEntrySlot(ownEntryState);
      let blockSlot = lmuBlockSlotToRead(playerHadVehicle, ownEntrySlotAtRead);
      let rawSession = shouldPollSession ? sdk.readSession(blockSlot) : null;
      let raw = rawSession ?? sdk.read(blockSlot);
      if (raw.running) {
        const blockSlotWanted = lmuBlockSlotToRead(
          raw.playerHasVehicle,
          ownEntrySlotAtRead
        );
        if (blockSlotWanted !== blockSlot) {
          blockSlot = blockSlotWanted;
          rawSession = shouldPollSession ? sdk.readSession(blockSlot) : null;
          raw = rawSession ?? sdk.read(blockSlot);
        }
        if (raw.running) playerHadVehicle = raw.playerHasVehicle;
      }
      const readMs = performance.now() - readStartedAt;
      perfMetrics.markEnd(
        shouldPollSession ? 'sdkSessionRead' : 'sdkTelemetryRead'
      );
      if (!raw.running) {
        perfMetrics.markEnd('processTelemetry');
        const unavailableAt = performance.now();
        const firstUnavailableFrame = unavailableSince === null;
        unavailableSince ??= unavailableAt;
        if (
          shouldHoldLmuRunningState(wasRunning, unavailableSince, unavailableAt)
        ) {
          if (firstUnavailableFrame) {
            logger.warn(
              `[lmuSdkBridge] Telemetry unavailable; holding running state for up to ${LMU_DISCONNECT_GRACE_MS} ms`
            );
          }
          await new Promise((resolve) =>
            setTimeout(resolve, TELEMETRY_POLL_INTERVAL)
          );
          if (shouldStop) break;
          continue;
        }
        if (wasRunning) {
          logger.info(
            `[lmuSdkBridge] LMU telemetry unavailable for ${Math.round(unavailableAt - unavailableSince)} ms; confirming disconnect`
          );
          publishRunningState(false);
          latestSession = null;
          overlayManager.clearLatestSessionData?.();
          leaveLifecycle();
          wasRunning = false;
          lastSessionSignature = null;
          resetLmuLapDistanceState(lapDistanceState);
          resetLmuOpponentLapDistanceState(opponentLapDistanceState);
          resetLmuEnergyState(energyState);
          resetLmuSessionClockState(sessionClockState);
          resetLmuLapStartState(lapStartState);
          resetLmuOwnEntryState(ownEntryState);
          // So the next run reports its own entry and watched car afresh.
          lastOwnEntryLine = null;
          lastWatchedSlot = null;
          lastWatchedSource = null;
          lastBlockStatus = -1;
          blockSampleDueAt = Number.POSITIVE_INFINITY;
          rosterGate.reset();
          sessionIdentity.reset();
          dataFreeze.reset();
          nationalityWatch.reset();
          // Cleared with the REST data below, so its going is not news.
          lastGameState = undefined;
          restPoller.setActive(false);
          liveStandings?.setActive(false);
        }
        unavailableSince = null;
        await new Promise((resolve) => setTimeout(resolve, RETRY_INTERVAL));
        if (shouldStop) break;
        sdk.start();
        continue;
      }

      // Everything from here on is the bridge's own work on a frame the sim
      // published: mapping, the track map, the lifecycle, the processors and
      // the windows. None of it may end the loop -- one bad frame, or one bug
      // in a mapping, must cost a frame and nothing else, or the overlays stay
      // dead until the app is restarted. The native reads above stay outside
      // it: a read that throws is the shared memory going away, which the
      // outer catch reports as a disconnect.
      try {
        if (unavailableSince !== null) {
          logger.info(
            `[lmuSdkBridge] Telemetry recovered after ${Math.round(performance.now() - unavailableSince)} ms; running state preserved`
          );
          unavailableSince = null;
        }

        if (raw.trackName !== activeTrackName) {
          activeTrackName = raw.trackName;
          const loadedMap = await loadLmuTrackMap(
            activeTrackName,
            mapStorage,
            tinyPedalTrackMapDirectories()
          );
          // The lookup can take a moment, and the bridge may have been replaced
          // while it ran: nothing of a stopped bridge goes on to write.
          if (shouldStop) break;
          trackMap = loadedMap?.map ?? null;
          if (loadedMap?.source === 'tinyPedal') {
            try {
              await mapStorage.save(activeTrackName, loadedMap.map);
              logger.info(
                `[lmuSdkBridge] Imported track map for ${activeTrackName} from ${loadedMap.filePath}`
              );
            } catch (error) {
              logger.error(
                '[lmuSdkBridge] Failed to save imported track map',
                error
              );
            }
            if (shouldStop) break;
          }
          mapBuilder.reset(activeTrackName);
          mapHalfLogged = false;
          // A new event, so its grid's flags are asked for afresh.
          nationalityWatch.reset();
          // And the entry the user had at the last track is not theirs here.
          resetLmuOwnEntryState(ownEntryState);
          resetLmuLapDistanceState(lapDistanceState);
          resetLmuOpponentLapDistanceState(opponentLapDistanceState);
          resetLmuEnergyState(energyState);
          lastSessionSignature = null;
          logger.info(
            `[lmuSdkBridge] Track ${activeTrackName}; map ${trackMap ? 'loaded' : 'not found; building it from the cars on track'}`
          );
        }

        if (!wasRunning) {
          logger.info(
            `[lmuSdkBridge] LMU is running; version=${raw.gameVersion} session=${raw.session} phase=${raw.gamePhase} vehicles=${raw.numVehicles}/${raw.activeVehicles} player=${raw.playerVehicleIdx} trackLength=${raw.lapDist}`
          );
          wasRunning = true;
          restPoller.setActive(true);
          liveStandings?.setActive(true);
          publishRunningState(true);
          // A running-state listener can stop this bridge as LMU comes up (a
          // hand-over). Its stop() found nothing to leave yet, so entering the
          // lifecycle now would leave a stopped bridge in it for good.
          if (shouldStop) break;
          isLifecycleEntered = true;
          lifecycle?._onEnter({ replay: false });
        }

        const tickTime = performance.now();

        // A REST-sourced session value changing is invisible to
        // lmuSessionSignature, which only sees shared memory. Forcing the
        // signature null is the same lever the track map uses above, and without
        // it a value like timeScale would arrive and never be published.
        if (restData.revision !== lastRestRevision) {
          lastRestRevision = restData.revision;
          lastSessionSignature = null;
        }

        let session: Session | null = null;
        // Before either mapper, and before the session poll below rather than
        // next to the frame build: the session snapshot is mapped first, so
        // observing after it published SubSessionID 0 on the first snapshot of
        // every run and a spurious session change on the next one.
        //
        // Before either mapper, so both describe the same session. A change
        // here is what makes every consumer that compares session ids -- race
        // control, lap history, the reference lap, the replay context -- reset.
        sessionIdentity.observe({
          trackName: raw.trackName,
          session: raw.session,
          serverName: raw.serverName,
          currentET: raw.currentET,
          playerLaps:
            raw.playerHasVehicle && raw.playerVehicleIdx >= 0
              ? raw.vehTotalLaps?.[raw.playerVehicleIdx]
              : undefined,
          playerSlot:
            raw.playerHasVehicle && raw.playerVehicleIdx >= 0
              ? raw.playerVehicleIdx
              : undefined,
          sessionStartEvents: raw.sessionStartEvents,
          sessionEndEvents: raw.sessionEndEvents,
        });
        // Where the player is, as the sim says, polled once a second. When it
        // is known it alone decides in-car and in-session in the frame below;
        // the freeze watch only paces the loop.
        const gameState = restData.gameState;
        if (gameState !== lastGameState) {
          const wasInSession =
            lastGameState !== undefined && lmuInSession(lastGameState);
          const wasInCar =
            lastGameState !== undefined && lmuInCar(lastGameState);
          const isInSession =
            gameState !== undefined && lmuInSession(gameState);
          const isInCar = gameState !== undefined && lmuInCar(gameState);
          lastGameState = gameState;
          logger.info(
            `[lmuSdkBridge] Game state: ${describeLmuGameState(gameState)}`
          );
          // The garage and strategy paths fail in the menus and behind a
          // loading screen, and three failures a second apart is all a REST
          // task gets. The session change below hands the retries back, but it
          // can come while the session is still loading and be spent on the
          // same screen. So whatever gave up on the way in is asked once more
          // when the sim says the player is in a session -- from the menus, or
          // from a spell of GetGameState itself not answering -- and again as
          // the player gets into the car: nothing says how soon after the
          // first of those the garage's own paths come up, and by the second
          // they have.
          if ((isInSession && !wasInSession) || (isInCar && !wasInCar)) {
            restPoller.retryGivenUp();
          }
        }
        const frozen = dataFreeze.observe(
          { scoringUpdates: raw.scoringUpdates, currentET: raw.currentET },
          tickTime
        );
        if (dataFreeze.justChanged()) {
          logger.info(
            frozen
              ? '[lmuSdkBridge] Shared memory stopped updating' +
                  (gameState === undefined
                    ? '; treating the player as out of the car'
                    : '')
              : '[lmuSdkBridge] Shared memory updating again'
          );
        }

        const sessionChange = sessionIdentity.lastChange();
        // The frame takes the new id at once; the snapshot has to as well, or
        // its SubSessionID keeps naming the session before. Its signature sees
        // neither the epoch nor the server in the stamp, so an online practice
        // that ends with the clock and grid standing still would never be
        // rebuilt.
        if (sessionChange) {
          lastSessionSignature = null;
          // A new session can put a different car in the same slot.
          resetLmuEnergyState(energyState);
          // And its clock starts from wherever it starts: nothing is held
          // over from the session before, nor any lap begun in it.
          resetLmuSessionClockState(sessionClockState);
          resetLmuLapStartState(lapStartState);
          // And what REST last said is the old session's too: the refuel
          // target, the pit estimate, the damage and the capacities describe
          // the car that was in it. Forgotten and asked for afresh, the tasks
          // that had given up included -- LMU stays open for hours across
          // sessions, and nothing else would ever ask those again. A track
          // change is always a session change, so it needs no call of its own.
          restPoller.beginSession();
        }
        if (sessionChange && sessionChange !== 'stamp') {
          // 'event' is the sim's own StartSession/EndSession callback. The other
          // two are inferences from the clock or the lap count, and worth
          // telling apart in the log when one of them fires instead.
          // A stamp change is already obvious from the track or session-type
          // lines around it. These two are not: nothing else in the log would
          // say why every consumer just reset.
          logger.info(
            sessionChange === 'event'
              ? `[lmuSdkBridge] Session boundary reported by the sim; ` +
                  `id=${sessionIdentity.current()}`
              : `[lmuSdkBridge] New session detected from the ${sessionChange} ` +
                  `going backwards; id=${sessionIdentity.current()}`
          );
        }

        if (rawSession) {
          lastSessionPollTime = tickTime;
          // Before the frame below is built, which falls back to this slot.
          // Not held back with the roster: a grid still filling in simply has
          // no such entry yet, and says so.
          const ownEntry = observeLmuOwnEntry(ownEntryState, rawSession);
          const ownEntryLine = describeLmuOwnEntry(
            ownEntry,
            rawSession,
            ownEntryState.rememberedName
          );
          // One line per change: the slot, the entry name, how it was found,
          // and what scoring says of the car and its driver. Through a driver
          // change these are the facts nothing else records.
          if (ownEntryLine !== lastOwnEntryLine) {
            lastOwnEntryLine = ownEntryLine;
            logger.info(`[lmuSdkBridge] ${ownEntryLine}`);
          }
          // The session names the own entry as DriverInfo.DriverCarIdx, and its
          // signature sees only what shared memory holds: an entry found again
          // in another slot, or first resolved, would not rebuild it.
          if (ownEntry.slot !== lastOwnEntrySlot) {
            lastOwnEntrySlot = ownEntry.slot;
            lastSessionSignature = null;
          }
          // Flags for an online grid: a burst of teams polls a second after a
          // driver arrives, until every driver on it has one or the burst runs
          // out. Offline, the watch never calls for one.
          if (nationalityWatch.observe(rawSession)) {
            restPoller.burst(LMU_TEAMS_TASK_ID, {
              delayMs: NATIONALITY_JOIN_DELAY_MS,
              isComplete: () =>
                nationalityWatch.complete(restData.session.nationalities),
            });
          }
          const signature = lmuSessionSignature(rawSession);
          // Only the roster is gated. Anything else that moves -- a position, a
          // lap time, the weather -- rebuilds at once as it always did, because
          // those arrive steadily rather than in bursts.
          const rosterSignature = lmuRosterSignature(rawSession);
          // The grid the penalty feed is keyed to. Driver name is the only field
          // the websocket and shared memory share, so the join needs the names,
          // and only the session snapshot carries them -- which is why this sits
          // here rather than beside the frame build below.
          if (rosterSignature !== lastPenaltyRosterSignature) {
            lastPenaltyRosterSignature = rosterSignature;
            penaltyRoster = rawSession.drivers.map((driver) => ({
              id: driver.id,
              name: driver.name,
            }));
            // Forces the rebuild below even if the feed has sent nothing since:
            // a driver who joined needs their code looked up once.
            lastPenaltyRevision = -1;
          }
          const waitingForRoster = rosterGate.shouldWait(
            rosterSignature,
            tickTime
          );
          if (signature !== lastSessionSignature && !waitingForRoster) {
            lastSessionSignature = signature;
            // Its own span: a rebuild is the expensive half of a driver
            // joining, and processTelemetry brackets the whole iteration, so
            // without this the cost is mixed in with everything else the loop
            // does and cannot be shown to have changed.
            perfMetrics.markStart('mapSession');
            const mapStartedAt = performance.now();
            session = mapLmuSession(
              rawSession,
              trackMap,
              restData.session,
              // No rating source: this build has no driver-rating service, so
              // LmuRating carries only the country the sim itself reports.
              undefined,
              sessionIdentity,
              // The same slot the frame below is given, so the two name one
              // car as the user's through a team-mate's stint.
              ownEntry.slot
            );
            mapSessionMs = performance.now() - mapStartedAt;
            perfMetrics.markEnd('mapSession');
          }
        }

        const blindSpotDataIssue = !lmuRelativePositionsAvailable(raw)
          ? 'vehicle world positions or player orientation are unavailable'
          : raw.lapDist <= 0
            ? `track length is invalid (${raw.lapDist} m)`
            : null;
        if (blindSpotDataIssue !== lastBlindSpotDataIssue) {
          lastBlindSpotDataIssue = blindSpotDataIssue;
          if (blindSpotDataIssue) {
            logger.warn(
              `[lmuSdkBridge] Blind spot monitor unavailable: ${blindSpotDataIssue}`
            );
          } else {
            logger.info('[lmuSdkBridge] Blind spot monitor data available');
          }
        }

        // Cheap on every iteration and real work only when something changed:
        // `state()` ages the feed and reports a revision, and a grid of 60 name
        // lookups runs on the handful of iterations where that revision moved.
        const livePenalties = liveStandings?.state();
        if (livePenalties && livePenalties.revision !== lastPenaltyRevision) {
          lastPenaltyRevision = livePenalties.revision;
          penaltyChannels = lmuLivePenaltyChannels(
            penaltyRoster,
            livePenalties.entries
          );
        }

        // The car the overlays are about, by the rule the frame below applies,
        // for the log: which slot, whether it came from LMU's focus endpoint
        // or a fallback, and what that endpoint itself said. Primitives
        // compared on every frame; a line only when one of them has moved.
        const ownEntrySlot = lmuOwnEntrySlot(ownEntryState);
        const restFocus = restData.cells.focusCarIdx?.value[0];
        const playerSlot =
          raw.playerHasVehicle && raw.playerVehicleIdx >= 0
            ? raw.playerVehicleIdx
            : -1;
        const watchedSlot = lmuWatchedSlot(restFocus, playerSlot, ownEntrySlot);
        const watchedSource = lmuWatchedSource(
          restFocus,
          playerSlot,
          ownEntrySlot
        );
        if (
          (watchedSlot !== lastWatchedSlot ||
            watchedSource !== lastWatchedSource ||
            restFocus !== lastWatchedFocus) &&
          tickTime - lastWatchedLog >= WATCHED_CAR_LOG_INTERVAL_MS
        ) {
          lastWatchedSlot = watchedSlot;
          lastWatchedSource = watchedSource;
          lastWatchedFocus = restFocus;
          lastWatchedLog = tickTime;
          logger.info(
            `[lmuSdkBridge] ${describeLmuWatchedCar(watchedSlot, watchedSource, restFocus)}`
          );
        }

        // What the own entry's telemetry block holds while somebody else
        // drives the car, for the log: whether the sim sent one, and what is
        // in it. A line when that changes, and one more a minute on, with the
        // car out on the circuit. What a team-mate's car carries online is
        // not known, and these lines are what will say.
        const blockStatus = lmuOwnEntryBlockStatus(raw, blockSlot);
        if (
          blockStatus !== lastBlockStatus &&
          tickTime - lastBlockLog >= WATCHED_CAR_LOG_INTERVAL_MS
        ) {
          lastBlockStatus = blockStatus;
          lastBlockLog = tickTime;
          blockSampleDueAt =
            blockSlot === undefined
              ? Number.POSITIVE_INFINITY
              : tickTime + OWN_ENTRY_BLOCK_SAMPLE_MS;
          if (blockSlot !== undefined) {
            logger.info(
              `[lmuSdkBridge] ${describeLmuOwnEntryBlock(raw, blockSlot)}`
            );
          }
        } else if (blockSlot !== undefined && tickTime >= blockSampleDueAt) {
          blockSampleDueAt = Number.POSITIVE_INFINITY;
          logger.info(
            `[lmuSdkBridge] ${describeLmuOwnEntryBlock(raw, blockSlot)}`
          );
        }

        perfMetrics.markStart('lifecycleTelemetry');
        const telemetry = mapLmuTelemetry(
          raw,
          lapDistanceState,
          opponentLapDistanceState,
          // The REST cells, which were never passed: the parameter has existed
          // since the poller was written and the only call site supplied three
          // arguments, so LmuPitStopTime, LmuRepairTime, LmuRefuelTarget and the
          // damage channels have been undefined in every build. Wiring it here
          // activates those too -- which is what they were built for.
          restData.cells,
          sessionIdentity,
          frozen,
          penaltyChannels,
          gameState,
          energyState,
          sessionClockState,
          lapStartState,
          ownEntrySlot
        );
        lifecycle?._onTelemetry(telemetry);
        perfMetrics.markEnd('lifecycleTelemetry');

        // Runs below the frame build because it consumes it: every car's lap
        // fraction is reconstructed at the poll rate, where raw scoring only
        // steps at 5 Hz, and the map is sampled by exactly that fraction --
        // the same one the widgets place cars by, so a car is drawn where the
        // road under it was sampled. Kept out of the span above so a map save
        // cannot inflate that metric.
        //
        // A map first built on this frame is therefore published on the next
        // poll carrying a session snapshot -- up to SESSION_POLL_INTERVAL later
        // -- rather than in this one. A map appears once per track, so the
        // delay is invisible; the existing signature reset is what forces it.
        if (!trackMap) {
          const builtMap = mapBuilder.update(
            raw,
            telemetry.CarIdxLapDistPct?.value ?? [],
            (reason) =>
              logger.info(
                `[lmuSdkBridge] Track map for ${activeTrackName} rejected (${reason}); building again`
              )
          );
          if (!mapHalfLogged && mapBuilder.progress() >= 0.5) {
            mapHalfLogged = true;
            logger.info(
              `[lmuSdkBridge] Track map for ${activeTrackName} half built`
            );
          }
          if (builtMap) {
            try {
              await mapStorage.save(activeTrackName, builtMap);
              trackMap = builtMap;
              lastSessionSignature = null;
              logger.info(
                `[lmuSdkBridge] Built track map for ${activeTrackName}`
              );
            } catch (error) {
              logger.error('[lmuSdkBridge] Failed to save track map', error);
              // The builder stops once it has produced a map; let it build
              // again for the next save.
              mapBuilder.reset(activeTrackName);
              mapHalfLogged = false;
            }
            if (shouldStop) break;
          }
        }
        processorHost?.onFrame(telemetry);

        if (
          perfTelemetryDeliveryEnabled &&
          overlayManager.hasTelemetryInspectorSubscribers() &&
          tickTime - lastInspectorTelemetryPublishTime >=
            1000 / TELEMETRY_INSPECTOR_RATE_HZ
        ) {
          lastInspectorTelemetryPublishTime = tickTime;
          overlayManager.publishMessage(
            'telemetryInspector:telemetry',
            telemetry
          );
        }
        telemetryCallbacks.forEach((callback) => notify(callback, telemetry));
        perfMetrics.tick(telemetry);

        if (session) {
          latestSession = session;
          // The other half: a whole-snapshot structured clone to every visible
          // overlay window, plus whatever the lifecycle and the processors do
          // with it. Measured apart from the build because the two are fixed by
          // different things.
          perfMetrics.markStart('publishSession');
          const publishStartedAt = performance.now();
          lifecycle?._onSession(session);
          processorHost?.onSession(session);
          overlayManager.publishMessage('sessionData', session);
          const publishMs = performance.now() - publishStartedAt;
          perfMetrics.markEnd('publishSession');

          // Reported without PERF_METRICS, because by the time someone wants
          // this number the sim has already stuttered and they are reading the
          // log they have rather than relaunching to collect a better one.
          const total = mapSessionMs + publishMs;
          if (
            total >= SLOW_SESSION_MS &&
            tickTime - lastSlowSessionLog >= SLOW_SESSION_LOG_INTERVAL_MS
          ) {
            lastSlowSessionLog = tickTime;
            logger.warn(
              `[lmuSdkBridge] Slow session update: ${total.toFixed(1)}ms ` +
                `(build ${mapSessionMs.toFixed(1)}ms, publish ${publishMs.toFixed(1)}ms) ` +
                `for ${session.DriverInfo?.Drivers?.length ?? 0} drivers`
            );
          }
          sessionCallbacks.forEach((callback) => notify(callback, session));
        }

        perfMetrics.markEnd('processTelemetry');

        // The whole iteration, including the shared-memory copy, the per-car
        // array building and the publish to every window -- the parts no
        // always-on measurement covered. Worst of the window rather than the
        // latest, since one overrun in a hundred is what a stutter is.
        const iterationMs = performance.now() - pollStartedAt;
        iterations += 1;
        if (iterationMs > worstIteration) worstIteration = iterationMs;
        if (readMs > worstRead) worstRead = readMs;
        if (
          worstIteration >= SLOW_ITERATION_MS &&
          pollStartedAt - lastSlowIterationLog >= SLOW_SESSION_LOG_INTERVAL_MS
        ) {
          lastSlowIterationLog = pollStartedAt;
          logger.warn(
            `[lmuSdkBridge] Slow loop: worst ${worstIteration.toFixed(1)}ms ` +
              `(read ${worstRead.toFixed(1)}ms) over ${iterations} iterations ` +
              `for ${raw.numVehicles ?? 0} vehicles`
          );
          worstIteration = 0;
          worstRead = 0;
          iterations = 0;
        }

        // Frozen data cannot change, so there is nothing to read at the poll
        // rate: a 325 KB copy and every processor, 125 times a second, over a
        // snapshot the sim has stopped writing. Backing off is what TinyPedal
        // does too, and it is the only part of this that the sim notices.
        pollInterval = frozen ? FROZEN_POLL_INTERVAL : TELEMETRY_POLL_INTERVAL;
      } catch (error) {
        // The frame is dropped and the loop carries on: the running state,
        // the session identity and everything the processors hold are kept.
        // The span opened at the top of the iteration would otherwise stay
        // open, and the session signature may already name a snapshot that
        // was never published -- forgetting it has the next session poll
        // rebuild and publish that snapshot.
        perfMetrics.markEnd('processTelemetry');
        lastSessionSignature = null;
        failedFrames += 1;
        const now = performance.now();
        if (now - lastFrameFailureLog >= FRAME_FAILURE_LOG_INTERVAL_MS) {
          logger.error(
            `[lmuSdkBridge] Frame processing failed (${failedFrames} since the last report); skipping the frame`,
            error
          );
          failedFrames = 0;
          lastFrameFailureLog = now;
        }
      }

      const remainingDelay = Math.max(
        0,
        pollInterval - (performance.now() - pollStartedAt)
      );
      await new Promise((resolve) => setTimeout(resolve, remainingDelay));
    }
  })().catch((error) => {
    logger.error('[lmuSdkBridge] Telemetry loop failed', error);
    // This loop is the only thing in this bridge that ever reports LMU going
    // away -- unlike the iRacing bridge, there is no running-state poll
    // outside it. Staying quiet here would leave the overlays, and the
    // auto-detector deciding whether to look for another simulator, believing
    // a dead source is still feeding them.
    if (lastRunningState) {
      latestSession = null;
      overlayManager.clearLatestSessionData?.();
      leaveLifecycle();
    }
    restPoller.setActive(false);
    liveStandings?.stop();
    publishRunningState(false);
  });

  return {
    onTelemetry: (callback: (value: Telemetry) => void) => {
      telemetryCallbacks.add(callback);
      return () => {
        telemetryCallbacks.delete(callback);
      };
    },
    onSessionData: (callback: (value: Session) => void) => {
      sessionCallbacks.add(callback);
      if (latestSession) notify(callback, latestSession);
      return () => {
        sessionCallbacks.delete(callback);
      };
    },
    onRunningState: (callback: (value: boolean) => void) => {
      runningStateCallbacks.add(callback);
      if (lastRunningState !== undefined) notify(callback, lastRunningState);
      return () => {
        runningStateCallbacks.delete(callback);
      };
    },
    stop: () => {
      shouldStop = true;
      // Resets the shared lifecycle synchronously, as the iRacing bridge does,
      // before another source can enter it. Left as it was, LMU's driving and
      // watching states outlived it into the next bridge, and analytics
      // counted the next sim as shown on track before its first frame said so.
      leaveLifecycle();
      unsubscribeOverlayReady?.();
      restPoller.stop();
      // The penalty feed reconnects for as long as it is active, so a bridge
      // rebuilt while LMU runs would otherwise leave a socket chasing a
      // server nobody reads from any more.
      liveStandings?.stop();
      // Dropped too, so nothing can replay this bridge's last session after it
      // has gone.
      latestSession = null;
      overlayManager.clearLatestSessionData?.();
      sdk.stop();
      telemetryCallbacks.clear();
      sessionCallbacks.clear();
      runningStateCallbacks.clear();
      processorHost?.dispose();
      perfMetrics.stopReporting();
    },
    // LMU has no broadcast/replay API; camera/replay controls are no-ops.
    changeCameraNumber: () => undefined,
    changeReplayPosition: () => undefined,
    triggerReplaySessionSearch: () => undefined,
  };
}
