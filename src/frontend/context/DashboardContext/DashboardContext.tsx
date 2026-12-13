import React, {
  createContext,
  useContext,
  useMemo,
  useState,
  ReactNode,
  useEffect,
} from 'react';
import type {
  DashboardBridge,
  DashboardLayout,
  DashboardProfile,
  GeneralSettingsType,
  SaveDashboardOptions,
  ContainerBoundsInfo,
} from '@irdashies/types';
import logger from '@irdashies/utils/logger';

interface DashboardContextProps {
  editMode: boolean;
  currentDashboard: DashboardLayout | undefined;
  currentProfile: DashboardProfile | null;
  profiles: DashboardProfile[];
  onDashboardUpdated?: (
    dashboard: DashboardLayout,
    options?: SaveDashboardOptions
  ) => void;
  resetDashboard: (resetEverything: boolean) => Promise<DashboardLayout>;
  createProfile: (name: string) => Promise<DashboardProfile>;
  cloneProfile: (profileId: string) => Promise<DashboardProfile>;
  deleteProfile: (profileId: string) => Promise<void>;
  renameProfile: (profileId: string, newName: string) => Promise<void>;
  switchProfile: (profileId: string) => Promise<void>;
  refreshProfiles: () => Promise<void>;
  bridge: DashboardBridge;
  version: string;
  isDemoMode: boolean;
  toggleDemoMode: () => void;
  containerBoundsInfo: ContainerBoundsInfo | null;
}

const DashboardContext = createContext<DashboardContextProps | undefined>(
  undefined
);

