import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  getLaps: vi.fn(),
  saveLap: vi.fn(),
  clearLaps: vi.fn(),
  getQualifyMax: vi.fn(),
  saveQualifyMax: vi.fn(),
  clearAllLaps: vi.fn(),
}));

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/irdashies-test' },
  ipcMain: {
    handle: (channel: string, callback: (...args: unknown[]) => unknown) =>
      mocks.handlers.set(channel, callback),
  },
}));

vi.mock('../storage/fuelDatabase', () => ({
  FuelDatabase: class {
    getLaps = mocks.getLaps;
    saveLap = mocks.saveLap;
    clearLaps = mocks.clearLaps;
    getQualifyMax = mocks.getQualifyMax;
    saveQualifyMax = mocks.saveQualifyMax;
    clearAllLaps = mocks.clearAllLaps;
  },
}));

vi.mock('../logger', () => ({
  default: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { setupFuelCalculatorBridge } from './fuelCalculatorBridge';

const call = (channel: string, ...args: unknown[]) => {
  const handler = mocks.handlers.get(channel);
  if (!handler) throw new Error(`No handler for ${channel}`);
  return handler(null, ...args);
};

describe('fuel calculator bridge', () => {
  beforeEach(async () => {
    mocks.handlers.clear();
    vi.clearAllMocks();
    await setupFuelCalculatorBridge();
  });

  it('keeps a track and a car that are what the history is keyed by', () => {
    call('fuel:getHistoricalLaps', '12', 'mx-5');
    expect(mocks.getLaps).toHaveBeenCalledWith('12', 'mx-5');
  });

  it.each([
    ['a track that is not a name or a number', {}, 'mx-5'],
    ['an empty track', '', 'mx-5'],
    ['a car that is not a name', '12', 7],
    ['an empty car name', '12', ''],
  ])('refuses %s', (_case, trackId, carName) => {
    expect(() => call('fuel:getHistoricalLaps', trackId, carName)).toThrow(
      TypeError
    );
    expect(mocks.getLaps).not.toHaveBeenCalled();
  });

  it('refuses a lap that is not a lap', () => {
    expect(() =>
      call('fuel:saveLap', '12', 'mx-5', { lapNumber: 'one' })
    ).toThrow(TypeError);
    expect(() => call('fuel:saveLap', '12', 'mx-5', null)).toThrow(TypeError);
    expect(mocks.saveLap).not.toHaveBeenCalled();
  });

  it('saves a lap that carries its number', () => {
    call('fuel:saveLap', '12', 'mx-5', { lapNumber: 3, wasWatched: false });
    expect(mocks.saveLap).toHaveBeenCalledWith('12', 'mx-5', {
      lapNumber: 3,
      wasWatched: false,
    });
  });

  it('refuses a qualify maximum that is neither a number nor empty', () => {
    expect(() => call('fuel:saveQualifyMax', '12', 'mx-5', 'fast')).toThrow(
      TypeError
    );
    expect(mocks.saveQualifyMax).not.toHaveBeenCalled();
  });
});
