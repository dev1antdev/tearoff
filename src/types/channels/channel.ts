import type { FuelLapData } from '../fuelCalculatorBridge';
import type { Incident } from '../raceControl';
import type { ReferenceLap } from '../referenceLaps';
import type { Sector } from '../session';
import type {
  StreamChatEmotesSnapshot,
  StreamChatMessagesSnapshot,
} from '../streamChat';
import type { ReplayContextSnapshot } from './replayContext';
import type { FlagStateSnapshot } from './flagState';
import type { HybridSnapshot } from './hybrid';
import type { SystemPerformanceSnapshot } from './systemPerformance';
import type { GForceSnapshot } from './gForce';
import type { BrakingSnapshot } from './braking';
import type { DamageSnapshot } from './damage';
import type { WheelDynamicsSnapshot } from './wheelDynamics';
import type { WeatherForecastSnapshot } from './weatherForecast';
import type { RaceLogSnapshot } from './raceLog';
import type { RacePlanProgressSnapshot } from './racePlanProgress';
import type { PitStopsSnapshot } from './pitStops';
import type { PlayerLedgerSnapshot, PlayerStintSnapshot } from './playerLedger';
import type { WearSnapshot } from './wear';
import type { ClassTyresSnapshot } from './classTyres';
import type { CarPitSnapshot } from './carPit';
import type { PitStopSnapshot } from './pitStop';
import type { TrackProfileSnapshot } from './trackProfile';
import type { CruiseSnapshot } from './cruise';
import type { PitLaneCalibration } from '../pitLane';
import type { TrafficSnapshot } from './traffic';
import type { FinishProjectionSnapshot } from './finishProjection';
import type { RaceForecastSnapshot } from './raceForecast';
import type { RaceHistorySummarySnapshot } from './raceHistory';
import type { CarSectorsSnapshot } from './carSectors';

export type SessionLifecycleEvent =
  | { type: 'enter'; replay: boolean }
  | { type: 'sessionNumChange' }
  | { type: 'disconnect' };

export interface ChannelPayloads {
  'pit-lane.reset': PitLaneCalibration;
  'blind-spot.snapshot': BlindSpotSnapshot;
  'car-speeds.snapshot': CarSpeedsSnapshot;
  'car-systems.snapshot': CarSystemsSnapshot;
  'driver-controls.snapshot': DriverControlsSnapshot;
  'flag-state.snapshot': FlagStateSnapshot;
  'fuel.projection': FuelProjectionSnapshot;
  'hybrid.snapshot': HybridSnapshot;
  'lap-times.snapshot': LapTimesSnapshot;
  'lap-log.snapshot': LapLogSnapshot;
  'lap-history.snapshot': LapHistorySnapshot;
  'reference-laps.snapshot': ReferenceLapsSnapshot;
  'radar.snapshot': RadarSnapshot;
  'radio.snapshot': RadioSnapshot;
  'relative-gaps.snapshot': RelativeGapsSnapshot;
  'sector-timing.snapshot': SectorTimingSnapshot;
  'session-timing.snapshot': SessionTimingSnapshot;
  'session-bar.snapshot': SessionBarSnapshot;
  'standings.snapshot': StandingsSnapshot;
  'track-state.snapshot': TrackStateSnapshot;
  'tyre-state.snapshot': TyreStateSnapshot;
  'wheel-dynamics.snapshot': WheelDynamicsSnapshot;
  'damage.snapshot': DamageSnapshot;
  'system-performance.snapshot': SystemPerformanceSnapshot;
  'g-force.snapshot': GForceSnapshot;
  'braking.snapshot': BrakingSnapshot;
  'weather-forecast.snapshot': WeatherForecastSnapshot;
  'minimap.snapshot': MinimapSnapshot;
  'lap-delta.snapshot': LapDeltaSnapshot;
  'lap-trace.sample': LapTraceSampleSnapshot;
  'session.lifecycle': SessionLifecycleEvent;
  'raceControl.incidents': Incident;
  /**
   * Fires when the SubSessionID the incident store is keyed on changes; '' when
   * disconnected. The Gantry reloads its persisted incidents on each change.
   */
  'raceControl.sessionId': string;
  'replay.context': ReplayContextSnapshot;
  'streamchat.messages': StreamChatMessagesSnapshot;
  'streamchat.emotes': StreamChatEmotesSnapshot;
  'race-plan.progress': RacePlanProgressSnapshot;
  'pit-stops.snapshot': PitStopsSnapshot;
  'player-ledger.snapshot': PlayerLedgerSnapshot;
  'player-stint.snapshot': PlayerStintSnapshot;
  'wear.snapshot': WearSnapshot;
  'class-tyres.snapshot': ClassTyresSnapshot;
  'car-pit.snapshot': CarPitSnapshot;
  'car-sectors.snapshot': CarSectorsSnapshot;
  'pit-stop.snapshot': PitStopSnapshot;
  'track-profile.snapshot': TrackProfileSnapshot;
  'cruise.snapshot': CruiseSnapshot;
  'traffic.snapshot': TrafficSnapshot;
  'finish-projection.snapshot': FinishProjectionSnapshot;
  'race-forecast.snapshot': RaceForecastSnapshot;
  'race-history.summary': RaceHistorySummarySnapshot;
  'race-log.snapshot': RaceLogSnapshot;
}

