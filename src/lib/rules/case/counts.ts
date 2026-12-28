import type { Scenario } from '../../engine';
import { describe, type Choice, type Draft } from './author';
import { criterionSchema, type CaseFile, type Criterion } from './schema';

/**
 * What counts as one of the scenario's expected actions, as an authoring
 * form holds it: the four things a case can say of an action (done when,
 * looked for from, no longer possible once, wrong if) as rows joined by
 * "and" or "or", and the prompts the case gives while it waits. Every
 * edit is a function from one draft to the next and changes nothing else
 * in it.
 *
 * Nothing here writes a criterion, an amount, a time or a line: each is
 * the author's. A criterion that rows cannot show (one inside another, a
 * "not") is not taken apart: it is said to be written in the case file,
 * and stays exactly as written until the author changes it there.
 */

const record = <T>(value: unknown): Record<string, T> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, T>) : {};
const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);
const own = (of: object, key: string) => Object.prototype.hasOwnProperty.call(of, key);

/** The four things a case says of an action, in the order a form shows them. */
export const ACTION_PARTS = ['done', 'opens', 'deadline', 'incorrect'] as const;
export type ActionPart = (typeof ACTION_PARTS)[number];

/** How a form names each part. */
export const PART_LABELS: Record<ActionPart, string> = {
  done: 'Done when',
  opens: 'Looked for from when',
  deadline: 'No longer possible once',
  incorrect: 'Wrong if',
};

/** The most rows one part holds (the format's limit on "all of" and "any of"). */
export const MOST_ROWS = 32;
/** The most prompts one action holds (the format's limit). */
export const MOST_HINTS = 12;
/** The longest a prompt's line can be (the format's). */
export const MOST_SAY = 400;

export type Join = 'all' | 'any';

/** A criterion as rows: every row holds, or any one does. */
export interface Rows {
  join: Join;
  rows: Criterion[];
}

const combines = (c: Criterion): boolean => typeof c !== 'string' && ('all' in c || 'any' in c || 'not' in c);

/**
 * A criterion as the rows a form shows, or null where rows cannot show it:
 * a combination inside a combination, or a "not". One thing by itself is
 * one row, and so is a combination of one. The join of a single row means
 * nothing: a second row comes with its own (`rowsWith`).
 */
export function rowsOf(criterion: Criterion): Rows | null {
  if (typeof criterion === 'string') return { join: 'all', rows: [criterion] };
  if ('not' in criterion) return null;
  const join: Join | undefined = 'all' in criterion ? 'all' : 'any' in criterion ? 'any' : undefined;
  if (join === undefined) return { join: 'all', rows: [criterion] };
  const rows = (criterion as Record<Join, Criterion[]>)[join];
  if (!Array.isArray(rows) || rows.length === 0 || rows.some(combines)) return null;
  return { join, rows: [...rows] };
}

/**
 * The criterion rows come to: none for no rows, the row itself for one,
 * and "all of" or "any of" otherwise. Null where the rows cannot be
 * written: more than a part holds, or a row that is itself a combination.
 */
export function criterionFrom({ join, rows }: Rows): Criterion | undefined | null {
  if (rows.length > MOST_ROWS || rows.some(combines)) return null;
  if (rows.length === 0) return undefined;
  if (rows.length === 1) return rows[0];
  return join === 'any' ? { any: [...rows] } : { all: [...rows] };
}

/** One prompt, as the format writes it. */
export interface Hint {
  tier: 1 | 2 | 3;
  afterSec: number;
  say: string;
  when?: Criterion;
}

/** What a case says of one action, as a form reads it. */
export interface ActionRule {
  /**
   * Whose word it is: the case's own, a library item's the case uses, or
   * nobody's (the action is the instructor's to mark).
   */
  from: 'case' | 'library' | 'none';
  /** Each part that is written, as written. */
  parts: Partial<Record<ActionPart, Criterion>>;
  /**
   * Its prompts in the order written, one for each entry of the list, so
   * that a place here is the same place in the case file. Null is an entry
   * that is not a prompt as the format writes one (not an object, a part
   * missing or of the wrong kind, a situation that is no criterion, a word
   * the format does not have): a form shows it as written in the case
   * file, and it stays exactly as written until it is taken away.
   */
  hints: (Hint | null)[];
  /** The note written with it, where there is one. A form shows it and does not edit it. */
  note?: string;
  /**
   * False where what the case itself writes for the action is not
   * something this can read (not an object, a part that is no criterion):
   * a form shows it as written in the case file and edits none of it.
   */
  readable: boolean;
}

const HINT_WORDS = new Set(['tier', 'afterSec', 'say', 'when']);

