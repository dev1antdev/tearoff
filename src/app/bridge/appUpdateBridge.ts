import { autoUpdater, ipcMain } from 'electron';
import type { AppUpdateStatus } from '@irdashies/types';

/**
 * The update that has finished downloading, if any.
 *
 * Kept in the main process next to the updater: the settings window asks for
 * it, and the restart button acts on it. A build that never updates (a
 * side-by-side beta, a development run) simply never sets it.
 */
let downloadedVersion: string | undefined;

/**
 * Records the update the feed finished downloading.
 *
 * Called from the updater's notification hook, which is also where the
 * default behaviour would open a dialog over the game.
 */
export const noteUpdateDownloaded = (releaseName: unknown): void => {
  const name = typeof releaseName === 'string' ? releaseName.trim() : '';
  downloadedVersion = name === '' ? undefined : name;
};

export const appUpdateStatus = (): AppUpdateStatus => ({
  ready: downloadedVersion !== undefined,
  version: downloadedVersion,
});

/** Resets the notice; the tests create more than one app in a process. */
export const forgetUpdateDownloaded = (): void => {
  downloadedVersion = undefined;
};

/**
 * Answers the settings window about the waiting update and restarts into it.
 *
 * Neither channel takes an argument, so there is nothing of the renderer's to
 * act on: the version and the decision to install come from the main process.
 */
export function setupAppUpdateBridge(): void {
  ipcMain.handle('appUpdate:status', (_event, ...args: unknown[]) => {
    if (args.length > 0)
      throw new TypeError('appUpdate:status takes no arguments');
    return appUpdateStatus();
  });
  ipcMain.handle('appUpdate:restart', (_event, ...args: unknown[]) => {
    if (args.length > 0)
      throw new TypeError('appUpdate:restart takes no arguments');
    if (downloadedVersion === undefined) return;
    autoUpdater.quitAndInstall();
  });
}
