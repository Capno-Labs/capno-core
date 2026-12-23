import type { LogEntry, LogSource } from '../engine/types';

/**
 * What the learners did, for the instructor's screen: every line of the
 * session's log that says who it came from, newest first. It is read from
 * the log and kept nowhere else, so its words, its times and its count are
 * the record's, and a reload or a replay that brings the log back brings
 * it back with it. No React and no store in here.
 *
 * The instructor's only: a display and a station are never sent the log.
 */
export interface FeedLine {
  /** The line's place in the log: what tells two that read alike apart. */
  n: number;
  /** The log's own time for it, seconds. */
  atSec: number;
  text: string;
  /** Who it came from, as the instructor reads it. */
  from: string;
}

/** The most lines the feed shows. The record has them all. */
export const FEED_LINES = 100;

/** Entered in the Learners tab, for the learners. */
const BY_INSTRUCTOR = 'Entered by instructor';

/** An instructor's entry for the learners is the one thing in this app
 *  that is entered by voice: a station's is a touch. */
const byInstructor = (from: LogSource) => from.via === 'voice';

/**
 * What to call where each entry came from. Stations are numbered in the
 * order they first entered something. Read from the whole log, so that a
 * station has the same number on the run screen and in the debrief.
 */
export function sourceNames(log: readonly LogEntry[]): (entry: LogEntry) => string | undefined {
  const stations = new Map<string, number>();
  for (const { from } of log) {
    if (!from || byInstructor(from) || from.by === undefined) continue;
    if (!stations.has(from.by)) stations.set(from.by, stations.size + 1);
  }
  return ({ from }) => {
    if (!from) return undefined;
    if (byInstructor(from)) return BY_INSTRUCTOR;
    return from.by === undefined ? 'Station' : `Station ${stations.get(from.by)}`;
  };
}

/** What to call one sender, given the whole log: the number it has there, or
 *  the next one for a station that has entered nothing yet. `coming`: who
 *  else has a number before it, in order, and is not in the log yet. */
export function sourceName(log: readonly LogEntry[], from: LogSource, coming: readonly LogSource[] = []): string {
  const as = ({ via, by }: LogSource): LogEntry => ({ t: 0, kind: 'action', label: '', from: { via, ...(by === undefined ? {} : { by }) } });
  const entry = as(from);
  return sourceNames([...log, ...coming.map(as), entry])(entry) ?? 'Station';
}

/** The feed of a session, from its whole log. */
export function learnersFeed(log: readonly LogEntry[], most = FEED_LINES): FeedLine[] {
  const nameOf = sourceNames(log);
  const lines: FeedLine[] = [];
  for (let n = log.length - 1; n >= 0 && lines.length < most; n--) {
    const from = nameOf(log[n]);
    if (from !== undefined) lines.push({ n, atSec: log[n].t, text: log[n].label, from });
  }
  return lines;
}
