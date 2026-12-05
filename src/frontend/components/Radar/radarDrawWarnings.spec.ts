import { beforeEach, describe, expect, it } from 'vitest';
import type { RadarStyle } from './radarDrawTypes';
import {
  drawDiveGhost,
  drawOverlapPercent,
  drawOverlapStrip,
  drawWarningArc,
  drawWarningOutline,
  ghostPose,
  queueRimWarning,
  resetRimWarnings,
  rimWarningAt,
  rimWarningTotal,
} from './radarDrawWarnings';
import { pose } from './radarDrawShared';

/** A context that records what was drawn, without a canvas. */
const context = () => {
  const calls: { name: string; args: unknown[] }[] = [];
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push({ name, args });
    };
  const ctx = {
    save: record('save'),
    restore: record('restore'),
    translate: record('translate'),
    rotate: record('rotate'),
    beginPath: record('beginPath'),
    closePath: record('closePath'),
    roundRect: record('roundRect'),
    moveTo: record('moveTo'),
    arc: record('arc'),
    lineTo: record('lineTo'),
    stroke: record('stroke'),
    fill: record('fill'),
    fillText: record('fillText'),
    strokeText: record('strokeText'),
    setLineDash: record('setLineDash'),
    globalAlpha: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'middle',
    lineWidth: 1,
    lineJoin: 'round',
    strokeStyle: '',
    fillStyle: '',
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, raw: ctx };
};

const named = (calls: { name: string; args: unknown[] }[], name: string) =>
  calls.filter((call) => call.name === name);

describe('radar warning drawing', () => {
  beforeEach(() => {
    resetRimWarnings();
    pose.x = 0;
    pose.y = 0;
    pose.angle = 0;
  });

  describe('the queue of rim warnings', () => {
    it('starts empty and keeps what it was given', () => {
      expect(rimWarningTotal()).toBe(0);

      pose.x = 40;
      pose.y = -10;
      queueRimWarning(18, '#f00', 0.8, 'arc', 2, 10, 0.5);

      expect(rimWarningTotal()).toBe(1);
      expect(rimWarningAt(0)).toMatchObject({
        x: 40,
        y: -10,
        carLengthPx: 18,
        color: '#f00',
        alpha: 0.8,
        minDeg: 2,
        maxDeg: 10,
        urgency: 0.5,
      });
    });

    it('reuses its slots and forgets the count on reset', () => {
      queueRimWarning(18, '#f00', 1, 'arc', 0, 10, 0);
      const first = rimWarningAt(0);

      resetRimWarnings();
      pose.x = 7;
      queueRimWarning(12, '#0f0', 0.5, 'segments', 1, 4, 0.9);

      expect(rimWarningAt(0)).toBe(first);
      expect(rimWarningAt(0)).toMatchObject({ x: 7, color: '#0f0' });
      expect(rimWarningTotal()).toBe(1);
    });
  });

  describe('the overlap strip', () => {
    it('sits on the asked side of the car and fills from its rear', () => {
      pose.x = 100;
      pose.y = 50;
      pose.angle = Math.PI / 2;
      const { ctx, calls } = context();

      drawOverlapStrip(ctx, 0, 0, 0, 40, 20, 1, 0.5, 0.25, '#0f0');

      const width = 20;
      const thickness = Math.max(2, width * 0.3);
      const across = width / 2 - thickness / 2;
      expect(named(calls, 'moveTo')[0].args).toEqual([-20, across]);
      // The filled part reaches the middle of the car, and the notch sits at
      // the warning threshold, not at the fill.
      expect(named(calls, 'moveTo')[1].args).toEqual([-20, across]);
      expect(named(calls, 'lineTo')[1].args).toEqual([0, across]);
      // The notch starts half a thickness and a pixel above the strip's line.
      expect(named(calls, 'moveTo')[2].args).toEqual([
        -10,
        across - thickness / 2 - 1,
      ]);
    });

    it('mirrors across the car when the side is the other one', () => {
      const { ctx, calls } = context();
      drawOverlapStrip(ctx, 0, 0, 0, 40, 20, -1, 0.5, 0.25, '#0f0');

      expect(named(calls, 'moveTo')[0].args[1]).toBeLessThan(0);
    });
  });

  describe('the overlap percentage', () => {
    it('is the share in whole per cent, aligned away from the car', () => {
      const { ctx, calls, raw } = context();

      drawOverlapPercent(ctx, 0, 0, 0, 40, 20, 1, 0.426, '#0f0', 10);

      expect(named(calls, 'strokeText')[0].args[0]).toBe('43%');
      expect(raw.textAlign).toBe('left');
    });
  });

  describe('the dive ghost', () => {
    it('draws the outline even when the two cars touch', () => {
      const { ctx, calls } = context();

      drawDiveGhost(ctx, ghostPose, { x: 0, y: 0, angle: 0 }, 40, 20, '#f00');

      expect(named(calls, 'roundRect')).toHaveLength(1);
      // No arrow for a car that is not actually ahead.
      expect(named(calls, 'fill')).toHaveLength(1);
      expect(named(calls, 'stroke')).toHaveLength(1);
    });

    it('adds an arrow when the two are far enough apart', () => {
      const { ctx, calls } = context();

      drawDiveGhost(ctx, ghostPose, { x: 200, y: 0, angle: 0 }, 40, 20, '#f00');

      // The outline, the shaft and the head.
      expect(named(calls, 'fill')).toHaveLength(2);
      expect(named(calls, 'stroke')).toHaveLength(2);
      // The shaft end and the two points of the head.
      expect(named(calls, 'lineTo')).toHaveLength(3);
      expect(named(calls, 'closePath')).toHaveLength(1);
    });

    it('leaves the alpha it was given', () => {
      const { ctx, raw } = context();
      raw.globalAlpha = 0.7;

      drawDiveGhost(ctx, ghostPose, { x: 200, y: 0, angle: 0 }, 40, 20, '#f00');

      expect(raw.globalAlpha).toBeCloseTo(0.7, 10);
    });
  });

  describe('the rim arc', () => {
    const style = { arcThickness: 7 } as RadarStyle;

    it('survives a rival exactly at the centre', () => {
      const { ctx, calls } = context();

      drawWarningArc(
        ctx,
        100,
        50,
        {
          x: 100,
          y: 100,
          carLengthPx: 0,
          color: '#f00',
          alpha: 1,
          arcStyle: 'arc',
          minDeg: 2,
          maxDeg: 20,
          urgency: 1,
        },
        style
      );

      // The bearing is straight down, and nothing divides by zero on the way.
      expect(named(calls, 'arc')).toHaveLength(1);
      for (const call of calls) {
        for (const arg of call.args) {
          if (typeof arg === 'number') expect(Number.isFinite(arg)).toBe(true);
        }
      }
    });
  });

  describe('the warning outline', () => {
    it('is padded around the car and stroked once', () => {
      const { ctx, calls } = context();

      drawWarningOutline(ctx, 40, 20, '#f00');

      const [roundRect] = named(calls, 'roundRect');
      expect(roundRect.args[0]).toBeCloseTo(-20 - 2.4);
      expect(roundRect.args[2]).toBeCloseTo(40 + 4.8);
      expect(named(calls, 'stroke')).toHaveLength(1);
      expect(named(calls, 'save')).toHaveLength(1);
      expect(named(calls, 'restore')).toHaveLength(1);
    });
  });
});