export interface TrackStateSnapshot {
  focusCarIdx: number | null;
  carIdxLapDistPct: readonly number[];
  carIdxOnPitRoad: readonly boolean[];
  carIdxTrackSurface: readonly number[];
  carIdxClassPosition: readonly number[];
  carLeftRight: number;
  isOnTrack: boolean;
  /**
   * True when the frame is the last one the sim wrote rather than a current
   * reading. Nothing about where the player is can be trusted while it is set.
   */
  dataStale: boolean;
  /**
   * True while LMU says it is running and in no session, or in no game at
   * all. Session visibility treats it as Offline Testing. Always false under
   * iRacing.
   */
  notInSession: boolean;
  /**
   * True while LMU says the player is out of the car: at the monitor, or in no
   * session or game. The driving gate reads false while it is set, whatever
   * the pit flags say. Always false under iRacing.
   */
  outOfCar: boolean;
  /**
   * True while the user is watching a car that is out of its garage rather
   * than driving one: a team-mate's stint, or the car the camera is on.
   * `focusCarIdx` is that car. Never true together with `isOnTrack`. Always
   * false under iRacing for now.
   */
  watching: boolean;
  /**
   * True while the car being watched is the user's own entry: a team-mate's
   * stint with the camera left on the team car. The figures that describe
   * one car -- the lap, the lap times, the speed -- are the own entry's
   * whatever the camera is on, so they are what is on screen only while this
   * is set. Never true without `watching`. Always false under iRacing for
   * now.
   */
  watchingOwnCar: boolean;
  /**
   * True while the car being watched is the user's own entry and the sim is
   * writing its pedals, gear, revs and brake temperatures: what a widget
   * made of those needs before it shows during a team-mate's stint. Never
   * true without `watchingOwnCar`. Left out while it does not hold, so the
   * snapshot at the wheel is the one it always was.
   */
  watchingOwnCarTelemetry?: boolean;
  playerCarInPitStall: boolean;
  playerTrackSurface: number;
  onPitRoad: boolean;
  isInGarage: boolean;
  isGarageVisible: boolean;
  isReplayPlaying: boolean;
  sessionTime: number;
  sessionState: number;
  sessionFlags: number;
  speed: number;
  displayUnits: number;
  pitSpeedLimiterToggle: boolean;
  pitstopActive: boolean;
  engineWarnings: number;
  lapDistPct: number;
  sessionNum: number | null;
  /**
   * Official time of the last completed lap (LapLastLapTime), full precision.
   * Optional so existing snapshot literals compile unchanged. Note this updates
   * a few ticks *after* the start/finish line is crossed, not on the crossing.
   */
  lastLapTime?: number;
  /** Completed lap count (LapCompleted) — pairs with lastLapTime. */
  lapCompleted?: number;
  /**
   * What the next pit stop is set to put in, from Le Mans Ultimate's pit menu.
   *
   * Two units share the field: litres of fuel, or, when
   * `refuelTargetIsVirtualEnergy` is true, the virtual energy level the stop
   * fills to, in percent. A recorded LMGT3 sitting at 45 % with an untouched
   * menu reads 45, so it is a level and not an amount to add. Undefined when
   * the sim does not say, which under iRacing is always.
   */
  refuelTarget?: number;
  refuelTargetIsVirtualEnergy?: boolean;
  version: number;
}

/**
 * One telemetry frame's worth of what the LapTrace recorder needs, every field
 * read from the SAME frame so pedals, speed, position and time are exactly
 * co-sampled — the same semantics as one row of an .ibt file. Published at
 * 60 Hz (input-style, R5.3) so the live trace has the density of the sim.
 *
 * `version` bumps only when a field other than `sessionTime` changes: a parked
 * car with the clock running publishes nothing, and a moving car publishes
 * every frame because `lapDistPct` moves.
 */
export interface LapTraceSampleSnapshot {
  /** SessionTime; -1 until the first frame. */
  sessionTime: number;
  /** LapDistPct; -1 until the first frame and after a lifecycle reset. */
  lapDistPct: number;
  /**
   * 0..1, direct pedal position (ThrottleRaw/BrakeRaw) — iRacing's own input
   * processing (auto-clutch, anti-stall) is deliberately bypassed: a lap trace
   * exists to show what the driver actually did with the pedals.
   */
  throttle: number;
  /** 0..1, direct pedal position — see `throttle`. */
  brake: number;
  /** metres per second */
  speed: number;
  /** raw iRacing gear */
  gear: number;
  brakeAbsActive: boolean;
  onPitRoad: boolean;
  isOnTrack: boolean;
  sessionNum: number | null;
  /** LapLastLapTime — lags the start/finish crossing by a few ticks. */
  lastLapTime: number;
  /** LapCompleted — pairs with lastLapTime. */
  lapCompleted: number;
  /**
   * PlayerCarMyIncidentCount — cumulative for the session, never per-lap.
   * Compared against the count at the start of a lap to detect whether that
   * lap picked up a new incident (off track, contact, etc.), so an invalid
   * lap never gets promoted to "my best lap".
   */
  incidentCount: number;
  /**
   * The sim's own "this lap is void" flag, from LMU's mLapInvalidated.
   *
   * Always false under iRacing, which has no equivalent channel and reports
   * the same thing through `incidentCount` instead. LMU is the other way
   * round — it publishes no incident count at all — so between the two every
   * supported sim has one working signal.
   */
  simLapInvalidated: boolean;
  version: number;
}

export interface BlindSpotSnapshot {
  carLeftRight: number;
  /**
   * Only populated when the running sim reports no true relative position, so
   * the consumer has to reconstruct one by subtracting lap fractions. Left
   * empty when the offsets below are supplied, which also keeps a 100-plus
   * element array off the channel on every tick.
   */
  carIdxLapDistPct: readonly number[];
  isOnTrack: boolean;
  /**
   * Fore(+)/aft(-) metres of the nearest car on each side.
   *
   * null means the sim does not report it -- iRacing publishes no per-car
   * world position -- and the lap-fraction fallback applies. A sim that does
   * report it gives a signal in metres at the telemetry rate, rather than one
   * quantised by a slower scoring block.
   */
  leftLongitudinalM: number | null;
  rightLongitudinalM: number | null;
  version: number;
}

/** One rival close enough to the focus car to appear on the radar. */
export interface RadarCar {
  carIdx: number;
  /** Metres along the track from the focus car; positive is ahead. */
  dist: number;
  /**
   * Where the car is relative to the focus car, measured from world
   * positions where the sim publishes them (LMU, cars within ~20 m of the
   * player's own car): metres ahead (+) and to the LEFT (+), in the focus
   * car's heading frame. Null where only the track distance and the lane
   * estimate exist.
   */
  measured: { ahead: number; left: number } | null;
  /** Rate of change of `dist` in m/s; positive means pulling away ahead. */
  relativeSpeed: number;
  /**
   * Lateral lane relative to the focus car, in lanes; 0 is our lane,
   * negative is left. iRacing publishes no lateral position, so this is an
   * estimate (see `laneSource`) and moves smoothly between whole lanes.
   */
  lane: number;
  /**
   * Where `lane` came from: the standing-start grid or the pace line (both
   * known from the sim), the spotter calling this car alongside, a side
   * remembered after the overlap ended, a guess that two rivals level with
   * each other must be side by side, the sim's own world positions
   * (`'world'`, placement in `measured`), or nothing (drawn in our lane).
   */
  laneSource:
    'none' | 'grid' | 'pace' | 'spotter' | 'memory' | 'pair' | 'world';
  onPitRoad: boolean;
  offTrack: boolean;
}

/**
 * What makes a car ahead a hazard: a sudden stop or a stopped car, a car far
 * slower than the field runs at that spot, a car off the track, or one
 * coming back on.
 */
