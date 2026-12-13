import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  findBundledLmuTrackMap,
  findTinyPedalTrackMap,
  loadLmuTrackMap,
  LmuTrackMapBuilder,
  LmuTrackMapStorage,
  lmuGroundPosition,
  normalizeLmuTrackMap,
  parseTinyPedalTrackMap,
  rotateLmuMapPointCounterClockwise,
  type LmuFieldFrame,
} from './trackMap';

const temporaryDirectories: string[] = [];

/** A 1000 m circle: radius from circumference, positions on the ground plane. */
const TRACK_M = 1000;
const RADIUS_M = TRACK_M / (2 * Math.PI);

const onCircle = (pct: number, offsetM = 0) => {
  const angle = pct * Math.PI * 2;
  const radius = RADIUS_M + offsetM;
  return { x: Math.cos(angle) * radius, z: Math.sin(angle) * radius };
};

interface Car {
  pct: number;
  x: number;
  z: number;
  speed?: number;
  available?: number;
  inPits?: number;
  inGarage?: number;
  /** Metres from the centre path and to the edge, from scoring. */
  pathLateral?: number;
  trackEdge?: number;
}

const carAt = (pct: number, offsetM = 0, extra: Partial<Car> = {}): Car => ({
  pct,
  ...onCircle(pct, offsetM),
  ...extra,
});

const field = (
  cars: readonly Car[],
  trackName = 'Lusail International Circuit'
): LmuFieldFrame => ({
  trackName,
  lapDist: TRACK_M,
  vehTelemetryAvailable: cars.map((car) => car.available ?? 1),
  vehPosX: cars.map((car) => car.x),
  vehPosZ: cars.map((car) => car.z),
  vehSpeed: cars.map((car) => car.speed ?? 40),
  vehInPits: cars.map((car) => car.inPits ?? 0),
  vehInGarageStall: cars.map((car) => car.inGarage ?? 0),
  vehPathLateral: cars.map((car) => car.pathLateral ?? 0),
  vehTrackEdge: cars.map((car) => car.trackEdge ?? 0),
});

const pctsOf = (cars: readonly Car[]): number[] => cars.map((car) => car.pct);

/**
 * Drives `cars` round the circle for at most `maxLaps`, one frame every 16 ms,
 * until the builder returns a map.
 */
const drive = (
  builder: LmuTrackMapBuilder,
  laps: number,
  carCount = 1,
  lapSeconds = 60
): ReturnType<LmuTrackMapBuilder['update']> => {
  const dt = 0.016;
  const frames = Math.ceil((laps * lapSeconds) / dt);
  for (let index = 0; index < frames; index += 1) {
    const seconds = index * dt;
    const cars: Car[] = [];
    for (let car = 0; car < carCount; car += 1) {
      // Spread the cars round the lap so the bins fill from several lines.
      const pct = (seconds / lapSeconds + car * 0.137 + 0.0002) % 1;
      cars.push(carAt(pct));
    }
    const map = builder.update(field(cars), pctsOf(cars));
    if (map) return map;
  }
  return null;
};

/** Every point of a built map, checked to be the circle it was driven. */
const expectCircle = (
  points: readonly { x: number; y: number }[],
  toleranceM = 1
) => {
  const centreX =
    points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const centreY =
    points.reduce((sum, point) => sum + point.y, 0) / points.length;
  const radii = points.map((point) =>
    Math.hypot(point.x - centreX, point.y - centreY)
  );
  const meanRadius =
    radii.reduce((sum, radius) => sum + radius, 0) / radii.length;
  // The map is normalised; map units follow the driven metres, so a one-metre
  // tolerance on the driven circuit scales with the radius.
  const tolerance = (toleranceM / RADIUS_M) * meanRadius;
  for (const radius of radii) {
    expect(Math.abs(radius - meanRadius)).toBeLessThan(tolerance);
  }
  return { centreX, centreY, meanRadius };
};

afterEach(() => {
  temporaryDirectories
    .splice(0)
    .forEach((directory) =>
      fs.rmSync(directory, { recursive: true, force: true })
    );
});

