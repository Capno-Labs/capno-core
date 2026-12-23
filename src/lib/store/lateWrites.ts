import type { ArchivedSession } from '../engine/types';
import { find, runIdOf } from './archiveStorage';
import { markOf } from './unsavedSessions';

/**
 * What this page has just written to the archive, in case another tab writes
 * over it.
 *
 * The archive is written whole, and what one tab writes reaches another a
 * few milliseconds later: no lock changes that. A tab that writes in that
 * time writes the list as it was, without the other's change, and both
 * writes succeed. The one written over is told of the other's (`storage`),
 * finds its own gone and writes it again (`putBack` in sessionArchive.ts).
 *
 * Gone, and not changed since by someone who had seen it: each write leaves
 * a note beside the archive of what it was made from, and that tells the two
 * apart.
 */

/** For how long a page answers for what it wrote, and notes are kept. */
const WATCHED_MS = 10_000;
const NOTE = 'capno:session-written:v1:';
/** Two tabs that write at once each leave their own. */
const tab = Math.random().toString(36).slice(2, 10);

/** By `markOf`; null for not being there. */
type Mark = string | null;

interface Written {
  /** As it was written, or as it was before it was deleted. */
  session: ArchivedSession;
  /** What the archive has of it since. */
  now: Mark;
  /** What it had before, over the last while. */
  before: Mark[];
  at: number;
}
/** Of one session, by the tab that wrote it. */
type Note = Pick<Written, 'now' | 'before' | 'at'>;

let written: Written[] = [];

const lately = () => (written = written.filter((w) => Date.now() - w.at < WATCHED_MS));

function readNote(key: string): Note | null {
  try {
    const note = JSON.parse(window.localStorage.getItem(key) ?? 'null') as Note | null;
    return note && Array.isArray(note.before) && typeof note.at === 'number' ? note : null;
  } catch {
    return null;
  }
}

function note(session: ArchivedSession, was: ArchivedSession | undefined, now: Mark): void {
  const run = runIdOf(session);
  const last = lately().find((w) => runIdOf(w.session) === run);
  // What another tab made of this page's own is what it was made from.
  const before = [...(last ? [...last.before, last.now] : []), markOf(was)];
  written = [...written.filter((w) => w !== last), { session, now, before, at: Date.now() }];
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith(NOTE) && !(Date.now() - (readNote(key)?.at ?? 0) < WATCHED_MS)) window.localStorage.removeItem(key);
    }
    window.localStorage.setItem(`${NOTE}${run}:${tab}`, JSON.stringify({ now, before, at: Date.now() } satisfies Note));
  } catch {
    // No room for it: only a tab that wrote the same session just now would ask.
  }
}

/** Before the archive is written: a tab that finds its own gone looks for
 *  the note of whoever wrote. */
export const noteWriting = (session: ArchivedSession, was: ArchivedSession | undefined) => note(session, was, markOf(session));
export const noteDeleting = (session: ArchivedSession) => note(session, session, null);

/** The archive was not written after all. */
export function noteRefused(session: ArchivedSession): void {
  written = written.filter((w) => runIdOf(w.session) !== runIdOf(session));
  try {
    window.localStorage.removeItem(`${NOTE}${runIdOf(session)}:${tab}`);
  } catch {
    // Not there then.
  }
}

/** The notes of other tabs on a session. */
function others(session: ArchivedSession): Note[] {
  const mine = `${NOTE}${runIdOf(session)}:`;
  try {
    return Object.keys(window.localStorage).flatMap((key) => (key.startsWith(mine) && key !== mine + tab ? (readNote(key) ?? []) : []));
  } catch {
    return [];
  }
}

/** What of it is not in the archive as another tab has just written it:
 *  - `write`, `remove`: written over by a tab that had not seen it.
 *  - `clash`: both changed the same session, neither having seen the other. */
export function writtenOver(stored: ArchivedSession[]): { write: ArchivedSession[]; remove: ArchivedSession[]; clash: ArchivedSession[] } {
  const over = { write: [] as ArchivedSession[], remove: [] as ArchivedSession[], clash: [] as ArchivedSession[] };
  for (const { session, now, before, at } of lately()) {
    const found = find(stored, session.sessionId);
    // The id is another run's by now: ours is not the one to look at.
    const there = found && runIdOf(found) === runIdOf(session) ? markOf(found) : null;
    if (there === now) continue;
    const theirs = others(session);
    // Made from ours, so later than ours: the same may have been there before,
    // and not being there is how every session begins.
    if (theirs.some((n) => n.before.includes(now) && n.at > at)) continue;
    // What ours was made from is the older, whoever wrote it.
    if (before.includes(there)) (now === null ? over.remove : over.write).push(session);
    else if (theirs.some((n) => n.before.some((mark) => before.includes(mark)))) {
      // Changed there and deleted here, or the other way: the change stays.
      if (there === null) over.write.push(session);
      else if (now !== null) over.clash.push(session);
    }
  }
  return over;
}
