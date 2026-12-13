import { describe, expect, it } from 'vitest';
import type { Session, Telemetry } from '@irdashies/types';
import lmuRace from '../../../test-data/fixtures/lmu-race-laguna-seca.json';
import { RadarProcessor } from './RadarProcessor';

/**
 * The radar on a recorded Le Mans Ultimate race: Laguna Seca, 38 cars in
 * three classes, cut from the curated tape. The frames go through the real
 * processor, with the session mapping the LMU bridge publishes, so this is
 * the data path the widget gets under LMU.
 */

interface Fixture {
  session: unknown;
  frames: Record<string, unknown>[];
}

const race = lmuRace as unknown as Fixture;

/** A fixture frame as the bridge publishes it: bare values inside `value`. */
const telemetryFrom = (frame: Record<string, unknown>): Telemetry =>
  Object.fromEntries(
    Object.entries(frame).map(([name, entry]) => [
      name,
      { value: Array.isArray(entry) ? entry : [entry] },
    ])
  ) as unknown as Telemetry;

const createProcessor = (): RadarProcessor => {
  const processor = new RadarProcessor();
  processor.init(race.session as Session);
  return processor;
};

const play = (processor: RadarProcessor) => {
  for (const frame of race.frames) processor.onFrame(telemetryFrom(frame));
};

describe('the radar on a recorded LMU race', () => {
  it('reads the track from the session LMU sent', () => {
    const processor = createProcessor();
    play(processor);

    expect(processor.snapshot().trackLength).toBeCloseTo(3590.35, 1);
  });

  it('measures the cars around the player along the track', () => {
    const processor = createProcessor();
    play(processor);

    const { cars, focusCarIdx } = processor.snapshot();
    expect(focusCarIdx).toBe(0);
    expect(cars.length).toBeGreaterThan(0);

    // Every car is inside the radar's range, and its distance is a signed
    // gap from the player, not an absolute position on the lap.
    for (const car of cars) {
      expect(Math.abs(car.dist)).toBeLessThanOrEqual(400);
      expect(Number.isFinite(car.dist)).toBe(true);
    }
    expect(cars.some((car) => car.dist > 0)).toBe(true);
    expect(cars.some((car) => car.dist < 0)).toBe(true);
  });

  it('carries the pit and off-track state of each car', () => {
    const processor = createProcessor();
    play(processor);

    const { cars } = processor.snapshot();
    // The recording has everyone running on the road; the fields arrive all
    // the same, from LMU's pit flags and track location.
    for (const car of cars) {
      expect(car.onPitRoad).toBe(false);
      expect(car.offTrack).toBe(false);
    }
  });

  it("passes on the sim's own offset for the cars it measures", () => {
    const processor = createProcessor();
    play(processor);

    const measured = processor
      .snapshot()
      .cars.filter((car) => car.laneSource === 'world');
    expect(measured.length).toBeGreaterThan(0);
    for (const car of measured) {
      expect(car.measured).not.toBeNull();
      expect(Number.isFinite(car.measured?.ahead)).toBe(true);
      expect(Number.isFinite(car.measured?.left)).toBe(true);
      // The gate: only the cars close enough for LMU to measure them.
      expect(
        Math.hypot(car.measured?.ahead ?? 0, car.measured?.left ?? 0)
      ).toBeLessThanOrEqual(20 + 1e-6);
    }
  });
});
