import { DashboardProvider, RunningStateProvider } from '@irdashies/context';
import { ThemeManager } from '../components/ThemeManager/ThemeManager';
import { HideUIWrapper } from '../components/HideUIWrapper/HideUIWrapper';
import { LapTraceUpdater } from '../components/OverlayContainer/LapTraceUpdater';
import { ProfileSwitchOverlay } from '../components/ProfileSwitchOverlay/ProfileSwitchOverlay';
import { OverlayContainer } from '../components/OverlayContainer';
import { RendererDataProviders } from '../components/RendererDataProviders/RendererDataProviders';
import { useOverlayMotion } from '@irdashies/domain/motion/useOverlayMotion';

/** Inside the providers, so the motion setting can be read. */
const OverlayContent = () => {
  const motion = useOverlayMotion();
  return (
    <>
      <RendererDataProviders />
      <LapTraceUpdater />
      <HideUIWrapper motion={motion}>
        <ProfileSwitchOverlay>
          <ThemeManager>
            <OverlayContainer />
          </ThemeManager>
        </ProfileSwitchOverlay>
      </HideUIWrapper>
    </>
  );
};

/** Shared display windows, including the existing layout editor. */
export default function OverlayWindow() {
  return (
    <DashboardProvider bridge={window.dashboardBridge}>
      <RunningStateProvider bridge={window.irsdkBridge}>
        <OverlayContent />
      </RunningStateProvider>
    </DashboardProvider>
  );
}
