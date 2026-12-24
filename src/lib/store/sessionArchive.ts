'use client';

import type { ArchivedSession } from '../engine/types';
import { ARCHIVE_KEY, find, newestFirst, otherId, readStored, removeUnreadable, unreadableArchive } from './archiveStorage';
import { writeChanged, writtenOver, wroteOver } from './lateWrites';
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

/** From this many the list of debriefs suggests a backup. No limit. */
export const BACKUP_REMINDER_AT = 50;

const without = (sessions: ArchivedSession[], sessionId: string) => sessions.filter((s) => s.sessionId !== sessionId);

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

/** The ids that sessions put aside had before (`apart`). */
const moved = new Map<string, string>();
const runKey = (sessionId: string, endedAtIso: string) => `${sessionId} ${endedAtIso}`;

/** Ids are short, and an import can bring another run with the id of one that
 *  waits here. The two are no versions of one session: the one that waits
 *  gets an id of its own, or saving it would write over the other's record,
 *  and deleting it would delete both. A duplicate of this tab, with changes
 *  of its own, gives it the same one: it is one session still. What it was
 *  put aside from stays known: a saved copy that is gone was deleted, and
 *  this one does not come back unasked. */
function apart(entry: Aside, others: ArchivedSession[]): Aside {
  const { session } = entry;
  const was = runKey(session.sessionId, session.endedAtIso);
  const sessionId = otherId(was, others.filter((s) => s.endedAtIso !== session.endedAtIso));
  moved.set(was, sessionId);
  // It can come back to an id it had: the way ends there.
  moved.delete(runKey(sessionId, session.endedAtIso));
  const firstId = session.firstId ?? session.sessionId;
  return { session: { ...session, sessionId, firstId, snapshot: { ...session.snapshot, sessionId } }, base: entry.base };
}

/** The id by now of a run that was kept under this one, for a screen that
 *  still shows it. */
export function idOfRun(sessionId: string, endedAtIso: string): string {
  if (readAside().length > 0) readAll();
  let id = sessionId;
  for (let next = moved.get(runKey(id, endedAtIso)); next; next = moved.get(runKey(id, endedAtIso))) id = next;
  return id;
}

/** This run as it is on this device, or undefined: another with its short id
 *  is not it. */
export function getRun(sessionId: string, endedAtIso: string): ArchivedSession | undefined {
  const now = getSession(idOfRun(sessionId, endedAtIso));
  return now?.endedAtIso === endedAtIso ? now : undefined;
}

/** The address of a run's debrief. It says which run is meant: by the time
 *  it is opened, another can have the short id. */
export const debriefHref = ({ sessionId, endedAtIso }: Pick<ArchivedSession, 'sessionId' | 'endedAtIso'>): string =>
  `/debrief/${encodeURIComponent(sessionId)}?ended=${encodeURIComponent(endedAtIso)}`;

/** The `base` of one that another tab saved, with changes this one has not. */
const SAVED_ELSEWHERE = 'elsewhere';

/**
 * What is still aside. A copy the archive has by now, saved from a duplicate
 * of this tab, is let go: were it kept, it would pass for one never saved
 * once the other tab changes or deletes it. One that has more than the
 * archive's (its vitals history) stays, as put aside from that.
 */
function stillAside(stored: ArchivedSession[]): Aside[] {
  const before = readAside();
  let changed = false;
  const given: ArchivedSession[] = [];
  const still = before.flatMap((entry) => {
    const { session, base } = entry;
    const saved = find(stored, session.sessionId);
    if (saved && saved.endedAtIso !== session.endedAtIso) {
      changed = true;
      const own = apart(entry, [...stored, ...before.map((e) => e.session), ...given]);
      given.push(own.session);
      return [own];
    }
    const now = markOf(saved);
    if (saved && base === null && now !== markOf(session)) {
      // Never saved from here, and there is a saved copy with other changes:
      // from a duplicate of this tab. If that is deleted, so was this one.
      changed = true;
      return [{ session, base: SAVED_ELSEWHERE }];
    }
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
    if (event.key !== ARCHIVE_KEY || !event.newValue) return;
    let list: ArchivedSession[];
    try {
      list = JSON.parse(event.newValue) as ArchivedSession[];
      if (readAside().length > 0) stillAside(list);
    } catch {
      return; // Not an archive: nothing to learn from it.
    }
    putBack(event.newValue, list);
  });
}

/** Write a list in which this one session is new or changed. */
const writeOne = (session: ArchivedSession, stored: ArchivedSession[], list: ArchivedSession[]) => writeChanged(list, stored, [session]);

/**
 * Two tabs have written the archive, one of them as it was before the
 * other's last change: that change is made again, on what the other wrote.
 * If there is no room for it now, or both changed the same session, this
 * page's copy is put aside, for the instructor to choose.
 */
