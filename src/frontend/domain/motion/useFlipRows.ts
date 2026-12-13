import { useLayoutEffect, useRef, type RefObject } from 'react';

/** How long a row takes to reach its new place. */
export const ROW_SLIDE_MS = 220;
const EASING = 'cubic-bezier(0.2, 0, 0, 1)';

/**
 * The vertical translate a row carries from a running slide, in local pixels,
 * or 0 when it has none. `getComputedStyle` reports the animated value, which
 * is what a second reorder has to continue from.
 */
const translateYOf = (element: HTMLElement): number => {
  const transform = getComputedStyle(element).transform;
  const values = transform.match(/matrix(?:3d)?\(([^)]+)\)/)?.[1].split(',');
  if (!values) return 0;
  const y = Number(values.length === 6 ? values[5] : values[13]);
  return Number.isFinite(y) ? y : 0;
};

/**
 * Slides rows to their new places when `orderKey` changes.
 *
 * Rows carry `data-flip-key`; their positions are kept in `offsetTop`, which
 * is the row's own table's layout coordinates: unaffected by the widget
 * scale, by a running transform, or by scrolling, so a delta in these units
 * is the right `translateY` at any scale. A row caught mid-slide is continued
 * from where it is drawn, not from where it sat before the last change.
 *
 * Nothing runs when `enabled` is false, which is the driver's Animations
 * setting and the system's reduced-motion answer.
 */
export const useFlipRows = (
  containerRef: RefObject<HTMLElement | null>,
  orderKey: string,
  enabled: boolean
): void => {
  const tops = useRef(new Map<string, number>());
  const running = useRef(new Map<string, Animation>());

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const rows = [
      ...container.querySelectorAll<HTMLElement>('[data-flip-key]'),
    ];
    const seen = new Set<string>();
    const height = container.offsetHeight;
    for (const row of rows) {
      const key = row.dataset.flipKey;
      if (key === undefined) continue;
      seen.add(key);
      const top = row.offsetTop;
      const previous = tops.current.get(key);
      const animation = running.current.get(key);
      // Where the row is drawn now, with any slide still running.
      const current = animation ? translateYOf(row) : 0;
      animation?.cancel();
      running.current.delete(key);
      if (
        enabled &&
        previous !== undefined &&
        typeof row.animate === 'function'
      ) {
        const from = previous + current - top;
        // A jump larger than the list is a different list, not a reorder.
        if (Math.abs(from) >= 1 && Math.abs(from) <= height) {
          const motion = row.animate(
            [
              { transform: `translateY(${from}px)` },
              { transform: 'translateY(0)' },
            ],
            { duration: ROW_SLIDE_MS, easing: EASING }
          );
          running.current.set(key, motion);
          motion.addEventListener('finish', () => {
            if (running.current.get(key) === motion)
              running.current.delete(key);
          });
        }
      }
      tops.current.set(key, top);
    }
    for (const key of tops.current.keys()) {
      if (!seen.has(key)) tops.current.delete(key);
    }
  }, [containerRef, orderKey, enabled]);

  // A resize moves rows without a reorder: remember the new places so the
  // next reorder does not treat the resize as one.
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      for (const row of container.querySelectorAll<HTMLElement>(
        '[data-flip-key]'
      )) {
        const key = row.dataset.flipKey;
        if (key !== undefined) tops.current.set(key, row.offsetTop);
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [containerRef]);
};
