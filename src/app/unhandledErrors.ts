/**
 * What the main process does with an error nobody caught.
 *
 * Left alone, a rejected promise prints a warning or takes the process down
 * depending on the runtime, and an exception in a callback closes the app: for
 * an overlay that runs under a simulator, that is the overlay gone mid-session
 * with no explanation. Both are written to the log with what kind of failure
 * they were, and the app keeps running: the overlay is a passive consumer of
 * telemetry, and one broken path does not poison the rest of it.
 *
 * The handlers are exported for their test; `install` is what `main` calls.
 */
export interface UnhandledErrorHandlersOptions {
  log: (message: string, error: unknown) => void;
  /** State that should reach disk before anything else goes wrong. */
  flush?: () => Promise<void>;
}

export interface UnhandledErrorHandlers {
  onRejection: (reason: unknown) => void;
  onException: (error: unknown) => void;
  /** Registers both handlers; the returned function removes them again. */
  install: () => () => void;
}

export const createUnhandledErrorHandlers = (
  options: UnhandledErrorHandlersOptions
): UnhandledErrorHandlers => {
  const flush = () => {
    options
      .flush?.()
      .catch((error: unknown) =>
        options.log('[Main] Flush after an uncaught error failed', error)
      );
  };

  const onRejection = (reason: unknown): void => {
    options.log('[Main] Unhandled promise rejection', reason);
  };

  const onException = (error: unknown): void => {
    options.log('[Main] Uncaught exception', error);
    // Whatever was written last is worth keeping, since the state after this
    // point cannot be trusted as fully as before.
    flush();
  };

  return {
    onRejection,
    onException,
    install: () => {
      process.on('unhandledRejection', onRejection);
      process.on('uncaughtException', onException);
      return () => {
        process.off('unhandledRejection', onRejection);
        process.off('uncaughtException', onException);
      };
    },
  };
};
