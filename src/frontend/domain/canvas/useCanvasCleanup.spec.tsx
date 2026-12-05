import { renderHook } from '@testing-library/react';
import { useRef } from 'react';
import { describe, expect, it } from 'vitest';
import { useCanvasCleanup } from './useCanvasCleanup';

const canvasOf = (width: number, height: number) => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
};

describe('useCanvasCleanup', () => {
  it('releases the canvas backing store when the component unmounts', () => {
    const canvas = canvasOf(400, 300);
    const { unmount } = renderHook(() => {
      const ref = useRef<HTMLCanvasElement | null>(canvas);
      useCanvasCleanup(ref);
    });

    unmount();

    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
  });

  it('releases and drops a cached offscreen canvas', () => {
    const canvas = canvasOf(400, 300);
    const cache = canvasOf(800, 600);
    const holder: {
      cacheRef: { current: HTMLCanvasElement | null } | null;
    } = { cacheRef: null };
    const { unmount } = renderHook(() => {
      const ref = useRef<HTMLCanvasElement | null>(canvas);
      const cacheRef = useRef<HTMLCanvasElement | null>(cache);
      holder.cacheRef = cacheRef;
      useCanvasCleanup(ref, cacheRef);
    });

    unmount();

    expect(cache.width).toBe(0);
    expect(cache.height).toBe(0);
    expect(holder.cacheRef?.current).toBeNull();
  });

  it('keeps a canvas that is still mounted', () => {
    const canvas = canvasOf(400, 300);
    renderHook(() => {
      const ref = useRef<HTMLCanvasElement | null>(canvas);
      useCanvasCleanup(ref);
    });

    expect(canvas.width).toBe(400);
    expect(canvas.height).toBe(300);
  });
});