export type RadarHazardKind = 'crash' | 'slow' | 'off' | 'rejoin';

/** A car ahead in trouble, possibly far beyond the radar's range. */
export interface RadarHazard {
  carIdx: number;
  /** Metres along the track from the focus car; positive is ahead. */
  dist: number;
  kind: RadarHazardKind;
  /** The hazard car's own speed along the track, m/s. */
  speed: number;
}

export interface RadarSnapshot {
  focusCarIdx: number | null;
  /** Full-precision lap progress of the focus car, 0..1. */
  playerPct: number;
  /** Focus car speed along the track in m/s. */
  playerSpeed: number;
  /** Metres, from the session's WeekendInfo. 0 until a session arrives. */
  trackLength: number;
  focusOnPitRoad: boolean;
  /** The focus car is parked in its pit box. */
  focusInPitBox: boolean;
  isOnTrack: boolean;
  /**
   * The field is in a known formation: sitting on a standing-start grid, or
   * lined up behind the pace car. Lanes then come from the sim, not guesses.
   */
  formation: 'grid' | 'pace' | null;
  /**
   * While pacing, the car to line up behind (the pace car from the front
   * row). `dist` is in metres and not limited to the radar's range.
   */
  follow: { carIdx: number; dist: number; isPaceCar: boolean } | null;
  /**
   * Brake pedal 0..1 while we drive the focus car ourselves; null when the
   * camera is on someone else, whose pedals the sim does not report.
   */
  focusBrake: number | null;
  /** A yellow or caution is out, so position fights are off. */
  caution: boolean;
  /**
   * Set for a few seconds after the player flipped the pole side, naming the
   * side now in use, so the radar can confirm the key press.
   */
  poleSideNotice: 'left' | 'right' | null;
  /**
   * Where the middle of the road lies from the focus car, in lanes, positive
   * to the right: in a two-wide formation we sit in one column, so the road
   * is half a lane over. 0 outside formations.
   */
  roadLane: number;
  /** Only cars within the processor's range, nearest first. */
  cars: readonly RadarCar[];
  /**
   * Cars in trouble ahead, nearest first, out to `RADAR_HAZARD_MAX_M`. Empty
   * under a full-course caution and in formation, when everyone is slow.
   */
  hazards: readonly RadarHazard[];
  version: number;
}

/**
 * One driver-adjustable system, as the car actually reports it.
 *
 * `value` is the raw number from the SDK. Scales differ per car and are not
 * normalised: most run 0..n where 0 is off, but some are signed — the BMW M
 * Hybrid V8 reports ABS between -5 and -3 in recorded sessions — so a value of
 * 0 only means "off" on a scale that has no negative side. `isOff` carries
 * that judgement so consumers do not each re-derive it.
 */
export interface CarSystemAdjustment {
  /** Telemetry variable name, e.g. 'dcABS'. Stable identity for the row. */
  key: string;
  /**
   * The catalogue name, e.g. 'ABS'. Not necessarily what is on screen: a car
   * that wires this channel to a different control renames it at render, via
   * `resolveCarSystemDefinition`. Resolving it here instead would mean giving
   * the processor a car identity it does not otherwise need.
   */
  label: string;
  value: number;
  /**
   * True only when the value is 0 on a scale where 0 means off: one that is
   * unsigned, and whose catalogue entry does not say 0 is a position.
   */
  isOff: boolean;
  /** Decimal places this value is meaningful to. Brake bias needs one. */
  precision: number;
  /** Appended on display, e.g. '%' for brake bias. */
  unit?: string;
  /** Top of the dial's scale where the sim states it (LMU). */
  max?: number;
  /**
   * The system is intervening right now. ABS under both sims, traction
   * control under LMU; absent on every other row.
   */
  active?: boolean;
  /**
   * Brake bias only: the value minus the baseline taken at rest in the pits,
   * in the value's own unit.
   */
  baselineDelta?: number;
}

/** A dial the driver moved from inside the car. */
export interface CarSystemChange {
  key: string;
  from: number;
  to: number;
  /**
   * Increments on every change, so the renderer can restart its timer. Never
   * restarts while the processor lives, so a change after a session change
   * cannot repeat a number the renderer has already acted on.
   */
  seq: number;
}

/**
 * Driver-adjustable systems for the player's car: brake bias, ABS, traction
 * control and similar.
 *
 * The set is discovered rather than fixed, because it varies by car — from
 * brake bias alone on a Formula Vee to a dozen entries on a GTP car — and the
 * generated telemetry types carry only the variables one recorded session
 * happened to expose.
 */
export interface CarSystemsSnapshot {
  adjustments: readonly CarSystemAdjustment[];
  /** False before any in-car frame has been seen, when the set is unknown. */
  discovered: boolean;
  /**
   * The latest dial movement made from inside the car in this session, or
   * null when there has been none. Loading a setup, joining a session and
   * getting back into the car are not movements.
   */
  lastChange: CarSystemChange | null;
  sessionNum: number | null;
  version: number;
}

/** One wheel of the player's car, as the tyre widget draws it. */
export interface TyreWheelState {
  /** Tread surface, Celsius: outer shoulder, middle, inner shoulder. */
  surfaceTempC: readonly number[] | null;
  /** Innermost rubber layer, Celsius, in the same order. */
  innerLayerTempC: readonly number[] | null;
  carcassTempC: number | null;
  /** The compound's working temperature, Celsius, as the sim states it. */
  optimalTempC: number | null;
  /** Live pressure. */
  pressureKpa: number | null;
  /**
   * How far this wheel's averaged pressure sits below the highest of the four,
   * kPa, to 0.1; 0 for the highest wheel. Null until all four have read.
   */
  pressureDeviationKpa: number | null;
  /** Tread left: 1 for a new tyre, falling toward 0. */
  treadRemaining: number | null;
  brakeTempC: number | null;
  /** Index into the session's DriverTires; -1 when the sim reports none. */
  compound: number;
}

/**
 * The player's tyres and brakes.
 *
 * Le Mans Ultimate only: iRacing publishes tyre temperatures as they were when
 * the car last stopped in the pits, not while it is moving, so there is no
 * live reading to carry.
 */
export interface TyreStateSnapshot {
  /**
   * False until the player's wheels have been read, and again whenever the sim
   * stops publishing them (out of the car, at the monitor, spectating).
   */
  available: boolean;
  /** LF, RF, LR, RR. */
  wheels: readonly TyreWheelState[];
  sessionNum: number | null;
  version: number;
}

