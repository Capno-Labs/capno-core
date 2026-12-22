'use client';

import type { ArchivedSession } from '../engine/types';
import { migrateLegacyKey } from '../legacyStorage';

/**
 * Session archive — completed sessions saved for debriefing.
 *
 * MVP persistence is localStorage on the faculty device: it works offline,
 * needs no account, and debriefs typically happen minutes after the scenario
 * on the same machine. The ArchivedSession shape maps 1:1 onto the
 * `sessions` table in db/schema.sql for institutions running Supabase.
 *
 * Quota handling: localStorage writes can fail (~5 MB ceiling, and archived
 * sessions embed the full snapshot + vitals history). A failed write retries
 * with progressively pruned data, and as a last resort the new session is
 * put aside, unsaved: in the tab's own storage, which has its own room, so
 * that a reload keeps it, and in the page's memory. The debrief that follows
 * says so (`unsaved`) and offers to save it again (`saveUnsaved`).
 */

const KEY = 'capno:sessions:v1';
const UNSAVED_KEY = 'capno:sessions-unsaved:v1';
const MAX_SESSIONS = 50;

/**
 * Progressively smaller candidate lists to retry a quota-failed write with.
 * Pure so it can be unit-tested in Node. Sessions must be newest-first.
 */
export function quotaFallbacks(sessions: ArchivedSession[]): ArchivedSession[][] {
  const stripHistory = (list: ArchivedSession[], keepNewest: number): ArchivedSession[] =>
    list.map((s, i) => {
      if (i < keepNewest || (s.history === undefined && s.replay === undefined)) return s;
      // The inputs of a session run by rules go with the history: both are
      // for looking closely at a recent session, and the record stands
      // without them.
      const { history: _history, replay: _replay, ...rest } = s;
      return rest;
    });
  const capped = sessions.slice(0, MAX_SESSIONS);
  return [
    capped,
    // History (10-second vitals samples) and, for a session run by rules,
    // its inputs are the bulk of a record — drop them from older sessions
    // first; recent debriefs keep them.
    stripHistory(capped, 10),
    stripHistory(capped.slice(0, 25), 1),
  ];
}

/** Sessions the device had no room for, newest first, once read from the tab. */
let aside: ArchivedSession[] | null = null;
/** The tab's storage has them too, so a reload keeps them. */
let asideInTab = false;

function readAside(): ArchivedSession[] {
  if (aside) return aside;
  if (typeof window === 'undefined') return [];
  try {
    const kept: unknown = JSON.parse(window.sessionStorage.getItem(UNSAVED_KEY) ?? '[]');
    aside = Array.isArray(kept) ? (kept as ArchivedSession[]) : [];
    asideInTab = aside.length > 0;
  } catch {
    aside = [];
  }
  return aside;
}

function setAside(sessions: ArchivedSession[]): void {
  aside = sessions;
  asideInTab = false;
  try {
    if (sessions.length === 0) window.sessionStorage.removeItem(UNSAVED_KEY);
    else {
      window.sessionStorage.setItem(UNSAVED_KEY, JSON.stringify(sessions));
      asideInTab = true;
    }
  } catch {
    // No room there either: they are in the page's memory. What the tab
    // still holds is older than they are, and must not come back.
    try {
      window.sessionStorage.removeItem(UNSAVED_KEY);
    } catch {
      // No such storage: nothing to take out.
    }
  }
}

function readStored(): ArchivedSession[] {
  if (typeof window === 'undefined') return [];
  migrateLegacyKey(KEY);
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as ArchivedSession[]) : [];
  } catch {
    return [];
  }
}

function readAll(): ArchivedSession[] {
  const unsavedNow = readAside();
  const stored = readStored();
  if (unsavedNow.length === 0) return stored;
  const asideIds = new Set(unsavedNow.map((s) => s.sessionId));
  return [...unsavedNow, ...stored.filter((s) => !asideIds.has(s.sessionId))];
}