export const DashboardProvider: React.FC<{
  bridge: DashboardBridge;
  children: ReactNode;
  profileId?: string;
}> = ({ bridge, children, profileId }) => {
  const [dashboard, setDashboard] = useState<DashboardLayout>();
  const [editMode, setEditMode] = useState(false);
  const [version, setVersion] = useState('');
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [containerBoundsInfo, setContainerBoundsInfo] =
    useState<ContainerBoundsInfo | null>(null);
  const [currentProfile, setCurrentProfile] = useState<DashboardProfile | null>(
    null
  );
  const [profiles, setProfiles] = useState<DashboardProfile[]>([]);

  // Store the initial profileId from URL to always use it
  const initialProfileIdRef = React.useRef(profileId);

  const loadProfiles = React.useCallback(
    async (specificProfileId?: string) => {
      const allProfiles = await bridge.listProfiles();
      setProfiles(allProfiles);

      // Always use the initial profileId from URL if it was provided
      const profileIdToUse = specificProfileId || initialProfileIdRef.current;

      // If a specific profile ID is provided, use that; otherwise get current profile
      let profileToLoad: DashboardProfile | null;
      if (profileIdToUse) {
        profileToLoad =
          allProfiles.find((p) => p.id === profileIdToUse) || null;
        if (!profileToLoad) {
          // For browser views with a specific profileId, create a minimal profile object
          // The profile exists, but might not be in the active list
          if (initialProfileIdRef.current === profileIdToUse) {
            profileToLoad = {
              id: profileIdToUse,
              name: profileIdToUse, // Use ID as name until we can fetch the real name
              createdAt: new Date().toISOString(),
              lastModified: new Date().toISOString(),
            };
          } else {
            // This is a different profile, fall back to current
            profileToLoad = await bridge.getCurrentProfile();
          }
        }
      } else {
        profileToLoad = await bridge.getCurrentProfile();
      }

      // Deep clone to ensure React detects nested changes
      setCurrentProfile(
        profileToLoad ? JSON.parse(JSON.stringify(profileToLoad)) : null
      );
    },
    [bridge]
  );

  useEffect(() => {
    const unsubDashboard = bridge.dashboardUpdated(
      (updatedDashboard, updatedProfileId) => {
        const contextProfileId = initialProfileIdRef.current;

        // If this context is for a specific profile (i.e., a browser view)
        if (contextProfileId) {
          // Only accept updates that are specifically for our profile
          if (updatedProfileId === contextProfileId) {
            setDashboard(updatedDashboard);
          }
        } else {
          // Otherwise, this is the main Electron app context, so we should accept any update
          setDashboard(updatedDashboard);
        }

        // Refresh profiles to pick up on theme changes etc.
        loadProfiles().catch((err) =>
          logger.error('Failed to refresh profiles on dashboard update:', err)
        );
      }
    );

    // Initial load logic
    if (profileId && bridge.getDashboardForProfile) {
      bridge
        .getDashboardForProfile(profileId)
        .then((dashboard) => {
          if (dashboard) {
            setDashboard(dashboard);
          } else {
            // Fallback for safety, should not be hit in normal operation
            bridge.reloadDashboard();
          }
        })
        .catch((error) => {
          logger.error(
            'Error loading dashboard for profile:',
            profileId,
            error
          );
          bridge.reloadDashboard();
        });
    } else {
      // This is the path for the main Electron app, which doesn't have a profileId prop
      bridge.reloadDashboard();
    }

    const unsubEditMode = bridge.onEditModeToggled((editMode) =>
      setEditMode(editMode)
    );
    bridge.getAppVersion?.().then((version) => setVersion(version));
    // Toggling demo mode can rebuild the overlay windows after the change
    // was announced, so a new window asks for the current state; an event
    // that lands first is newer than the answer and wins.
    let demoModeHeard = false;
    const unsubDemoMode = bridge.onDemoModeChanged?.((demoMode) => {
      demoModeHeard = true;
      setIsDemoMode(demoMode);
    });
    bridge.getIsDemoMode?.().then((demoMode) => {
      if (!demoModeHeard) setIsDemoMode(demoMode);
    });
    const unsubContainerBounds = bridge.onContainerBoundsInfo?.((info) => {
      setContainerBoundsInfo(info);
    });

    // Cleanup
    return () => {
      if (unsubDashboard) unsubDashboard();
      if (unsubEditMode) unsubEditMode();
      if (unsubDemoMode) unsubDemoMode();
      if (unsubContainerBounds) unsubContainerBounds();
      bridge.stop();
    };
  }, [bridge, profileId, loadProfiles]);

  // Load profiles after mount to avoid cascading renders
  useEffect(() => {
    // Use setTimeout for all cases to avoid cascading renders
    // For browser views, use immediate tick (0ms), for main app use deferred
    const timeoutId = setTimeout(() => {
      loadProfiles(profileId);
    }, 0);

    return () => clearTimeout(timeoutId);
  }, [loadProfiles, profileId]);

  const saveDashboard = (
    dashboard: DashboardLayout,
    options?: SaveDashboardOptions
  ) => {
    // Immediately update local state for responsive UI
    setDashboard(dashboard);

    // Ensure we save to the current profile by adding profileId to options
    const saveOptions = {
      ...options,
      profileId: options?.profileId || currentProfile?.id,
    };

    // Then save to bridge
    bridge.saveDashboard(dashboard, saveOptions);
  };

  const resetDashboard = async (resetEverything: boolean) => {
    const result = await bridge.resetDashboard(resetEverything);
    setDashboard(result);
    return result;
  };

  const createProfile = async (name: string) => {
    const profile = await bridge.createProfile(name);
    await loadProfiles();
    return profile;
  };

  const cloneProfile = async (profileId: string) => {
    const profile = await bridge.cloneProfile(profileId);
    await loadProfiles();
    return profile;
  };

  const deleteProfile = async (profileId: string) => {
    await bridge.deleteProfile(profileId);
    await loadProfiles();
  };

  const renameProfile = async (profileId: string, newName: string) => {
    await bridge.renameProfile(profileId, newName);
    await loadProfiles();
  };

  const switchProfile = async (profileId: string) => {
    await bridge.switchProfile(profileId);
    await loadProfiles();

    // Force reload dashboard for the new profile
    if (bridge.getDashboardForProfile) {
      try {
        const newDashboard = await bridge.getDashboardForProfile(profileId);
        if (newDashboard) {
          setDashboard(newDashboard);
        }
      } catch (error) {
        logger.error('Failed to load dashboard for profile:', profileId, error);
      }
    }

    bridge.reloadDashboard();
  };

  const refreshProfiles = async () => {
    await loadProfiles();
  };

  const toggleDemoMode = () => {
    const newDemoMode = !isDemoMode;
    setIsDemoMode(newDemoMode);
    // Notify the bridge about demo mode change
    bridge.toggleDemoMode?.(newDemoMode);
  };

  return (
    <DashboardContext.Provider
      value={{
        editMode: editMode,
        currentDashboard: dashboard,
        currentProfile,
        profiles,
        onDashboardUpdated: saveDashboard,
        resetDashboard,
        createProfile,
        cloneProfile,
        deleteProfile,
        renameProfile,
        switchProfile,
        refreshProfiles,
        bridge,
        version,
        isDemoMode,
        toggleDemoMode,
        containerBoundsInfo,
      }}
    >
      {children}
    </DashboardContext.Provider>
  );
};

