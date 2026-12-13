import fsp from 'node:fs/promises';
import path from 'node:path';
import type { LmuTrackMap } from '@irdashies/types';
import { isJsonObject, writeFileAtomically } from '../storage/storage';
import logger from '../logger';
import bundledTrackMaps from './lmu-track-maps.json';

const WIDTH = 1920;
const HEIGHT = 1080;
const MARGIN = 80;
const RESAMPLED_POINTS = 512;
const MIN_RECORDED_POINTS = 20;

interface RecordedPoint {
  x: number;
  y: number;
  distance: number;
}

const finite = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value);

export function lmuGroundPosition(
  position: ArrayLike<number>
): { x: number; y: number } | null {
  const x = position[0];
  const z = position[2];
  return finite(x) && finite(z) ? { x, y: -z } : null;
}

// Canvas y grows downward, so a counter-clockwise turn on screen is (x, y) -> (y, -x).
export const rotateLmuMapPointCounterClockwise = <
  T extends { x: number; y: number },
>(
  point: T
): T => ({ ...point, x: point.y, y: -point.x });

function interpolatePoint(
  points: readonly RecordedPoint[],
  distance: number
): RecordedPoint {
  let upper = 1;
  while (upper < points.length && points[upper].distance < distance) upper++;
  const high = points[Math.min(upper, points.length - 1)];
  const low = points[Math.max(0, upper - 1)];
  const span = high.distance - low.distance;
  const amount = span > 0 ? (distance - low.distance) / span : 0;
  return {
    x: low.x + (high.x - low.x) * amount,
    y: low.y + (high.y - low.y) * amount,
    distance,
  };
}