/** Write the archive, pruned as far as it has to be, but never of a session
 *  in `keeping`. */
function writeAll(sessions: ArchivedSession[], keeping: ArchivedSession[] = []): boolean {
  for (const candidate of quotaFallbacks(sessions)) {
    if (!keeping.every((s) => candidate.some((c) => c.sessionId === s.sessionId))) continue;
    try {
      window.localStorage.setItem(KEY, JSON.stringify(candidate));
      return true;
    } catch {
      // Storage full or unavailable — retry with the next, smaller candidate.
    }
  }
  return false;
}

export interface ArchiveResult {
  ok: boolean;
  /** True when the session is not on the device: it dies with the tab. */
  memoryOnly: boolean;
}

export function archiveSession(session: ArchivedSession): ArchiveResult {
  const others = readAside().filter((s) => s.sessionId !== session.sessionId);
  const rest = readStored().filter((s) => s.sessionId !== session.sessionId);
  if (writeAll([session, ...rest])) {
    if (others.length !== readAside().length) setAside(others);
    return { ok: true, memoryOnly: false };
  }
  setAside([session, ...others]);
  return { ok: false, memoryOnly: true };
}

export function listSessions(): ArchivedSession[] {
  return readAll();
}

/** Replace the whole archive (import flow). Returns false when storage is full. */
export function replaceAllSessions(sessions: ArchivedSession[]): boolean {
  const ok = writeAll(sessions, readAside().filter((s) => sessions.some((other) => other.sessionId === s.sessionId)));
  if (ok) {
    const persisted = new Set(sessions.map((s) => s.sessionId));
    if (readAside().length > 0) setAside(readAside().filter((s) => !persisted.has(s.sessionId)));
  }
  return ok;
}

export function getSession(sessionId: string): ArchivedSession | undefined {
  return readAll().find((s) => s.sessionId === sessionId);
}

/** Where a session is that is not saved on this device: in the tab, which a
 *  reload keeps and closing it does not, or in this page only. Null: saved. */
export function unsaved(sessionId: string): 'tab' | 'page' | null {
  if (!readAside().some((s) => s.sessionId === sessionId)) return null;
  return asideInTab ? 'tab' : 'page';
}

/** Save what the device had no room for, each once, in its place by time.
 *  False when there is still no room: nothing has changed then. */
export function saveUnsaved(): boolean {
  const waiting = readAside();
  if (waiting.length === 0) return true;
  const all = [...readAll()].sort((a, b) => (a.endedAtIso < b.endedAtIso ? 1 : a.endedAtIso > b.endedAtIso ? -1 : 0));
  if (!writeAll(all, waiting)) return false;
  setAside([]);
  return true;
}

export function deleteSession(sessionId: string): void {
  if (unsaved(sessionId)) setAside(readAside().filter((s) => s.sessionId !== sessionId));
  writeAll(readStored().filter((s) => s.sessionId !== sessionId));
  // It may have made room for one that had none.
  saveUnsaved();
}

/**
 * Amend an archived session (post-hoc action re-marking, learner names).
 * Returns the updated record, or undefined if the session is not on this device.
 */
export function updateSession(
  sessionId: string,
  patch: Partial<ArchivedSession>,
): ArchivedSession | undefined {
  const waiting = readAside().find((s) => s.sessionId === sessionId);
  if (waiting) {
    const updated = { ...waiting, ...patch, sessionId };
    setAside(readAside().map((s) => (s === waiting ? updated : s)));
    return updated;
  }
  const sessions = readStored();
  const idx = sessions.findIndex((s) => s.sessionId === sessionId);
  if (idx === -1) return undefined;
  const updated = { ...sessions[idx], ...patch, sessionId };
  sessions[idx] = updated;
  if (!writeAll(sessions)) {
    // Persisting the amendment failed — keep it aside rather than lose it.
    setAside([updated, ...readAside()]);
  }
  return updated;
}