/** One entry of an action's prompts, if it is a prompt as the format writes one. */
function readHint(entry: unknown): Hint | null {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const { tier, afterSec, say, when } = entry as Record<string, unknown>;
  if (Object.keys(entry).some((key) => !HINT_WORDS.has(key))) return null;
  if (tier !== 1 && tier !== 2 && tier !== 3) return null;
  if (typeof afterSec !== 'number' || !Number.isFinite(afterSec) || afterSec < 0) return null;
  if (typeof say !== 'string' || say.length < 1 || say.length > MOST_SAY) return null;
  if (when !== undefined && !criterionSchema.safeParse(when).success) return null;
  return { tier, afterSec, say, ...(when === undefined ? {} : { when: when as Criterion }) };
}

function readParts(entry: Record<string, unknown>): { parts: Partial<Record<ActionPart, Criterion>>; hints: (Hint | null)[]; note?: string; readable: boolean } {
  const parts: Partial<Record<ActionPart, Criterion>> = {};
  let readable = true;
  for (const part of ACTION_PARTS) {
    if (!own(entry, part) || entry[part] === undefined) continue;
    const parsed = criterionSchema.safeParse(entry[part]);
    if (parsed.success) parts[part] = entry[part] as Criterion;
    else readable = false;
  }
  if (own(entry, 'hints') && entry.hints !== undefined && !Array.isArray(entry.hints)) readable = false;
  const note = typeof entry.note === 'string' && entry.note !== '' ? { note: entry.note } : {};
  return { parts, hints: list<unknown>(entry.hints).map(readHint), ...note, readable };
}

/**
 * Whether more is said of an action than when it is done: from when, until
 * when, what makes it wrong, a prompt, a note, or something that cannot be
 * read. A form that shows only "done when" says so beside it, because the
 * rest still decides how the action is marked.
 */
export function saysMore(rule: ActionRule): boolean {
  return !rule.readable || rule.hints.length > 0 || rule.note !== undefined || ACTION_PARTS.some((part) => part !== 'done' && rule.parts[part] !== undefined);
}

/**
 * Rows with one more. A second row has to come with how the two are
 * joined ("and" or "or"): nothing is assumed, because the two mean
 * different things for a mark, so with one row and no join this is null.
 * From the third row on, the join is the one already written.
 */
export function rowsWith(shown: Rows, row: Criterion, join?: Join): Rows | null {
  if (shown.rows.length === 1) return join === undefined ? null : { join, rows: [...shown.rows, row] };
  return { join: shown.join, rows: [...shown.rows, row] };
}

/**
 * What stands for one action. `draft` is what the author writes and `file`
 * the case whole (with what its library items bring); with no file, only
 * the case's own word is read.
 */
export function actionRule(draft: Draft, file: CaseFile | undefined, actionId: string): ActionRule {
  const written = record<unknown>(draft.actions);
  if (own(written, actionId)) {
    const entry = written[actionId];
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return { from: 'case', parts: {}, hints: [], readable: false };
    return { from: 'case', ...readParts(entry as Record<string, unknown>) };
  }
  if (file && own(file.actions, actionId)) return { from: 'library', ...readParts(file.actions[actionId] as unknown as Record<string, unknown>) };
  return { from: 'none', parts: {}, hints: [], readable: true };
}

/**
 * The entry an edit starts from: the case's own where it has one, and
 * otherwise a copy of what a library item says. A case's entry for an
 * action replaces an item's whole, so the first edit the case makes to an
 * item's action has to bring the rest of it along, or it would be lost.
 * Undefined where the case's own entry is not an object, or its actions
 * are not a record of them: that is the author's to mend in the case file.
 */
function entryFor(draft: Draft, file: CaseFile | undefined, actionId: string): Record<string, unknown> | undefined {
  // Actions written as something other than a record of them are the author's to mend: writing
  // one here would put a record in their place and lose what was there.
  if (draft.actions !== undefined && (draft.actions === null || typeof draft.actions !== 'object' || Array.isArray(draft.actions))) return undefined;
  const written = record<unknown>(draft.actions);
  if (own(written, actionId)) {
    const entry = written[actionId];
    return entry !== null && typeof entry === 'object' && !Array.isArray(entry) ? { ...(entry as Record<string, unknown>) } : undefined;
  }
  if (file && own(file.actions, actionId)) return { ...(file.actions[actionId] as unknown as Record<string, unknown>) };
  return {};
}

/**
 * Write one part of what a case says of an action, or take it away (no
 * criterion). Everything else the action has stays as written: its other
 * parts, its prompts, its note, and anything this does not know.
 *
 * An action has to say when it is done, so two edits are refused, and the
 * draft handed back as it was: a part other than "done when" for an
 * action that has none, and taking "done when" away while anything else
 * is written for the action. `withoutActionRule` takes the whole of it
 * away.
 */
