import type { ArchivedSession } from '../engine/types';
import { SESSION_CODE_ALPHABET, SESSION_CODE_LENGTH } from '../engine/engine';
import { stamp, type Change } from './archiveStamp';
import { markOf } from './unsavedSessions';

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

/** The sessions still under the old name. One that is damaged is left as it
 *  is, and does not hide those under the new name. */
function legacySessions(): ArchivedSession[] | null {
  const raw = window.localStorage.getItem(LEGACY_KEY);
  try {
    return raw === null ? null : parseArchive(raw);
  } catch (error) {
    if (window.localStorage.getItem(ARCHIVE_KEY) === null) throw error;
    return null;
  }
}

/** All of what is under the two names. A session under both is taken once
 *  when the two copies are the same in every part. Two that differ are both
 *  kept: whether they are two sessions or two versions of one, neither is
 *  ours to drop. */
function merged(list: ArchivedSession[], legacy: ArchivedSession[]): ArchivedSession[] {
  const both = [...list];
  for (const session of legacy) {
    const other = find(list, session.sessionId);
    if (!other) both.push(session);
    else if (!sameWhole(other, session)) {
      const sessionId = otherId(markOf(session) ?? '', [...both, ...legacy]);
      // Another run keeps the row it has in an institution's archive. Another
      // version of the same run must not write over that row.
      const firstId = other.endedAtIso === session.endedAtIso ? undefined : (session.firstId ?? session.sessionId);
      both.push({ ...session, firstId, sessionId, snapshot: { ...session.snapshot, sessionId } });
    }
  }
  return both.sort(newestFirst);
}

const sameWhole = (a: ArchivedSession, b: ArchivedSession) =>
  markOf(a) === markOf(b) &&
  JSON.stringify([a.history, a.replay]) === JSON.stringify([b.history, b.replay]);

/** An id for a session whose own is another's. It is worked out from what is
 *  given of it, so that it is the same at every read until there is room to
 *  save it. */
export function otherId(from: string, others: ArchivedSession[]): string {
  const letters = SESSION_CODE_ALPHABET.length;
  // Every character counts: a factor that shares one with the number of
  // letters would leave only the last few.
  let n = ([...from].reduce((sum, c) => Math.imul(sum ^ c.charCodeAt(0), 0x01000193), 0x811c9dc5) >>> 0) % letters ** SESSION_CODE_LENGTH;
  for (;;) {
    const id = Array.from({ length: SESSION_CODE_LENGTH }, (_, i) => SESSION_CODE_ALPHABET[Math.floor(n / letters ** i) % letters]).join('');
    if (!find(others, id)) return id;
    n = (n + 1) % letters ** SESSION_CODE_LENGTH;
  }
}

/** Null when the archive could not be read, which is not an empty one:
 *  nothing may be written over it. */
export function readStored(): ArchivedSession[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ARCHIVE_KEY);
    const list = raw === null ? [] : parseArchive(raw);
    const legacy = legacySessions();
    if (legacy === null) return list;
    const both = merged(list, legacy);
    writeAll(both);
    return both;
  } catch {
    return null;
  }
}

/** The whole archive or nothing: a write that is refused leaves it as it
 *  was. It is under one name after a write: the old one while there is no
 *  room for it beside what is there. `did`: which sessions this changes, for
 *  the other tabs (`archiveStamp.ts`). */
export function writeAll(sessions: ArchivedSession[], did: Change[] = []): boolean {
  const text = JSON.stringify(sessions);
  try {
    const done = stamp(window.localStorage.getItem(ARCHIVE_KEY), text, did);
    const written = writeText(text);
    done(written);
    return written;
  } catch {
    return false;
  }
}

function writeText(text: string): boolean {
  const write = (to: string, from: string) => {
    window.localStorage.setItem(to, text);
    window.localStorage.removeItem(from);
    return true;
  };
  try {
    if (legacySessions() === null) {
      window.localStorage.setItem(ARCHIVE_KEY, text);
      return true;
    }
    try {
      return write(ARCHIVE_KEY, LEGACY_KEY);
    } catch {
      return write(LEGACY_KEY, ARCHIVE_KEY);
    }
  } catch {
    return false;
  }
}

export const newestFirst = (a: ArchivedSession, b: ArchivedSession) =>
  a.endedAtIso < b.endedAtIso ? 1 : a.endedAtIso > b.endedAtIso ? -1 : 0;

/** Which run it is, whatever its id is by now. */
export const runIdOf = (s: ArchivedSession) => `${s.firstId ?? s.sessionId}-${s.endedAtIso}`;

export const find = (sessions: ArchivedSession[], sessionId: string) => sessions.find((s) => s.sessionId === sessionId);

/** The names under which there is something that cannot be read. */
const unreadableKeys = () =>
  [ARCHIVE_KEY, LEGACY_KEY].filter((key) => {
    const raw = window.localStorage.getItem(key);
    try {
      if (raw !== null) parseArchive(raw);
      return false;
    } catch {
      return true;
    }
  });

/** What is stored, as it is, when it cannot be read as sessions: for the
 *  instructor to keep a copy of. Null when the browser gives nothing. */
export function unreadableArchive(): string | null {
  if (typeof window === 'undefined' || readStored() !== null) return null;
  try {
    return unreadableKeys().map((key) => window.localStorage.getItem(key)).join('\n') || null;
  } catch {
    return null;
  }
}

/** Sessions that can be read, under the other name, stay. */
export function removeUnreadable(): void {
  for (const key of unreadableKeys()) window.localStorage.removeItem(key);
}
