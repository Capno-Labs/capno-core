import type { ArchivedSession } from '../engine/types';
import { hasSeen, isMine, lastWrite, sawMine, seenOf, writersOf, type Change, type Mark } from './archiveStamp';
import { find, runIdOf, writeAll } from './archiveStorage';
import { markOf } from './unsavedSessions';

/**
 * What this page has written to the archive, in case a tab that had not seen
 * it writes over it.
 *
 * The archive is written whole, and what one tab writes reaches another a
 * little later: no lock changes that. A tab that writes before then writes
 * the list as it was, without the other's change, and both writes succeed.
 * The one written over is told of the other's (`storage`), finds its own
 * gone, and writes it again (`putBack` in sessionArchive.ts), unless whoever
 * wrote had seen it (`archiveStamp.ts`): then it was meant.
 */

/** A text that no stamp is left of, as by an older version of this app, is
 *  taken for one that had not seen this page's change for this long. */
const UNKNOWN_MS = 10_000;
/** Of what a session was before, this many are told to the other tabs. */
const STEPS = 8;

interface Written {
  /** As it was written, or as it was before it was deleted. */
  session: ArchivedSession;
  /** What the archive has of it since. */
  now: Mark;
  /** What it had before. */
  before: Mark[];
  /** The write it was in. */
  n: number;
  at: number;
}

/** The last change this page made to each. */
let written: Written[] = [];

/** Write the archive, in which these are new, changed or (`gone`) deleted. */
export function writeChanged(list: ArchivedSession[], stored: ArchivedSession[], changed: ArchivedSession[], gone: ArchivedSession[] = []): boolean {
  const changes = [...changed.map((session) => ({ session, now: markOf(session) })), ...gone.map((session) => ({ session, now: null }))].map((c) => {
    const run = runIdOf(c.session);
    const mine = written.find((w) => runIdOf(w.session) === run);
    // What another tab made of this page's own is what it was made from.
    const before = [...(mine ? [...mine.before, mine.now] : []), markOf(sameRun(stored, c.session))];
    return { ...c, run, before: before.slice(-STEPS) };
  });
  if (!writeAll(list, changes.map(({ run, now, before }): Change => ({ run, now, before })))) return false;
  const runs = new Set(changes.map((c) => c.run));
  const at = { n: lastWrite(), at: Date.now() };
  written = [...written.filter((w) => !runs.has(runIdOf(w.session))), ...changes.map(({ session, now, before }) => ({ session, now, before, ...at }))];
  return true;
}

/** The id can be another run's by now: that is not the one to look at. */
function sameRun(list: ArchivedSession[], session: ArchivedSession): ArchivedSession | undefined {
  const found = find(list, session.sessionId);
  return found && runIdOf(found) === runIdOf(session) ? found : undefined;
}

export interface Over {
  write: ArchivedSession[];
  remove: ArchivedSession[];
  clash: ArchivedSession[];
}

/** What of this page's is not in the archive, which is `text`:
 *  - `write`, `remove`: written over by a tab that had not seen it.
 *  - `clash`: both changed the same session, neither having seen the other. */
export function writtenOver(text: string, stored: ArchivedSession[]): Over {
  const over: Over = { write: [], remove: [], clash: [] };
  written = written.filter((w) => {
    const { session, now, before } = w;
    const there = markOf(sameRun(stored, session));
    if (there === now) return true;
    const saw = sawMine(text, w.n);
    // It was meant, or nobody can say: what is there stands.
    if (saw || (saw === null && Date.now() - w.at >= UNKNOWN_MS)) return false;
    // What ours was made from is the older, whoever wrote it.
    if (before.includes(there)) (now === null ? over.remove : over.write).push(session);
    else if (saw === null) return false;
    // Changed there and deleted here, or the other way: the change stays.
    else if (there === null) over.write.push(session);
    else if (now !== null) over.clash.push(session);
    return true;
  });
  return over;
}

/**
 * Another tab's write, `theirs`, that came to be known here only after this
 * page had written over it: what it changed, to be written again. The other
 * tab does the same if it is still there; it may have been closed. Both
 * having changed the same session is left to it, as `clash`.
 */
export function wroteOver(theirs: string, list: ArchivedSession[], text: string, stored: ArchivedSession[]): Over {
  const over: Over = { write: [], remove: [], clash: [] };
  if (theirs === text || !isMine(text)) return over;
  for (const writer of writersOf(theirs)) {
    if (writer.write.n <= seenOf(writer.by)) continue;
    let settled = true;
    for (const { run, now, before } of writer.write.did) {
      const copy = list.find((s) => runIdOf(s) === run);
      const here = stored.find((s) => runIdOf(s) === run);
      if (markOf(copy) !== now || markOf(here) === now) continue;
      if (now === null) {
        if (here && before.includes(markOf(here))) over.remove.push(here);
      } else if (copy && (!here || before.includes(markOf(here)))) over.write.push(copy);
      else settled = false;
    }
    if (settled) hasSeen(writer);
  }
  return over;
}
