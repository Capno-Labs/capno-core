import type { ArchivedSession } from '../engine/types';

/**
 * The archive as the browser stores it: read whole, written whole. What may
 * be written, and when, is `sessionArchive.ts`'s to decide.
 */

export const ARCHIVE_KEY = 'capno:sessions:v1';

/** The archive's name before the app's was changed. Its sessions are moved
 *  with more care than a setting (`migrateLegacyKey`): it goes only once all
 *  of them are under the new name, and is used as it is until they fit. */
const LEGACY_KEY = 'labsim:sessions:v1';

function parseArchive(raw: string): ArchivedSession[] {
  const list: unknown = JSON.parse(raw);
  if (!Array.isArray(list) || !list.every((s) => typeof s?.sessionId === 'string')) throw new Error('not an archive');
  return list as ArchivedSession[];
}

/** Null when the archive could not be read, which is not an empty one:
 *  nothing may be written over it. */
export function readStored(): ArchivedSession[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ARCHIVE_KEY);
    const legacy = window.localStorage.getItem(LEGACY_KEY);
    const list = raw === null ? [] : parseArchive(raw);
    if (legacy === null) return list;
    const both = [...list, ...parseArchive(legacy).filter((s) => !find(list, s.sessionId))].sort(newestFirst);
    writeAll(both);
    return both;
  } catch {
    return null;
  }
}

/** The whole archive or nothing: a write that is refused leaves it as it was. */
export function writeAll(sessions: ArchivedSession[]): boolean {
  const text = JSON.stringify(sessions);
  try {
    window.localStorage.setItem(ARCHIVE_KEY, text);
    window.localStorage.removeItem(LEGACY_KEY);
    return true;
  } catch {
    // No room for it beside the one under the old name: written there.
    try {
      if (window.localStorage.getItem(LEGACY_KEY) === null || window.localStorage.getItem(ARCHIVE_KEY) !== null) return false;
      window.localStorage.setItem(LEGACY_KEY, text);
      return true;
    } catch {
      return false;
    }
  }
}

export const newestFirst = (a: ArchivedSession, b: ArchivedSession) =>
  a.endedAtIso < b.endedAtIso ? 1 : a.endedAtIso > b.endedAtIso ? -1 : 0;

export const find = (sessions: ArchivedSession[], sessionId: string) => sessions.find((s) => s.sessionId === sessionId);

/** What is stored, as it is, when it cannot be read as sessions: for the
 *  instructor to keep a copy of. Null when the browser gives nothing. */
export function unreadableArchive(): string | null {
  if (typeof window === 'undefined' || readStored() !== null) return null;
  try {
    const kept = [ARCHIVE_KEY, LEGACY_KEY].map((key) => window.localStorage.getItem(key)).filter((raw) => raw !== null);
    return kept.length > 0 ? kept.join('\n') : null;
  } catch {
    return null;
  }
}

export function removeArchive(): void {
  window.localStorage.removeItem(ARCHIVE_KEY);
  window.localStorage.removeItem(LEGACY_KEY);
}
