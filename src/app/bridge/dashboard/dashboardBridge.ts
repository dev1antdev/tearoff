import type {
  DashboardBridge,
  DashboardLayout,
  DashboardProfile,
  DriverTagSettings,
  SaveDashboardOptions,
} from '@irdashies/types';
import { app, ipcMain } from 'electron';
import { onDashboardUpdated } from '../../storage/dashboardEvents';
import {
  getDriverTagSettings,
  normalizeDriverTagSettings,
  saveDriverTagSettings,
} from '../../storage/driverTagSettings';
import {
  getDashboard,
  saveDashboard,
  resetDashboard,
  saveGarageCoverImage,
  getGarageCoverImageAsDataUrl,
  savePlayerIconImage,
  getPlayerIconImageAsDataUrl,
  listDashboards,
  listProfiles,
  createProfile,
  cloneProfile,
  deleteProfile,
  renameProfile,
  getCurrentProfileId,
  setCurrentProfile,
  getProfile,
  updateProfileTheme,
  getOrCreateDefaultDashboardForProfile,
  withDashboardDefaults,
} from '../../storage/dashboards';
import { writeData } from '../../storage/storage';
import { OverlayManager } from '../../overlayManager';
import { loadSimWidgetSupport } from '../../storage/simWidgetSupport';
import {
  getAnalyticsOptOut as getAnalyticsOptOutStorage,
  setAnalyticsOptOut as setAnalyticsOptOutStorage,
} from '../../storage/analytics';
import {
  getCycleProfiles as getCycleProfilesStorage,
  setCycleProfiles as setCycleProfilesStorage,
  getShowProfileBanner as getShowProfileBannerStorage,
  setShowProfileBanner as setShowProfileBannerStorage,
  getSessionProfileMap as getSessionProfileMapStorage,
  setSessionProfileMap as setSessionProfileMapStorage,
} from '../../storage/appSettings';
import {
  SESSION_PROFILE_KEYS,
  SPOTTING_TRIGGER_KEY,
  type ProfileTriggerKey,
  type SessionProfileMap,
} from '@irdashies/types';
import { Analytics } from '../../analytics';
import logger from '../../logger';
import { settingsTargetOf } from './settingsTarget';

/** A flag a renderer sends: anything but a boolean is not the call we make. */
const booleanOrThrow = (value: unknown, channel: string): boolean => {
  if (typeof value !== 'boolean') {
    throw new TypeError(`Invalid value for ${channel}`);
  }
  return value;
};

/** An image the renderer sends as bytes: integers 0-255, of a sane size. */
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const imageBytesOrThrow = (value: unknown, channel: string): Uint8Array => {
  if (
    !Array.isArray(value) ||
    value.length > MAX_IMAGE_BYTES ||
    !value.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
  ) {
    throw new TypeError(`Invalid image for ${channel}`);
  }
  return new Uint8Array(value as number[]);
};

const PROFILE_TRIGGER_KEYS: ProfileTriggerKey[] = [
  ...SESSION_PROFILE_KEYS,
  SPOTTING_TRIGGER_KEY,
];

/**
 * The mapping arrives over IPC, so it is rebuilt from an allowlist of keys
 * rather than trusted. Unknown keys and non-string profile ids are dropped;
 * an empty string is kept as-is because that is how the UI says "no profile".
 */
const sanitiseSessionProfileMap = (input: unknown): SessionProfileMap => {
  const map: SessionProfileMap = {};
  if (!input || typeof input !== 'object') return map;
  const source = input as Record<string, unknown>;
  for (const key of PROFILE_TRIGGER_KEYS) {
    const value = source[key];
    if (typeof value === 'string') map[key] = value;
  }
  return map;
};

/** Checks the export envelope before withDashboardDefaults repairs its widgets. */
const isDashboardExport = (value: unknown): value is DashboardLayout =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  'widgets' in value &&
  Array.isArray(value.widgets) &&
  value.widgets.every(
    (widget) =>
      typeof widget === 'object' && widget !== null && !Array.isArray(widget)
  ) &&
  ((value as Record<string, unknown>).generalSettings === undefined ||
    (typeof (value as Record<string, unknown>).generalSettings === 'object' &&
      (value as Record<string, unknown>).generalSettings !== null &&
      !Array.isArray((value as Record<string, unknown>).generalSettings)));