/**
 * Where every car is on the lap, for the close-range minimap.
 *
 * `track-state.snapshot` carries the same fractions rounded to three decimals,
 * which is sub-pixel on a whole-track map and a visible 14 m step at Le Mans
 * once the map is zoomed in on a few hundred metres. These keep five.
 */
export interface MinimapSnapshot {
  /** The car the map centres on: the one the camera follows, else the player. */
  focusCarIdx: number | null;
  /** Lap fraction per car slot; negative for a slot with no car on track. */
  carIdxLapDistPct: readonly number[];
  carIdxOnPitRoad: readonly boolean[];
  /** Overall position per car slot; 0 where the sim has not ranked the car. */
  carIdxPosition: readonly number[];
  carIdxClassPosition: readonly number[];
  sessionNum: number | null;
  version: number;
}

export interface DriverControlsSnapshot {
  brake?: number;
  brakeRaw?: number;
  throttle?: number;
  throttleRaw?: number;
  clutch?: number;
  clutchRaw?: number;
  gear?: number;
  speed?: number;
  displayUnits?: number;
  steeringWheelAngle?: number;
  brakeAbsActive?: boolean;
  /**
   * Traction control is cutting power on this frame. Le Mans Ultimate only:
   * iRacing publishes the dial and its switch, but no flag for the cut.
   */
  tcActive?: boolean;
  /**
   * Le Mans Ultimate only. The sim's own lift-and-coast light, 0..1: the
   * byte it writes, over 255. It follows the energy-saving target the driver
   * sets in the car and reads 0 without one. How it rises through a braking
   * approach is unconfirmed: it is 0 throughout the one recording.
   */
  liftAndCoast?: number;
  /**
   * Smallest and largest wheel slip ratio of the four, 2 decimals: negative
   * is a wheel turning slower than the road passes, a lock at -1. Written by
   * no processor yet; they arrive with the shared slip-ratio helper.
   */
  slipRatioMin?: number;
  slipRatioMax?: number;
  /** Lock-to-lock rotation the angle was scaled by, whole degrees. */
  steeringRangeDeg?: number;
  /**
   * Signed force feedback as a fraction of full force, 2 decimals; a
   * magnitude of 1 or more is clipping.
   */
  ffb?: number;
  /**
   * Summed brake line pressure as a fraction of the largest sum seen this
   * session, 0..1, 2 decimals.
   */
  brakePressure?: number;
  /**
   * Le Mans Ultimate only. Mean front road-wheel angle, degrees, 1 decimal,
   * signed like steeringWheelAngle.
   */
  frontWheelAngleDeg?: number;
  rpm?: number;
  shiftGrindRpm?: number;
  oilTemp?: number;
  waterTemp?: number;
  engineWarnings?: number;
  shiftRpm?: number;
  blinkRpm?: number;
  version: number;
}

export interface SessionBarSnapshot {
  sessionName?: string;
  trackDisplayName?: string;
  displayUnits: number;
  brakeBias?: number;
  brakeBiasIsClio: boolean;
  incidents: number;
  incidentLimit?: number | string;
  incidentWarningInitialLimit?: number;
  incidentWarningSubsequentLimit?: number;
  trackWetness: number;
  /**
   * LMU's track-limits penalty points for the player, and the points a
   * drive-through is served at. Both undefined on a sim without them, and
   * the points are undefined rather than 0 when there is no reading.
   */
  trackLimitsPoints?: number;
  trackLimitsPointsMax?: number;
  precipitation?: number;
  relativeHumidity?: number;
  airTemp?: number;
  trackTemp?: number;
  windDirection?: number;
  windVelocity?: number;
  windYaw?: number;
  /** Litres in the player's tank. Undefined when the player has no car. */
  fuelLevel?: number;
  /**
   * The player's virtual energy, 0..1, when their car runs on it (Le Mans
   * Ultimate Hypercar, LMDh and LMGT3). Undefined for a fuel-limited car and
   * under iRacing, so its presence is what says the stint ends on energy.
   */
  virtualEnergy?: number;
  lastLapTime?: number;
  bestLapTime?: number;
  sessionBestLap?: number;
  /** The in-game clock, seconds since midnight of the in-game day. */
  sessionTimeOfDay?: number;
  /**
   * In-game seconds per second of the session clock, a whole number 0..60,
   * measured from the two clocks; 0 is a time of day that stands still.
   * Undefined until it has been measured, which takes five seconds.
   */
  timeScale?: number;
  /**
   * The sun is above the horizon, where the sim says so (iRacing). Undefined
   * under Le Mans Ultimate, which publishes nothing to read it from.
   */
  isDaylight?: boolean;
  playerCarIdx: number | null;
  playerCarId?: number;
  playerClassified: boolean;
  playerOverallPosition: number;
  playerClassPosition: number;
  playerClassSize: number;
  playerStrengthOfField?: number;
  competitorCarIds: readonly number[];
  competitorPositions: readonly number[];
  lastLapTopSpeed: number | null;
  sessionBestTopSpeed: number | null;
  sessionNum: number | null;
  version: number;
}

export interface LapLogSnapshot {
  lapCompleted: number;
  currentLapTime: number;
  lastLapTime: number;
  bestLapTime: number;
  /**
   * The best lap of the session that the user drove themselves, from the
   * line to the line; 0 for none. This is the one a personal best is taken
   * from. Under Le Mans Ultimate `bestLapTime` is the car's, so after a
   * team-mate's stint it may be theirs; a time counts here only if it
   * appeared with the user at the wheel for at least as long as the lap
   * took. Under iRacing, whose best lap is the player's own, the two are
   * the same.
   */
  ownBestLapTime: number;
  carIdxBestLapTime: readonly number[];
  sessionNum: number | null;
  sessionTime: number;
  playerTrackSurface: number;
  incidentCount: number;
  lapDistPct: number;
  deltaToSessionLastLap: number;
  deltaToSessionLastLapOk: boolean;
  deltaToSessionBestLap: number;
  deltaToSessionBestLapOk: boolean;
  /** LMU's void flag for the player's lap in progress; always false in iRacing. */
  lapInvalidated: boolean;
  /**
   * The player's last lap did not count: LMU gave it no time, and
   * `lastLapTime` is the lap timed from its two starts. The sim's own
   * statement, wider than a voided lap (an out-lap in practice is untimed
   * too). Always false under iRacing for now, which has no such flag.
   */
  lastLapInvalid: boolean;
  /** A full-course caution was seen during the most recently completed lap. */
  lastLapUnderCaution: boolean;
  version: number;
}

