import { describe, expect, it } from 'vitest';
import type { RadarCar } from '@irdashies/types';
import {
  displayDistance,
  nearestDistance,
  nextAutoHideVisible,
  selectRadarCars,
} from './radarModel';

const car = (
  carIdx: number,
  dist: number,
  onPitRoad = false,
  measured: RadarCar['measured'] = null
): RadarCar => ({
  carIdx,
  dist,
  measured,
  relativeSpeed: 0,
  lane: 0,
  laneSource: 'none',
  onPitRoad,
  offTrack: false,
});

const options = { range: 30, carLength: 4.5, hideInPit: true };

describe('selectRadarCars', () => {
  it('keeps cars until their body has left the disc', () => {
    const cars = [car(1, 34), car(2, -34.6), car(3, 10)];

    expect(
      selectRadarCars({ cars, focusOnPitRoad: false }, options).map(
        (c) => c.carIdx
      )
    ).toEqual([1, 3]);
  });

  it('hides cars across the pit wall only when asked', () => {
    const cars = [car(1, 5, true), car(2, 8)];

    expect(
      selectRadarCars({ cars, focusOnPitRoad: false }, options).map(
        (c) => c.carIdx
      )
    ).toEqual([2]);
    expect(
      selectRadarCars({ cars, focusOnPitRoad: true }, options).map(
        (c) => c.carIdx
      )
    ).toEqual([1]);
    expect(
      selectRadarCars(
        { cars, focusOnPitRoad: false },
        { ...options, hideInPit: false }
      )
    ).toHaveLength(2);
  });
});

describe('displayDistance', () => {
  it('is the measured distance where the sim placed the car', () => {
    expect(
      displayDistance(car(1, 45, false, { ahead: 2, left: 15.9 }))
    ).toBeCloseTo(Math.hypot(2, 15.9));
    // A measured zero offset is still measured.
    expect(displayDistance(car(1, 45, false, { ahead: 0, left: 0 }))).toBe(0);
  });

  it('falls back to the distance along the track', () => {
    expect(displayDistance(car(1, -12))).toBe(12);
  });
});

describe('nearestDistance', () => {
  it('ignores direction and is Infinity for an empty radar', () => {
    expect(nearestDistance([car(1, 12), car(2, -7)])).toBe(7);
    expect(nearestDistance([])).toBe(Infinity);
  });

  it('uses the measured distance for a car on another part of the track', () => {
    expect(
      nearestDistance([car(1, 45, false, { ahead: 2, left: 15.9 })])
    ).toBeCloseTo(Math.hypot(2, 15.9));
  });
});

describe('selectRadarCars and measured cars', () => {
  it('keeps a measured car on the disc whatever its track distance', () => {
    const cars = [car(1, 45, false, { ahead: 2, left: 15.9 }), car(2, 45)];
    expect(selectRadarCars({ cars, focusOnPitRoad: false }, options)).toEqual([
      cars[0],
    ]);
  });

  it('wakes auto-hide for a measured car inside the show distance', () => {
    const measured = car(1, 45, false, { ahead: 2, left: 15.9 });
    expect(
      nextAutoHideVisible(false, nearestDistance([measured]), {
        showDistance: 20,
        hideDistance: 25,
        range: 30,
        carLength: 4.5,
      })
    ).toBe(true);
  });
});

describe('nextAutoHideVisible', () => {
  const thresholds = {
    showDistance: 20,
    hideDistance: 25,
    range: 30,
    carLength: 4.5,
  };

  it('appears at the show distance and leaves past the hide distance', () => {
    expect(nextAutoHideVisible(false, 22, thresholds)).toBe(false);
    expect(nextAutoHideVisible(false, 20, thresholds)).toBe(true);
    expect(nextAutoHideVisible(true, 24, thresholds)).toBe(true);
    expect(nextAutoHideVisible(true, 25.1, thresholds)).toBe(false);
    expect(nextAutoHideVisible(true, Infinity, thresholds)).toBe(false);
  });

  it('never hides inside the show distance, even if set inverted', () => {
    expect(
      nextAutoHideVisible(true, 18, { ...thresholds, hideDistance: 10 })
    ).toBe(true);
  });

  it('keeps both thresholds inside what the disc draws', () => {
    const wide = { ...thresholds, showDistance: 50, hideDistance: 60 };
    // A car at 40 m is off the disc: no waking for it.
    expect(nextAutoHideVisible(false, 40, wide)).toBe(false);
    expect(nextAutoHideVisible(false, 30, wide)).toBe(true);
    // Still sliding off the rim, then gone.
    expect(nextAutoHideVisible(true, 34, wide)).toBe(true);
    expect(nextAutoHideVisible(true, 35, wide)).toBe(false);
  });
});
