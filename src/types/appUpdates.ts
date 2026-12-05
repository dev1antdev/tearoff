/**
 * An update that has been downloaded and is waiting for a restart.
 *
 * The app installs updates from its own GitHub releases, and the download
 * happens in the background. Nothing is shown while it downloads; when it is
 * done the settings window offers a restart instead of a native dialog over
 * the game.
 */
export interface AppUpdateStatus {
  /** True once a newer version is downloaded and waiting for a restart. */
  ready: boolean;
  /** The version the update feed named, when it named one. */
  version?: string;
  /** True when the user has put the notice away for this version. */
  dismissed: boolean;
}

export interface AppUpdatesBridge {
  /** The current status. The settings window asks when it opens. */
  status(): Promise<AppUpdateStatus>;
  /** Quits and installs the downloaded update. Does nothing when none is ready. */
  restart(): Promise<void>;
  /** Hides the notice until a different version is downloaded. */
  dismiss(): Promise<void>;
}
