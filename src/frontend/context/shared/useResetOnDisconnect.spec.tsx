import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useSessionStore } from '../SessionStore/SessionStore';
import { useTelemetryStore } from '../TelemetryStore/TelemetryStore';
import { useLapTimesStore } from '../LapTimesStore/LapTimesStore';
import { usePitLapStore } from '../PitLapStore/PitLapStore';
import { useFuelStore } from '../../components/FuelCalculator/FuelStore';
import { useLapTraceStore } from '../LapTraceStore/LapTraceStore';
import { useReplayContextStore } from '../ReplayContextStore/ReplayContextStore';
import { useTopSpeedStore } from '../CarSpeedStore/TopSpeedStore';
import { usePitLaneStore } from '../PitLaneStore/PitLaneStore';
import { usePushToPassStore } from '../PushToPassStore/PushToPassStore';
import { useRaceControlStore } from '../RaceControlStore/RaceControlStore';
import { useSectorTimingStore } from '../SectorTimingStore/SectorTimingStore';
import { useSessionTimingStore } from '../SessionTimingStore/SessionTimingStore';
import { useTrackTemperatureStore } from '../TrackTemperatureStore/TrackTemperatureStore';
import { useSessionBestLapStore } from '../SessionBestLapStore/SessionBestLapStore';
import { useReferenceLapStore } from '../ReferenceLapStore/ReferenceLapStore';

import { useResetOnDisconnect } from './useResetOnDisconnect';

describe('useResetOnDisconnect', () => {
  const spies: ReturnType<typeof vi.spyOn>[] = [];

  beforeEach(() => {
    const register = (store: { getState: () => unknown }, method: string) => {
      const spy = vi
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .spyOn(store.getState() as any, method as never)
        .mockImplementation(() => undefined);
      spies.push(spy);
    };
    register(useSessionStore, 'resetSession');
    register(useTelemetryStore, 'resetTelemetry');
    register(useLapTimesStore, 'reset');
    register(usePitLapStore, 'reset');
    register(useFuelStore, 'clearAllData');
    register(useLapTraceStore, 'reset');
    register(useReplayContextStore, 'reset');
    register(useTopSpeedStore, 'reset');
    register(usePitLaneStore, 'reset');
    register(usePushToPassStore, 'reset');
    register(useRaceControlStore, 'resetForSession');
    register(useSectorTimingStore, 'reset');
    register(useSessionTimingStore, 'reset');
    register(useTrackTemperatureStore, 'reset');
    register(useSessionBestLapStore, 'reset');
    register(useReferenceLapStore, 'completeSession');
  });

  afterEach(() => {
    spies.forEach((spy) => spy.mockRestore());
    spies.length = 0;
  });

  it('resets every session store on disconnect', () => {
    const { rerender } = renderHook(
      ({ running }) => useResetOnDisconnect(running),
      { initialProps: { running: true } }
    );

    act(() => {
      rerender({ running: false });
    });

    spies.forEach((spy) => {
      expect(spy).toHaveBeenCalled();
    });
  });

  it('does nothing while staying connected', () => {
    const { rerender } = renderHook(
      ({ running }) => useResetOnDisconnect(running),
      { initialProps: { running: true } }
    );

    act(() => {
      rerender({ running: true });
    });

    spies.forEach((spy) => {
      expect(spy).not.toHaveBeenCalled();
    });
  });
});
