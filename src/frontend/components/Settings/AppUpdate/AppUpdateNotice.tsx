import { ArrowCircleDownIcon } from '@phosphor-icons/react';
import { useCallback, useEffect, useState } from 'react';
import type { AppUpdateStatus } from '@irdashies/types';
import logger from '@irdashies/utils/logger';

const DISMISSED_KEY = 'tearoff.appUpdateNoticeDismissed';

const readDismissed = (): boolean => {
  try {
    return sessionStorage.getItem(DISMISSED_KEY) === 'true';
  } catch {
    return false;
  }
};

/**
 * Says a downloaded update is waiting, with the way to install it.
 *
 * It sits in the settings window rather than a dialog so nothing can take the
 * focus from the game. The status is asked for when the window opens and when
 * it comes back to the front, so an update downloaded while settings were
 * behind the simulator shows up on the next look. Later hides the notice for
 * the rest of the session; the app still applies the update on quit.
 */
export const AppUpdateNotice = () => {
  const bridge = window.appUpdatesBridge;
  const [status, setStatus] = useState<AppUpdateStatus | null>(null);
  const [dismissed, setDismissed] = useState(readDismissed);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const refresh = useCallback(() => {
    if (!bridge) return;
    let active = true;
    bridge.status().then(
      (next) => {
        if (active) setStatus(next);
      },
      (error: unknown) => {
        logger.warn('[Updates] Could not read the update status', error);
      }
    );
    return () => {
      active = false;
    };
  }, [bridge]);

  useEffect(() => {
    const cancel = refresh();
    window.addEventListener('focus', refresh);
    return () => {
      cancel?.();
      window.removeEventListener('focus', refresh);
    };
  }, [refresh]);

  if (!bridge || !status?.ready || dismissed) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      sessionStorage.setItem(DISMISSED_KEY, 'true');
    } catch (error) {
      logger.warn('[Updates] Could not save the notice dismissal', error);
    }
  };

  const restart = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await bridge.restart();
    } catch (error) {
      logger.error('[Updates] Restart from the notice failed', error);
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <aside
      aria-label="Application update"
      className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-settings-boundary bg-slate-800 px-4 py-2.5"
    >
      <div className="flex items-center gap-3" role="status">
        <ArrowCircleDownIcon
          size={24}
          aria-hidden="true"
          className="shrink-0 text-accent-300"
        />
        <div>
          <p className="text-sm font-semibold text-white">
            A Tearoff update is ready
          </p>
          <p className="text-xs text-slate-300">
            {failed
              ? 'Could not restart Tearoff. Try again.'
              : [
                  status.version
                    ? `Version ${status.version} is downloaded.`
                    : '',
                  'Restart Tearoff to apply the update.',
                ]
                  .filter(Boolean)
                  .join(' ')}
          </p>
        </div>
      </div>
      <div className="ml-auto flex items-center gap-2">
        <button
          type="button"
          className="settings-button"
          disabled={busy}
          onClick={dismiss}
        >
          Later
        </button>
        <button
          type="button"
          className="settings-button-primary"
          disabled={busy}
          onClick={() => void restart()}
        >
          {busy ? 'Restarting…' : 'Restart'}
        </button>
      </div>
    </aside>
  );
};
