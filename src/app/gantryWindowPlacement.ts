import type {
  DashboardLayout,
  GantryConfig,
  GantryWindowBounds,
  GantryWindowConfig,
} from '@irdashies/types';
import { isValidRect, type Rect } from './windowBounds';

export interface GantryWindowPlacement {
  bounds: Rect;
  maximized: boolean;
}

const gantryConfig = (
  dashboard: DashboardLayout | undefined | null
): Partial<GantryConfig> | undefined =>
  dashboard?.widgets.find((widget) => widget.id === 'gantry')?.config as
    Partial<GantryConfig> | undefined;

const windowConfig = (
  config: Partial<GantryConfig> | undefined
): Partial<GantryWindowConfig> => {
  const window: unknown = config?.window;
  return window && typeof window === 'object' && !Array.isArray(window)
    ? (window as Partial<GantryWindowConfig>)
    : {};
};

/**
 * Where the Gantry was left, as stored in the dashboard. The bounds are
 * returned unvalidated: they outlive the displays they were saved on, so the
 * caller checks them against the displays connected now.
 */
export const readGantryWindowPlacement = (
  dashboard: DashboardLayout | undefined | null
): { bounds: unknown; maximized: boolean } => {
  const window = windowConfig(gantryConfig(dashboard));
  return {
    bounds: window.bounds,
    maximized: window.maximized === true,
  };
};

const roundBounds = (bounds: Rect): GantryWindowBounds => ({
  x: Math.round(bounds.x),
  y: Math.round(bounds.y),
  width: Math.round(bounds.width),
  height: Math.round(bounds.height),
});

/**
 * The dashboard with the Gantry's new place written into its window config,
 * or null when there is nothing to write: no valid rectangle, no Gantry
 * widget, or the place it already holds.
 */
export const withGantryWindowPlacement = (
  dashboard: DashboardLayout,
  placement: GantryWindowPlacement
): DashboardLayout | null => {
  if (!isValidRect(placement.bounds)) return null;
  const config = gantryConfig(dashboard);
  if (!config) return null;
  const window = windowConfig(config);

  const bounds = roundBounds(placement.bounds);
  const saved = window.bounds;
  if (
    saved?.x === bounds.x &&
    saved.y === bounds.y &&
    saved.width === bounds.width &&
    saved.height === bounds.height &&
    (window.maximized === true) === placement.maximized
  ) {
    return null;
  }

  return {
    ...dashboard,
    widgets: dashboard.widgets.map((widget) =>
      widget.id === 'gantry'
        ? {
            ...widget,
            config: {
              ...widget.config,
              window: {
                ...window,
                alwaysOnTop: window.alwaysOnTop === true,
                bounds,
                maximized: placement.maximized,
              },
            },
          }
        : widget
    ),
  };
};