export function normalizeLmuTrackMap(
  recorded: readonly RecordedPoint[],
  trackLength: number
): LmuTrackMap {
  const points = Array.from({ length: RESAMPLED_POINTS }, (_, index) =>
    rotateLmuMapPointCounterClockwise(
      interpolatePoint(recorded, (trackLength * index) / RESAMPLED_POINTS)
    )
  );
  const minX = Math.min(...points.map((point) => point.x));
  const maxX = Math.max(...points.map((point) => point.x));
  const minY = Math.min(...points.map((point) => point.y));
  const maxY = Math.max(...points.map((point) => point.y));
  const scale = Math.min(
    (WIDTH - MARGIN * 2) / Math.max(1, maxX - minX),
    (HEIGHT - MARGIN * 2) / Math.max(1, maxY - minY)
  );
  const offsetX = (WIDTH - (maxX - minX) * scale) / 2;
  const offsetY = (HEIGHT - (maxY - minY) * scale) / 2;
  const normalized = points.map((point) => ({
    x: Number(((point.x - minX) * scale + offsetX).toFixed(2)),
    y: Number(((point.y - minY) * scale + offsetY).toFixed(2)),
  }));
  const inside = normalized
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x},${point.y}`)
    .join(' ');
  const first = normalized[0];

  return {
    orientation: 'lmu-ccw-v1',
    active: {
      inside: `${inside} Z`,
      outside: `${inside} Z`,
      trackPathPoints: normalized,
      totalLength: normalized.length - 1,
    },
    startFinish: {
      line: `M${first.x},${first.y - 30} L${first.x},${first.y + 30}`,
      point: { ...first, length: 0 },
      direction: 'anticlockwise',
    },
  };
}

/** A track name without case, accents or punctuation, to match files by. */
export const normalizeTrackName = (value: string) =>
  value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');

const BUNDLED_LMU_ALIASES: Record<string, string> = {
  portimao: 'Algarve International Circuit',
  autodromointernacionaldoalgarve: 'Algarve International Circuit',
  imola: 'Autodromo Enzo e Dino Ferrari',
  interlagos: 'Autódromo José Carlos Pace',
  monza: 'Autodromo Nazionale Monza',
  barcelona: 'Circuit de Barcelona',
  circuitdecatalunya: 'Circuit de Barcelona',
  circuitdebarcelonacatalunya: 'Circuit de Barcelona',
  lemans: 'Circuit de la Sarthe',
  circuitdes24heuresdumans: 'Circuit de la Sarthe',
  lemansnochicane: 'Circuit de la Sarthe Mulsanne',
  circuitdelasarthemulsannenochicanes: 'Circuit de la Sarthe Mulsanne',
  cota: 'Circuit of the Americas',
  spa: 'Circuit de Spa-Francorchamps',
  spafrancorchamps: 'Circuit de Spa-Francorchamps',
  spaendurancelayout: 'Circuit de Spa-Francorchamps',
  fuji: 'Fuji Speedway',
  fujiclassic: 'Fuji Speedway Classic',
  qatar: 'Lusail International Circuit',
  lusail: 'Lusail International Circuit',
  paulricard: 'Paul Ricard - ELMS',
  circuitpaulricard: 'Paul Ricard - ELMS',
  sebring: 'Sebring International Raceway',
  silverstone: 'Silverstone Grand Prix Circuit - WEC',
  silverstonegrandprix: 'Silverstone Grand Prix Circuit - WEC',
  bahrain: 'Bahrain International Circuit',
  bahraininternationalendurancecircuit: 'Bahrain Endurance Circuit',
  bahraininternationaloutercircuit: 'Bahrain Outer Circuit',
  bahraininternationalpaddockcircuit: 'Bahrain Paddock Circuit',
  daytona: 'Daytona International Speedway Road Course',
  lagunaseca: 'WeatherTech Raceway Laguna Seca',
};

export function findBundledLmuTrackMap(trackName: string): LmuTrackMap | null {
  const normalized = normalizeTrackName(trackName);
  if (!normalized) return null;
  const maps = bundledTrackMaps as unknown as Record<string, LmuTrackMap>;
  const exactTitle = Object.keys(maps).find(
    (title) => normalizeTrackName(title) === normalized
  );
  const alias = BUNDLED_LMU_ALIASES[normalized];
  const partialTitle = Object.keys(maps)
    .filter((title) => {
      const candidate = normalizeTrackName(title);
      return candidate.includes(normalized) || normalized.includes(candidate);
    })
    .sort(
      (a, b) => normalizeTrackName(b).length - normalizeTrackName(a).length
    )[0];
  return maps[exactTitle ?? alias ?? partialTitle] ?? null;
}

export function parseTinyPedalTrackMap(svg: string): LmuTrackMap | null {
  const pointsAttribute = svg.match(
    /<polyline\b[^>]*\bid=["']map["'][^>]*\bpoints=["']([^"']+)["']/i
  )?.[1];
  if (!pointsAttribute) return null;

  const coordinates = pointsAttribute
    .trim()
    .split(/\s+/)
    .map((pair) => pair.split(',').map(Number))
    .filter(
      (pair): pair is [number, number] =>
        pair.length === 2 && pair.every(Number.isFinite)
    );
  if (coordinates.length < MIN_RECORDED_POINTS) return null;

  let distance = 0;
  const recorded = coordinates.map(([x, y], index) => {
    if (index > 0) {
      const [previousX, previousY] = coordinates[index - 1];
      distance += Math.hypot(x - previousX, y - previousY);
    }
    return { x, y, distance };
  });
  if (distance <= 0) return null;

  return normalizeLmuTrackMap(recorded, distance);
}

export async function findTinyPedalTrackMap(
  trackName: string,
  directories: readonly string[]
): Promise<{ map: LmuTrackMap; filePath: string } | null> {
  const normalizedTrackName = normalizeTrackName(trackName);
  for (const directory of directories) {
    let fileNames: string[];
    try {
      fileNames = await fsp.readdir(directory);
    } catch {
      continue;
    }
    const fileName = fileNames.find(
      (name) =>
        path.extname(name).toLowerCase() === '.svg' &&
        normalizeTrackName(path.basename(name, path.extname(name))) ===
          normalizedTrackName
    );
    if (!fileName) continue;

    const filePath = path.join(directory, fileName);
    try {
      const map = parseTinyPedalTrackMap(await fsp.readFile(filePath, 'utf8'));
      if (map) return { map, filePath };
    } catch {
      continue;
    }
  }
  return null;
}

export function tinyPedalTrackMapDirectories(): string[] {
  const configured = process.env.TINYPEDAL_TRACKMAP_DIR;
  if (process.platform !== 'win32') {
    return configured ? [configured] : [];
  }
  const drives = Array.from({ length: 24 }, (_, index) =>
    path.join(`${String.fromCharCode(67 + index)}:\\`, 'TinyPedal', 'trackmap')
  );
  return configured ? [configured, ...drives] : drives;
}

/**
 * What the builder reads from one frame: every car's world position and how
 * far round the lap it is. Positions come from the 100 Hz telemetry block,
 * lap fractions from the caller's refined `CarIdxLapDistPct` -- the same
 * fraction every map widget places cars by, so a car is drawn exactly where
 * the map was sampled.
 */
export interface LmuFieldFrame {
  trackName: string;
  /** Track length in metres, from the scoring block. */
  lapDist: number;
  /** Absent on a frame that carries no per-car block; nothing is sampled. */
  vehTelemetryAvailable?: ArrayLike<number>;
  vehPosX?: ArrayLike<number>;
  vehPosZ?: ArrayLike<number>;
  /** Velocity magnitude per car, m/s. */
  vehSpeed?: ArrayLike<number>;
  vehInPits?: ArrayLike<number>;
  vehInGarageStall?: ArrayLike<number>;
  /**
   * Where each car sits across the road, from scoring: metres from the
   * approximate centre path and the track edge on its own side from that
   * path. A car beyond the edge (`|pathLateral| > |trackEdge|`) contributes
   * nothing, so a runoff cannot be saved as part of the circuit. Absent, or
   * 0 for a slot, means unknown and screens nothing.
   */
  vehPathLateral?: ArrayLike<number>;
  vehTrackEdge?: ArrayLike<number>;
}

export type LmuMapBuildRejection = 'length' | 'jump';

/** Lap-position bins the map is built in: one per resampled map point. */
const MAP_BINS = RESAMPLED_POINTS;
/**
 * A stop or a creep contributes no position (a pit box, a spin); anything
 * being driven counts, including a hairpin at 30 km/h (8.3 m/s).
 */
const MIN_SAMPLE_SPEED_MS = 3;
/** Bins that must hold a position before the shape is judged complete. */
const MIN_FILLED_SHARE = 0.97;
/** Longest run of empty bins the interpolation may bridge, either way round. */
const MAX_EMPTY_RUN = 3;
/**
 * Metres beyond the track edge a car may still be sampled: kerbs, the white
 * line's own width and scoring's approximate centre path all move the edge
 * about this much.
 */
const OUTSIDE_TRACK_MARGIN_M = 1;
/** The closed polyline may differ from the stated lap length by this much. */
const LENGTH_TOLERANCE = 0.15;
/** No step between neighbouring bins may be longer than this many bin widths. */
const MAX_STEP_FACTOR = 4;

/**
 * Builds a circuit's map from where every car on track actually is.
 *
 * The old recorder asked for one lap of the player's car with a time the game
 * had already written, so a lap voided for track limits (which LMU gives no
 * time) or the first lap read before the 5 Hz scoring block caught up was
 * thrown away without a trace -- on an unfamiliar circuit, by definition the
 * common case. This takes positions from every car, timed or not, and asks
 * only that the lap position is valid and moving: a car scoring has not
 * placed yet, or one the estimator has frozen, contributes nothing.
 *
 * A bin's position is the mean of the samples in it, so several cars' lines
 * through a corner average into the road. Once enough bins hold a position,
 * the shape is checked (lap length, no teleport-sized step) and either
 * returned for saving or thrown away and started again.
 */
export class LmuTrackMapBuilder {
  private trackName = '';
  private lapDist = 0;
  private sumX = new Float64Array(MAP_BINS);
  private sumY = new Float64Array(MAP_BINS);
  private count = new Uint32Array(MAP_BINS);
  /** Each slot's refined fraction last frame, to tell progress from a freeze. */
  private previousPct = new Float64Array(0);
  /** A map was returned; wait for `reset` before building another. */
  private done = false;

  /** Share of the lap covered so far, 0..1. */
  progress(): number {
    if (this.done) return 1;
    let filled = 0;
    for (let bin = 0; bin < MAP_BINS; bin += 1) {
      if (this.count[bin] > 0) filled += 1;
    }
    return filled / MAP_BINS;
  }

  reset(trackName = ''): void {
    this.trackName = trackName;
    this.lapDist = 0;
    this.sumX.fill(0);
    this.sumY.fill(0);
    this.count.fill(0);
    this.previousPct = new Float64Array(0);
    this.done = false;
  }

  /**
   * Adds this frame's cars and returns the finished map once it exists.
   *
   * @param pcts per-car lap fraction refined to the poll rate
   *             (`telemetry.CarIdxLapDistPct.value`)
   * @param onReject called once for each attempt the shape check throws away
   */
  update(
    frame: LmuFieldFrame,
    pcts: ArrayLike<number>,
    onReject?: (reason: LmuMapBuildRejection) => void
  ): LmuTrackMap | null {
    if (frame.trackName !== this.trackName) this.reset(frame.trackName);
    if (this.done || !(frame.lapDist > 0) || pcts.length === 0) return null;
    this.lapDist = frame.lapDist;

    const available = frame.vehTelemetryAvailable;
    const posX = frame.vehPosX;
    const posZ = frame.vehPosZ;
    const speed = frame.vehSpeed;
    const inPits = frame.vehInPits;
    const inGarage = frame.vehInGarageStall;
    const pathLateral = frame.vehPathLateral;
    const trackEdge = frame.vehTrackEdge;
    if (!available || !posX || !posZ || !speed || !inPits || !inGarage) {
      return null;
    }
    const slots = Math.min(
      pcts.length,
      available.length,
      posX.length,
      posZ.length,
      speed.length,
      inPits.length,
      inGarage.length
    );
    if (this.previousPct.length < slots) {
      this.previousPct = new Float64Array(slots).fill(-1);
    }
    if (this.previousPct.length > slots) {
      this.previousPct = this.previousPct.slice(0, slots);
    }

    for (let carIdx = 0; carIdx < slots; carIdx += 1) {
      const pct = pcts[carIdx];
      const previous = this.previousPct[carIdx];
      this.previousPct[carIdx] = pct;
      if (
        available[carIdx] !== 1 ||
        !(pct > 0) ||
        !(pct < 1) ||
        pct === previous ||
        inPits[carIdx] !== 0 ||
        inGarage[carIdx] !== 0 ||
        !(speed[carIdx] >= MIN_SAMPLE_SPEED_MS)
      ) {
        continue;
      }
      const x = posX[carIdx];
      const y = -posZ[carIdx];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      // Beyond the track edge: a runoff, a spin onto the grass, a cut. Its
      // position says where the car went, not where the circuit runs. The
      // edge is signed like the lateral offset in some builds, so both are
      // compared by magnitude.
      const edge = trackEdge?.[carIdx];
      const lateral = pathLateral?.[carIdx];
      if (
        typeof edge === 'number' &&
        typeof lateral === 'number' &&
        Number.isFinite(edge) &&
        Number.isFinite(lateral) &&
        Math.abs(edge) > 0 &&
        Math.abs(lateral) > Math.abs(edge) + OUTSIDE_TRACK_MARGIN_M
      ) {
        continue;
      }
      const bin = Math.round(pct * MAP_BINS) % MAP_BINS;
      this.sumX[bin] += x;
      this.sumY[bin] += y;
      this.count[bin] += 1;
    }

    if (!this.complete()) return null;

    const points = this.points();
    const rejection = this.validate(points);
    if (rejection) {
      onReject?.(rejection);
      this.clearSamples();
      return null;
    }
    this.done = true;
    return normalizeLmuTrackMap(points, frame.lapDist);
  }

  private clearSamples(): void {
    this.sumX.fill(0);
    this.sumY.fill(0);
    this.count.fill(0);
    // The next frame is a fresh attempt: its cars may not have moved since
    // the thrown-away one, and they still have to count.
    this.previousPct.fill(-1);
  }

  private complete(): boolean {
    let filled = 0;
    for (let bin = 0; bin < MAP_BINS; bin += 1) {
      if (this.count[bin] > 0) filled += 1;
    }
    if (filled / MAP_BINS < MIN_FILLED_SHARE) return false;
    let run = 0;
    for (let bin = 0; bin < MAP_BINS + MAX_EMPTY_RUN; bin += 1) {
      if (this.count[bin % MAP_BINS] === 0) {
        run += 1;
        if (run > MAX_EMPTY_RUN) return false;
      } else {
        run = 0;
      }
    }
    return true;
  }

  /**
   * One point per bin, averaged where there are samples and interpolated
   * between the nearest filled bins either side of an empty one. An empty bin
   * only exists inside the short runs `complete` allows, so the interpolation
   * cannot invent a corner.
   */
  private points(): RecordedPoint[] {
    const step = this.lapDist / MAP_BINS;
    const filled = (bin: number): boolean =>
      this.count[(bin + MAP_BINS) % MAP_BINS] > 0;
    const point = (bin: number): RecordedPoint => {
      const at = (bin + MAP_BINS) % MAP_BINS;
      return {
        x: this.sumX[at] / this.count[at],
        y: this.sumY[at] / this.count[at],
        distance: at * step,
      };
    };
    const points: RecordedPoint[] = [];
    for (let bin = 0; bin < MAP_BINS; bin += 1) {
      if (filled(bin)) {
        points.push(point(bin));
        continue;
      }
      let before = 1;
      while (before <= MAX_EMPTY_RUN && !filled(bin - before)) before += 1;
      let after = 1;
      while (after <= MAX_EMPTY_RUN && !filled(bin + after)) after += 1;
      const from = point(bin - before);
      const to = point(bin + after);
      const share = before / (before + after);
      points.push({
        x: from.x + (to.x - from.x) * share,
        y: from.y + (to.y - from.y) * share,
        distance: bin * step,
      });
    }
    return points;
  }

  /** Why the shape cannot be the circuit, or null when it can. */
  private validate(
    points: readonly RecordedPoint[]
  ): LmuMapBuildRejection | null {
    let length = 0;
    let longest = 0;
    for (let index = 0; index < points.length; index += 1) {
      const from = points[index];
      const to = points[(index + 1) % points.length];
      const step = Math.hypot(to.x - from.x, to.y - from.y);
      length += step;
      longest = Math.max(longest, step);
    }
    if (Math.abs(length - this.lapDist) > this.lapDist * LENGTH_TOLERANCE) {
      return 'length';
    }
    if (longest > (this.lapDist / MAP_BINS) * MAX_STEP_FACTOR) return 'jump';
    return null;
  }
}

const isTrackMap = (value: unknown): value is LmuTrackMap => {
  const map = value as LmuTrackMap;
  return (
    map?.orientation === 'lmu-ccw-v1' &&
    !!map?.active?.inside &&
    map.active.trackPathPoints?.length >= MIN_RECORDED_POINTS &&
    map.startFinish?.direction === 'anticlockwise'
  );
};

const parseStored = (text: string): Record<string, unknown> | undefined => {
  try {
    const parsed: unknown = JSON.parse(text);
    return isJsonObject(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Saves of one maps file, one at a time.
 *
 * A bridge rebuilt while LMU runs has its own storage for the same file, and
 * the old one can still be finishing a save; a read-merge-write from each
 * could lose one of them. Keyed by path, shared by every instance.
 */
const saveQueues = new Map<string, Promise<void>>();

export class LmuTrackMapStorage {
  constructor(private readonly filePath: string) {}

  async load(trackName: string): Promise<LmuTrackMap | null> {
    try {
      const data = await this.readStored();
      return isTrackMap(data[trackName]) ? data[trackName] : null;
    } catch (error) {
      logger.warn(
        'Could not read %s; no stored map for %s',
        path.basename(this.filePath),
        trackName,
        error
      );
      return null;
    }
  }

  async save(trackName: string, map: LmuTrackMap): Promise<void> {
    const previous = saveQueues.get(this.filePath) ?? Promise.resolve();
    const operation = previous
      .catch(() => undefined)
      .then(async () => {
        const data = await this.readStored();
        data[trackName] = map;
        await writeFileAtomically(this.filePath, JSON.stringify(data));
      });
    const tail = operation.catch(() => undefined);
    saveQueues.set(this.filePath, tail);
    try {
      await operation;
    } finally {
      if (saveQueues.get(this.filePath) === tail) {
        saveQueues.delete(this.filePath);
      }
    }
  }

  /**
   * The whole file, as it can be trusted: the file itself, else the last good
   * copy beside it, else nothing.
   *
   * Only a file that is not there is "nothing". A file that exists but cannot
   * be read is unknown, and the caller must not write over it -- a virus
   * scanner holding it for a moment would otherwise cost every map saved
   * before.
   */
  private async readStored(): Promise<Record<string, unknown>> {
    let text: string;
    try {
      text = await fsp.readFile(this.filePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return {};
      throw error;
    }
    const stored = parseStored(text);
    if (stored) return stored;

    let backupText: string;
    try {
      backupText = await fsp.readFile(`${this.filePath}.bak`, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error;
      logger.warn(
        '%s could not be read and has no good copy; starting over',
        path.basename(this.filePath)
      );
      return {};
    }
    const recovered = parseStored(backupText);
    if (!recovered) {
      logger.warn(
        '%s could not be read and has no good copy; starting over',
        path.basename(this.filePath)
      );
      return {};
    }
    logger.warn(
      '%s could not be read; using the last good copy beside it',
      path.basename(this.filePath)
    );
    return recovered;
  }
}

export async function loadLmuTrackMap(
  trackName: string,
  storage: LmuTrackMapStorage,
  tinyPedalDirectories: readonly string[]
): Promise<{
  map: LmuTrackMap;
  source: 'storage' | 'bundled' | 'tinyPedal';
  filePath?: string;
} | null> {
  const stored = await storage.load(trackName);
  if (stored) return { map: stored, source: 'storage' };

  const bundled = findBundledLmuTrackMap(trackName);
  if (bundled) return { map: bundled, source: 'bundled' };

  const imported = await findTinyPedalTrackMap(trackName, tinyPedalDirectories);
  return imported
    ? { map: imported.map, source: 'tinyPedal', filePath: imported.filePath }
    : null;
}
