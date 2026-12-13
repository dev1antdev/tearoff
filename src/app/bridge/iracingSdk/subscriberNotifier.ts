import logger from '../../logger';

export type SubscriberNotifier = <T>(
  callback: (value: T) => void,
  value: T
) => void;

/**
 * Isolate synchronous subscriber failures without interrupting delivery.
 *
 * A bridge hands its frames and snapshots to several consumers -- the
 * runtimes that record the session, the windows, the auto-detect façade --
 * and none of them may take the source down with it. A subscriber that throws
 * is logged once, and logged again only after it has succeeded in between, so
 * a persistent failure is one line rather than a stream of them.
 *
 * `source` names the bridge in the log line, e.g. `iracingSdkBridge`.
 */
export function createSubscriberNotifier(source: string): SubscriberNotifier {
  const failed = new WeakSet<object>();
  return <T>(callback: (value: T) => void, value: T): void => {
    try {
      callback(value);
      failed.delete(callback);
    } catch (error) {
      if (!failed.has(callback)) {
        failed.add(callback);
        logger.error(`[${source}] Subscriber failed`, error);
      }
    }
  };
}