function putBack(theirs: string, list: ArchivedSession[]): void {
  const text = window.localStorage.getItem(ARCHIVE_KEY);
  const stored = readStored();
  if (!stored || text === null) return;
  const mine = writtenOver(text, stored);
  const other = wroteOver(theirs, list, text, stored);
  const write = [...mine.write, ...other.write];
  const remove = [...mine.remove, ...other.remove];
  const aside = (sessions: ArchivedSession[], base: (s: ArchivedSession) => string | null) => {
    if (sessions.length === 0) return;
    const ids = sessions.map((s) => s.sessionId);
    setAside([...sessions.map((session) => ({ session, base: base(session) })), ...readAside().filter((e) => !ids.includes(e.session.sessionId))]);
  };
  if (write.length + remove.length > 0) {
    // One whose id is another run's by now is aside until it has its own.
    const taken = write.filter((s) => find(stored, s.sessionId) && find(stored, s.sessionId)?.endedAtIso !== s.endedAtIso);
    const again = write.filter((s) => !taken.includes(s));
    const ids = [...again, ...remove].map((s) => s.sessionId);
    const now = [...again, ...stored.filter((s) => !ids.includes(s.sessionId))].sort(newestFirst);
    // The other tab's stay its own: it may have changed them again since.
    if (!writeChanged(now, stored, again.filter((s) => mine.write.includes(s)), mine.remove)) aside(again, (s) => markOf(find(stored, s.sessionId)));
    aside(taken, () => null);
    if (taken.length > 0) saveUnsaved();
  }
  aside(mine.clash, () => SAVED_ELSEWHERE);
}

function readAll(): ArchivedSession[] {
  const stored = readStored() ?? [];
  const aside = stillAside(stored).map((e) => e.session);
  if (aside.length === 0) return stored;
  return [...aside, ...stored.filter((s) => !find(aside, s.sessionId))];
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
  if (stored && writeOne(session, stored, [session, ...without(stored, session.sessionId)])) {
    if (others.length !== readAside().length) setAside(others);
    const alsoSaved = saveUnsaved();
    return { ok: true, memoryOnly: false, ...(alsoSaved.length > 0 ? { alsoSaved } : {}) };
  }
  setAside([{ session, base: markOf(find(stored ?? [], session.sessionId)) }, ...others]);
  return { ok: false, memoryOnly: true };
}

/** Whether what is saved on this device can be read at all. */
export const archiveReadable = (): boolean => readStored() !== null;

/** Delete what cannot be read, asked for by the instructor, and save what
 *  waited. Returns what was saved. */
export function deleteUnreadableArchive(): string[] {
  if (unreadableArchive() === null) return [];
  removeUnreadable();
  return saveUnsaved();
}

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
  const changed = list.filter((s) => s !== find(stored, s.sessionId));
  const ok = writeChanged(list, stored, changed);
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
    const all = [session, ...without(stored, session.sessionId)].sort(newestFirst);
    if (writeOne(session, stored, all)) saved.push(session);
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
  if (!stored) {
    // One that was never saved is not in what cannot be read.
    if (readAside().find((e) => e.session.sessionId === sessionId)?.base !== null) return null;
    dropUnsaved(sessionId);
    return [];
  }
  const saved = find(stored, sessionId);
  if (saved && !writeChanged(without(stored, sessionId), stored, [], [saved])) return null;
  if (readAside().some((e) => e.session.sessionId === sessionId)) dropUnsaved(sessionId);
  return saveUnsaved();
}

/**
 * Amend an archived session (post-hoc action re-marking, learner names).
 * `amend` is given the session as it is now, which another tab may have
 * changed since it was shown, and returns what to change of it, or null for
 * nothing. Returns the session as it is then, or undefined if it is not on
 * this device.
 */
export function updateSession(
  sessionId: string,
  amend: (current: ArchivedSession) => Partial<ArchivedSession> | null,
): ArchivedSession | undefined {
  const stored = readStored();
  const waiting = stillAside(stored ?? []).find((e) => e.session.sessionId === sessionId);
  const saved = find(stored ?? [], sessionId);
  const current = waiting?.session ?? saved;
  if (!current) return undefined;
  const patch = amend(current);
  if (!patch) return current;
  const updated = { ...current, ...patch, sessionId };
  if (waiting) {
    setAside(readAside().map((e) => (e === waiting ? { ...e, session: updated } : e)));
    return updated;
  }
  const others = readAside().filter((e) => e.session.sessionId !== sessionId);
  if (!writeOne(updated, stored ?? [], (stored ?? []).map((s) => (s === saved ? updated : s)))) {
    // Persisting the amendment failed — keep it aside rather than lose it.
    setAside([{ session: updated, base: markOf(saved) }, ...others]);
  }
  return updated;
}

/** What a deletion would remove, in short: the saved copy of a session and
 *  the one that waits here. It differs once either has changed. */
export function versionOf(sessionId: string): string {
  const aside = readAside().find((e) => e.session.sessionId === sessionId);
  return JSON.stringify([markOf(find(readStored() ?? [], sessionId)), markOf(aside?.session)]);
}

/** Told when another tab has written the archive. Returns how to stop. */
export function onArchiveChange(changed: () => void): () => void {
  const listen = (event: StorageEvent) => {
    if (event.key === ARCHIVE_KEY || event.key === null) changed();
  };
  window.addEventListener('storage', listen);
  return () => window.removeEventListener('storage', listen);
}