/** Bit flags recorded against a single lap crossing. */
export const LAP_CROSSING_IN_PIT = 1 << 0;
export const LAP_CROSSING_OFF_TRACK = 1 << 1;
export const LAP_CROSSING_LAPPED = 1 << 2;

/** Crossings retained per car. Documented cap - see LapHistoryProcessor. */
export const LAP_HISTORY_CAPACITY = 300;

/**
 * Raw lap-crossing record for every car, from which the Gantry derives race
 * traces, true gaps and position-by-lap.
 *
 * Storage is flat and preallocated: field `f` for crossing `i` of car `c` is at
 * `f[c * capacity + (start[c] + i) % capacity]`, for `i` in `0..count[c] - 1`.
 * Plain arrays rather than typed arrays, because channel payloads are JSON
 * serialised on the web-server transport and typed arrays do not survive it.
 * Once `count[c]` reaches `capacity` the buffer becomes a ring and the oldest
 * crossing is dropped, so a long race shows a rolling window of recent laps.
 *
 * Nothing here is defaulted or absolute-valued. A pit lap is recorded with its
 * real crossing time and the in-pit flag set, rather than a fabricated gap.
 */
export interface LapHistorySnapshot {
  /** Number of car slots the buffers are sized for. */
  carCount: number;
  /** Crossings retained per car. */
  capacity: number;
  /** Valid crossings held for each car, indexed by CarIdx. */
  count: readonly number[];
  /** Ring offset of the oldest valid crossing for each car. */
  start: readonly number[];
  /** Lap just completed at the crossing. */
  lap: readonly number[];
  /** SessionTime at the crossing, in seconds. Absolute, never accumulated. */
  sessionTime: readonly number[];
  /** In-class position at the crossing. 0 when unknown. */
  classPosition: readonly number[];
  /** LAP_CROSSING_* bit flags. */
  flags: readonly number[];
  sessionNum: number | null;
  version: number;
}

export interface SessionTimingSnapshot {
  sessionType?: string;
  state: number;
  currentLap: number;
  totalLaps: number;
  time: number;
  timeTotal: number;
  timeRemaining: number;
  greenFlagTimestamp: number;
  isFixedLapRace: boolean;
  totalRaceLaps: number;
  totalRaceTime: number;
  adjustedRaceTime: number;
  /**
   * Laps the focus car has completed. This and the four below are optional
   * so that snapshot literals and recordings from before them stand as they
   * are; the processor always states all five.
   */
  lapsCompleted?: number;
  /** Share of the current lap the focus car has covered, 0..1, 2 decimals. */
  lapProgress?: number;
  /**
   * The focus car's own distance at the flag, in laps, 2 decimals.
   * Fractional in a time race, where the clock will stop it; whole in a lap
   * race. 0 outside a race under green, and with no pace to project from.
   * After the chequered flag it is the laps the car has completed.
   */
  projectedLaps?: number;
  /** True when projectedLaps is the scheduled distance, not a projection. */
  projectedLapsExact?: boolean;
  /**
   * Whole laps to add to projectedLaps rounded up: the lap the leader still
   * has to finish when the clock stops (+1) and a last pit stop that costs
   * one (-1). Normally +1, 0 or -1; 0 in a lap race.
   */
  extraLaps?: number;
  sessionNum: number | null;
  version: number;
}

export interface RadioSnapshot {
  /** Cars transmitting on the current SDK frame, excluding the idle sentinel. */
  transmittingCarIdxs: readonly number[];
  version: number;
}

/** Retained per-car race timing; indexed by CarIdx, bounded by the SDK grid. */
export interface RaceFinishTiming {
  lapsComplete: number;
  /** Interpolated session time at the observed finishing-line crossing. */
  crossingTime?: number;
  /** iRacing's official result delta; compare only cars on the same lap. */
  resultTime?: number;
}

export interface StandingsSnapshot {
  focusCarIdx: number | null;
  sessionNum: number | null;
  carIdxF2Time: number[];
  carIdxPosition: number[];
  carIdxClassPosition: number[];
  carIdxBestLapTime: number[];
  carIdxLastLapTime: number[];
  carIdxEstTime: number[];
  carIdxOnPitRoad: boolean[];
  carIdxLap: number[];
  carIdxLapCompleted: number[];
  carIdxLapDistPct: number[];
  carIdxTrackSurface: number[];
  carIdxTireCompound: number[];
  carIdxSessionFlags: number[];
  /**
   * LMU's per-wheel compound indices, flat: four entries per car at
   * `carIdx * 4 + wheel`, in FL, FR, RL, RR order. -1 is unknown.
   *
   * Empty under iRacing, which has one compound per car -- so a consumer
   * reads this first and falls back to carIdxTireCompound.
   */
  carIdxWheelCompounds: number[];
  /**
   * LMU's track-limits penalty points per car. -1 where a car has no reading
   * or the session has not stated the scale; 0 is a clean car.
   *
   * Empty under iRacing, whose incident points are a different system on a
   * different scale.
   */
  carIdxTrackLimitsPoints: number[];
  /**
   * What each car has left to run on, 0..1, or -1 where neither budget reads.
   * Virtual energy for a car that runs on it, fuel otherwise.
   *
   * Empty under iRacing, which has no virtual energy and reports no per-car
   * fuel at all.
   */
  carIdxEnergyRemaining: number[];
  /**
   * Which budget carIdxEnergyRemaining holds for each car: true for virtual
   * energy, false for fuel. Empty under iRacing.
   */
  carIdxEnergyIsVirtual: boolean[];
  /** Outstanding penalties per car. A count, not a kind. */
  carIdxPenalties: number[];
  /**
   * Which penalty each car is serving, as an LMU_PENALTY_CODE.
   *
   * Empty under iRacing, and empty under LMU whenever the sim's UI websocket
   * is not answering -- it is the only source that names a kind per car.
   * `lmuPenaltyKindFromCode` turns an entry into something to draw.
   */
  carIdxPenaltyKind: number[];
  /**
   * Each car's finish status, as an LMU_FINISH_STATUS. Empty under iRacing.
   * `lmuFinishStateFromCode` turns an entry into something to draw.
   */
  carIdxFinishStatus: number[];
  /**
   * Whether each car's last lap did not count: the sim gave it no time, and
   * `carIdxLastLapTime` carries the lap timed from its start instead. Wider
   * than "voided": an out-lap in practice is untimed too.
   *
   * Empty under iRacing, which publishes no validity for other cars' laps.
   */
  carIdxLastLapInvalid: boolean[];
  /**
   * Whether each car is parked in its garage stall, which
   * `carIdxTrackSurface` cannot say: it reads "in pit stall" for the garage
   * and for a stop at the box alike.
   *
   * Empty under iRacing, where a car in the garage is simply not in the
   * world.
   */
  carIdxInGarage: boolean[];
  /**
   * Pit stops each car has made, as the sim counts them; -1 for an empty
   * slot. Empty under iRacing, which publishes no count: there the stops a
   * car was seen to make are in `car-pit.snapshot`.
   */
  carIdxPitStops: number[];
  /**
   * LMU's pit state per car: 0 none, 1 stop requested, 2 entering, 3 stopped,
   * 4 exiting; -1 for an empty slot. Empty under iRacing.
   */
  carIdxPitState: number[];
  /**
   * Seconds a time penalty will add, per car. 0 for a clean car and for the
   * two kinds served on track. Empty wherever `carIdxPenaltyKind` is.
   *
   * Not to be confused with `penaltySeconds` below, which is the player's own
   * pit-stop estimate and a different fact from a different source.
   */
  carIdxPenaltySeconds: number[];
  /**
   * Seconds the player's next stop spends serving penalties. Undefined until
   * the pit-stop estimate has been polled. Names the player's penalty when
   * combined with their count -- see types/lmu/penalty.ts.
   */
  penaltySeconds?: number;
  /** Points at which a drive-through is served. 0 when unknown. */
  trackLimitsPointsMax: number;
  carIdxP2PStatus: boolean[];
  carIdxP2PCount: number[];
  sessionUniqueId: number;
  sessionTime: number;
  sessionState: number;
  lastPitLap: (number | undefined)[];
  previousCarTrackSurface: (number | undefined)[];
  /** Current calculated in-class position, indexed by CarIdx. */
  liveClassPosition: (number | undefined)[];
  finalRaceTiming?: (RaceFinishTiming | null)[];
  version: number;
}

