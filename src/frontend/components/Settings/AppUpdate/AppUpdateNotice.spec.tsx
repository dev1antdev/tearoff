import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppUpdatesBridge } from '@irdashies/types';
import { AppUpdateNotice } from './AppUpdateNotice';

vi.mock('@irdashies/utils/logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const bridge = (overrides: Partial<AppUpdatesBridge> = {}): AppUpdatesBridge =>
  Object.assign(
    {
      status: vi
        .fn()
        .mockResolvedValue({ ready: true, version: '2.6.0', dismissed: false }),
      restart: vi.fn().mockResolvedValue(undefined),
      dismiss: vi.fn().mockResolvedValue(undefined),
    },
    overrides
  );

describe('AppUpdateNotice', () => {
  beforeEach(() => {
    sessionStorage.clear();
    delete window.appUpdatesBridge;
  });

  it('shows nothing when no update is waiting', async () => {
    window.appUpdatesBridge = bridge({
      status: vi.fn().mockResolvedValue({ ready: false, dismissed: false }),
    });

    render(<AppUpdateNotice />);

    await waitFor(() =>
      expect(window.appUpdatesBridge?.status).toHaveBeenCalledOnce()
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows nothing outside the Electron app', () => {
    render(<AppUpdateNotice />);

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('names the waiting version and restarts into it', async () => {
    const restart = vi.fn().mockResolvedValue(undefined);
    window.appUpdatesBridge = bridge({ restart });

    render(<AppUpdateNotice />);

    const banner = await screen.findByRole('status');
    expect(banner).toHaveTextContent('Version 2.6.0 is downloaded.');

    await act(async () => {
      screen.getByRole('button', { name: 'Restart' }).click();
    });

    expect(restart).toHaveBeenCalledOnce();
  });

  it('hides the notice for this version after Later, and remembers it outside the window', async () => {
    const dismiss = vi.fn().mockResolvedValue(undefined);
    window.appUpdatesBridge = bridge({ dismiss });

    render(<AppUpdateNotice />);

    await screen.findByRole('status');
    await act(async () => {
      screen.getByRole('button', { name: 'Later' }).click();
    });

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    // Kept by the main process, so reopening Settings does not bring it back.
    expect(dismiss).toHaveBeenCalledOnce();
    expect(sessionStorage.length).toBe(0);
  });

  it('stays hidden when the main process says it was dismissed', async () => {
    window.appUpdatesBridge = bridge({
      status: vi
        .fn()
        .mockResolvedValue({ ready: true, version: '2.6.0', dismissed: true }),
    });

    render(<AppUpdateNotice />);

    await waitFor(() =>
      expect(window.appUpdatesBridge?.status).toHaveBeenCalledOnce()
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('says so when the restart fails', async () => {
    window.appUpdatesBridge = bridge({
      restart: vi.fn().mockRejectedValue(new Error('no')),
    });

    render(<AppUpdateNotice />);

    await screen.findByRole('status');
    await act(async () => {
      screen.getByRole('button', { name: 'Restart' }).click();
    });

    expect(await screen.findByText(/Could not restart/)).toBeInTheDocument();
  });
});
