import type { Draft } from './author';
import { assembleCase } from './compile';
import { criterionSchema, type CaseFile, type Criterion } from './schema';

/**
 * When a case moves from one of the scenario's phases to another, and when
 * it ends by itself, as an authoring form holds them: what one case writes
 * of each, and the edits a form makes. Every edit is a function from one
 * draft to the next and changes nothing else in it.
 *
 * Nothing here writes a phase, a criterion or a word for an ending: each
 * is picked or typed by the author. An entry written in a way these
 * functions do not read is said to be so and left exactly as it is, until
 * it is taken away.
 *
 * Both are lists that run on: what a case's library items bring comes
 * first, then the case's own. A form shows the library's and edits only
 * the case's own, so a place here is a place in the draft's own list.
 */

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
/** A part of a draft that is a list, or is not written at all. */
const listOrNone = (value: unknown): value is unknown[] | undefined => value === undefined || Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** The most moves one case file writes (the format's limit). */
export const MOST_MOVES = 64;
/** The most endings one case file writes (the format's limit). */
export const MOST_ENDS = 16;
/** The longest the word for an ending can be (the format's). */
export const MOST_OUTCOME = 64;
/** The word an instructor is shown as "its time has run" when the ending is offered. */
export const TIME_OUTCOME = 'time';

/** One move, as the format writes it. */
export interface Move {
  from: string;
  to: string;
  when: Criterion;
  note?: string;
}

/** One ending, as the format writes it. */
export interface End {
  outcome: string;
  when: Criterion;
}

const isId = (value: unknown): value is string => typeof value === 'string' && value.length >= 1 && value.length <= MOST_OUTCOME;

const MOVE_WORDS = new Set(['from', 'to', 'when', 'note']);
const END_WORDS = new Set(['outcome', 'when']);

function readMove(entry: unknown): Move | null {
  if (!isRecord(entry) || Object.keys(entry).some((key) => !MOVE_WORDS.has(key))) return null;
  const { from, to, when, note } = entry;
  if (!isId(from) || !isId(to) || !criterionSchema.safeParse(when).success) return null;
  if (note !== undefined && typeof note !== 'string') return null;
  return { from, to, when: when as Criterion, ...(note === undefined || note === '' ? {} : { note }) };
}

function readEnd(entry: unknown): End | null {
  if (!isRecord(entry) || Object.keys(entry).some((key) => !END_WORDS.has(key))) return null;
  const { outcome, when } = entry;
  // An empty word is read: a field emptied to be typed again is still the author's ending.
  if (typeof outcome !== 'string' || outcome.length > MOST_OUTCOME || !criterionSchema.safeParse(when).success) return null;
  return { outcome, when: when as Criterion };
}

/** A case's own list, as a form reads it. */
export interface Listed<T> {
  /** False where the case writes something that is not a list: a form shows that and edits none of it. */
  readable: boolean;
  /**
   * One for each entry of the list, in the order written, so that a place
   * here is the same place in the case file. Null is an entry that is not
   * written as the format writes one: it stays as written until taken away.
   */
  entries: (T | null)[];
}

/** The moves a case writes itself. */
export function moves(draft: Draft): Listed<Move> {
  return { readable: listOrNone(draft.phases), entries: list(draft.phases).map(readMove) };
}

/** The endings a case writes itself. */
export function endings(draft: Draft): Listed<End> {
  return { readable: listOrNone(draft.ends), entries: list(draft.ends).map(readEnd) };
}

/** What a case's library items bring of moves and endings, without anything the case writes itself. */
export interface BroughtMoves {
  phases: CaseFile['phases'];
  ends: CaseFile['ends'];
}

/**
 * What the library items a draft names bring, or undefined when they cannot
 * be put together (an item the library does not have, a draft with no id).
 * `whole` is the draft with the names a case takes from its scenario.
 */
export function broughtMoves(whole: Draft, library: Record<string, unknown>): BroughtMoves | undefined {
  const { id, version, scenario, patient, use } = whole;
  const only = assembleCase({ id, version, scenario, patient, ...(use === undefined ? {} : { use }) }, library);
  return only.ok ? { phases: only.file.phases, ends: only.file.ends } : undefined;
}

/** The draft with one of its lists written, or without it when nothing is left in it. */
function withList(draft: Draft, key: 'phases' | 'ends', entries: unknown[]): Draft {
  if (entries.length > 0) return { ...draft, [key]: entries };
  const { [key]: _none, ...rest } = draft;
  return rest;
}

const place = (entries: unknown[], index: number) => Number.isInteger(index) && index >= 0 && index < entries.length;

/**
 * Write a move after the case's last. The draft is handed back as it was
 * where its moves are not a list, where it has as many as a case holds, or
 * where the move does not name two different phases.
 */
export function withMove(draft: Draft, move: { from: string; to: string; when: Criterion }): Draft {
  if (!listOrNone(draft.phases)) return draft;
  const entries = list(draft.phases);
  if (entries.length >= MOST_MOVES || !isId(move.from) || !isId(move.to) || move.from === move.to) return draft;
  return withList(draft, 'phases', [...entries, { from: move.from, to: move.to, when: move.when }]);
}

/**
 * Change one part of the move at `index`: where it is from, where it goes,
 * or when. Its note, and whatever else is written with it, stays. The
 * draft is handed back as it was where `index` is not one of the case's
 * moves, where the entry there is not a move as the format writes one
 * (that one is the author's to mend in the case file, or to take away), or
 * where a change to its phases would leave it going from a phase to the
 * same phase. A move written that way in the case file can still have its
 * "when" changed.
 */
export function withMoveChanged(draft: Draft, index: number, change: Partial<{ from: string; to: string; when: Criterion }>): Draft {
  const entries = list(draft.phases);
  if (!place(entries, index)) return draft;
  const there = readMove(entries[index]);
  if (there === null) return draft;
  const next: Record<string, unknown> = { ...(entries[index] as Record<string, unknown>) };
  if (change.from !== undefined) next.from = change.from;
  if (change.to !== undefined) next.to = change.to;
  if (change.when !== undefined) next.when = change.when;
  if (!isId(next.from) || !isId(next.to)) return draft;
  if ((change.from !== undefined || change.to !== undefined) && next.from === next.to) return draft;
  return withList(draft, 'phases', entries.map((entry, at) => (at === index ? next : entry)));
}

/** Take one entry of the case's moves away, a move or not. With none left the case writes no moves. */
export function withoutMove(draft: Draft, index: number): Draft {
  const entries = list(draft.phases);
  if (!place(entries, index)) return draft;
  return withList(draft, 'phases', entries.filter((_, at) => at !== index));
}

/** What the word for an ending still needs, in the words a form shows. Undefined when it can be written. */
export function outcomeMissing(typed: string): string | undefined {
  const word = typed.trim();
  if (word === '') return 'a word for this ending';
  if (word.length > MOST_OUTCOME) return `a word of at most ${MOST_OUTCOME} characters`;
  return undefined;
}

/**
 * Write an ending after the case's last. The draft is handed back as it
 * was where its endings are not a list, where it has as many as a case
 * holds, or where the word for it cannot be written (`outcomeMissing`).
 */
export function withEnd(draft: Draft, end: End): Draft {
  if (!listOrNone(draft.ends)) return draft;
  const entries = list(draft.ends);
  if (entries.length >= MOST_ENDS || outcomeMissing(end.outcome) !== undefined) return draft;
  return withList(draft, 'ends', [...entries, { outcome: end.outcome.trim(), when: end.when }]);
}

/**
 * Change the word or the "when" of the ending at `index`. The word is kept
 * as typed but for spaces before it, so that a field can be emptied and
 * typed again: the case does not run while it is empty, and the check says
 * so. The draft is handed back as it was where `index` is not one of the
 * case's endings, or the entry there is not an ending as the format writes
 * one (that one is the author's to mend in the case file, or to take away).
 */
export function withEndChanged(draft: Draft, index: number, change: Partial<End>): Draft {
  const entries = list(draft.ends);
  if (!place(entries, index) || readEnd(entries[index]) === null) return draft;
  if (change.outcome !== undefined && change.outcome.length > MOST_OUTCOME) return draft;
  const next: Record<string, unknown> = { ...(entries[index] as Record<string, unknown>) };
  if (change.outcome !== undefined) next.outcome = change.outcome.trimStart();
  if (change.when !== undefined) next.when = change.when;
  return withList(draft, 'ends', entries.map((entry, at) => (at === index ? next : entry)));
}

/** Take one entry of the case's endings away, an ending or not. With none left the case writes no endings. */
export function withoutEnd(draft: Draft, index: number): Draft {
  const entries = list(draft.ends);
  if (!place(entries, index)) return draft;
  return withList(draft, 'ends', entries.filter((_, at) => at !== index));
}