/**
 * Injects global driver tag settings into a dashboard layout before broadcasting.
 * Overlays read from generalSettings.driverTagSettings, so merging here keeps them
 * compatible without requiring any changes to overlay components.
 */
const mergeDriverTagsIntoLayout = (
  dashboard: DashboardLayout,
  tagSettings: DriverTagSettings | undefined
): DashboardLayout => {
  if (!tagSettings) return dashboard;
  return {
    ...dashboard,
    generalSettings: {
      ...dashboard.generalSettings,
      driverTagSettings: tagSettings,
    },
  };
};

const getEditableDriverTagSettings = () =>
  getDriverTagSettings() ??
  normalizeDriverTagSettings(
    getDashboard(getCurrentProfileId())?.generalSettings?.driverTagSettings
  );

// Store callbacks for dashboard updates
const dashboardUpdateCallbacks = new Set<
  (dashboard: DashboardLayout, profileId?: string) => void
>();
const demoModeCallbacks = new Set<(isDemoMode: boolean) => void>();

/**
 * Main dashboard bridge instance exposed to component server
 */
export const dashboardBridge: DashboardBridge = {
  onEditModeToggled: () => {
    // Not used by component server, but required by interface
    return undefined;
  },
  dashboardUpdated: (
    callback: (dashboard: DashboardLayout, profileId?: string) => void
  ) => {
    dashboardUpdateCallbacks.add(callback);
    return () => dashboardUpdateCallbacks.delete(callback);
  },
  reloadDashboard: () => {
    // Not used by component server
  },
  saveDashboard: (
    dashboard: DashboardLayout,
    options?: SaveDashboardOptions
  ) => {
    const targetProfileId = options?.profileId || getCurrentProfileId();
    saveDashboard(targetProfileId, dashboard);
    const savedDashboard =
      getDashboard(targetProfileId) ?? withDashboardDefaults(dashboard);
    if (dashboardUpdateCallbacks.size > 0) {
      dashboardUpdateCallbacks.forEach((callback) => {
        try {
          callback(savedDashboard, targetProfileId);
        } catch (err) {
          logger.error('Error in dashboard update callback:', err);
        }
      });
    }
  },
  resetDashboard: async (resetEverything: boolean) => {
    const currentProfileId = getCurrentProfileId();
    return resetDashboard(resetEverything, currentProfileId);
  },
  toggleLockOverlays: async () => {
    return false;
  },
  getAppVersion: async () => {
    return '1.0.0';
  },
  onDemoModeChanged: (callback: (isDemoMode: boolean) => void) => {
    demoModeCallbacks.add(callback);
    return () => demoModeCallbacks.delete(callback);
  },
  getCurrentDashboard: () => {
    const currentProfileId = getCurrentProfileId();
    const dashboard = getDashboard(currentProfileId);
    if (!dashboard) return dashboard;
    return mergeDriverTagsIntoLayout(
      withDashboardDefaults(dashboard),
      getDriverTagSettings()
    );
  },
  getDashboardForProfile: async (profileId: string) => {
    // Check if profile exists first
    const profile = getProfile(profileId);
    if (!profile) {
      logger.info('[dashboardBridge] Profile not found:', profileId);
      return null;
    }

    // Normalize and persist stored dashboards; create a default if missing.
    const dashboard = getOrCreateDefaultDashboardForProfile(profileId);

    return mergeDriverTagsIntoLayout(dashboard, getDriverTagSettings());
  },
  toggleDemoMode: () => {
    return;
  },
  getAnalyticsOptOut: async () => {
    return getAnalyticsOptOutStorage();
  },
  setAnalyticsOptOut: async (optOut: boolean) => {
    setAnalyticsOptOutStorage(optOut);
  },
  // Profile management
  listProfiles: async () => {
    return listProfiles();
  },
  createProfile: async (name: string) => {
    return createProfile(name);
  },
  cloneProfile: async (profileId: string) => {
    return cloneProfile(profileId);
  },
  deleteProfile: async (profileId: string) => {
    deleteProfile(profileId);
  },
  renameProfile: async (profileId: string, newName: string) => {
    renameProfile(profileId, newName);
  },
  switchProfile: async (profileId: string) => {
    setCurrentProfile(profileId);
  },
  getCurrentProfile: async () => {
    const currentProfileId = getCurrentProfileId();
    return getProfile(currentProfileId);
  },
  updateProfileTheme: async (
    profileId: string,
    themeSettings: DashboardProfile['themeSettings']
  ) => {
    updateProfileTheme(profileId, themeSettings);
  },
  stop: () => {
    return;
  },
  saveGarageCoverImage: (buffer: Uint8Array) => {
    return saveGarageCoverImage(buffer);
  },
  getGarageCoverImageAsDataUrl: (imagePath: string) => {
    return getGarageCoverImageAsDataUrl(imagePath);
  },
  savePlayerIconImage: (buffer: Uint8Array) => {
    return savePlayerIconImage(buffer);
  },
  getPlayerIconImageAsDataUrl: (imagePath: string) => {
    return getPlayerIconImageAsDataUrl(imagePath);
  },
  exportDashboardToFile: async () => false,
  importDashboardFromFile: async () => null,
  openLogFolder: async () => undefined,
  exportLogFile: async () => false,
  setAutoStart: async (enabled: boolean) => {
    app.setLoginItemSettings({
      openAtLogin: enabled,
    });
  },
  getDriverTagSettings: async () => {
    return getEditableDriverTagSettings();
  },
  saveDriverTagSettings: async (settings: DriverTagSettings) => {
    await saveDriverTagSettings(settings);
  },
  openWidgetSettings: async () => {
    // Not used by component server
  },
};