export interface SectorTimingResultSnapshot {
  currentLapSectorTimes: readonly (number | null)[];
  previousLapSectorTimes: readonly (number | null)[];
  currentLapSectorUnclean: readonly boolean[];
  previousLapSectorUnclean: readonly boolean[];
  sessionBestSectorTimes: readonly (number | null)[];
  previousSessionBestSectorTimes: readonly (number | null)[];
  /**
   * Sector times, s, of the quickest lap of this session that has every
   * sector in this view. Never a lap that touched pit road or began on the
   * grid: such a lap is not one to be measured against.
   */
  sessionBestLapSectorTimes: readonly (number | null)[];
  /**
   * Sector times, s, of the lap that ended at the last line crossing; null
   * where a sector of it has no time in this view. What a lap is summed
   * from once the line has cleared `currentLapSectorTimes`.
   */
  finishedLapSectorTimes: readonly (number | null)[];
}

/**
 * The player's best sectors on this track in this car, kept between
 * sessions. Fed only by sectors the player drove clean and off pit road.
 */
export interface SectorAllTimeBestsSnapshot {
  /** Quickest time of each sector on any lap, s: the parts of the theoretical best. */
  bestSectorTimes: readonly (number | null)[];
  /** What bestSectorTimes held before each sector's latest improvement, s. */
  previousBestSectorTimes: readonly (number | null)[];
  /** Sector times, s, of the quickest whole lap. */
  bestLapSectorTimes: readonly (number | null)[];
}

export interface SectorTimingSnapshot {
  sectors: readonly Sector[];
  currentSectorIdx: number;
  sectorEntryTime: number;
  sectorEntryValid: boolean;
  /** Timing view which includes sectors completed after leaving the track. */
  inclusive: SectorTimingResultSnapshot;
  /** Timing view which ignores sectors completed after leaving the track. */
  clean: SectorTimingResultSnapshot;
  /**
   * Kept between sessions for this sim, track and car. Null until the store
   * has answered, and where nothing is kept at all: a tape, a replay, demo.
   */
  allTime: SectorAllTimeBestsSnapshot | null;
  sessionNum: number | null;
  version: number;
}

export interface RelativeGapsSnapshot {
  /** Car currently centred by relative displays. */
  focusCarIdx: number | null;
  /** Signed wrapped track distance from the focus car, indexed by CarIdx. */
  relativePcts: readonly (number | null)[];
  /** Signed time delta from the focus car, indexed by CarIdx. */
  deltas: readonly (number | null)[];
  sessionNum: number | null;
  version: number;
}

export interface ReferenceLapsSnapshot {
  bestLaps: readonly (readonly [number, ReferenceLap])[];
  persistedLaps: readonly (readonly [number, ReferenceLap])[];
  /**
   * The player's own best clean lap on this track in this car model, across
   * every session, or null when there is none yet.
   *
   * Not the same thing as an entry of `persistedLaps`: those are the best of a
   * class, whoever drove it, and are not kept at all under Le Mans Ultimate.
   * Optional so snapshot literals written before it compile unchanged.
   */
  playerAllTimeLap?: ReferenceLap | null;
  /**
   * The lap the player last drove from line to line off pit road, voided by
   * the sim or not: what was just driven, to compare the next lap with. Kept
   * across a stop and an out-lap. Never a team-mate's lap.
   */
  playerLastLap?: ReferenceLap | null;
  /**
   * The player's best clean lap of the stint under way. Dropped when a new
   * stint begins.
   */
  playerStintBestLap?: ReferenceLap | null;
  /**
   * Which stint `playerStintBestLap` belongs to: the ordinal of the player's
   * stint in the session, 0 before the first. Moves when the lap is dropped.
   */
  playerStintId?: number;
  sessionNum: number | null;
  version: number;
}

/** The player's lap measured against one reference lap. */
export interface LapDeltaReference {
  /** The reference lap's time in seconds. Null when no such lap exists yet. */
  lapTime: number | null;
  /**
   * Seconds against the reference at this point of the lap; negative is
   * faster. Null without a reference, and on a lap not seen from its start.
   */
  delta: number | null;
  /**
   * How the delta is moving, in seconds gained or lost per second; negative
   * is gaining. Null until there is enough of the lap to tell.
   */
  trend: number | null;
}

/** How a completed lap compared with each reference, at the line. */
export interface LapDeltaFinal {
  /** The lap just completed, s, from wrap to wrap by this processor's clock. */
  lapTime: number;
  /** SessionTime of the crossing that ended it, s. */
  completedAt: number;
  /**
   * lapTime minus each reference's lap time as it stood before the crossing,
   * s; null where there was none.
   */
  sessionBest: number | null;
  allTime: number | null;
  stintBest: number | null;
  lastLap: number | null;
}

