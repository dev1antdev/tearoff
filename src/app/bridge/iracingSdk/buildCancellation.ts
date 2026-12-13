/**
 * True once the build has been abandoned and must not publish anything.
 *
 * Auto-detect is the only caller that passes one: it is stopped whenever the
 * source changes, and a bridge it is half-way through building belongs to a
 * source nobody is waiting for any more.
 */
export type BridgeBuildGuard = () => boolean;

/**
 * Thrown by a bridge build that was stopped before it finished.
 *
 * Not a failure: the caller asked for the build to stop. Only the auto-detect
 * façade can trigger it, and only the façade catches it.
 */
export class SdkBridgeBuildCancelled extends Error {
  constructor() {
    super('The simulator bridge was stopped while it was being built');
    this.name = 'SdkBridgeBuildCancelled';
  }
}
