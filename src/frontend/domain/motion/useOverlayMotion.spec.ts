import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useOptionalGeneralSettings } from '@irdashies/context';
import { setGarageCoverVisible } from './garageCoverVisibility';
import { useOverlayMotion } from './useOverlayMotion';

vi.mock('@irdashies/context', () => ({
  useOptionalGeneralSettings: vi.fn(),
}));

interface Media {
  matches: boolean;
  listeners: Set<() => void>;
  media: string;
}

const installMatchMedia = (matches: boolean): Media => {
  const state: Media = { matches, listeners: new Set(), media: '' };
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => {
      state.media = query;
      return {
        get matches() {
          return state.matches;
        },
        media: query,
        addEventListener: (_: string, listener: () => void) =>
          state.listeners.add(listener),
        removeEventListener: (_: string, listener: () => void) =>
          state.listeners.delete(listener),
      };
    })
  );
  return state;
};

describe('useOverlayMotion', () => {
  afterEach(() => {
    // A test that left a cover up would silence every other one.
    act(() => setGarageCoverVisible(false));
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  beforeEach(() => {
    vi.mocked(useOptionalGeneralSettings).mockReturnValue({});
  });

  it('is on by default', () => {
    installMatchMedia(false);
    expect(renderHook(() => useOverlayMotion()).result.current).toBe(true);
  });

  it('is off when the driver switches Animations off', () => {
    installMatchMedia(false);
    vi.mocked(useOptionalGeneralSettings).mockReturnValue({
      overlayAnimations: false,
    });
    expect(renderHook(() => useOverlayMotion()).result.current).toBe(false);
  });

  it('is off when the system asks for reduced motion', () => {
    installMatchMedia(true);
    expect(renderHook(() => useOverlayMotion()).result.current).toBe(false);
  });

  it('asks about reduced motion through the system query', () => {
    const media = installMatchMedia(false);
    renderHook(() => useOverlayMotion());
    expect(media.media).toBe('(prefers-reduced-motion: reduce)');
  });

  it('is off while a Garage Cover is on screen', () => {
    installMatchMedia(false);
    act(() => setGarageCoverVisible(true));
    const { result } = renderHook(() => useOverlayMotion());
    // A fade is opacity, and the setup screen must never be seen through one.
    expect(result.current).toBe(false);

    act(() => setGarageCoverVisible(false));
    expect(result.current).toBe(true);
  });
});
