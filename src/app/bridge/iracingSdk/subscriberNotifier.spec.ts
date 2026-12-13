import { beforeEach, describe, expect, it, vi } from 'vitest';
import logger from '../../logger';
import { createSubscriberNotifier } from './subscriberNotifier';

vi.mock('../../logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

describe('createSubscriberNotifier', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('delivers the value to the subscriber', () => {
    const notify = createSubscriberNotifier('testBridge');
    const seen: number[] = [];

    notify((value: number) => seen.push(value), 1);

    expect(seen).toEqual([1]);
  });

  it('does not let a throwing subscriber throw at the caller', () => {
    const notify = createSubscriberNotifier('testBridge');

    expect(() =>
      notify(() => {
        throw new Error('subscriber boom');
      }, 1)
    ).not.toThrow();
  });

  it('logs a subscriber that keeps failing once, naming the source', () => {
    const notify = createSubscriberNotifier('lmuSdkBridge');
    const failing = () => {
      throw new Error('subscriber boom');
    };

    notify(failing, 1);
    notify(failing, 2);
    notify(failing, 3);

    expect(logger.error).toHaveBeenCalledOnce();
    expect(logger.error).toHaveBeenCalledWith(
      '[lmuSdkBridge] Subscriber failed',
      expect.any(Error)
    );
  });

  it('logs again after the subscriber recovered and then failed again', () => {
    const notify = createSubscriberNotifier('autoDetectSdkBridge');
    let fail = true;
    const flaky = () => {
      if (fail) throw new Error('subscriber boom');
    };

    notify(flaky, 1);
    fail = false;
    notify(flaky, 2);
    fail = true;
    notify(flaky, 3);

    expect(logger.error).toHaveBeenCalledTimes(2);
  });

  it('logs two failing subscribers separately', () => {
    const notify = createSubscriberNotifier('testBridge');
    const first = () => {
      throw new Error('first');
    };
    const second = () => {
      throw new Error('second');
    };

    notify(first, 1);
    notify(second, 1);

    expect(logger.error).toHaveBeenCalledTimes(2);
  });
});
