import type { SimulatorPreference } from './simulators';

/**
 * Represents the layout of a widget on a dashboard.
 */
export interface WidgetLayout {
  /** The window x position of the widget. */
  x: number;
  /** The window y position of the widget. */
  y: number;
  /** The window width of the widget */
  width: number;
  /** The window height of the widget */
  height: number;
}

export interface DashboardWidget {
  /** Unique instance ID of the widget. */
  id: string;
  /** Component type ID (e.g. 'fuel', 'standings'). If undefined, 'id' is used as type. */
  type?: string;
  /** Show/hide widget */
  enabled: boolean;
  /** When true, widget remains visible even when iRacing is not running. */
  alwaysEnabled?: boolean;
  /** The layout of the window for the widget on the dashboard. */
  layout: WidgetLayout;
  /** Content scale in percent, independent of the layout. Unset means 100%. */
  scale?: number;
  /** Configuration for the widget. */
  config?: Record<string, unknown>;
  /**
   * Where the widget renders. 'gantry' means it is only shown docked in the
   * Gantry window, never on the overlay or the browser source. Undefined
   * means 'overlay'.
   */
  placement?: 'overlay' | 'gantry';
}

export interface TagGroup {
  /** Unique id for the group */
  id: string;
  /** Display name for the group */
  name: string;
  /** Color represented as a 24-bit integer (e.g., 0xff0000) */
  color: number;
  /** Optional custom icon (data URL or Phosphor icon name string) */
  icon?: string;
}

export interface DriverTagEntry {
  /** iRacing customer ID (numeric string) — primary lookup key */
  id?: string;
  /** iRacing display name — fallback lookup key */
  name?: string;
  /** Custom display label shown on the badge/tag */
  label?: string;
  /** The tag group id this driver belongs to */
  groupId: string;
}

export interface DriverTagSettings {
  /** Array of user-created tag groups */
  groups: TagGroup[];
  /** Driver tag entries */
  entries?: DriverTagEntry[];
  /**
   * @deprecated Assignments in the old format, read as entries and no longer
   * written. Kept so an upgraded install keeps its tags.
   */
  mapping?: Record<string, string>;
  /** Display config for the tag */
  display: {
    enabled: boolean;
    /** Width in pixels for the tag bar, or explicit icon size override for badge mode */
    widthPx?: number;
    /** 'badge' shows an icon, 'tag' shows a colored pill */
    displayStyle?: 'badge' | 'tag';
    /** Phosphor icon weight: 'regular' (outline) or 'fill' */
    iconWeight?: 'regular' | 'fill';
    /** What to show in driver name cell when a label is set */
    nameDisplay?: 'both' | 'label' | 'name';
    /** Seconds between name/label alternation (2–60, default 5) */
    alternateFrequency?: number;
  };
  /** Optional per-preset overrides (preset id → partial TagGroup) */
  presetOverrides?: Record<string, Partial<TagGroup>>;
}

export type FontType = 'lato' | 'notosans' | 'figtree' | 'inter' | 'roboto';
export type FontSize =
  | '4xs'
  | '3xs'
  | '2xs'
  | 'xs'
  | 'sm'
  | 'md'
  | 'lg'
  | 'xl'
  | '2xl'
  | '3xl'
  | '4xl'
  | '5xl'
  | '6xl'
  | '7xl'
  | '8xl'
  | '9xl';

export interface GeneralSettingsType {
  fontType?: FontType;
  /**
   * Set once a profile has moved onto the defaults of the 2.3 overlay look:
   * off Lato, the font before Figtree, off the filled Relative cells, an
   * Input wheel left as it came off the Default picture onto the ring, and
   * the Track Map's car markers off their drop shadow. A
   * profile that picks them again after that keeps them. The redesign's pull
   * requests add their old defaults to this one move until the release that
   * carries it; a default changed after that release needs a marker of its
   * own, or profiles already marked would never move.
   */
  redesignDefaultsApplied?: boolean;
  fontSize?: FontSize;
  fontWeight?:
    'light' | 'normal' | 'medium' | 'semibold' | 'bold' | 'extrabold';
  /**
   * Set once a profile has moved onto the Medium default weight. Before it,
   * the default was Normal, and a stored `fontWeight` cannot tell a driver
   * who picked Normal from one who never touched it, so a profile moves once
   * and keeps whatever it picks afterwards. A mirror of the rule
   * `redesignDefaultsApplied` follows.
   */
  mediumWeightApplied?: boolean;
  colorPalette?: 'default' | 'black' | 'zinc' | 'stone';
  showOnlyWhenOnTrack?: boolean;
  /**
   * Whether a widget set to show only on track also stays up while the user
   * watches a car that is out of its garage: a team-mate's stint, or a car
   * the camera is on. On when unset; off restores hiding on leaving the car.
   */
  showWhileWatching?: boolean;
  /**
   * Decorative overlay motion: widgets fading in, rows sliding when places
   * change, a brief flash on a new position or lap time. Undefined means on;
   * the system's reduced-motion setting always wins.
   */
  overlayAnimations?: boolean;
  highlightColor?: number;
  skipTaskbar?: boolean;
  disableHardwareAcceleration?: boolean;
  enableAutoStart?: boolean;
  startMinimized?: boolean;
  closeToTray?: boolean;
  /**
   * Which simulator to read telemetry from. 'auto' picks whichever available
   * simulator is publishing, and defaults to 'auto' when unset. A `--sim=`
   * argument or IRDASHIES_SIM overrides it. A simulator this build cannot talk
   * to falls back to 'auto' rather than leaving the app with no source.
   */
  simulator?: SimulatorPreference;
  compactMode?: 'off' | 'compact' | 'ultra';
  overlayAlwaysOnTop?: boolean;
  /** Experimental individual windows while locked; unset retains display windows. */
  overlayWindowMode?: 'display' | 'widget';
  enableNetworkAccess?: boolean;
  /**
   * Controls the built-in component/OBS web server (see app/webserver).
   * Defaults to true when unset so existing installs keep working.
   */
  enableWebServer?: boolean;
  editMode?: {
    pixelDistances?: boolean;
    snapToGrid?: boolean;
  };
  /** Driver tag groups and assignments for overlays */
  driverTagSettings?: DriverTagSettings;
}

/**
 * Represents a configuration profile with a unique identifier and name.
 */
export interface DashboardProfile {
  /** Unique identifier for the profile */
  id: string;
  /** User-friendly name for the profile */
  name: string;
  /** ISO timestamp of when the profile was created */
  createdAt?: string;
  /** ISO timestamp of when the profile was last modified */
  lastModified?: string;
  /** Optional theme settings that override dashboard general settings */
  themeSettings?: {
    fontType?: FontType;
    fontSize?: FontSize;
    colorPalette?: GeneralSettingsType['colorPalette'];
  };
}

export interface DashboardLayout {
  widgets: DashboardWidget[];
  generalSettings?: GeneralSettingsType;
}