describe('LMU track map', () => {
  it('uses LMU X and negated Z as the ground plane', () => {
    expect(lmuGroundPosition([12, 99, -34])).toEqual({ x: 12, y: 34 });
  });

  it('rotates LMU map coordinates 90 degrees counter-clockwise on screen', () => {
    expect(rotateLmuMapPointCounterClockwise({ x: 12, y: 34 })).toEqual({
      x: 34,
      y: -12,
    });
    expect(
      rotateLmuMapPointCounterClockwise({ x: 12, y: 0, distance: 5 })
    ).toEqual({ x: 0, y: -12, distance: 5 });
  });

  it('turns a wide track into a tall one and keeps markers on the rotated path', () => {
    const map = normalizeLmuTrackMap(
      [
        { x: 0, y: 0, distance: 0 },
        { x: 1000, y: 0, distance: 1000 },
        { x: 1000, y: 100, distance: 1100 },
        { x: 0, y: 100, distance: 1200 },
        { x: 0, y: 0, distance: 1300 },
      ],
      1300
    );
    const points = map.active.trackPathPoints;
    const width =
      Math.max(...points.map((p) => p.x)) - Math.min(...points.map((p) => p.x));
    const height =
      Math.max(...points.map((p) => p.y)) - Math.min(...points.map((p) => p.y));

    expect(height).toBeGreaterThan(width);
    expect(map.startFinish.point).toMatchObject({
      x: points[0].x,
      y: points[0].y,
    });
    expect(map.active.inside.startsWith(`M${points[0].x},${points[0].y}`)).toBe(
      true
    );
  });

  it('normalizes and centers coordinates in the track canvas', () => {
    const map = normalizeLmuTrackMap(
      [
        { x: -100, y: -50, distance: 0 },
        { x: 100, y: -50, distance: 250 },
        { x: 100, y: 50, distance: 500 },
        { x: -100, y: 50, distance: 750 },
        { x: -100, y: -50, distance: 1000 },
      ],
      1000
    );

    expect(map.active.trackPathPoints).toHaveLength(512);
    expect(
      map.active.trackPathPoints.every(
        ({ x, y }) => x >= 80 && x <= 1840 && y >= 80 && y <= 1000
      )
    ).toBe(true);
    expect(map.active.inside).toMatch(/^M.+ Z$/);
    expect(map.startFinish.point.length).toBe(0);
    expect(map.orientation).toBe('lmu-ccw-v1');
  });

  it('builds the driven circuit, from the cars on track', () => {
    const builder = new LmuTrackMapBuilder();
    const map = drive(builder, 1.1);

    expect(map?.active.trackPathPoints).toHaveLength(512);
    expectCircle(map?.active.trackPathPoints ?? []);
    expect(builder.progress()).toBe(1);
  });

  it('completes a solo lap in about one lap', () => {
    const builder = new LmuTrackMapBuilder();
    // At 16.7 m/s a lap is a minute; 1.1 laps must be enough.
    expect(drive(builder, 1.1, 1)).not.toBeNull();
  });

  it('completes from several cars sooner than one car would', () => {
    const builder = new LmuTrackMapBuilder();
    let frames = 0;
    const dt = 0.016;
    for (let index = 0; index < 4000; index += 1) {
      const seconds = index * dt;
      const cars = Array.from({ length: 6 }, (_, car) =>
        carAt((seconds / 60 + car * 0.137 + 0.0002) % 1)
      );
      frames += 1;
      if (builder.update(field(cars), pctsOf(cars))) break;
    }
    // Six cars go a sixth of a lap each: well inside a lap of the leader.
    expect(frames * dt).toBeLessThan(30);
  });

  it('leaves out cars that are not placed, not moving, or off circuit', () => {
    const builder = new LmuTrackMapBuilder();
    const bad: Car[] = [
      carAt(0, 0, { available: 0 }),
      carAt(0, 0, { inPits: 1 }),
      carAt(0, 0, { inGarage: 1 }),
      carAt(0.2, 0, { speed: 2 }),
      carAt(-1),
      carAt(0),
      carAt(1),
    ];
    expect(builder.update(field(bad), pctsOf(bad))).toBeNull();
    expect(builder.progress()).toBe(0);

    // A frozen car keeps its place in the previous frame, so it is not a
    // sample however many frames go by.
    const frozen = [carAt(0.3)];
    builder.update(field(frozen), pctsOf(frozen));
    const progress = builder.progress();
    expect(progress).toBeGreaterThan(0);
    for (let index = 0; index < 50; index += 1) {
      expect(builder.update(field(frozen), pctsOf(frozen))).toBeNull();
    }
    // One bin, one sample: nothing more is added.
    expect(builder.progress()).toBe(progress);
  });

  it('keeps the points a car publishes as it crosses scoring’s line hold', () => {
    // Immediately after the line LMU's own scoring fraction can sit at zero
    // while the refined fraction keeps advancing. Those positions are the
    // start of the lap and must be sampled.
    const builder = new LmuTrackMapBuilder();
    const map = drive(builder, 1.1);
    const points = map?.active.trackPathPoints ?? [];
    const { centreX, centreY } = expectCircle(points);
    const start = points[0];
    const trueStart = onCircle(0);
    expect(
      Math.atan2(start.y - centreY, start.x - centreX) -
        Math.atan2(trueStart.z, trueStart.x)
    ).toBeLessThan(0.01);
  });

  it('is not displaced by cars scoring has not placed', () => {
    const builder = new LmuTrackMapBuilder();
    let map = null;
    const dt = 0.016;
    for (let index = 0; index < 4200 && !map; index += 1) {
      const seconds = index * dt;
      // Twenty cars frozen at the line by scoring, 150 m short of it, while
      // one car drives the circuit.
      const unplaced = Array.from({ length: 20 }, () => carAt(0, -150));
      const driver = carAt((seconds / 60 + 0.0002) % 1);
      const cars = [...unplaced, driver];
      map = builder.update(field(cars), pctsOf(cars));
    }
    const points = map?.active.trackPathPoints ?? [];
    const { centreX, centreY } = expectCircle(points);
    const start = points[0];
    const trueStart = onCircle(0);
    expect(
      Math.atan2(start.y - centreY, start.x - centreX) -
        Math.atan2(trueStart.z, trueStart.x)
    ).toBeLessThan(0.01);
  });

  it('interpolates a genuinely empty bin between sampled ones', () => {
    const builder = new LmuTrackMapBuilder();
    // Three single bins nobody happened to be in: bridged from either side.
    const missing = new Set([100, 200, 300]);
    const bins = Array.from({ length: 512 }, (_, bin) => bin).filter(
      (bin) => !missing.has(bin)
    );
    const cars = bins.map((bin) => carAt((bin + 0.25) / 512));
    const map = builder.update(field(cars), pctsOf(cars));
    expect(map).not.toBeNull();
    expectCircle(map?.active.trackPathPoints ?? []);
  });

  it('refuses a long gap until later laps cover it', () => {
    const builder = new LmuTrackMapBuilder();
    const allBins = Array.from({ length: 512 }, (_, bin) => bin);
    const missing = new Set([100, 101, 102, 103]);
    const cover = (bins: number[]) => {
      const cars = bins.map((bin) => carAt((bin + 0.25) / 512));
      return { cars, pcts: pctsOf(cars) };
    };

    const gapped = cover(allBins.filter((bin) => !missing.has(bin)));
    expect(builder.update(field(gapped.cars), gapped.pcts)).toBeNull();
    // Three empty bins in a row would be bridged; four are too many.
    expect(builder.progress()).toBeGreaterThan(0.97);
    const filled = cover([...missing]);
    expect(builder.update(field(filled.cars), filled.pcts)).not.toBeNull();
  });

  it('throws away a shape that teleports, reports why and starts again', () => {
    const builder = new LmuTrackMapBuilder();
    const onReject = vi.fn();
    const everyBin = Array.from({ length: 512 }, (_, bin) => bin);
    const straight = everyBin.map((bin) => carAt((bin + 0.25) / 512));
    // One bin a long way off the circle: a spur no circuit has.
    const spur = carAt(120.5 / 512, 60);
    straight[120] = spur;
    expect(
      builder.update(field(straight), pctsOf(straight), onReject)
    ).toBeNull();
    expect(onReject).toHaveBeenCalledWith('jump');
    // The samples went with it: the next attempt starts from nothing.
    expect(builder.progress()).toBe(0);

    const clean = everyBin.map((bin) => carAt((bin + 0.25) / 512));
    expect(builder.update(field(clean), pctsOf(clean))).not.toBeNull();
  });

  it('starts the samples over when the track changes', () => {
    const builder = new LmuTrackMapBuilder();
    const half = Array.from({ length: 256 }, (_, bin) =>
      carAt((bin + 0.25) / 512)
    );
    builder.update(field(half), pctsOf(half));
    expect(builder.progress()).toBeGreaterThan(0.4);
    const other = [carAt(0.2)];
    expect(
      builder.update(
        field(other, 'Sebring International Raceway'),
        pctsOf(other)
      )
    ).toBeNull();
    expect(builder.progress()).toBeLessThan(0.01);
  });

  it.each([1, -1])(
    'does not save a runoff as part of the circuit (%i side)',
    (side) => {
      const builder = new LmuTrackMapBuilder();
      const dt = 0.016;
      const lapSeconds = 60;
      const perLap = Math.floor(lapSeconds / dt);
      // One long paved runoff a fifth of the way round: far outside the track
      // edge, but neither in the pits nor off the world. The sim's edge is
      // signed like the lateral offset, so both sides are checked.
      for (let index = 0; index < perLap; index += 1) {
        const pct = (index * dt) / lapSeconds;
        const wide = pct >= 0.3 && pct < 0.5;
        const car = carAt(pct, wide ? 25 : 0, {
          pathLateral: side * (wide ? 25 : 0.4),
          trackEdge: side * 8,
        });
        expect(builder.update(field([car]), pctsOf([car]))).toBeNull();
      }
      // The stretch across the runoff was not taken, so the lap is not
      // complete.
      expect(builder.progress()).toBeLessThan(0.9);

      // A clean lap fills it in, and the map is the circuit.
      let map = null;
      for (let index = 0; index < perLap && !map; index += 1) {
        const pct = (index * dt) / lapSeconds;
        const car = carAt(pct, 0, { pathLateral: 0.4, trackEdge: 8 });
        map = builder.update(field([car]), pctsOf([car]));
      }
      expect(map).not.toBeNull();
      expectCircle(map?.active.trackPathPoints ?? []);
    }
  );

  it('asks nothing of lap times or lap validity', () => {
    // The frame the builder takes has no lap time or validity in it at all:
    // a circuit is built from positions, whether or not any lap was timed.
    const builder = new LmuTrackMapBuilder();
    expect('vehLastLapTime' in field([carAt(0.5)])).toBe(false);
    expect(drive(builder, 1.1)).not.toBeNull();
  });

  it('parses TinyPedal raw map coordinates', () => {
    const points = Array.from(
      { length: 20 },
      (_, index) => `${index},${index % 2}`
    ).join(' ');
    const map = parseTinyPedalTrackMap(
      `<svg><polyline id="map" points="${points}"/></svg>`
    );

    expect(map?.active.trackPathPoints).toHaveLength(512);
  });

  it('matches TinyPedal SVG names without accents or punctuation', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tinypedal-'));
    temporaryDirectories.push(directory);
    const points = Array.from(
      { length: 20 },
      (_, index) => `${index},${index % 2}`
    ).join(' ');
    fs.writeFileSync(
      path.join(directory, 'Autódromo José Carlos Pace.svg'),
      `<svg><polyline id="map" points="${points}"/></svg>`
    );

    expect(
      (await findTinyPedalTrackMap('Autodromo Jose Carlos Pace', [directory]))
        ?.filePath
    ).toBe(path.join(directory, 'Autódromo José Carlos Pace.svg'));
  });

  it.each([
    'Algarve International Circuit',
    'Autodromo Enzo e Dino Ferrari',
    'Autodromo Nazionale Monza',
    'Autódromo José Carlos Pace',
    'Bahrain Endurance Circuit',
    'Bahrain International Circuit',
    'Bahrain Outer Circuit',
    'Bahrain Paddock Circuit',
    'Circuit de Barcelona',
    'Circuit de la Sarthe',
    'Circuit de la Sarthe Mulsanne',
    'Circuit de Spa-Francorchamps',
    'Circuit of the Americas',
    'COTA National Circuit',
    'Daytona International Speedway Road Course',
    'Fuji Speedway',
    'Fuji Speedway Classic',
    'Lusail International Circuit',
    'Lusail Short Circuit',
    'Monza Curva Grande Circuit',
    'Paul Ricard - 1A',
    'Paul Ricard - 1A-V2',
    'Paul Ricard - 1A-V2-Short',
    'Paul Ricard - 3A',
    'Paul Ricard - ELMS',
    'Sebring International Raceway',
    'Sebring School Circuit',
    'Silverstone Grand Prix Circuit - WEC',
    'Silverstone International Circuit',
    'Silverstone National Circuit',
    'WeatherTech Raceway Laguna Seca',
  ])('loads the bundled TinyPedal map for %s', (trackName) => {
    const map = findBundledLmuTrackMap(trackName);

    expect(map?.orientation).toBe('lmu-ccw-v1');
    expect(map?.active.trackPathPoints).toHaveLength(512);
  });

  it.each([
    'Algarve International Circuit',
    'Autodromo Enzo e Dino Ferrari',
    'Autodromo Nazionale Monza',
    'Autódromo José Carlos Pace',
    'Circuit de Barcelona',
    'Circuit de la Sarthe',
    'Circuit de la Sarthe Mulsanne',
    'Circuit de Spa-Francorchamps',
    'Circuit of the Americas',
    'Daytona International Speedway Road Course',
    'Sebring International Raceway',
    'Silverstone Grand Prix Circuit - WEC',
    'WeatherTech Raceway Laguna Seca',
  ])('attaches trustworthy turn metadata for %s', (trackName) => {
    expect(findBundledLmuTrackMap(trackName)?.turns?.length).toBeGreaterThan(0);
  });

  it('loads bundled maps through tolerant aliases', () => {
    expect(findBundledLmuTrackMap('Portimão')).not.toBeNull();
    expect(findBundledLmuTrackMap('Qatar')).not.toBeNull();
    expect(
      findBundledLmuTrackMap('Bahrain International Endurance Circuit')
    ).not.toBeNull();
    expect(findBundledLmuTrackMap('Fuji Classic')).not.toBeNull();
  });

  it('loads bundled maps with iRacing-style turn labels', () => {
    const map = findBundledLmuTrackMap('Autodromo Nazionale Monza');

    expect(map?.turns?.some((turn) => turn.content === '1')).toBe(true);
    expect(
      map?.turns?.some((turn) => turn.content?.includes('Parabolica'))
    ).toBe(true);
  });

  it('loads storage before bundled maps and bundled maps before TinyPedal', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'irdashies-lmu-'));
    temporaryDirectories.push(directory);
    const storage = new LmuTrackMapStorage(path.join(directory, 'maps.json'));
    const stored = normalizeLmuTrackMap(
      [
        { x: 0, y: 0, distance: 0 },
        { x: 100, y: 0, distance: 500 },
        { x: 0, y: 0, distance: 1000 },
      ],
      1000
    );
    await storage.save('Silverstone Circuit', stored);
    const points = Array.from(
      { length: 20 },
      (_, index) => `${index},${index % 2}`
    ).join(' ');
    fs.writeFileSync(
      path.join(directory, 'Silverstone Circuit.svg'),
      `<svg><polyline id="map" points="${points}"/></svg>`
    );
    fs.writeFileSync(
      path.join(directory, 'Monza.svg'),
      `<svg><polyline id="map" points="${points}"/></svg>`
    );

    expect(
      await loadLmuTrackMap('Silverstone Circuit', storage, [directory])
    ).toMatchObject({ map: stored, source: 'storage' });
    expect((await loadLmuTrackMap('Monza', storage, [directory]))?.source).toBe(
      'bundled'
    );
  });

  it('persists maps by exact LMU track name', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'irdashies-lmu-'));
    temporaryDirectories.push(directory);
    const storage = new LmuTrackMapStorage(path.join(directory, 'maps.json'));
    const map = normalizeLmuTrackMap(
      [
        { x: 0, y: 0, distance: 0 },
        { x: 100, y: 0, distance: 500 },
        { x: 0, y: 0, distance: 1000 },
      ],
      1000
    );

    fs.writeFileSync(path.join(directory, 'maps.json'), '[]');
    await storage.save('Autódromo José Carlos Pace', map);

    expect(await storage.load('Autódromo José Carlos Pace')).toEqual(map);
    expect(await storage.load('Lusail International Circuit')).toBeNull();
  });
});

