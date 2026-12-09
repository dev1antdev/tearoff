import logger from './logger';

/**
 * Starts a window's first load and reports a load that never came up.
 *
 * `loadURL`/`loadFile` return a promise that rejects when the page is not
 * shown, and an unhandled rejection leaves an empty window with nothing in the
 * log; `render-process-gone` covers the renderer crashing, not the load.
 */
export const loadWindowPage = (
  load: Promise<unknown>,
  windowName: string
): void => {
  load.catch((error: unknown) => {
    logger.error(`[${windowName}] Failed to load the window`, error);
  });
};
