import { describe, expect, it } from 'vitest';
import { getWidgetDefaultConfig, type DashboardLayout } from '@irdashies/types';
import { treadWarningsOf } from './wearWarnings';

const DEFAULTS = getWidgetDefaultConfig('wear').tyres;

const dashboardWith = (config: unknown): DashboardLayout =>
  ({
    widgets: [{ id: 'wear', type: 'wear', config }],
  }) as unknown as DashboardLayout;

describe('treadWarningsOf', () => {
  it('uses the Wear widget defaults without a dashboard or a Wear widget', () => {
    expect(treadWarningsOf(null)).toEqual({
      warnPct: DEFAULTS.warnPct,
      warnLaps: DEFAULTS.warnLaps,
      warnPerLapPct: DEFAULTS.warnPerLapPct,
    });
    expect(
      treadWarningsOf({ widgets: [] } as unknown as DashboardLayout)
    ).toEqual({
      warnPct: DEFAULTS.warnPct,
      warnLaps: DEFAULTS.warnLaps,
      warnPerLapPct: DEFAULTS.warnPerLapPct,
    });
  });

  it("reads the Wear widget's own warnings", () => {
    expect(
      treadWarningsOf(
        dashboardWith({
          tyres: { warnPct: 40, warnLaps: 8, warnPerLapPct: 1.5 },
        })
      )
    ).toEqual({ warnPct: 40, warnLaps: 8, warnPerLapPct: 1.5 });
  });

  it('falls back for anything that is not a sane figure', () => {
    expect(
      treadWarningsOf(
        dashboardWith({
          tyres: { warnPct: -1, warnLaps: 'soon', warnPerLapPct: null },
        })
      )
    ).toEqual({
      warnPct: DEFAULTS.warnPct,
      warnLaps: DEFAULTS.warnLaps,
      warnPerLapPct: DEFAULTS.warnPerLapPct,
    });
    expect(treadWarningsOf(dashboardWith('broken'))).toEqual({
      warnPct: DEFAULTS.warnPct,
      warnLaps: DEFAULTS.warnLaps,
      warnPerLapPct: DEFAULTS.warnPerLapPct,
    });
  });
});
