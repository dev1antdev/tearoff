import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TapeReader } from '../../../../tools/telemetry-replay/tape';

const GENERATED_FILE = path.resolve(
  'src/app/irsdk/types/_GENERATED_telemetry.ts'
);

/**
 * A freshness guard for the generated telemetry types (R10.4).
 *
 * The list in `_GENERATED_telemetry.ts` comes from a running sim, so CI cannot
 * regenerate it: there is no iRacing there. What it can do is compare the
 * committed list with the variables a real recording carries. A variable the
 * SDK now exposes but the types do not know about fails here, before anyone
 * meets it as a missing property.
 */

/** The recording's Git LFS pointer is left in the checkout when it is not pulled. */
const TAPE_PATH = path.resolve('test-data/telemetry/ai-race-10min.irdt');
const tapeAvailable = (): boolean =>
  fs.existsSync(TAPE_PATH) && fs.statSync(TAPE_PATH).size > 1024 * 1024;

/** The TypeScript type `generate-var-types.js` writes for each native type. */
const TS_TYPES: Record<number, string> = {
  0: 'string', // irsdk_char
  1: 'boolean', // irsdk_bool
  2: 'number', // irsdk_int
  3: 'number', // irsdk_bitField
  4: 'number', // irsdk_float
  5: 'number', // irsdk_double
};

const readCommitted = (): Map<string, string> => {
  const source = fs.readFileSync(GENERATED_FILE, 'utf-8');
  const entries = new Map<string, string>();
  const pattern = /^\s{2}(\w+): TelemetryVariable<(\w+)\[\]>;/gm;
  for (const match of source.matchAll(pattern)) {
    entries.set(match[1], match[2]);
  }
  return entries;
};

describe('generated telemetry types', () => {
  it('types every variable a recorded session carries', async () => {
    if (!tapeAvailable()) return;

    const reader = await TapeReader.open(TAPE_PATH);
    const committed = readCommitted();
    const missing: string[] = [];
    const mistyped: string[] = [];

    try {
      for (const [name, variable] of reader.schema.variables) {
        const expected = TS_TYPES[variable.type];
        expect(
          expected,
          `no TypeScript type for native variable type ${variable.type} (${name})`
        ).toBeDefined();
        const actual = committed.get(name);
        if (actual === undefined) missing.push(name);
        else if (actual !== expected) {
          mistyped.push(`${name}: ${actual}, recorded as ${expected}`);
        }
      }
    } finally {
      // Node treats a handle collected while still open as an error, and a
      // failing assertion here must not be the thing that hides it.
      await reader.close();
    }

    expect(missing, 'variables missing from _GENERATED_telemetry.ts').toEqual(
      []
    );
    expect(mistyped, 'variables typed differently in the recording').toEqual(
      []
    );
  });

  it('keeps the hand-added variables', () => {
    const committed = readCommitted();
    for (const name of ['dcPeakBrakeBias', 'WeatherType', 'dcTearOffVisor']) {
      expect(committed.has(name), `${name} is hand-added`).toBe(true);
    }
  });
});
