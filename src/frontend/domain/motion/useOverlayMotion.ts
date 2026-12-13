import { useSyncExternalStore } from 'react';
import { useOptionalGeneralSettings } from '@irdashies/context';
import { useGarageCoverVisible } from './garageCoverVisibility';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

const matchMedia = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(REDUCED_MOTION_QUERY)
    : null;

const subscribe = (onChange: () => void): (() => void) => {
  const media = matchMedia();
  if (!media) return () => undefined;
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
};

const reducedMotion = (): boolean => matchMedia()?.matches ?? false;

/**
 * Whether the overlays may animate: the driver's Animations setting is on
 * (it is, unless switched off), the system is not asking for reduced motion,
 * and no Garage Cover is on screen. The system always wins, and the cover
 * wins over everything: a fade is opacity, and it would show the setup
 * screen the cover exists to hide.
 *
 * Read through `useSyncExternalStore`, so a window that changes its
 * reduced-motion setting while Tearoff runs stops animating at once.
 */
export const useOverlayMotion = (): boolean => {
  const settings = useOptionalGeneralSettings();
  const coverVisible = useGarageCoverVisible();
  const reduced = useSyncExternalStore(subscribe, reducedMotion, () => false);
  return settings?.overlayAnimations !== false && !reduced && !coverVisible;
};
