import { useSyncExternalStore } from 'react';

/**
 * Whether a Garage Cover is on screen anywhere in this window.
 *
 * The cover exists to keep the setup screen out of a stream or recording, so
 * nothing may fade while it is up: a fade is opacity, and a parent's opacity
 * cannot be undone by an opaque child. Every window renders its own cover
 * from the same telemetry, so the answer is per window.
 */
let visible = 0;
const listeners = new Set<() => void>();

const subscribe = (onChange: () => void): (() => void) => {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
};

const isVisible = (): boolean => visible > 0;

/** One cover appeared (true) or went away (false). */
export const setGarageCoverVisible = (shown: boolean): void => {
  const next = shown ? visible + 1 : visible - 1;
  visible = Math.max(0, next);
  listeners.forEach((listener) => listener());
};

export const useGarageCoverVisible = (): boolean =>
  useSyncExternalStore(subscribe, isVisible, () => false);