/**
 * The player's current lap against their own reference laps.
 *
 * The four references travel together and the widget picks one, so changing
 * the setting needs no round trip and a missing reference is never quietly
 * replaced by another. The predicted lap is `lapTime + delta`, left to the
 * renderer because it is one addition.
 */
export interface LapDeltaSnapshot {
  /** Against the best clean lap of this session. */
  sessionBest: LapDeltaReference;
  /** Against the best clean lap ever kept for this track and car. */
  allTime: LapDeltaReference;
  /** Against the best clean lap of the stint under way. */
  stintBest: LapDeltaReference;
  /** Against the previous complete lap, voided or not. */
  lastLap: LapDeltaReference;
  /**
   * The result of the lap that ended at the last crossing; null until a
   * timed lap has ended.
   */
  lastLapFinal: LapDeltaFinal | null;
  /** The stint the stint best belongs to; moves when that lap is dropped. */
  stintId: number;
  sessionNum: number | null;
  version: number;
}

export interface CarSpeedsSnapshot {
  /** Smoothed speed in km/h for each car index. */
  carSpeeds: readonly number[];
  sessionNum: number | null;
  version: number;
}

export interface LapTimesSnapshot {
  /** Median filtered pace for each car index. */
  lapTimes: readonly number[];
  /** At most the 100 most recent observed lap times per car index. */
  lapTimeHistory: readonly (readonly number[])[];
  /** Last 100 fully observed laps without pit-road running. Old sources may omit it. */
  cleanLapTimeHistory?: readonly (readonly number[])[];
  sessionNum: number | null;
  version: number;
}

export interface FuelProjectionEngineSnapshot {
  accumulatedRefuel: number;
  isLapDistPctReset: boolean;
  lapCrossingTime: number;
  lapStartFuel: number;
  lastLap: number;
  lastLapDistPct: number;
  lastSessionFlags: number;
  wasOnPitRoad: boolean;
}

/**
 * What a fuel projection counts.
 *
 * 'fuel' is the tank, in litres. 'virtualEnergy' is the stint budget of a Le
 * Mans Ultimate Hypercar, LMDh or LMGT3, in percent: such a car stops when its
 * energy runs out, not its tank, so the energy is what there is to project.
 */
export type FuelBudget = 'fuel' | 'virtualEnergy';

/**
 * What the race-distance projection of `fuel.projection` is worked out
 * from. Published so that anything else projecting the end of the race
 * starts from the same pace and the same progress, and cannot disagree with
 * `estimatedLapsRemaining` about when it ends.
 */
export interface FuelRaceInputs {
  /** The car in first place overall; -1 when the sim names none. */
  leaderCarIdx: number;
  /**
   * The car the player's pace and progress below are those of: the one the
   * camera is on, else the session's own. A reader that is about the user's
   * own entry checks it is that car before using them.
   */
  playerCarIdx: number;
  /** Seconds a lap, the leader's class and the player's; 0 when unknown. */
  leaderPaceS: number;
  playerPaceS: number;
  /** Laps completed plus the fraction of the lap under way. */
  leaderProgress: number;
  playerProgress: number;
  /** Seconds left on the clock; 0 in a race run to a lap count. */
  timeRemainingS: number;
  /** The race's lap limit; 0 for a race run to the clock. */
  lapLimit: number;
}

export interface FuelProjectionSnapshot {
  /** True for recorded tape sources; recorded laps must not touch live storage. */
  isReplay: boolean;
  /**
   * What every amount below is measured in: `fuelLevel`, the usages, the tank
   * capacity and each lap's `fuelUsed`. Litres for 'fuel', percent of the
   * budget for 'virtualEnergy'. Absent means 'fuel', which is all there was
   * before this field.
   */
  budget?: FuelBudget;
  /**
   * The fuel tank of a car running on virtual energy: litres aboard, and
   * litres a lap over its recent laps, 0 until one has been measured. It is
   * here for one question only -- whether the tank will be empty before the
   * energy is. Absent for a car that runs on fuel, whose tank is the figures
   * above.
   */
  tank?: { level: number; perLap: number };
  fuelLevel: number;
  fuelLevelPct: number;
  currentLap: number;
  lapDistPct: number;
  currentLapUsage: number;
  projectedLapUsage: number;
  lastLapUsage: number;
  sessionLapsRemain: number;
  sessionTimeRemain: number;
  sessionTimeTotal: number;
  sessionFlags: number;
  sessionState: number;
  sessionNum: number;
  sessionLaps: number | string;
  calculatedTotalRaceLaps: number;
  estimatedLapsRemaining: number;
  hasValidRaceEstimate: boolean;
  isFixedLapRace: boolean;
  /**
   * The inputs of the three figures above. In a race only; absent in every
   * other session, where there is no distance to project.
   */
  race?: FuelRaceInputs;
  sessionType?: string;
  isOnTrack: boolean;
  /**
   * True while somebody else is driving the car and the sim goes on writing
   * the budget counted here, so the figures are live for it: a team-mate's
   * stint in a car on virtual energy. Left out when the user is at the
   * wheel, and when the sim writes nothing for the car, where the figures
   * are the last ones read. Only ever set under Le Mans Ultimate.
   */
  watched?: boolean;
  trackId?: string | number;
  /**
   * The car the lap history is kept under, not a name to show. A car running
   * on virtual energy gets a key of its own, so laps measured in percent are
   * never averaged with laps measured in litres.
   */
  carName?: string;
  fuelTankCapacity?: number;
  completedLaps: readonly FuelLapData[];
  engine: FuelProjectionEngineSnapshot;
}

export type ChannelName = keyof ChannelPayloads;

export type ChannelDefinition =
  | {
      kind: 'snapshot';
      defaultRateHz: number;
      maxRateHz: number;
    }
  | {
      kind: 'event';
    };

export type ChannelRegistry = Readonly<Record<ChannelName, ChannelDefinition>>;