export function withActionRule(draft: Draft, file: CaseFile | undefined, actionId: string, part: ActionPart, criterion: Criterion | undefined): Draft {
  const entry = entryFor(draft, file, actionId);
  if (entry === undefined) return draft;
  if (criterion === undefined) {
    if (!own(entry, part)) return draft;
    delete entry[part];
    if (part === 'done') {
      if (Object.keys(entry).length > 0) return draft;
      return withoutActionRule(draft, actionId);
    }
  } else {
    if (part !== 'done' && !own(entry, 'done')) return draft;
    entry[part] = criterion;
  }
  return { ...draft, actions: { ...record<unknown>(draft.actions), [actionId]: entry } };
}

/**
 * Take the case's own word for an action away, whole: a library item's
 * stands again, or the action is the instructor's to mark. With none left
 * the case writes no actions at all.
 */
export function withoutActionRule(draft: Draft, actionId: string): Draft {
  const actions = { ...record<unknown>(draft.actions) };
  if (!own(actions, actionId)) return draft;
  delete actions[actionId];
  if (Object.keys(actions).length > 0) return { ...draft, actions };
  const { actions: _none, ...rest } = draft;
  return rest;
}

/** What an author fills in for a prompt. The time is as typed. */
export interface HintFields {
  /** '' until one is picked. */
  tier: '' | '1' | '2' | '3';
  afterSec: string;
  say: string;
}

/** A blank prompt: nothing picked and nothing written. */
export const BLANK_HINT: HintFields = { tier: '', afterSec: '', say: '' };

const seconds = (typed: string): number | undefined => {
  const trimmed = typed.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return undefined;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : undefined;
};

/** What a prompt still needs, in the words a form shows. Empty when it can be written. */
export function hintMissing(fields: HintFields): string[] {
  const missing: string[] = [];
  if (fields.tier === '') missing.push('how strong a prompt it is');
  if (seconds(fields.afterSec) === undefined) missing.push('how many seconds the case waits first');
  if (fields.say.trim() === '') missing.push('what it says');
  else if (fields.say.trim().length > MOST_SAY) missing.push(`a line of at most ${MOST_SAY} characters`);
  return missing;
}

/**
 * A prompt as the format writes one, or null while something is missing.
 * `when` is the situation an existing prompt is for: a form does not edit
 * it, and an edit to the rest of the prompt keeps it.
 */
export function hintFrom(fields: HintFields, when?: Criterion): Hint | null {
  if (hintMissing(fields).length > 0) return null;
  return { tier: Number(fields.tier) as Hint['tier'], afterSec: seconds(fields.afterSec)!, say: fields.say.trim(), ...(when === undefined ? {} : { when }) };
}

/** A prompt as a form's fields. Whatever it is handed, it reads without throwing. */
export function hintFields(given: Hint): HintFields {
  const hint = record<unknown>(given);
  const tier = hint.tier === 1 || hint.tier === 2 || hint.tier === 3 ? (String(hint.tier) as HintFields['tier']) : '';
  return { tier, afterSec: typeof hint.afterSec === 'number' ? String(hint.afterSec) : '', say: typeof hint.say === 'string' ? hint.say : '' };
}

/**
 * Write a prompt for an action: at `index` in place of the one there, or
 * after the last with no index. The others stay in the order written. The
 * draft is handed back as it was where the action does not say when it is
 * done, where it has as many prompts as an action holds, or where `index`
 * is not one of its prompts, or is an entry that is not a prompt as the
 * format writes one: that entry is the author's to mend in the case file,
 * or to take away (`withoutHint`).
 *
 * `was` is the prompt a form took up to change. A place can come to hold
 * another prompt while a form has one open (the list rewritten in the case
 * file, the case's word taken back): where the prompt at `index` is no
 * longer `was`, nothing is written, so a change is never made to a prompt
 * the author did not pick.
 */
export function withHint(draft: Draft, file: CaseFile | undefined, actionId: string, hint: Hint, index?: number, was?: Hint): Draft {
  const entry = entryFor(draft, file, actionId);
  if (entry === undefined || !own(entry, 'done')) return draft;
  if (own(entry, 'hints') && entry.hints !== undefined && !Array.isArray(entry.hints)) return draft;
  const hints = [...list<unknown>(entry.hints)];
  if (index === undefined) {
    if (hints.length >= MOST_HINTS) return draft;
    hints.push(hint);
  } else {
    if (!Number.isInteger(index) || index < 0 || index >= hints.length) return draft;
    const there = readHint(hints[index]);
    if (there === null || (was !== undefined && !sameHint(there, was))) return draft;
    hints[index] = hint;
  }
  return { ...draft, actions: { ...record<unknown>(draft.actions), [actionId]: { ...entry, hints } } };
}

/** Whether two prompts are the same prompt: every part of them, the situation included. */
export function sameHint(a: Hint, b: Hint): boolean {
  return a.tier === b.tier && a.afterSec === b.afterSec && a.say === b.say && JSON.stringify(a.when) === JSON.stringify(b.when);
}

