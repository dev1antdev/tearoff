import type { RadarCar, RadarSnapshot } from '@irdashies/types';

export interface RadarFilterOptions {
  range: number;
  carLength: number;
  hideInPit: boolean;
}

/** As much of a radar car as the distance to it needs. */
export interface RadarDistanceCar {
  dist: number;
  measured?: { ahead: number; left: number } | null;
}

/**
 * How far the car is on the disc: the measured distance from the focus car
 * where the sim measured it (LMU, near cars), otherwise the distance along
 * the track. A car on the other leg of a hairpin is a few metres away and
 * tens of metres round the lap; either answer alone would be wrong for it.
 */
export const displayDistance = (car: RadarDistanceCar): number => {
  const measured = car.measured;
  if (
    measured &&
    Number.isFinite(measured.ahead) &&
    Number.isFinite(measured.left)
  ) {
    return Math.hypot(measured.ahead, measured.left);
  }
  return Math.abs(car.dist);
};

/**
 * Cars worth drawing: inside the disc (plus a body length so a car slides
 * off the edge instead of vanishing at its centre), and on the same side of
 * the pit wall as the focus car when `hideInPit` is set.
 */
export const selectRadarCars = (
  snapshot: Pick<RadarSnapshot, 'cars' | 'focusOnPitRoad'>,
  { range, carLength, hideInPit }: RadarFilterOptions
): RadarCar[] =>
  snapshot.cars.filter(
    (car) =>
      displayDistance(car) <= range + carLength &&
      (!hideInPit || car.onPitRoad === snapshot.focusOnPitRoad)
  );

/** Distance to the nearest car in metres, or Infinity when there is none. */
export const nearestDistance = (cars: readonly RadarDistanceCar[]): number =>
  cars.reduce(
    (nearest, car) => Math.min(nearest, displayDistance(car)),
    Infinity
  );

export interface AutoHideOptions {
  showDistance: number;
  hideDistance: number;
  /** The disc's radius and a body length: where `selectRadarCars` stops. */
  range: number;
  carLength: number;
}

/**
 * Two thresholds so a car hovering at one distance cannot make the radar
 * blink: it appears at `showDistance` and leaves past `hideDistance`.
 */
export const nextAutoHideVisible = (
  wasVisible: boolean,
  nearest: number,
  { showDistance, hideDistance, range, carLength }: AutoHideOptions
): boolean => {
  // Past the disc a threshold would wake an empty radar, or hide one with a
  // car still sliding off the rim.
  const show = Math.min(showDistance, range);
  const hide = Math.min(Math.max(hideDistance, show), range + carLength);
  return wasVisible ? nearest <= hide : nearest <= show;
};
