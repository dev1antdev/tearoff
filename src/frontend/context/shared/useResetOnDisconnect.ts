import { useEffect, useRef } from 'react';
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
import logger from '@irdashies/utils/logger';

/**
 * Resets all session-related stores when the iRacing sim disconnects.
 * Watches for the running state to transition from true to false,
 * then clears stale data so overlays start fresh on the next session.
 *
 * PersonalBestStore is intentionally NOT reset here: personal bests are keyed
 * by track + car and persist across sessions by design.
 */
export const useResetOnDisconnect = (running: boolean) => {
  const prevRunning = useRef(running);

  useEffect(() => {
    if (prevRunning.current && !running) {
      logger.info(
        '[useResetOnDisconnect] Sim disconnected, resetting all stores'
      );
      useSessionStore.getState().resetSession();
      useTelemetryStore.getState().resetTelemetry();
      useLapTimesStore.getState().reset();
      usePitLapStore.getState().reset();
      useFuelStore.getState().clearAllData();
      useLapTraceStore.getState().reset();
      useReplayContextStore.getState().reset();
      useTopSpeedStore.getState().reset();
      usePitLaneStore.getState().reset();
      usePushToPassStore.getState().reset();
      useRaceControlStore.getState().resetForSession();
      useSectorTimingStore.getState().reset();
      useSessionTimingStore.getState().reset();
      useTrackTemperatureStore.getState().reset();
      useSessionBestLapStore.getState().reset();
      useReferenceLapStore.getState().completeSession();
      // Keep Race Control incidents available for post-session review. Its
      // bridge clears them when the next non-empty session ID arrives.
    }
    prevRunning.current = running;
  }, [running]);
};