/**
 * A maps file records every circuit the user has driven. It is recovered from
 * the copy beside it when the file no longer reads, and a file that cannot be
 * read -- a scanner holding it, say -- is never written over: an empty store
 * rebuilt from one save would cost every map saved before.
 */
describe('LMU track map storage', () => {
  const map = () =>
    normalizeLmuTrackMap(
      [
        { x: 0, y: 0, distance: 0 },
        { x: 100, y: 0, distance: 500 },
        { x: 0, y: 0, distance: 1000 },
      ],
      1000
    );

  const folder = () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'irdashies-lmu-'));
    temporaryDirectories.push(directory);
    return path.join(directory, 'maps.json');
  };

  const store = (file: string, entries: Record<string, unknown>) =>
    fs.writeFileSync(file, JSON.stringify(entries));

  /** The read of `match` fails with `code` every time. */
  const lockRead = (match: string, code: string) => {
    const original = fs.promises.readFile;
    vi.spyOn(fs.promises, 'readFile').mockImplementation(((
      filePath: unknown,
      options?: unknown
    ) => {
      if (filePath === match) {
        return Promise.reject(Object.assign(new Error(code), { code }));
      }
      return original(filePath as never, options as never);
    }) as unknown as typeof fs.promises.readFile);
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads a map from the copy beside a broken file', async () => {
    const file = folder();
    fs.writeFileSync(file, '{"Autódromo":');
    store(`${file}.bak`, { 'Autódromo José Carlos Pace': map() });

    const storage = new LmuTrackMapStorage(file);

    expect(await storage.load('Autódromo José Carlos Pace')).toEqual(map());
  });

  it('writes on top of the copy beside a broken file, and leaves it alone', async () => {
    const file = folder();
    fs.writeFileSync(file, '[]');
    store(`${file}.bak`, { A: map() });

    const storage = new LmuTrackMapStorage(file);
    await storage.save('B', map());

    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({
      A: map(),
      B: map(),
    });
    expect(JSON.parse(fs.readFileSync(`${file}.bak`, 'utf8'))).toEqual({
      A: map(),
    });
  });

  it('keeps its backup when a save cannot replace the file', async () => {
    const file = folder();
    fs.writeFileSync(file, '[]');
    store(`${file}.bak`, { A: map() });
    const original = fs.promises.rename;
    let refusals = 1;
    vi.spyOn(fs.promises, 'rename').mockImplementation(((from, to) => {
      if (to === file && refusals > 0) {
        refusals -= 1;
        return Promise.reject(
          Object.assign(new Error('refused'), { code: 'EPERM' })
        );
      }
      return original(from, to);
    }) as typeof fs.promises.rename);

    const storage = new LmuTrackMapStorage(file);
    await expect(storage.save('B', map())).rejects.toThrow();

    expect(fs.readFileSync(file, 'utf8')).toBe('[]');
    expect(JSON.parse(fs.readFileSync(`${file}.bak`, 'utf8'))).toEqual({
      A: map(),
    });

    await storage.save('B', map());
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({
      A: map(),
      B: map(),
    });
  });

  it.each(['EBUSY', 'EPERM'])(
    'writes nothing when the file cannot be read (%s)',
    async (code) => {
      const file = folder();
      store(file, { A: map() });
      lockRead(file, code);
      const storage = new LmuTrackMapStorage(file);

      await expect(storage.save('B', map())).rejects.toThrow();
      expect(await storage.load('A')).toBeNull();

      vi.restoreAllMocks();
      expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ A: map() });
      await storage.save('B', map());
      expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({
        A: map(),
        B: map(),
      });
    }
  );

  it('writes nothing when the copy beside a broken file cannot be read', async () => {
    const file = folder();
    fs.writeFileSync(file, '{"A":');
    store(`${file}.bak`, { A: map() });
    lockRead(`${file}.bak`, 'EBUSY');
    const storage = new LmuTrackMapStorage(file);

    await expect(storage.save('B', map())).rejects.toThrow();
    expect(await storage.load('A')).toBeNull();

    vi.restoreAllMocks();
    expect(fs.readFileSync(file, 'utf8')).toBe('{"A":');
    await storage.save('B', map());
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({
      A: map(),
      B: map(),
    });
  });

  it('writes nothing when the file is a folder', async () => {
    const file = folder();
    fs.mkdirSync(file);
    const storage = new LmuTrackMapStorage(file);

    await expect(storage.save('B', map())).rejects.toThrow();

    expect(fs.statSync(file).isDirectory()).toBe(true);
    expect(
      fs.readdirSync(path.dirname(file)).filter((name) => name.endsWith('.tmp'))
    ).toHaveLength(0);
  });

  it('does not bring back a file that was removed', async () => {
    const file = folder();
    store(`${file}.bak`, { A: map() });
    const storage = new LmuTrackMapStorage(file);

    expect(await storage.load('A')).toBeNull();
    await storage.save('B', map());

    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ B: map() });
  });

  it('starts over when neither copy can be read as maps', async () => {
    const file = folder();
    fs.writeFileSync(file, '{"A":');
    const storage = new LmuTrackMapStorage(file);

    await storage.save('B', map());

    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ B: map() });
  });

  it('runs two instances’ saves one after the other', async () => {
    const file = folder();
    const first = new LmuTrackMapStorage(file);
    const second = new LmuTrackMapStorage(file);

    await Promise.all([first.save('A', map()), second.save('B', map())]);

    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({
      A: map(),
      B: map(),
    });
  });
});
