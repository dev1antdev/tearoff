import { render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROW_SLIDE_MS, useFlipRows } from './useFlipRows';

const animation = () =>
  ({
    cancel: vi.fn(),
    addEventListener: vi.fn(),
  }) as unknown as Animation;

interface Started {
  element: Element;
  animation: Animation;
  keyframes: Keyframe[];
  options?: KeyframeAnimationOptions;
}

let started: Started[] = [];
const animate = vi.fn(
  (
    element: Element,
    keyframes: Keyframe[],
    options?: KeyframeAnimationOptions
  ) => {
    const started_ = animation();
    started.push({ element, animation: started_, keyframes, options });
    return started_;
  }
);

/** Lays rows out in `order`, each at its top in `tops`. */
const layOut = (
  container: HTMLElement,
  tops: Record<string, number>,
  order: readonly string[]
) => {
  container.innerHTML = '';
  for (const key of order) {
    const row = document.createElement('div');
    row.dataset.flipKey = key;
    row.dataset.top = String(tops[key] ?? 0);
    container.appendChild(row);
  }
};

const rowsIn = (tops: Record<string, number>, order: readonly string[]) => {
  const container = document.createElement('div');
  Object.defineProperty(container, 'offsetHeight', { value: 400 });
  layOut(container, tops, order);
  document.body.appendChild(container);
  return container;
};

const Harness = ({
  container,
  orderKey,
  enabled,
}: {
  container: HTMLElement;
  orderKey: string;
  enabled: boolean;
}) => {
  const ref = useRef<HTMLElement | null>(container);
  useFlipRows(ref, orderKey, enabled);
  return null;
};

/** The keyframes of the animation started for a row, if any. */
const slideOf = (key: string) => {
  const row = document.querySelector<HTMLElement>(`[data-flip-key="${key}"]`);
  return started.find((start) => start.element === row)?.keyframes;
};

describe('useFlipRows', () => {
  beforeEach(() => {
    animate.mockClear();
    started = [];
    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      value: function (
        this: Element,
        keyframes: Keyframe[],
        options?: KeyframeAnimationOptions
      ) {
        return animate(this, keyframes, options);
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetTop', {
      configurable: true,
      get(this: HTMLElement) {
        return Number(this.dataset.top ?? 0);
      },
    });
    vi.spyOn(window, 'getComputedStyle').mockImplementation(
      (element: Element) =>
        ({
          transform: (element as HTMLElement).dataset.transform ?? 'none',
        }) as CSSStyleDeclaration
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    delete (Element.prototype as unknown as { animate?: unknown }).animate;
    delete (HTMLElement.prototype as unknown as { offsetTop?: unknown })
      .offsetTop;
  });

  it('slides a moved row from where it was to where it is', () => {
    const container = rowsIn({ a: 0, b: 30 }, ['a', 'b']);
    const view = render(
      <Harness container={container} orderKey="a,b" enabled />
    );
    animate.mockClear();

    // They swap places in the table.
    layOut(container, { a: 30, b: 0 }, ['b', 'a']);
    view.rerender(<Harness container={container} orderKey="b,a" enabled />);

    // Each row is drawn at its old place first, then moves to the new one.
    expect(slideOf('a')).toEqual([
      { transform: 'translateY(-30px)' },
      { transform: 'translateY(0)' },
    ]);
    expect(slideOf('b')).toEqual([
      { transform: 'translateY(30px)' },
      { transform: 'translateY(0)' },
    ]);
    expect(started[0]?.options).toMatchObject({ duration: ROW_SLIDE_MS });
  });

  it('continues a running slide from where the row is drawn', () => {
    const container = rowsIn({ a: 0, b: 30 }, ['a', 'b']);
    const view = render(
      <Harness container={container} orderKey="a,b" enabled />
    );

    // First reorder: b rises from 30 to 0 and starts sliding.
    layOut(container, { a: 30, b: 0 }, ['b', 'a']);
    view.rerender(<Harness container={container} orderKey="b,a" enabled />);
    const firstB = started.find(
      ({ keyframes }) => keyframes[0]?.transform === 'translateY(30px)'
    );
    expect(firstB).toBeDefined();

    // A second reorder arrives while b is drawn 12px below its place.
    layOut(container, { a: 0, b: 30 }, ['a', 'b']);
    (container.children[1] as HTMLElement).dataset.transform =
      'matrix(1, 0, 0, 1, 0, 12)';
    animate.mockClear();
    started = [];
    view.rerender(<Harness container={container} orderKey="a,b" enabled />);

    // The slide it was on is cancelled, and b starts from 0 + 12 - 30.
    expect(firstB?.animation.cancel).toHaveBeenCalled();
    expect(slideOf('b')?.[0]).toEqual({ transform: 'translateY(-18px)' });
  });

  it('does nothing when motion is off', () => {
    const container = rowsIn({ a: 0, b: 30 }, ['a', 'b']);
    const view = render(
      <Harness container={container} orderKey="a,b" enabled={false} />
    );
    animate.mockClear();

    layOut(container, { a: 30, b: 0 }, ['b', 'a']);
    view.rerender(
      <Harness container={container} orderKey="b,a" enabled={false} />
    );

    expect(animate).not.toHaveBeenCalled();
  });

  it('does not slide a row it has not seen before', () => {
    const container = rowsIn({ a: 0 }, ['a']);
    const view = render(<Harness container={container} orderKey="a" enabled />);
    animate.mockClear();

    layOut(container, { a: 0, new: 60 }, ['a', 'new']);
    view.rerender(<Harness container={container} orderKey="a,new" enabled />);

    expect(animate).not.toHaveBeenCalled();
  });
});
