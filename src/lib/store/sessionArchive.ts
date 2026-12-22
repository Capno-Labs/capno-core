'use client';

import type { ArchivedSession } from '../engine/types';
import { migrateLegacyKey } from '../legacyStorage';
import { heldInTab, markOf, readAside, setAside, type Aside } from './unsavedSessions';

/**
 * Session archive — completed sessions saved for debriefing.
 *
 * MVP persistence is localStorage on the faculty device: it works offline,
 * needs no account, and debriefs typically happen minutes after the scenario
 * on the same machine. The ArchivedSession shape maps 1:1 onto the
 * `sessions` table in db/schema.sql for institutions running Supabase.
 *
 * A session leaves this device only when someone deletes it. Every write is
 * of the whole archive, each record complete; room (about 5 million
 * characters, some 30,000 to a session) is never made by dropping another
 * session or part of one. What does not fit is put aside, unsaved
 * (`unsavedSessions.ts`): the debrief says so (`unsaved`) and offers to
 * export it or save it again (`saveUnsaved`).
 */

const KEY = 'capno:sessions:v1';

/** From this many the list of debriefs suggests a backup. No limit. */
export const BACKUP_REMINDER_AT = 50;

/** Null when the archive could not be read, which is not an empty one:
 *  nothing may be written over it. */
function readStored(): ArchivedSession[] | null {
  if (typeof window === 'undefined') return null;
  migrateLegacyKey(KEY);
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw === null) return [];
    const list: unknown = JSON.parse(raw);
    return Array.isArray(list) && list.every((s) => typeof s?.sessionId === 'string') ? list : null;
  } catch {
    return null;
  }
}

const without = (sessions: ArchivedSession[], sessionId: string) => sessions.filter((s) => s.sessionId !== sessionId);
const find = (sessions: ArchivedSession[], sessionId: string) => sessions.find((s) => s.sessionId === sessionId);

/**
 * How a session that was put aside stands to the archive now:
 * - `new`: never saved; `changes`: saved, without its latest changes.
 * - `changed-elsewhere`, `deleted-elsewhere`: the saved copy is not the one
 *   it was put aside from. Another tab changed or deleted it (or the
 *   browser's data was cleared), so saving this one is for the instructor
 *   to choose, never done by itself.
 */
export type UnsavedKind = 'new' | 'changes' | 'changed-elsewhere' | 'deleted-elsewhere';

function standing({ session, base }: Aside, stored: ArchivedSession[]): UnsavedKind {
  const now = markOf(find(stored, session.sessionId));
  if (now === base) return base === null ? 'new' : 'changes';
  return now === null ? 'deleted-elsewhere' : 'changed-elsewhere';
}

/**
 * What is still aside. A copy the archive has by now, saved from a duplicate
 * of this tab, is let go: were it kept, it would pass for one never saved
 * once the other tab changes or deletes it. One that has more than the
 * archive's (its vitals history) stays, as put aside from that.
 */
function stillAside(stored: ArchivedSession[]): Aside[] {
  const before = readAside();
  let changed = false;
  const still = before.flatMap((entry) => {
    const { session, base } = entry;
    const saved = find(stored, session.sessionId);
    const now = markOf(saved);
    if (!saved || now !== markOf(session)) return [entry];
    const more = Boolean((session.history && !saved.history) || (session.replay && !saved.replay));
    if (more && base === now) return [entry];
    changed = true;
    return more ? [{ session, base: now }] : [];
  });
  if (!changed) return before;
  setAside(still);
  return still;
}

// Another tab wrote the archive: seen as it was written, before it is
// written again.
if (typeof window !== 'undefined') {
  window.addEventListener?.('storage', (event) => {
    if (event.key !== KEY || !event.newValue || readAside().length === 0) return;
    try {
      stillAside(JSON.parse(event.newValue) as ArchivedSession[]);
    } catch {
      // Not an archive: nothing to learn from it.
    }
  });
}

function readAll(): ArchivedSession[] {
  const stored = readStored() ?? [];
  const aside = stillAside(stored).map((e) => e.session);
  if (aside.length === 0) return stored;
  return [...aside, ...stored.filter((s) => !find(aside, s.sessionId))];
}

/** The whole archive or nothing: a write that is refused leaves it as it was. */
function writeAll(sessions: ArchivedSession[]): boolean {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(sessions));
    return true;
  } catch {
    return false;
  }
}

export interface ArchiveResult {
  ok: boolean;
  /** True when the session is not on the device: closing the tab loses it.
   *  Whether a reload does is `unsaved`'s to say. */
  memoryOnly: boolean;
  /** Sessions put aside before, saved now that there was room. */
  alsoSaved?: string[];
}

export function archiveSession(session: ArchivedSession): ArchiveResult {
  const others = readAside().filter((e) => e.session.sessionId !== session.sessionId);
  const stored = readStored();
  if (stored && writeAll([session, ...without(stored, session.sessionId)])) {
    if (others.length !== readAside().length) setAside(others);
    const alsoSaved = saveUnsaved();
    return { ok: true, memoryOnly: false, ...(alsoSaved.length > 0 ? { alsoSaved } : {}) };
  }
  setAside([{ session, base: markOf(find(stored ?? [], session.sessionId)) }, ...others]);
  return { ok: false, memoryOnly: true };
}

/** Whether what is saved on this device can be read at all. */
export const archiveReadable = (): boolean => readStored() !== null;

export function listSessions(): ArchivedSession[] {
  return readAll();
}

