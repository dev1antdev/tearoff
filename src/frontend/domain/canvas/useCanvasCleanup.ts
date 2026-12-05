import { useLayoutEffect, type RefObject } from 'react';

/**
 * Releases a canvas's backing store when the component unmounts.
 *
 * A canvas keeps its bitmap at the size it was last given, whatever the
 * element's CSS says, so a widget that is switched off or a window that closes
 * would otherwise hold that memory until the renderer goes. Set both
 * dimensions to zero on unmount; the next mount sizes it again. A cached
 * offscreen canvas, such as the Track Map's drawing cache, is released the
 * same way and dropped so the next mount rebuilds it.
 */
export function useCanvasCleanup(
  ref: RefObject<HTMLCanvasElement | null>,
  cacheRef?: RefObject<HTMLCanvasElement | null>
): void {
  useLayoutEffect(() => {
    const canvas = ref.current;
    return () => {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      const cache = cacheRef?.current;
      if (cache) {
        cache.width = 0;
        cache.height = 0;
        cacheRef.current = null;
      }
    };
  }, [ref, cacheRef]);
}