export const channelRegistry = {
  'pit-lane.reset': { kind: 'event' },
  'blind-spot.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 25,
    maxRateHz: 25,
  },
  'car-speeds.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 10,
    maxRateHz: 25,
  },
  'driver-controls.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 25,
    maxRateHz: 60,
  },
  // The resolved flag and the car a blue is for. The metres to that car are a
  // figure to read, and LMU's own flags move at 5 Hz.
  'flag-state.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 10,
  },
  'fuel.projection': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 25,
  },
  'lap-times.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 25,
  },
  'lap-log.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 25,
    maxRateHz: 25,
  },
  // Adjustments change when the driver turns a dial, not per frame, so this
  // publishes on change and is capped low deliberately.
  'car-systems.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 2,
    maxRateHz: 10,
  },
  // A charge to read, not a needle to follow: 10 Hz keeps the tenths legible
  // while the processor accounts for the lap at 25.
  'hybrid.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 10,
    maxRateHz: 25,
  },
  // Publishes on version change, roughly 0.6 times a second in a 60-car field.
  // The rate cap only bounds the worst case; it is not a sampling rate.
  'lap-history.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 2,
    maxRateHz: 5,
  },
  'reference-laps.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 5,
  },
  'radar.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 25,
    maxRateHz: 25,
  },
  'radio.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 25,
    maxRateHz: 25,
  },
  'relative-gaps.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 25,
  },
  'sector-timing.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 10,
    maxRateHz: 25,
  },
  'session-timing.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 10,
  },
  'session-bar.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 10,
  },
  'standings.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 10,
  },
  'track-state.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 25,
    maxRateHz: 25,
  },
  // Rubber and brake discs change temperature over seconds, not frames.
  'tyre-state.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 10,
  },
  // Figures to read at each corner of the car, not positions to animate: ten
  // a second is legible, and the processor still smooths at 25.
  'wheel-dynamics.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 10,
    maxRateHz: 25,
  },
  // Published when the car is hit or something on it changes, which is a
  // handful of times a race; the cap only bounds a crash that changes several
  // zones at once.
  'damage.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 10,
  },
  // The machine is read once a second; nothing here moves faster than that.
  'system-performance.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 1,
    maxRateHz: 2,
  },
  // The dot of the friction circle: input-style, like the pedals.
  'g-force.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 30,
    maxRateHz: 60,
  },
  // Nothing moves between braking zones; inside one, the running distance
  // and time are figures to read.
  'braking.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 10,
    maxRateHz: 20,
  },
  // Minutes to a change in the weather: in steady weather about one
  // publication a minute, and never a figure that moves within a second.
  'weather-forecast.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 1,
    maxRateHz: 2,
  },
  // Positional, like track-state; the renderer interpolates between snapshots.
  'minimap.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 25,
    maxRateHz: 25,
  },
  // A figure to read rather than a position to animate: 15 Hz keeps the
  // hundredths legible, and the processor still measures at 25.
  'lap-delta.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 15,
    maxRateHz: 25,
  },
  'lap-trace.sample': {
    kind: 'snapshot',
    defaultRateHz: 60,
    maxRateHz: 60,
  },
  'session.lifecycle': { kind: 'event' },
  'raceControl.incidents': { kind: 'event' },
  'raceControl.sessionId': { kind: 'event' },
  // Publishes on change only: a replay is loaded, or its provenance resolves.
  'replay.context': {
    kind: 'snapshot',
    defaultRateHz: 1,
    maxRateHz: 1,
  },
  // Publishes when a chat message arrives or a source changes state; the cap
  // only bounds bursts, and the snapshot carries the whole buffer so a dropped
  // intermediate publish loses nothing.
  'streamchat.messages': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 10,
  },
  // Publishes when the Twitch channel's BTTV/7TV emote sets finish loading.
  'streamchat.emotes': {
    kind: 'snapshot',
    defaultRateHz: 1,
    maxRateHz: 2,
  },
  // Stints are minutes long; once a second is plenty for a lap count.
  'race-plan.progress': {
    kind: 'snapshot',
    defaultRateHz: 1,
    maxRateHz: 1,
  },
  // Publishes when a car enters, stops in, leaves or exits the pits; the cap
  // only bounds a burst of stops under a full-course caution.
  'pit-stops.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 1,
    maxRateHz: 2,
  },
  // The player's finished laps and stints. Publishes when a row or a stint is
  // added or patched, which is once or twice a lap; the cap bounds nothing
  // in practice.
  'player-ledger.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 2,
    maxRateHz: 5,
  },
  // The stint under way. Its figures are rounded so that it moves about once
  // a second while driving.
  'player-stint.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 10,
  },
  // Tread and brake disc left and how long they last. Its figures are
  // rounded to what is shown, so it moves a couple of times a second while
  // driving and not at all in the pits.
  'wear.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 2,
    maxRateHz: 5,
  },
  // Laps on a set of tyres and what is left of them, for a class of cars:
  // a figure moves when a car completes a lap or leaves its pit box.
  'class-tyres.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 1,
    maxRateHz: 1,
  },
  // Publishes on change: a car in the pit lane moves its timer five times a
  // second, and with nobody in the lane a lap completion is all that does.
  'car-pit.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 2,
    maxRateHz: 5,
  },
  // Every car's sector times. One moves when a car ends a sector and then
  // stands for a lap, so twice a second is as often as it is worked out.
  'car-sectors.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 2,
    maxRateHz: 2,
  },
  // The player's next stop and the cars around its pit exit. Its timer is
  // anchors on the session clock, so a stop under way publishes nothing; in
  // a race the gaps to the cars around move it most ticks.
  'pit-stop.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 10,
  },
  // Publishes when the track changes, when its stored profile does, and at
  // each 5 % of the lap recording a track's first profile. The cap only
  // bounds a burst of note edits.
  'track-profile.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 2,
    maxRateHz: 5,
  },
  // A heading, a height and an odometer: figures to read. The dial eases
  // between snapshots, so five a second is enough.
  'cruise.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 10,
  },
  // Gaps and arrival times to read, sortable like the standings: the
  // processor measures five times a second and rounds what it publishes.
  'traffic.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 5,
    maxRateHz: 10,
  },
  // Laps to a finish that is minutes or hours away: worked out once a
  // second, and nothing in it is read faster than that.
  'finish-projection.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 1,
    maxRateHz: 2,
  },
  // The same reckoning over the whole class, with the order it puts the
  // cars in at the flag: worked out once a second like the projection.
  'race-forecast.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 1,
    maxRateHz: 2,
  },
  // Counts and the current stint for every car. Rebuilt at most once a
  // second, and only when a lap, a stint or a driver changed.
  'race-history.summary': {
    kind: 'snapshot',
    defaultRateHz: 1,
    maxRateHz: 1,
  },
  // The most recent events of the race's log. Rebuilt at most once a
  // second, and only when an event was added or changed: a few a minute.
  'race-log.snapshot': {
    kind: 'snapshot',
    defaultRateHz: 1,
    maxRateHz: 1,
  },
} as const satisfies ChannelRegistry;

export interface ChannelBridge {
  subscribe<K extends ChannelName>(
    channel: K,
    callback: (payload: ChannelPayloads[K]) => void,
    requestedRateHz?: number
  ): () => void;
}
