import { afterEach, describe, expect, it, vi } from 'vitest';
import { createUnhandledErrorHandlers } from './unhandledErrors';

describe('unhandled main-process errors', () => {
  const handlers: (() => void)[] = [];

  afterEach(() => {
    for (const remove of handlers.splice(0)) remove();
  });

  const create = (flush?: () => Promise<void>) => {
    const log = vi.fn();
    const created = createUnhandledErrorHandlers({ log, flush });
    handlers.push(created.install());
    return { log, created };
  };

  it('logs a rejected promise and leaves the app running', () => {
    const { log, created } = create();
    const reason = new Error('nobody awaited me');

    created.onRejection(reason);

    expect(log).toHaveBeenCalledWith(
      '[Main] Unhandled promise rejection',
      reason
    );
  });

  it('logs an uncaught exception and flushes what is on its way to disk', () => {
    const flush = vi.fn().mockResolvedValue(undefined);
    const { log, created } = create(flush);
    const error = new Error('a callback threw');

    created.onException(error);

    expect(log).toHaveBeenCalledWith('[Main] Uncaught exception', error);
    expect(flush).toHaveBeenCalledOnce();
  });

  it('says so when the flush itself fails, rather than losing the first error', () => {
    const flushError = new Error('disk full');
    const flush = vi.fn().mockRejectedValue(flushError);
    const { log, created } = create(flush);

    created.onException(new Error('a callback threw'));

    return Promise.resolve().then(() => {
      expect(log).toHaveBeenCalledWith(
        '[Main] Flush after an uncaught error failed',
        flushError
      );
    });
  });

  it('registers and removes both handlers', () => {
    const before = {
      rejection: process.listenerCount('unhandledRejection'),
      exception: process.listenerCount('uncaughtException'),
    };
    const created = createUnhandledErrorHandlers({ log: vi.fn() });

    const remove = created.install();
    expect(process.listenerCount('unhandledRejection')).toBe(
      before.rejection + 1
    );
    expect(process.listenerCount('uncaughtException')).toBe(
      before.exception + 1
    );

    remove();
    expect(process.listenerCount('unhandledRejection')).toBe(before.rejection);
    expect(process.listenerCount('uncaughtException')).toBe(before.exception);
  });
});