export const useDashboard = (): DashboardContextProps => {
  const context = useContext(DashboardContext);
  if (!context) {
    throw new Error('useDashboard must be used within a DashboardProvider');
  }
  return context;
};

/**
 * Hands the widgets below a changed copy of the dashboard, for a host that
 * shows them under rules of its own: a page that is always on screen has no
 * use for a widget's "only on track" switch.
 *
 * What is below can read the copy and nothing more. It gets no way to save,
 * so a setting changed for the host can never reach the user's file.
 */
export const HostedDashboardProvider = ({
  dashboard,
  children,
}: {
  dashboard: DashboardLayout | undefined;
  children: ReactNode;
}) => {
  const parent = useDashboard();
  const value = useMemo(
    () => ({
      ...parent,
      currentDashboard: dashboard,
      editMode: false,
      onDashboardUpdated: undefined,
    }),
    [parent, dashboard]
  );
  return (
    <DashboardContext.Provider value={value}>
      {children}
    </DashboardContext.Provider>
  );
};

/**
 * The dashboard bridge, without requiring a provider.
 *
 * The browser view hands its WebSocket bridge to DashboardProvider and never
 * assigns window.dashboardBridge, so a hook reading only the global sees
 * nothing there and reports every answer as unavailable. Hooks that also run
 * outside a provider fall back to the global, which is what the Electron
 * renderers have.
 */
export const useDashboardBridge = (): DashboardBridge | undefined => {
  const context = useContext(DashboardContext);
  return context?.bridge ?? window.dashboardBridge;
};

export const useGeneralSettings = (): GeneralSettingsType | undefined => {
  const { currentDashboard } = useDashboard();
  return currentDashboard?.generalSettings;
};

/**
 * The same without requiring a dashboard provider: for a component that may
 * be rendered on its own, as a spec or a story does, and only needs a
 * default when nobody has set one.
 */
export const useOptionalGeneralSettings = ():
  GeneralSettingsType | undefined => {
  const context = useContext(DashboardContext);
  return context?.currentDashboard?.generalSettings;
};

/**
 * Whether widgets set to show only on track also stay up while the user
 * watches a car: the General setting "Keep Widgets On Screen While Watching".
 *
 * On unless it has been switched off, so a dashboard saved before the setting
 * existed gets the widgets back without anything being touched. Does not
 * require a provider, like `useDashboardBridge`: the driving state reads it,
 * and that is used in places a dashboard is not.
 */
export const useShowWhileWatching = (): boolean =>
  useContext(DashboardContext)?.currentDashboard?.generalSettings
    ?.showWhileWatching ?? true;
