import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  quitAndInstall: vi.fn(),
}));

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, callback: (...args: unknown[]) => unknown) => {
      mocks.handlers.set(channel, callback);
    },
  },
  autoUpdater: { quitAndInstall: mocks.quitAndInstall },
}));

import {
  appUpdateStatus,
  forgetUpdateDownloaded,
  noteUpdateDownloaded,
  setupAppUpdateBridge,
} from './appUpdateBridge';

const status = () =>
  mocks.handlers.get('appUpdate:status')?.({}, ...[]) as
    { ready: boolean; version?: string } | undefined;
const restart = () => {
  mocks.handlers.get('appUpdate:restart')?.({}, ...[]);
};

describe('app update bridge', () => {
  beforeEach(() => {
    mocks.handlers.clear();
    mocks.quitAndInstall.mockReset();
    forgetUpdateDownloaded();
    setupAppUpdateBridge();
  });

  it('reports no update before one is downloaded', () => {
    expect(appUpdateStatus()).toEqual({
      ready: false,
      version: undefined,
      dismissed: false,
    });
    expect(status()).toEqual({
      ready: false,
      version: undefined,
      dismissed: false,
    });
    expect(restart).not.toThrow();
    expect(mocks.quitAndInstall).not.toHaveBeenCalled();
  });

  it('reports the version once an update is downloaded', () => {
    noteUpdateDownloaded('v2.6.0');

    expect(status()).toEqual({
      ready: true,
      version: 'v2.6.0',
      dismissed: false,
    });
    restart();
    expect(mocks.quitAndInstall).toHaveBeenCalledOnce();
  });

  it('remembers a dismissal for the downloaded version only', () => {
    noteUpdateDownloaded('v2.6.0');

    mocks.handlers.get('appUpdate:dismiss')?.({}, ...[]);

    expect(status()).toMatchObject({ dismissed: true });
    noteUpdateDownloaded('v2.7.0');
    expect(status()).toMatchObject({ version: 'v2.7.0', dismissed: false });
  });

  it('ignores a release name that is not a string', () => {
    noteUpdateDownloaded(undefined);

    expect(appUpdateStatus().ready).toBe(false);
  });

  it('takes no arguments from the renderer', () => {
    expect(() => mocks.handlers.get('appUpdate:status')?.({}, 'now')).toThrow(
      TypeError
    );
    expect(() => mocks.handlers.get('appUpdate:restart')?.({}, 'now')).toThrow(
      TypeError
    );
  });
});
