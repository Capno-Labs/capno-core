import type {
  ActionRecord,
  Assessment,
  AssessmentRecord,
  AssessmentRow,
  Rating,
} from '../engine/types';

/**
 * A session's ratings as pure operations: used live on the run screen and
 * afterwards at the debrief. Nothing here touches the simulation; a rating
 * is faculty's judgment, written beside the session's record.
 */

export const emptyRecord = (): AssessmentRecord => ({ subjects: [], ratings: [] });

const same = (r: Rating, rowId: string, subject: string | undefined) => r.rowId === rowId && r.subject === subject;

export function ratingFor(record: AssessmentRecord, rowId: string, subject?: string): Rating | undefined {
  return record.ratings.find((r) => same(r, rowId, subject));
}

/** What a rating holds besides who and what it is for. */
export type RatingChange = Partial<Omit<Rating, 'rowId' | 'subject'>>;

/**
 * Change one row's rating for one subject. A key given as undefined is
 * removed; choosing a level clears "not applicable" and the other way
 * round; a rating left with nothing in it is dropped.
 */
export function rate(record: AssessmentRecord, rowId: string, subject: string | undefined, change: RatingChange): AssessmentRecord {
  const before = ratingFor(record, rowId, subject) ?? (subject === undefined ? { rowId } : { rowId, subject });
  const next: Rating = { ...before, ...change };
  if (change.levelId !== undefined) delete next.notApplicable;
  if (change.notApplicable) delete next.levelId;
  for (const key of ['levelId', 'notApplicable', 'atSec', 'sinceEventSec', 'note'] as const) {
    if (next[key] === undefined || next[key] === false || next[key] === '') delete next[key];
  }
  const rest = record.ratings.filter((r) => !same(r, rowId, subject));
  const hasContent = next.levelId !== undefined || next.notApplicable || next.sinceEventSec !== undefined || next.note !== undefined;
  return { ...record, ratings: hasContent ? [...rest, next] : rest };
}

/** Set who is rated. Ratings of a learner no longer listed are kept out of
 *  sight, not deleted: adding the name back brings them back. */
export function setSubjects(record: AssessmentRecord, subjects: string[]): AssessmentRecord {
  const seen = new Set<string>();
  const cleaned = subjects.map((s) => s.trim()).filter((s) => s !== '' && !seen.has(s) && seen.add(s));
  return { ...record, subjects: cleaned };
}

/**
 * The level a timed row is proposed at, given the seconds from its event:
 * of the levels with a limit that holds, the one with the tightest limit.
 * Undefined when the row sets no limits, or none holds.
 */
export function proposeLevel(row: AssessmentRow, sinceEventSec: number): string | undefined {
  const limits = Object.entries(row.timing?.within ?? {})
    .filter(([, sec]) => sinceEventSec <= sec)
    .sort((a, b) => a[1] - b[1]);
  return limits[0]?.[0];
}

/** How many of a row's evidence actions were observed (done or delayed). */
export function evidence(row: AssessmentRow, actions: readonly ActionRecord[]): { observed: number; total: number } | undefined {
  const ids = row.actionIds ?? [];
  if (ids.length === 0) return undefined;
  const observed = ids.filter((id) => {
    const status = actions.find((a) => a.actionId === id)?.status;
    return status === 'done' || status === 'delayed';
  }).length;
  return { observed, total: ids.length };
}

/** Rows rated (a level or "not applicable"), of all rows, for one subject. */
export function progress(assessment: Assessment, record: AssessmentRecord, subject?: string): { rated: number; total: number } {
  const rated = assessment.rows.filter((row) => {
    const r = ratingFor(record, row.id, subject);
    return r?.levelId !== undefined || r?.notApplicable === true;
  }).length;
  return { rated, total: assessment.rows.length };
}

/** Who a scale's rows are rated for: each listed learner, or the team (one
 *  entry, `undefined`). */
export function subjectsToRate(assessment: Assessment, record: AssessmentRecord): (string | undefined)[] {
  return assessment.subject === 'learner' ? record.subjects : [undefined];
}

/** "0:34" for a count of seconds. */
export function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Of ratings kept earlier, what still stands now: the rest was changed or
 * taken back since. For where the ratings as they are cannot be kept. One
 * that is missing is seen to be missing; an old one would pass for the
 * rater's last word.
 */
export function stillStands(earlier: AssessmentRecord, now: AssessmentRecord): AssessmentRecord {
  const said = (r: Rating) => JSON.stringify(Object.entries(r).sort(([a], [b]) => (a < b ? -1 : 1)));
  const today = new Set(now.ratings.map(said));
  return {
    subjects: earlier.subjects.filter((s) => now.subjects.includes(s)),
    ratings: earlier.ratings.filter((r) => today.has(said(r))),
    ...(earlier.ratedBy !== undefined && earlier.ratedBy === now.ratedBy ? { ratedBy: earlier.ratedBy } : {}),
  };
}
