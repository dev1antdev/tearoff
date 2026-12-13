import type { RadarDrawCar } from './radarDrawTypes';

/**
 * Snapshot steps are spread over this long, so a car glides to its new place
 * instead of jumping there. Steady motion costs nothing: the correction is
 * measured at the paint time, so an accurate prediction leaves none.
 */
export const RADAR_SMOOTH_TAU_S = 0.08;
/** How long a car takes to fade in on arrival and out on leaving. */
export const RADAR_FADE_S = 0.15;
/** Same-source jumps above these are teleports (tow, reset), and snap. */
export const RADAR_SNAP_DIST_M = 15;
export const RADAR_SNAP_LATERAL_M = 6;
/**
 * No paint moves a car further sideways than this while a correction is
 * being smoothed: a source switch can leave a large offset, and the car has
 * to close it at a pace the eye reads as motion, not as a jump.
 */
export const RADAR_MAX_STEP_LATERAL_M = 1.5;
/** A longer pause between paints is a stall: start the car afresh. */
const MAX_STATE_GAP_S = 0.5;
/** No snapshot has been seen yet. */
const NO_KEY = Symbol('radar:no-snapshot');

interface CarState {
  lastRawDist: number;
  lastRawLateral: number;
  lastRelSpeed: number;
  lastMeasured: boolean;
  offsetDist: number;
  offsetLat: number;
  alpha: number;
  lastPaintS: number;
  /** Lateral actually drawn last paint, the base the per-paint step caps. */
  lastDrawnLat: number;
  /** The car as last painted, kept for its fade-out once it leaves. */
  last: RadarDrawCar;
}

/**
 * Smooths cars between radar snapshots.
 *
 * A new snapshot's position is compared with where the previous one would
 * have put the car at this very paint, so ordinary movement between two
 * paints is not mistaken for a correction. The difference is then decayed
 * over a few paints. When a car changes source (the lane estimate to the
 * sim's measured offset, or back), the difference is always decayed, never
 * snapped: a wrong lane estimate can be metres out, and that is exactly the
 * transition this exists to hide. Only a jump within one source snaps, which
 * is a tow or a reset.
 */
export class RadarCarSmoother {
  private readonly states = new Map<number, CarState>();
  private readonly drawn: RadarDrawCar[] = [];
  private readonly seen = new Set<number>();
  private key: unknown = NO_KEY;

  /** Forgets every car: a focus change or a fresh paint loop. */
  reset(): void {
    this.states.clear();
    this.drawn.length = 0;
    this.key = NO_KEY;
  }

  /**
   * @param raw          the paint's targets, already extrapolated; mutated in
   *                     place (dist/lateral become the smoothed values, alpha
   *                     and leaving are set)
   * @param snapshotKey  changes when the snapshot does (the frame object)
   * @param nowS         paint time, seconds
   * @returns the cars to draw: `raw`, then those still fading out
   */
  update(
    raw: readonly RadarDrawCar[],
    snapshotKey: unknown,
    nowS: number
  ): readonly RadarDrawCar[] {
    const newSnapshot = snapshotKey !== this.key;
    this.key = snapshotKey;
    const seen = this.seen;
    seen.clear();
    const drawn = this.drawn;
    drawn.length = 0;

    for (const car of raw) {
      seen.add(car.carIdx);
      const state = this.states.get(car.carIdx);
      const dt = state ? nowS - state.lastPaintS : 0;
      if (!state || !(dt >= 0) || dt > MAX_STATE_GAP_S) {
        const last = state?.last ?? ({ ...car } as RadarDrawCar);
        const fresh: CarState = {
          lastRawDist: car.dist,
          lastRawLateral: car.lateral,
          lastRelSpeed: car.relativeSpeed,
          lastMeasured: car.measured === true,
          offsetDist: 0,
          offsetLat: 0,
          alpha: 0,
          lastPaintS: nowS,
          lastDrawnLat: car.lateral,
          last,
        };
        this.states.set(car.carIdx, fresh);
        car.alpha = 0;
        car.leaving = false;
        Object.assign(last, car);
        drawn.push(car);
        continue;
      }

      const decay = Math.exp(-dt / RADAR_SMOOTH_TAU_S);
      let smoothing = true;
      if (newSnapshot) {
        // The old snapshot's prediction carried to this paint: what the car
        // would have shown had no new snapshot arrived. A teleport is judged
        // from how far the new raw position is from *that*, never from the
        // smoothing error still being worked off, which is large by design
        // after a source switch.
        const oldPredDist = state.lastRawDist + state.lastRelSpeed * dt;
        const oldPredLat = state.lastRawLateral;
        const sourceChanged = (car.measured === true) !== state.lastMeasured;
        const jumped =
          Math.abs(car.dist - oldPredDist) > RADAR_SNAP_DIST_M ||
          Math.abs(car.lateral - oldPredLat) > RADAR_SNAP_LATERAL_M;
        if (!sourceChanged && jumped) {
          state.offsetDist = 0;
          state.offsetLat = 0;
          smoothing = false;
        } else {
          state.offsetDist = oldPredDist + state.offsetDist * decay - car.dist;
          state.offsetLat = oldPredLat + state.offsetLat * decay - car.lateral;
        }
      } else {
        state.offsetDist *= decay;
        state.offsetLat *= decay;
      }
      if (smoothing) {
        const drawnLat = car.lateral + state.offsetLat;
        const step = drawnLat - state.lastDrawnLat;
        if (Math.abs(step) > RADAR_MAX_STEP_LATERAL_M) {
          state.offsetLat =
            state.lastDrawnLat +
            Math.sign(step) * RADAR_MAX_STEP_LATERAL_M -
            car.lateral;
        }
      }
      state.alpha = Math.min(1, state.alpha + dt / RADAR_FADE_S);
      state.lastRawDist = car.dist;
      state.lastRawLateral = car.lateral;
      state.lastRelSpeed = car.relativeSpeed;
      state.lastMeasured = car.measured === true;
      state.lastPaintS = nowS;

      car.dist += state.offsetDist;
      car.lateral += state.offsetLat;
      state.lastDrawnLat = car.lateral;
      car.alpha = state.alpha;
      car.leaving = false;
      Object.assign(state.last, car);
      drawn.push(car);
    }

    for (const [carIdx, state] of this.states) {
      if (seen.has(carIdx)) continue;
      const dt = Math.max(0, nowS - state.lastPaintS);
      state.alpha = Math.max(0, state.alpha - dt / RADAR_FADE_S);
      state.lastPaintS = nowS;
      if (state.alpha <= 0) {
        this.states.delete(carIdx);
        continue;
      }
      const leaving = state.last;
      leaving.dist += state.lastRelSpeed * dt;
      leaving.alpha = state.alpha;
      leaving.leaving = true;
      leaving.warnable = false;
      drawn.push(leaving);
    }

    return drawn;
  }
}
