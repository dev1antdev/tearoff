import { getWidgetDefaultConfig, type DashboardLayout } from '@irdashies/types';

/** The tread warnings the Wear widget's settings hold, for any widget to use. */
export interface TreadWarnings {
  /** Tread at or below this is amber; at or below half of it, red. */
  warnPct: number;
  /** Laps left at or below this are red. */
  warnLaps: number;
  /** Wear per lap, percent, above this is amber. */
  warnPerLapPct: number;
}

const DEFAULTS: TreadWarnings = getWidgetDefaultConfig('wear').tyres;

const group = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {};

const finiteAtLeastZero = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : fallback;

/**
 * The tread warnings set on the dashboard's Wear widget, or the Wear
 * widget's defaults when it has none.
 *
 * The Wear settings own these figures -- it is where a driver sets when a
 * tyre is finished with and how early to warn -- and another widget showing
 * the same tread has to colour it the same way, so it reads them from there
 * rather than keeping a second copy. The dashboard is untrusted (imported,
 * hand-edited), so anything that is not a sane figure falls back.
 */
export const treadWarningsOf = (
  dashboard: DashboardLayout | null | undefined
): TreadWarnings => {
  const widget = dashboard?.widgets.find(
    (candidate) => (candidate.type ?? candidate.id) === 'wear'
  );
  const tyres = group(group(widget?.config).tyres);
  return {
    warnPct: finiteAtLeastZero(tyres.warnPct, DEFAULTS.warnPct),
    warnLaps: finiteAtLeastZero(tyres.warnLaps, DEFAULTS.warnLaps),
    warnPerLapPct: finiteAtLeastZero(
      tyres.warnPerLapPct,
      DEFAULTS.warnPerLapPct
    ),
  };
};