/** Replace the archive with a merged list (import flow), all of it or none.
 *  Returns false, with nothing changed, when it cannot be stored. */
export function replaceAllSessions(sessions: ArchivedSession[]): boolean {
  const stored = readStored();
  // The list was merged from an earlier read: one saved since is not in it.
  if (!stored) return false;
  const ids = new Set(sessions.map((s) => s.sessionId));
  if (stored.some((s) => !ids.has(s.sessionId))) return false;
  const aside = stillAside(stored);
  // One that another tab has changed or deleted stays aside, and the archive
  // keeps what it has of it.
  const toChoose = aside.filter((e) => standing(e, stored).endsWith('elsewhere')).map((e) => e.session.sessionId);
  const list = sessions.flatMap((s) => {
    const saved = find(stored, s.sessionId);
    if (!toChoose.includes(s.sessionId)) {
      const pending = aside.find((e) => e.session.sessionId === s.sessionId);
      return [pending?.session ?? saved ?? s];
    }
    return saved ? [saved] : [];
  });
  const written = aside.filter((e) => !toChoose.includes(e.session.sessionId) && find(list, e.session.sessionId));
  const ok = writeAll(list);
  if (ok && readAside().length > 0) setAside(aside.filter((e) => !written.includes(e)));
  return ok;
}

export function getSession(sessionId: string): ArchivedSession | undefined {
  return find(readAll(), sessionId);
}

/** What of a session is not saved on this device, or null: it is saved.
 *  `where` it is instead: in the tab, which a reload keeps and closing it
 *  does not, or in this page only. */
export function unsaved(sessionId: string): { kind: UnsavedKind; where: 'tab' | 'page' } | null {
  // Asked of every row of a list: the archive is read only when it matters.
  if (!readAside().some((e) => e.session.sessionId === sessionId)) return null;
  const stored = readStored();
  if (!stored) {
    const pending = readAside().find((e) => e.session.sessionId === sessionId);
    return { kind: pending?.base === null ? 'new' : 'changes', where: heldInTab(sessionId) ? 'tab' : 'page' };
  }
  const entry = stillAside(stored).find((e) => e.session.sessionId === sessionId);
  return entry ? { kind: standing(entry, stored), where: heldInTab(sessionId) ? 'tab' : 'page' } : null;
}

/** The sessions something of which is not saved on this device. */
export function listUnsaved(): string[] {
  return readAside().length === 0 ? [] : stillAside(readStored() ?? []).map((e) => e.session.sessionId);
}

/**
 * Save what was put aside, as much of it as there is room for, each once and
 * in its place by time; `first` before the others. Returns what was saved.
 * What another tab has changed or deleted is left, unless it is `first` and
 * the instructor chose this copy `over` the saved one.
 */
export function saveUnsaved(first?: string, { over = false } = {}): string[] {
  if (readAside().length === 0) return [];
  const saved: ArchivedSession[] = [];
  const initial = readStored();
  if (!initial) return [];
  const aside = stillAside(initial);
  const isFirst = (e: Aside) => e.session.sessionId === first;
  for (const entry of [...aside.filter(isFirst), ...aside.filter((e) => !isFirst(e))]) {
    const stored = readStored();
    if (!stored) break;
    if (standing(entry, stored).endsWith('elsewhere') && !(over && isFirst(entry))) continue;
    const { session } = entry;
    const all = [session, ...without(stored, session.sessionId)].sort((a, b) =>
      a.endedAtIso < b.endedAtIso ? 1 : a.endedAtIso > b.endedAtIso ? -1 : 0,
    );
    if (writeAll(all)) saved.push(session);
  }
  if (saved.length > 0) setAside(aside.filter((e) => !saved.includes(e.session)));
  return saved.map((s) => s.sessionId);
}

/** Let go of the copy put aside: the saved one, if there is one, stands. */
export function dropUnsaved(sessionId: string): void {
  setAside(readAside().filter((e) => e.session.sessionId !== sessionId));
}

/**
 * Returns what was put aside before and is saved now, in the room it made.
 * Null when the device refused: the session is still there, and so are its
 * changes that wait to be saved.
 */
export function deleteSession(sessionId: string): string[] | null {
  const stored = readStored();
  if (!stored) return null;
  if (find(stored, sessionId) && !writeAll(without(stored, sessionId))) return null;
  if (readAside().some((e) => e.session.sessionId === sessionId)) dropUnsaved(sessionId);
  return saveUnsaved();
}

/**
 * Amend an archived session (post-hoc action re-marking, learner names).
 * Returns the updated record, or undefined if the session is not on this device.
 */
export function updateSession(
  sessionId: string,
  patch: Partial<ArchivedSession>,
): ArchivedSession | undefined {
  const stored = readStored();
  const waiting = stillAside(stored ?? []).find((e) => e.session.sessionId === sessionId);
  if (waiting) {
    const updated = { ...waiting.session, ...patch, sessionId };
    setAside(readAside().map((e) => (e === waiting ? { ...e, session: updated } : e)));
    return updated;
  }
  if (!stored) return undefined;
  const saved = find(stored, sessionId);
  if (!saved) return undefined;
  const updated = { ...saved, ...patch, sessionId };
  const others = readAside().filter((e) => e.session.sessionId !== sessionId);
  if (!writeAll(stored.map((s) => (s === saved ? updated : s)))) {
    // Persisting the amendment failed — keep it aside rather than lose it.
    setAside([{ session: updated, base: markOf(saved) }, ...others]);
  }
  return updated;
}
