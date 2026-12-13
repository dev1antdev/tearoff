import { describe, expect, it } from 'vitest';
import type { RadarDrawCar } from './radarDrawTypes';
import { RADAR_FADE_S, RadarCarSmoother } from './radarSmoothing';

const PAINT_S = 1 / 60;
/** Snapshot cadence of the radar processor. */
const SNAPSHOT_S = 0.04;

const drawCar = (
  dist: number,
  lateral: number,
  relativeSpeed = 0,
  measured = false
): RadarDrawCar => ({
  carIdx: 1,
  dist,
  lateral,
  relativeSpeed,
  lane: 0,
  offTrack: false,
  length: 4.5,
  width: 1.9,
  fill: '#fff',
  textColor: '#000',
  label: '1',
  measured,
});

describe('RadarCarSmoother', () => {
  it('draws steady motion exactly, at any snapshot arrival phase', () => {
    for (const phaseS of [0, 0.005, 0.011]) {
      const smoother = new RadarCarSmoother();
      const trueAt = (t: number) => 100 - 20 * t;
      let lastKey = Number.NaN;
      for (let paint = 0; paint <= 120; paint += 1) {
        const paintS = paint * PAINT_S;
        // The newest snapshot at this paint, and the target the display
        // extrapolates from it: exact for constant speed.
        const index = Math.floor((paintS - phaseS) / SNAPSHOT_S);
        const snapshotS = phaseS + index * SNAPSHOT_S;
        const key = index;
        if (index !== lastKey) lastKey = key;
        const car = drawCar(
          trueAt(snapshotS) + -20 * (paintS - snapshotS),
          0,
          -20
        );
        const drawn = smoother.update([car], key, paintS);
        expect(drawn[0].dist).toBeCloseTo(trueAt(paintS), 6);
      }
    }
  });

  it('spreads a two-metre correction instead of jumping', () => {
    const smoother = new RadarCarSmoother();
    let t = 0;
    smoother.update([drawCar(100, 0)], 'snapshot-1', t);

    const stepped = smoother.update(
      [drawCar(98, 0)],
      'snapshot-2',
      t + PAINT_S
    );
    // The paint after the step still shows the old place.
    expect(stepped[0].dist).toBeCloseTo(100, 1);

    let drawn = stepped;
    while (t < 0.4) {
      t += PAINT_S;
      drawn = smoother.update([drawCar(98, 0)], 'snapshot-2', t);
    }
    expect(Math.abs(drawn[0].dist - 98)).toBeLessThan(0.05);
  });

  it('snaps a same-source jump that can only be a teleport', () => {
    const smoother = new RadarCarSmoother();
    smoother.update([drawCar(100, 0)], 'snapshot-1', 0);
    smoother.update([drawCar(100, 0)], 'snapshot-1', PAINT_S);
    const drawn = smoother.update([drawCar(140, 0)], 'snapshot-2', PAINT_S * 2);
    expect(drawn[0].dist).toBeCloseTo(140);
  });

  it('glides a source switch over several snapshots, never more than 1.5 m a paint', () => {
    const smoother = new RadarCarSmoother();
    let t = 0;
    smoother.update([drawCar(20, 0, 0, false)], 'snapshot-0', t);
    t += PAINT_S;
    smoother.update([drawCar(20, 0, 0, false)], 'snapshot-0', t);

    // The estimate had the car in our lane; the sim measures it sixteen
    // metres to the side. Fresh snapshots keep arriving while it settles.
    let previous = 0;
    let largestStep = 0;
    for (let paint = 0; paint < 60; paint += 1) {
      t += PAINT_S;
      const key = `snapshot-${Math.floor(paint / 3) + 1}`;
      const drawn = smoother.update([drawCar(17, 16, 0, true)], key, t)[0];
      largestStep = Math.max(largestStep, Math.abs(drawn.lateral - previous));
      previous = drawn.lateral;
    }
    expect(largestStep).toBeLessThanOrEqual(1.5 + 1e-9);
    expect(Math.abs(previous - 16)).toBeLessThan(0.2);
  });

  it('does not snap a settling correction when the next snapshot arrives', () => {
    const smoother = new RadarCarSmoother();
    let t = 0;
    smoother.update([drawCar(20, 0, 0, false)], 'snapshot-0', t);
    t += PAINT_S;
    smoother.update([drawCar(20, 0, 0, false)], 'snapshot-0', t);
    t += PAINT_S;
    const first = smoother.update(
      [drawCar(20, 16, 0, true)],
      'snapshot-1',
      t
    )[0];
    t += PAINT_S;
    const second = smoother.update(
      [drawCar(20, 16, 0, true)],
      'snapshot-2',
      t
    )[0];
    // Most of the sixteen metres is still to close, and it must close at the
    // per-paint pace rather than in one jump.
    expect(Math.abs(second.lateral - first.lateral)).toBeLessThanOrEqual(
      1.5 + 1e-9
    );
    expect(second.lateral).toBeLessThan(5);
  });

  it('fades a car in and back out', () => {
    const smoother = new RadarCarSmoother();
    let t = 0;
    let alpha =
      smoother.update([drawCar(10, 0)], 'snapshot-1', t)[0].alpha ?? 0;
    expect(alpha).toBe(0);
    while (alpha < 1 && t < 1) {
      t += PAINT_S;
      alpha = smoother.update([drawCar(10, 0)], 'snapshot-1', t)[0].alpha ?? 0;
    }
    expect(alpha).toBe(1);
    expect(t).toBeLessThanOrEqual(RADAR_FADE_S + 2 * PAINT_S);

    let leaving = smoother.update([], 'snapshot-2', t + PAINT_S);
    expect(leaving).toHaveLength(1);
    expect(leaving[0].leaving).toBe(true);
    expect(leaving[0].warnable).toBe(false);
    while (leaving.length > 0 && t < 1) {
      t += PAINT_S;
      leaving = smoother.update([], 'snapshot-2', t);
    }
    expect(leaving).toHaveLength(0);
  });

  it('starts afresh after a reset', () => {
    const smoother = new RadarCarSmoother();
    smoother.update([drawCar(10, 0)], 'snapshot-1', 0);
    smoother.reset();
    const drawn = smoother.update([drawCar(10, 0)], 'snapshot-1', PAINT_S);
    expect(drawn[0].alpha).toBe(0);
  });

  it('starts afresh after a stall', () => {
    const smoother = new RadarCarSmoother();
    smoother.update([drawCar(100, 0)], 'snapshot-1', 0);
    smoother.update([drawCar(100, 0)], 'snapshot-1', PAINT_S);
    const drawn = smoother.update([drawCar(50, 0)], 'snapshot-1', 1);
    expect(drawn[0].dist).toBeCloseTo(50);
  });
});