export async function publishDashboardUpdates(
  overlayManager: OverlayManager,
  analytics: Analytics,
  dashboardTransform: (dashboard: DashboardLayout) => DashboardLayout = (
    dashboard
  ) => dashboard
) {
  let lastProfileId = getCurrentProfileId();
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;

  const applyDashboard = (merged: DashboardLayout, profileId: string) => {
    overlayManager.closeOrCreateWindows(merged);
    overlayManager.publishMessage('dashboardUpdated', merged);
    // Notify component server bridge subscribers
    dashboardUpdateCallbacks.forEach((callback) => {
      try {
        callback(merged, profileId);
      } catch (err) {
        logger.error('Error in dashboard update callback:', err);
      }
    });
  };

  onDashboardUpdated((dashboard) => {
    const merged = dashboardTransform(
      mergeDriverTagsIntoLayout(dashboard, getDriverTagSettings())
    );
    const profileId = getCurrentProfileId();

    if (profileId === lastProfileId) {
      applyDashboard(merged, profileId);
      return;
    }

    // Profile switch: the overlay windows resize to the new layout, which is
    // visible if it happens on screen. So hide the widgets, resize while
    // hidden, then reveal and show the name. The renderer just toggles
    // visibility on command; main sequences the timing.
    clearTimeout(hideTimer);
    clearTimeout(settleTimer);
    lastProfileId = profileId;
    // Autostart lives in the dashboard, so it differs between profiles. Re-apply
    // it here or the Windows Run entry keeps reflecting the profile the app
    // started on, while the settings screen shows the one now in use.
    overlayManager.setupAutoStart();
    const name = getProfile(profileId)?.name ?? '';
    // Banner is cosmetic; the hide/reveal still runs to mask the resize.
    const showBanner = getShowProfileBannerStorage();
    const HIDE_MS = 120; // let the renderer hide before we resize
    const SETTLE_MS = 80; // let the new layout settle before revealing
    overlayManager.publishMessage('profileTransition', { hidden: true, name });
    hideTimer = setTimeout(() => {
      applyDashboard(merged, profileId);
      settleTimer = setTimeout(() => {
        overlayManager.publishMessage('profileTransition', {
          hidden: false,
          name,
          showBanner,
        });
      }, SETTLE_MS);
    }, HIDE_MS);
  });
  ipcMain.on(
    'saveDashboard',
    (_, savedDashboard: DashboardLayout, options?: SaveDashboardOptions) => {
      // Advanced settings can replace a dashboard with JSON from an older export.
      if (options?.forceReload && !isDashboardExport(savedDashboard)) {
        logger.warn('[saveDashboard] Imported JSON is not a dashboard export');
        return;
      }
      if (
        options?.profileId !== undefined &&
        (typeof options.profileId !== 'string' ||
          !Object.hasOwn(listDashboards(), options.profileId))
      ) {
        // The window names the profile whose page it is, and that profile is
        // one this app keeps: a name of its own invention is not written.
        logger.warn('[saveDashboard] Refused: unknown profile');
        return;
      }
      const dashboard = options?.forceReload
        ? withDashboardDefaults(savedDashboard)
        : savedDashboard;
      const currentProfileId = getCurrentProfileId();
      // A window can be bound to a profile the app is not showing: a browser
      // view whose page names it. Switching profiles changes the app's at
      // once, so a save from the old page can arrive after the switch; it
      // belongs to its own profile, never to the one now on screen.
      const targetProfileId = options?.profileId ?? currentProfileId;
      if (targetProfileId !== currentProfileId) {
        const dashboards = listDashboards();
        dashboards[targetProfileId] = dashboard;
        writeData('dashboards', dashboards);
        return;
      }
      // For layout-only changes (drag/resize), skip the window refresh
      if (options?.skipWindowRefresh) {
        // Save without emitting event to avoid window recreation
        const existingDashboards = listDashboards();
        existingDashboards[currentProfileId] = dashboard;
        writeData('dashboards', existingDashboards);
        // Create windows for any new displays the widget may have been dragged to
        overlayManager.ensureDisplayWindows(dashboard);
        // Still notify renderer of the update
        overlayManager.publishMessage('dashboardUpdated', dashboard);
        return;
      }

      saveDashboard(currentProfileId, dashboard);
      if (options?.forceReload) {
        overlayManager.forceRefreshOverlays(dashboard);
      }
    }
  );
  ipcMain.on('reloadDashboard', (event) => {
    if (event.sender.isDestroyed()) return;
    const currentProfileId = getCurrentProfileId();
    const dashboard = getDashboard(currentProfileId);
    if (!dashboard) return;
    const merged = dashboardTransform(
      mergeDriverTagsIntoLayout(dashboard, getDriverTagSettings())
    );
    overlayManager.closeOrCreateWindows(merged);
    if (event.sender.isDestroyed()) return;
    overlayManager.sendOverlayState(event.sender);
    event.sender.send('dashboardUpdated', merged);
  });

  ipcMain.handle('resetDashboard', (_, resetEverything: unknown) => {
    const currentProfileId = getCurrentProfileId();
    const result = resetDashboard(
      booleanOrThrow(resetEverything, 'resetDashboard'),
      currentProfileId
    );
    overlayManager.forceRefreshOverlays(result);
    return result;
  });

  ipcMain.handle('toggleLockOverlays', () => {
    return overlayManager.toggleLockOverlays();
  });

  ipcMain.handle('openWidgetSettings', (_, widgetType: unknown) => {
    // Any window may ask, and what it names becomes a route of the settings
    // window: only a widget's page is opened. What was asked for is not
    // logged, since it is whatever a renderer sent.
    const target = settingsTargetOf(
      widgetType,
      getDashboard(getCurrentProfileId())
    );
    if (target === null) {
      logger.warn('[openWidgetSettings] Refused: not a widget settings page');
      return;
    }
    overlayManager.focusSettingsWindow(target);
  });

  ipcMain.handle('getAppVersion', () => {
    return overlayManager.getVersion();
  });

  ipcMain.handle('saveGarageCoverImage', async (_, buffer: unknown) => {
    try {
      return await saveGarageCoverImage(
        imageBytesOrThrow(buffer, 'saveGarageCoverImage')
      );
    } catch (err) {
      logger.error('[Bridge] Error saving garage cover image:', err);
      throw err;
    }
  });

  ipcMain.handle(
    'getGarageCoverImageAsDataUrl',
    async (_, imagePath: unknown) => {
      if (typeof imagePath !== 'string' || imagePath.length > 1024) {
        throw new TypeError(
          'Invalid image path for getGarageCoverImageAsDataUrl'
        );
      }
      try {
        return await getGarageCoverImageAsDataUrl(imagePath);
      } catch (err) {
        logger.error('Error loading garage cover image as data URL:', err);
        throw err;
      }
    }
  );

  ipcMain.handle('savePlayerIconImage', async (_, buffer: unknown) => {
    try {
      return await savePlayerIconImage(
        imageBytesOrThrow(buffer, 'savePlayerIconImage')
      );
    } catch (err) {
      logger.error('[Bridge] Error saving player icon image:', err);
      throw err;
    }
  });

  ipcMain.handle(
    'getPlayerIconImageAsDataUrl',
    async (_, imagePath: unknown) => {
      if (typeof imagePath !== 'string' || imagePath.length > 1024) {
        throw new TypeError(
          'Invalid image path for getPlayerIconImageAsDataUrl'
        );
      }
      try {
        return await getPlayerIconImageAsDataUrl(imagePath);
      } catch (err) {
        logger.error('Error loading player icon image as data URL:', err);
        throw err;
      }
    }
  );
  ipcMain.handle('getSimWidgetSupport', () => loadSimWidgetSupport());

  ipcMain.handle('getAnalyticsOptOut', () => {
    return getAnalyticsOptOutStorage();
  });

  ipcMain.handle('setAnalyticsOptOut', (_, optOut: unknown) => {
    setAnalyticsOptOutStorage(booleanOrThrow(optOut, 'setAnalyticsOptOut'));
    analytics.capture({
      event: 'analytics_opt_out_changed',
      properties: {
        opt_out: optOut,
      },
    });
  });

  ipcMain.handle('getCycleProfiles', () => getCycleProfilesStorage());

  ipcMain.handle('setCycleProfiles', (_, enabled: unknown) =>
    setCycleProfilesStorage(booleanOrThrow(enabled, 'setCycleProfiles'))
  );

  ipcMain.handle('getSessionProfileMap', () => getSessionProfileMapStorage());

  ipcMain.handle('setSessionProfileMap', (_, map: unknown) =>
    setSessionProfileMapStorage(sanitiseSessionProfileMap(map))
  );

  ipcMain.handle('getShowProfileBanner', () => getShowProfileBannerStorage());

  ipcMain.handle('setShowProfileBanner', (_, enabled: unknown) =>
    setShowProfileBannerStorage(booleanOrThrow(enabled, 'setShowProfileBanner'))
  );

  // Profile management IPC handlers
  ipcMain.handle('listProfiles', () => {
    return listProfiles();
  });

  ipcMain.handle('createProfile', (_, name: unknown) => {
    if (
      typeof name !== 'string' ||
      name.trim().length === 0 ||
      name.length > 64
    ) {
      throw new TypeError('Invalid profile name');
    }
    return createProfile(name.trim());
  });

  ipcMain.handle('cloneProfile', (_, profileId: unknown) => {
    if (
      typeof profileId !== 'string' ||
      profileId.length === 0 ||
      profileId.length > 64
    ) {
      throw new TypeError('Invalid profile id');
    }
    return cloneProfile(profileId);
  });

  ipcMain.handle('deleteProfile', (_, profileId: unknown) => {
    if (
      typeof profileId !== 'string' ||
      profileId.length === 0 ||
      profileId.length > 64
    ) {
      throw new TypeError('Invalid profile id');
    }
    deleteProfile(profileId);
  });

  ipcMain.handle('renameProfile', (_, profileId: unknown, newName: unknown) => {
    if (
      typeof profileId !== 'string' ||
      profileId.length === 0 ||
      profileId.length > 64 ||
      typeof newName !== 'string' ||
      newName.trim().length === 0 ||
      newName.length > 64
    ) {
      throw new TypeError('Invalid profile arguments');
    }
    renameProfile(profileId, newName.trim());
  });

  ipcMain.handle('switchProfile', (_, profileId: unknown) => {
    if (
      typeof profileId !== 'string' ||
      profileId.length === 0 ||
      profileId.length > 64
    ) {
      throw new TypeError('Invalid profile id');
    }
    // setCurrentProfile emits dashboardUpdated → publishDashboardUpdates
    // live-updates overlays (closeOrCreateWindows + publishMessage). No
    // destroy/recreate, so the switch is near-instant.
    setCurrentProfile(profileId);
  });

  ipcMain.handle('getCurrentProfile', () => {
    const currentProfileId = getCurrentProfileId();
    return getProfile(currentProfileId);
  });

  ipcMain.handle('getDashboardForProfile', async (_, profileId: unknown) => {
    if (
      typeof profileId !== 'string' ||
      profileId.length === 0 ||
      profileId.length > 64
    ) {
      throw new TypeError('Invalid profile id');
    }
    const dashboard = await dashboardBridge.getDashboardForProfile(profileId);
    if (!dashboard) return dashboard;
    return mergeDriverTagsIntoLayout(dashboard, getDriverTagSettings());
  });

  ipcMain.handle(
    'updateProfileTheme',
    (_, profileId: unknown, themeSettings: unknown) => {
      if (
        typeof profileId !== 'string' ||
        profileId.length === 0 ||
        profileId.length > 64
      ) {
        throw new TypeError('Invalid profile id');
      }
      if (
        themeSettings !== undefined &&
        (themeSettings === null ||
          typeof themeSettings !== 'object' ||
          Array.isArray(themeSettings))
      ) {
        throw new TypeError('Invalid theme settings');
      }
      updateProfileTheme(
        profileId,
        themeSettings as DashboardProfile['themeSettings']
      );

      // If updating the current profile, force refresh overlays
      const currentProfileId = getCurrentProfileId();
      if (profileId === currentProfileId) {
        const dashboard = getDashboard(profileId);
        if (dashboard) {
          overlayManager.forceRefreshOverlays(dashboard);
        }
      }
    }
  );

  ipcMain.handle(
    'exportDashboardToFile',
    async (_, dashboard: DashboardLayout) => {
      const { dialog } = await import('electron');
      const { canceled, filePath } = await dialog.showSaveDialog({
        title: 'Export Dashboard',
        defaultPath: 'dashboard.json',
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (canceled || !filePath) return false;
      const { writeFile } = await import('node:fs/promises');
      await writeFile(filePath, JSON.stringify(dashboard, null, 2), 'utf-8');
      return true;
    }
  );

  ipcMain.handle('openLogFolder', async () => {
    const { shell } = await import('electron');
    const logsDir = app.getPath('logs');
    await shell.openPath(logsDir);
  });

  ipcMain.handle('exportLogFile', async () => {
    const { dialog } = await import('electron');
    const path = await import('node:path');
    const fs = await import('node:fs/promises');

    const mainLog = path.join(app.getPath('logs'), 'main.log');

    try {
      await fs.access(mainLog);
    } catch {
      logger.warn('No log file found at', mainLog);
      return false;
    }

    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Export Log File',
      defaultPath: 'tearoff.log',
      filters: [{ name: 'Log Files', extensions: ['log', 'txt'] }],
    });
    if (canceled || !filePath) return false;

    await fs.copyFile(mainLog, filePath);
    return true;
  });

  ipcMain.handle('importDashboardFromFile', async () => {
    const { dialog } = await import('electron');
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Import Dashboard',
      filters: [{ name: 'JSON', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (canceled || !filePaths[0]) return null;
    const { readFile } = await import('node:fs/promises');
    const content = await readFile(filePaths[0], 'utf-8');
    const parsed: unknown = JSON.parse(content);
    if (!isDashboardExport(parsed)) {
      logger.warn('[importDashboardFromFile] File is not a dashboard export');
      return null;
    }
    return withDashboardDefaults(parsed);
  });

  ipcMain.handle('autostart:set', (_event, enabled: unknown) => {
    app.setLoginItemSettings({
      openAtLogin: booleanOrThrow(enabled, 'autostart:set'),
    });

    return app.getLoginItemSettings().openAtLogin;
  });

  ipcMain.handle('autostart:get', () => {
    return app.getLoginItemSettings().openAtLogin;
  });

  ipcMain.handle('getDriverTagSettings', () => {
    return getEditableDriverTagSettings();
  });

  ipcMain.handle('saveDriverTagSettings', async (_, settings: unknown) => {
    const checked = normalizeDriverTagSettings(settings);
    if (checked === undefined) {
      throw new TypeError('Invalid driver tag settings');
    }
    await saveDriverTagSettings(checked);

    // Refresh Electron overlay windows (active profile only)
    const currentProfileId = getCurrentProfileId();
    const currentDashboard = getDashboard(currentProfileId);
    if (currentDashboard) {
      const merged = mergeDriverTagsIntoLayout(currentDashboard, checked);
      overlayManager.publishMessage('dashboardUpdated', merged);
    }

    // Notify all profiles' browser views (e.g. OBS stream overlays).
    // Driver tag settings are global, so every profile's view needs refreshing.
    listProfiles().forEach((profile) => {
      const dashboard = getDashboard(profile.id);
      if (!dashboard) return;
      const merged = mergeDriverTagsIntoLayout(dashboard, checked);
      dashboardUpdateCallbacks.forEach((callback) => {
        try {
          callback(merged, profile.id);
        } catch {
          // ignore
        }
      });
    });
  });
}

/**
 * Notify all registered callbacks that demo mode has changed
 * Called from iracingSdk setup when demo mode is toggled
 */
export function notifyDemoModeChanged(isDemoMode: boolean) {
  logger.info(
    'Notifying dashboard bridge callbacks of demo mode change:',
    isDemoMode
  );
  demoModeCallbacks.forEach((callback) => {
    try {
      callback(isDemoMode);
    } catch (err) {
      logger.error('Error in demo mode callback:', err);
    }
  });
}
