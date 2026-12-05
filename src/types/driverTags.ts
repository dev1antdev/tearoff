import type { DriverTagEntry } from './dashboardLayout';

/**
 * Assignments saved in the legacy `mapping` format, converted to entries.
 *
 * Before `entries` existed, a driver's customer id (or their name, matched
 * case-insensitively) mapped straight to a group id. The format is no longer
 * written, but an install upgraded from that era may hold nothing else, so it
 * is read as entries rather than dropped. A numeric key is a customer id; any
 * other key is a name. Entries that already cover the same driver win, and the
 * order of the saved list is kept.
 */
export const mergeLegacyMapping = (
  entries: readonly DriverTagEntry[] | undefined,
  mapping: Record<string, string> | undefined
): DriverTagEntry[] => {
  const merged = [...(entries ?? [])];
  const covers = (candidate: DriverTagEntry) =>
    merged.some(
      (entry) =>
        (candidate.id !== undefined && entry.id === candidate.id) ||
        (candidate.name !== undefined &&
          entry.name !== undefined &&
          entry.name.toLowerCase() === candidate.name.toLowerCase())
    );
  for (const [key, groupId] of Object.entries(mapping ?? {})) {
    if (typeof groupId !== 'string' || groupId.trim() === '') continue;
    const driver = key.trim();
    if (driver === '') continue;
    const entry: DriverTagEntry = /^\d+$/.test(driver)
      ? { id: driver, groupId }
      : { name: driver, groupId };
    if (!covers(entry)) merged.push(entry);
  }
  return merged;
};