/**
 * Whether the place a form took a prompt up from still holds that prompt.
 * The place is never looked for elsewhere: where the list was changed
 * under the edit by anything but the form's own removal (the case file
 * rewritten, the case's word taken back), the edit is stale and writes
 * nothing.
 */
export function hintPlace(hints: readonly (Hint | null)[], at: number, was: Hint): number | undefined {
  const there = hints[at];
  return there && sameHint(there, was) ? at : undefined;
}

/**
 * Where an open edit stands once the form itself has removed the prompt at
 * `removed`: one place up when that was before it, where it was when that
 * was after it, and nowhere (undefined) when it was the prompt being
 * changed. The form knows which row it removed, so nothing is guessed from
 * what the prompts say: two that read the same stay told apart.
 */
export function hintPlaceAfterRemoval(at: number, removed: number): number | undefined {
  if (removed === at) return undefined;
  return removed < at ? at - 1 : at;
}

/**
 * Say the one thing that counts as an action done, as a form's single pick
 * does. It is `withActionRule` for "done when": everything else said of
 * the action stays, the case's own or a library item's brought along, so a
 * pick never loses a time limit, a prompt or a note.
 */
export function withDone(draft: Draft, file: CaseFile | undefined, actionId: string, done: Criterion): Draft {
  return withActionRule(draft, file, actionId, 'done', done);
}

/** Take one entry of an action's prompts away, a prompt or not. With none left the action writes no prompts. */
export function withoutHint(draft: Draft, file: CaseFile | undefined, actionId: string, index: number): Draft {
  const entry = entryFor(draft, file, actionId);
  if (entry === undefined || !Array.isArray(entry.hints)) return draft;
  if (!Number.isInteger(index) || index < 0 || index >= entry.hints.length) return draft;
  const hints = entry.hints.filter((_: unknown, at: number) => at !== index);
  if (hints.length > 0) entry.hints = hints;
  else delete entry.hints;
  return { ...draft, actions: { ...record<unknown>(draft.actions), [actionId]: entry } };
}

/**
 * The moments a case already has a name for, offered beside the things a
 * learner does (`choices`) when a part asks "from when" or "once": the
 * criteria the case names, the scenario's own time for each of its events
 * that has one, the scenario's end, and each of the scenario's events
 * having happened (fired by hand, at its time or by a rule). No time is
 * written here: each is the scenario's or the case's. Two events with one
 * label are told apart by their place (`eventName`).
 */
export function moments(file: CaseFile, scenario: Scenario): Choice[] {
  const out: Choice[] = [];
  const add = (group: string, criterion: Criterion) => out.push({ group, label: describe(criterion, file, scenario), criterion });
  for (const name of Object.keys(file.named)) add('Named in this case', name);
  for (const event of scenario.events) if (event.autoAtSec !== undefined) add('The scenario’s time', { atItsTime: event.id });
  add('The scenario’s time', { atScenarioEnd: true });
  for (const event of scenario.events) add('An event has happened', { happened: event.id });
  return out;
}

/**
 * A time counted from the start of the case, as a row: so many seconds of
 * the session's clock have run. It is the one time the format has that is
 * not the scenario's own: `elapsedSec` is the session's fact, whatever the
 * patient, and nothing new. The number is the author's, as typed; null
 * while what is typed is not a number of seconds.
 *
 * It holds from that second on. As "no longer possible once", what a
 * learner does before that second counts and what is done at it, or after,
 * does not (`counts.test.ts` runs a session each side of it).
 */
export function sinceStart(typed: string): Criterion | null {
  const sec = seconds(typed);
  return sec === undefined ? null : { fact: 'elapsedSec', gte: sec };
}

/**
 * The seconds a row counts from the start, where the row is exactly that
 * (`sinceStart`) and nothing more: any other use of the clock (a time
 * before which, a time held for so long) is not this, and is shown as the
 * fact it is.
 */
export function startSeconds(criterion: Criterion): number | undefined {
  if (typeof criterion !== 'object' || criterion === null || !('fact' in criterion) || criterion.fact !== 'elapsedSec') return undefined;
  const keys = Object.keys(criterion);
  return keys.length === 2 && typeof criterion.gte === 'number' && Number.isFinite(criterion.gte) && criterion.gte >= 0 ? criterion.gte : undefined;
}

/** A row as a form reads it out: a time from the start in its own words, and anything else as the case describes it. */
export function rowLabel(criterion: Criterion, file: CaseFile, scenario: Scenario): string {
  const sec = startSeconds(criterion);
  return sec === undefined ? describe(criterion, file, scenario) : `${sec} ${sec === 1 ? 'second has' : 'seconds have'} run since the start`;
}
