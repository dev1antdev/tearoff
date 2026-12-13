import { PropsWithChildren } from 'react';
import { useGeneralSettings } from '@irdashies/context';
import { DEFAULT_FONT_TYPE } from '@irdashies/types';
import { useOverlayMotion } from '@irdashies/domain/motion/useOverlayMotion';

/**
 * Check if we're on the settings page by looking at the URL hash.
 * This works both with and without react-router context.
 */
const isSettingsPage = () => {
  return window.location.hash.startsWith('#/settings');
};

export const ThemeManager = ({ children }: PropsWithChildren) => {
  const { fontSize, colorPalette, fontType, fontWeight } =
    useGeneralSettings() || {};
  const motion = useOverlayMotion();

  // Don't apply theme changes to the settings page since
  // they share the same theme as the rest of the overlays
  if (isSettingsPage()) {
    return <>{children}</>;
  }

  return (
    <div
      className={`
        relative w-full h-full overflow-hidden overlay-window
        ${motion ? 'overlay-motion' : ''}
        overlay-theme-${fontSize ?? 'sm'}
        overlay-theme-color-${colorPalette ?? 'default'}
        overlay-theme-font-face-${fontType ?? DEFAULT_FONT_TYPE}
        overlay-theme-font-weight-${fontWeight ?? 'medium'}
      `}
    >
      {children}
    </div>
  );
};
