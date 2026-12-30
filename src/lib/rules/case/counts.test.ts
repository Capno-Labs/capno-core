import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../engine';
import scenarioJson from '../../../scenarios/induction-hypotension.json';
import bundledCase from '../cases/induction-hypotension.json';
import bundledLibrary from '../cases/library.json';
import { blankCase, choices, standing, type Draft } from './author';
import { at, learner, runSession } from '../testkit';
import { assembleCase, compileCase } from './compile';
import { loadCase } from './load';
import {
  ACTION_PARTS,
  actionRule,
  BLANK_HINT,
  criterionFrom,
  hintFields,
  hintFrom,
  hintMissing,
  hintPlace,
  hintPlaceAfterRemoval,
  moments,
  MOST_HINTS,
  MOST_ROWS,
  rowLabel,
  rowsOf,
  rowsWith,
  sameHint,
  saysMore,
  sinceStart,
  startSeconds,
  withActionRule,
  withDone,
  withHint,
  withoutActionRule,
  withoutHint,
  type Hint,
} from './counts';
import type { Criterion } from './schema';

/**
 * EVERYTHING BELOW IS MADE UP FOR THE TEST, NOT TEACHING CONTENT.
 *
 * The criteria, times and lines here are arbitrary values chosen to be
 * easy to tell apart in a test. None of them says what a learner should
 * do, or by when.
 *
 * Simulation only — not for clinical use.
 */
const scenario = scenarioJson as unknown as Scenario;
const blank = blankCase(scenario);
const ACTION = scenario.expectedActions[0].id;
const OTHER = scenario.expectedActions[1].id;
const TIMED = scenario.events.find((e) => e.autoAtSec !== undefined)!.id;

const help: Criterion = { calledForHelp: true };
const end: Criterion = { atScenarioEnd: true };
const timed: Criterion = { atItsTime: TIMED };

/** A library of one made-up item that says what counts for one action. */
const LIBRARY: Record<string, unknown> = {
  'made-up/rules': { actions: { [ACTION]: { done: help, deadline: end, hints: [{ tier: 1, afterSec: 7, say: 'Made-up prompt' }], note: 'Made up for the test.' } } },
};
const using: Draft = { ...blank, use: ['made-up/rules'] };
const whole = (draft: Draft, library: Record<string, unknown> = {}) => {
  const made = assembleCase(draft, library);
  if (!made.ok) throw new Error(made.errors.join('; '));
  return made.file;
};
const errors = (draft: Draft, library: Record<string, unknown> = {}) => standing(draft, scenario, library).errors;

describe('a criterion as rows', () => {
  it('one thing is one row, and comes back as itself', () => {
    for (const one of [help, end, timed, 'made-up-name'] as Criterion[]) {
      expect(rowsOf(one)).toEqual({ join: 'all', rows: [one] });
      expect(criterionFrom(rowsOf(one)!)).toEqual(one);
    }
  });

  it('“all of” and “any of” are rows with their join, and come back as written', () => {
    for (const written of [{ all: [help, end] }, { any: [help, end, timed] }] as Criterion[]) {
      const rows = rowsOf(written)!;
      expect(rows.join).toBe('all' in (written as object) ? 'all' : 'any');
      expect(criterionFrom(rows)).toEqual(written);
    }
  });

  it('what rows cannot show is not taken apart', () => {
    expect(rowsOf({ not: help })).toBeNull();
    expect(rowsOf({ all: [help, { any: [end, timed] }] })).toBeNull();
    expect(rowsOf({ any: [help, { not: end }] })).toBeNull();
    // A combination no criterion can be: left alone, not read as none.
    expect(rowsOf({ all: [] })).toBeNull();
    expect(rowsOf({ all: 'text' } as unknown as Criterion)).toBeNull();
  });

  it('no rows is no criterion, and rows that cannot be written are refused', () => {
    expect(criterionFrom({ join: 'any', rows: [] })).toBeUndefined();
    expect(criterionFrom({ join: 'all', rows: Array.from({ length: MOST_ROWS }, () => help) })).toEqual({ all: Array.from({ length: MOST_ROWS }, () => help) });
    expect(criterionFrom({ join: 'all', rows: Array.from({ length: MOST_ROWS + 1 }, () => help) })).toBeNull();
    expect(criterionFrom({ join: 'all', rows: [help, { not: end }] })).toBeNull();
  });

  it('a second row is not added until its join is picked, and later rows take the join written', () => {
    const one = rowsOf(help)!;
    expect(rowsWith(one, end)).toBeNull();
    expect(criterionFrom(rowsWith(one, end, 'all')!)).toEqual({ all: [help, end] });
    expect(criterionFrom(rowsWith(one, end, 'any')!)).toEqual({ any: [help, end] });
    // From the third row on the join is the one written, whatever is handed in.
    expect(rowsWith({ join: 'any', rows: [help, end] }, timed, 'all')).toEqual({ join: 'any', rows: [help, end, timed] });
    // A combination of one, as a case file may write it, is one row, and its join is not carried on.
    for (const single of [{ all: [help] }, { any: [help] }] as Criterion[]) {
      expect(rowsOf(single)!.rows).toEqual([help]);
      expect(rowsWith(rowsOf(single)!, end)).toBeNull();
      expect(criterionFrom(rowsWith(rowsOf(single)!, end, 'all')!)).toEqual({ all: [help, end] });
    }
    // The first row needs none.
    expect(rowsWith({ join: 'all', rows: [] }, help)).toEqual({ join: 'all', rows: [help] });
    expect(one.rows).toEqual([help]);
  });

  it('rows handed out are a copy: changing them changes nothing written', () => {
    const written = { any: [help, end] };
    rowsOf(written)!.rows.push(timed);
    expect(written.any).toEqual([help, end]);
  });
});

describe('what counts as an action', () => {
  it('a blank case says nothing of an action, and “done when” is what starts it', () => {
    expect(actionRule(blank, whole(blank), ACTION)).toEqual({ from: 'none', parts: {}, hints: [], readable: true });
    // Nothing else can be said of an action that does not say when it is done.
    for (const part of ACTION_PARTS.filter((p) => p !== 'done')) expect(withActionRule(blank, whole(blank), ACTION, part, end)).toBe(blank);
    const done = withActionRule(blank, whole(blank), ACTION, 'done', help);
    expect(done.actions).toEqual({ [ACTION]: { done: help } });
    expect(errors(done)).toEqual([]);
    expect(actionRule(done, whole(done), ACTION)).toEqual({ from: 'case', parts: { done: help }, hints: [], readable: true });
  });

  it('each part is written and taken away by itself, and everything else is kept', () => {
    let draft = withActionRule(blank, whole(blank), ACTION, 'done', help);
    draft = withActionRule(draft, whole(draft), ACTION, 'opens', timed);
    draft = withActionRule(draft, whole(draft), ACTION, 'deadline', end);
    draft = withActionRule(draft, whole(draft), ACTION, 'incorrect', { all: [help, end] });
    expect(draft.actions).toEqual({ [ACTION]: { done: help, opens: timed, deadline: end, incorrect: { all: [help, end] } } });
    expect(errors(draft)).toEqual([]);
    // Written by hand beside them: a note, and a word this does not know. Both stay through every edit.
    const hand: Draft = { ...draft, actions: { [ACTION]: { ...(draft.actions as Record<string, object>)[ACTION], note: 'Made-up note', madeUp: [1] } } };
    const less = withActionRule(hand, undefined, ACTION, 'opens', undefined);
    expect(less.actions).toEqual({ [ACTION]: { done: help, deadline: end, incorrect: { all: [help, end] }, note: 'Made-up note', madeUp: [1] } });
    const changed = withActionRule(less, undefined, ACTION, 'done', { any: [help, timed] });
    expect((changed.actions as Record<string, Record<string, unknown>>)[ACTION]).toMatchObject({ done: { any: [help, timed] }, note: 'Made-up note', madeUp: [1] });
    // Taking away a part that is not written changes nothing.
    expect(withActionRule(less, undefined, ACTION, 'opens', undefined)).toBe(less);
    // The rest of the draft is the same object, field for field.
    for (const key of Object.keys(blank)) expect(changed[key]).toBe(blank[key]);
  });

  it('“done when” is not taken away while anything else is written; the whole of it is, by its own edit', () => {
    let draft = withActionRule(blank, whole(blank), ACTION, 'done', help);
    draft = withActionRule(draft, whole(draft), ACTION, 'deadline', end);
    expect(withActionRule(draft, whole(draft), ACTION, 'done', undefined)).toBe(draft);
    const bare = withActionRule(draft, whole(draft), ACTION, 'deadline', undefined);
    // With only “done when” left, taking it away takes the action's rule, and a case with none writes no actions.
    const none = withActionRule(bare, whole(bare), ACTION, 'done', undefined);
    expect(none).not.toHaveProperty('actions');
    expect(none).toEqual(blank);
    expect(withoutActionRule(draft, ACTION)).toEqual(blank);
    expect(withoutActionRule(blank, ACTION)).toBe(blank);
    // Another action's rule is left exactly as it is.
    const two = withActionRule(draft, whole(draft), OTHER, 'done', timed);
    expect(withoutActionRule(two, ACTION).actions).toEqual({ [OTHER]: { done: timed } });
  });

  it('the first edit to an action a library item marks brings the rest of the item’s word along', () => {
    const file = whole(using, LIBRARY);
    expect(actionRule(using, file, ACTION)).toMatchObject({ from: 'library', parts: { done: help, deadline: end }, readable: true });
    expect(actionRule(using, file, ACTION).hints).toHaveLength(1);
    // The case's entry replaces the item's whole, so one part changed must not lose the others.
    const edited = withActionRule(using, file, ACTION, 'incorrect', timed);
    expect(edited.actions).toEqual({ [ACTION]: { done: help, deadline: end, hints: [{ tier: 1, afterSec: 7, say: 'Made-up prompt' }], note: 'Made up for the test.', incorrect: timed } });
    expect(errors(edited, LIBRARY)).toEqual([]);
    expect(whole(edited, LIBRARY).actions[ACTION]).toMatchObject({ done: help, deadline: end, incorrect: timed });
    expect(actionRule(edited, whole(edited, LIBRARY), ACTION).from).toBe('case');
    // Taken back, the item's stands again as it was.
    const back = withoutActionRule(edited, ACTION);
    expect(back).toEqual(using);
    expect(whole(back, LIBRARY).actions[ACTION]).toEqual(file.actions[ACTION]);
    // The item's “done when” cannot be taken away from under its other parts, and nothing is written trying.
    expect(withActionRule(using, file, ACTION, 'done', undefined)).toBe(using);
    // With the case whole unread, an item's action is not edited blind: only “done when” can be said, as for a new one.
    expect(withActionRule(using, undefined, ACTION, 'deadline', timed)).toBe(using);
  });

  it('the single pick a form makes keeps everything else said of the action, an item’s or the case’s own', () => {
    const file = whole(using, LIBRARY);
    const item = { done: help, deadline: end, hints: [{ tier: 1, afterSec: 7, say: 'Made-up prompt' }], note: 'Made up for the test.' };
    // The same thing picked again for an action a library item marks: the item's limit, prompt and note come along.
    const again = withDone(using, file, ACTION, help);
    expect(again.actions).toEqual({ [ACTION]: item });
    expect(errors(again, LIBRARY)).toEqual([]);
    // Another thing picked: only “done when” differs.
    const other = withDone(using, file, ACTION, timed);
    expect(other.actions).toEqual({ [ACTION]: { ...item, done: timed } });
    // Picked again on the case's own entry, by either path: nothing else moves.
    expect(withDone(other, whole(other, LIBRARY), ACTION, help).actions).toEqual({ [ACTION]: item });
    expect(withDone(other, undefined, ACTION, help).actions).toEqual({ [ACTION]: item });
    // The first pick for an action nothing marks is just that.
    expect(withDone(using, file, OTHER, help).actions).toEqual({ [OTHER]: { done: help } });
    // Taken back after any of them, the item's word stands again, whole.
    for (const edited of [again, other]) {
      const back = withoutActionRule(edited, ACTION);
      expect(back).toEqual(using);
      expect(whole(back, LIBRARY).actions[ACTION]).toEqual(file.actions[ACTION]);
    }
  });

  it('says when more than “done when” is written for an action, and hands a note on as written', () => {
    const only = withActionRule(blank, whole(blank), ACTION, 'done', help);
    expect(saysMore(actionRule(blank, whole(blank), ACTION))).toBe(false);
    expect(saysMore(actionRule(only, whole(only), ACTION))).toBe(false);
    expect(actionRule(only, whole(only), ACTION).note).toBeUndefined();
    for (const part of ['opens', 'deadline', 'incorrect'] as const) {
      const more = withActionRule(only, whole(only), ACTION, part, end);
      expect(saysMore(actionRule(more, whole(more), ACTION))).toBe(true);
    }
    const prompted = withHint(only, whole(only), ACTION, { tier: 1, afterSec: 5, say: 'Made-up prompt' });
    expect(saysMore(actionRule(prompted, whole(prompted), ACTION))).toBe(true);
    // A library item's word, picked over: its limit, prompt and note come along, and are said to.
    const inherited = actionRule(using, whole(using, LIBRARY), ACTION);
    expect(saysMore(inherited)).toBe(true);
    expect(inherited.note).toBe('Made up for the test.');
    const picked = withDone(using, whole(using, LIBRARY), ACTION, end)!;
    const mine = actionRule(picked, whole(picked, LIBRARY), ACTION);
    expect(mine.from).toBe('case');
    expect(mine.note).toBe('Made up for the test.');
    expect(saysMore(mine)).toBe(true);
    expect(saysMore({ from: 'case', parts: { done: help }, hints: [], readable: false })).toBe(true);
  });

  it('what the case writes that cannot be read is said so, and no edit touches it', () => {
    for (const entry of ['text', null, [help], 7]) {
      const odd: Draft = { ...blank, actions: { [ACTION]: entry } };
      expect(actionRule(odd, undefined, ACTION)).toEqual({ from: 'case', parts: {}, hints: [], readable: false });
      expect(withActionRule(odd, undefined, ACTION, 'done', help)).toBe(odd);
      expect(withHint(odd, undefined, ACTION, { tier: 1, afterSec: 1, say: 'Made-up' })).toBe(odd);
      expect(withoutHint(odd, undefined, ACTION, 0)).toBe(odd);
    }
    // A part that is no criterion: the others are read, and the rule is marked as not wholly readable.
    const half: Draft = { ...blank, actions: { [ACTION]: { done: help, deadline: { madeUp: true }, hints: 'text' } } };
    expect(actionRule(half, undefined, ACTION)).toEqual({ from: 'case', parts: { done: help }, hints: [], readable: false });
    // An edit to another part leaves the unreadable one exactly as written.
    const edited = withActionRule(half, undefined, ACTION, 'opens', timed);
    expect((edited.actions as Record<string, Record<string, unknown>>)[ACTION]).toEqual({ done: help, deadline: { madeUp: true }, hints: 'text', opens: timed });
    // Prompts that are not a list are not added to.
    expect(withHint(half, undefined, ACTION, { tier: 1, afterSec: 1, say: 'Made-up' })).toBe(half);
  });

  it('reads whatever a draft holds without throwing', () => {
    for (const actions of [null, 'text', [], [{ done: help }], 7]) {
      const draft: Draft = { ...blank, actions };
      expect(actionRule(draft, undefined, ACTION).from).toBe('none');
      expect(withoutActionRule(draft, ACTION)).toBe(draft);
      // Actions that are not a record of them are not written through: what is there is the author's, and stays.
      expect(withActionRule(draft, undefined, ACTION, 'done', help)).toBe(draft);
      expect(withHint(draft, undefined, ACTION, { tier: 1, afterSec: 1, say: 'Made-up' })).toBe(draft);
      expect(withoutHint(draft, undefined, ACTION, 0)).toBe(draft);
    }
    expect(withActionRule({ ...blank, actions: undefined }, undefined, ACTION, 'done', help).actions).toEqual({ [ACTION]: { done: help } });
  });
});

describe('prompts', () => {
  const first: Hint = { tier: 1, afterSec: 5, say: 'Made-up first' };
  const second: Hint = { tier: 2, afterSec: 9, say: 'Made-up second' };
  const marked = withActionRule(blank, whole(blank), ACTION, 'done', help);

  it('a blank prompt has nothing picked or written, and says what it still needs', () => {
    expect(BLANK_HINT).toEqual({ tier: '', afterSec: '', say: '' });
    expect(hintMissing(BLANK_HINT)).toHaveLength(3);
    expect(hintFrom(BLANK_HINT)).toBeNull();
    expect(hintMissing({ tier: '2', afterSec: '9', say: ' Made-up second ' })).toEqual([]);
    expect(hintFrom({ tier: '2', afterSec: '9', say: ' Made-up second ' })).toEqual(second);
    // A time is seconds as typed, none below nothing, and never guessed from other text.
    for (const typed of ['', ' ', '-1', '1e3', '0x10', 'nine', '1,5']) expect(hintMissing({ tier: '1', afterSec: typed, say: 'Made-up' }), typed).toHaveLength(1);
    expect(hintFrom({ tier: '1', afterSec: '0', say: 'Made-up' })!.afterSec).toBe(0);
    expect(hintFrom({ tier: '1', afterSec: ' 2.5 ', say: 'Made-up' })!.afterSec).toBe(2.5);
    expect(hintMissing({ tier: '1', afterSec: '1', say: 'x'.repeat(401) })).toHaveLength(1);
  });

  it('is added after the last, changed in place and taken away, with the others in the order written', () => {
    const one = withHint(marked, whole(marked), ACTION, first);
    const two = withHint(one, whole(one), ACTION, second);
    expect(actionRule(two, whole(two), ACTION).hints).toEqual([first, second]);
    expect(errors(two)).toEqual([]);
    const changed = withHint(two, whole(two), ACTION, { ...first, afterSec: 6 }, 0);
    expect(actionRule(changed, undefined, ACTION).hints).toEqual([{ ...first, afterSec: 6 }, second]);
    expect(actionRule(withoutHint(changed, undefined, ACTION, 0), undefined, ACTION).hints).toEqual([second]);
    // The last one taken away: the action writes no prompts, and is otherwise as it was.
    expect(withoutHint(withoutHint(two, undefined, ACTION, 1), undefined, ACTION, 0)).toEqual(marked);
    // An index that is not one of its prompts changes nothing.
    for (const at of [-1, 2, 0.5, Number.NaN]) {
      expect(withHint(two, undefined, ACTION, first, at)).toBe(two);
      expect(withoutHint(two, undefined, ACTION, at)).toBe(two);
    }
  });

  it('a change taken up for one prompt is not written to another that has come to stand in its place', () => {
    const two = withHint(withHint(marked, undefined, ACTION, first), undefined, ACTION, second);
    const changed: Hint = { ...second, say: 'Made-up changed' };
    // As taken up: the second prompt, in the second place.
    expect(actionRule(withHint(two, undefined, ACTION, changed, 1, second), undefined, ACTION).hints).toEqual([first, changed]);
    // The list written the other way round in the case file while the form was open: the place holds the other prompt.
    const swapped: Draft = { ...two, actions: { [ACTION]: { done: help, hints: [second, first] } } };
    expect(withHint(swapped, undefined, ACTION, changed, 1, second)).toBe(swapped);
    // The case's word taken back, so that a library item's prompts stand: its first prompt is not written over either.
    const file = whole(using, LIBRARY);
    expect(withHint(using, file, ACTION, changed, 0, first)).toBe(using);
    // The prompt removed, so the place holds none.
    const one = withoutHint(two, undefined, ACTION, 1);
    expect(withHint(one, undefined, ACTION, changed, 1, second)).toBe(one);
    // The same prompt is the same in every part, the situation included.
    expect(sameHint(first, { ...first })).toBe(true);
    expect(sameHint({ ...first, when: { not: end } }, { ...first, when: { not: end } })).toBe(true);
    expect(sameHint(first, { ...first, when: end })).toBe(false);
    expect(sameHint(first, { ...first, say: 'Made-up other' })).toBe(false);
  });

  it('an edit follows its prompt by the row the form removed, never by what prompts say, and is stale on any other change', () => {
    const a: Hint = { tier: 1, afterSec: 5, say: 'Made-up A' };
    const b: Hint = { tier: 2, afterSec: 6, say: 'Made-up B' };
    const c: Hint = { tier: 3, afterSec: 7, say: 'Made-up C' };
    // The form's own removal: before the edit, after it, and the prompt itself.
    expect(hintPlaceAfterRemoval(1, 0)).toBe(0);
    expect(hintPlaceAfterRemoval(1, 2)).toBe(1);
    expect(hintPlaceAfterRemoval(1, 1)).toBeUndefined();
    // A place holds the edit only while it holds the prompt taken up; it is not looked for elsewhere.
    expect(hintPlace([a, b, c], 1, b)).toBe(1);
    expect(hintPlace([b, c], 1, b)).toBeUndefined();
    expect(hintPlace([a, c], 1, b)).toBeUndefined();
    expect(hintPlace([a, null], 1, b)).toBeUndefined();
    expect(hintPlace([], 0, a)).toBeUndefined();

    // Two prompts that read the same: the first of them is being changed, the one before both is
    // removed by the form. The change lands on the first of the two, not the second.
    const start = withActionRule(blank, whole(blank), ACTION, 'done', help);
    const three = [a, b, { ...b }].reduce((draft, hint) => withHint(draft, whole(draft), ACTION, hint), start);
    const less = withoutHint(three, whole(three), ACTION, 0);
    const moved = hintPlaceAfterRemoval(1, 0)!;
    const place = hintPlace(actionRule(less, whole(less), ACTION).hints, moved, b);
    expect(place).toBe(0);
    const changed = withHint(less, whole(less), ACTION, { ...b, say: 'Made-up edited' }, place, b);
    expect(actionRule(changed, whole(changed), ACTION).hints).toEqual([{ ...b, say: 'Made-up edited' }, b]);

    // Known limit, held here so a change to it is a decision: when the list is rewritten some
    // other way and the old place then holds a prompt that reads exactly the same, the edit stays
    // on that place. Nothing in the case tells two identical prompts apart.
    expect(hintPlace(actionRule(less, whole(less), ACTION).hints, 1, b)).toBe(1);
  });

  it('the situation a prompt is for is kept when the rest of it is edited', () => {
    const situated: Hint = { ...first, when: { not: end } };
    const draft = withHint(marked, undefined, ACTION, situated);
    const fields = hintFields(situated);
    expect(fields).toEqual({ tier: '1', afterSec: '5', say: 'Made-up first' });
    const edited = withHint(draft, undefined, ACTION, hintFrom({ ...fields, say: 'Made-up changed' }, situated.when)!, 0);
    expect(actionRule(edited, undefined, ACTION).hints).toEqual([{ ...situated, say: 'Made-up changed' }]);
    expect(errors(edited)).toEqual([]);
  });

  it('is not written for an action that does not say when it is done, nor past what an action holds', () => {
    expect(withHint(blank, whole(blank), ACTION, first)).toBe(blank);
    let full = marked;
    for (let i = 0; i < MOST_HINTS; i += 1) full = withHint(full, undefined, ACTION, first);
    expect(actionRule(full, undefined, ACTION).hints).toHaveLength(MOST_HINTS);
    expect(errors(full)).toEqual([]);
    expect(withHint(full, undefined, ACTION, second)).toBe(full);
    // One in place of another is still taken at the limit.
    expect(actionRule(withHint(full, undefined, ACTION, second, 3), undefined, ACTION).hints[3]).toEqual(second);
  });

  it('a prompt added to an action a library item marks keeps the item’s own', () => {
    const file = whole(using, LIBRARY);
    const added = withHint(using, file, ACTION, second);
    expect(actionRule(added, whole(added, LIBRARY), ACTION).hints).toEqual([{ tier: 1, afterSec: 7, say: 'Made-up prompt' }, second]);
    expect(whole(added, LIBRARY).actions[ACTION]).toMatchObject({ done: help, deadline: end });
    expect(errors(added, LIBRARY)).toEqual([]);
    // The library's own item is not changed by any of it.
    expect((LIBRARY['made-up/rules'] as { actions: Record<string, { hints: unknown[] }> }).actions[ACTION].hints).toHaveLength(1);
  });

  it('an entry that is no prompt is shown as written in the case file, kept in its place, and never dropped by an edit beside it', () => {
    const good: Hint = { ...first, when: { not: end } };
    const odd = [null, 'text', { tier: 1, afterSec: 1 }, { tier: 4, afterSec: 1, say: 'Made-up' }, { ...first, when: { madeUp: true } }, { ...first, madeUp: 1 }, { ...first, afterSec: -1 }, { ...first, say: '' }];
    for (const entry of odd) {
      const draft: Draft = { ...blank, actions: { [ACTION]: { done: help, hints: [entry, good] } } };
      const read = actionRule(draft, undefined, ACTION);
      // Read without throwing: the place is kept, the good one beside it is read whole, and the rule's parts still are.
      expect(read.hints, JSON.stringify(entry)).toEqual([null, good]);
      expect(read.readable).toBe(true);
      expect(read.hints.map((h) => (h === null ? null : hintFields(h)))).toEqual([null, { tier: '1', afterSec: '5', say: 'Made-up first' }]);
      const written = () => (draft.actions as Record<string, { hints: unknown[] }>)[ACTION].hints;
      // It is not written over by its place.
      expect(withHint(draft, undefined, ACTION, second, 0)).toBe(draft);
      // An edit to the prompt beside it, a new prompt and an edit to a part each leave it exactly as written, where it was.
      const edited = withHint(draft, undefined, ACTION, hintFrom({ ...hintFields(good), say: 'Made-up changed' }, good.when)!, 1);
      expect((edited.actions as Record<string, { hints: unknown[] }>)[ACTION].hints).toEqual([entry, { ...good, say: 'Made-up changed' }]);
      const added = withHint(draft, undefined, ACTION, second);
      expect((added.actions as Record<string, { hints: unknown[] }>)[ACTION].hints).toEqual([entry, good, second]);
      const parted = withActionRule(draft, undefined, ACTION, 'deadline', end);
      expect((parted.actions as Record<string, { hints: unknown[] }>)[ACTION].hints).toEqual([entry, good]);
      expect(written()).toEqual([entry, good]);
      // The case says what is wrong with it, by the checker's own word; nothing here hides that.
      expect(errors(draft).length, JSON.stringify(entry)).toBeGreaterThan(0);
      // Taken away by its place, the case is mended and the good prompt is as it was, situation and all.
      const mended = withoutHint(draft, undefined, ACTION, 0);
      expect(actionRule(mended, undefined, ACTION).hints).toEqual([good]);
      expect(errors(mended)).toEqual([]);
    }
  });

  it('reads a prompt that is not as the format writes one without throwing', () => {
    expect(hintFields({} as Hint)).toEqual(BLANK_HINT);
    expect(hintFields({ tier: 4, afterSec: 'x', say: 3 } as unknown as Hint)).toEqual(BLANK_HINT);
    for (const given of [null, undefined, 'text', [1]]) expect(hintFields(given as unknown as Hint)).toEqual(BLANK_HINT);
  });
});

describe('the moments a case has a name for', () => {
  it('are the criteria the case names, the scenario’s time for its timed events, its end, and each event having happened: nothing written here', () => {
    const named: Draft = { ...blank, named: { 'made-up-moment': help } };
    const file = whole(named);
    const offered = moments(file, scenario);
    expect(offered.map((m) => m.criterion)).toEqual([
      'made-up-moment',
      ...scenario.events.filter((e) => e.autoAtSec !== undefined).map((e) => ({ atItsTime: e.id })),
      end,
      ...scenario.events.map((e) => ({ happened: e.id })),
    ]);
    // Each can be written as a part, beside what a learner does, and the case stands.
    let draft = withActionRule(named, file, ACTION, 'done', choices(file, scenario).find((c) => 'calledForHelp' in (c.criterion as object))!.criterion);
    for (const moment of offered) {
      draft = withActionRule(draft, whole(draft), ACTION, 'deadline', moment.criterion);
      expect(errors(draft), moment.label).toEqual([]);
    }
    // No two are offered under the same words.
    expect(new Set(offered.map((m) => m.label)).size).toBe(offered.length);
  });
});

describe('a time counted from the start of the case', () => {
  const LIMIT = 30;

  it('is written only from a number of seconds as typed, and read back only where a row is exactly that', () => {
    expect(sinceStart('30')).toEqual({ fact: 'elapsedSec', gte: 30 });
    expect(sinceStart(' 2.5 ')).toEqual({ fact: 'elapsedSec', gte: 2.5 });
    for (const typed of ['', ' ', '-1', '1e3', 'thirty', '0:30']) expect(sinceStart(typed), typed).toBeNull();
    expect(startSeconds(sinceStart('30')!)).toBe(30);
    // Any other use of the clock, or of another fact, is not a time from the start, and is shown as the fact it is.
    for (const other of [{ fact: 'elapsedSec', lt: 30 }, { fact: 'elapsedSec', gte: 30, forSec: 5 }, { fact: 'elapsedSec', gte: 30, lte: 60 }, { fact: 'made-up', gte: 30 }, help, 'made-up-name'] as Criterion[]) {
      expect(startSeconds(other), JSON.stringify(other)).toBeUndefined();
    }
    const file = whole(blank);
    expect(rowLabel(sinceStart('30')!, file, scenario)).toBe('30 seconds have run since the start');
    expect(rowLabel(sinceStart('1')!, file, scenario)).toBe('1 second has run since the start');
    expect(rowLabel(help, file, scenario)).toBe('help is called');
    // It is a row like any other.
    expect(criterionFrom(rowsOf({ any: [sinceStart('30')!, end] })!)).toEqual({ any: [sinceStart('30')!, end] });
  });

  it('as “no longer possible once”, it closes the action at that second of the session’s clock and not before', () => {
    let draft = withActionRule(blank, whole(blank), ACTION, 'done', help);
    draft = withActionRule(draft, whole(draft), ACTION, 'deadline', sinceStart(String(LIMIT))!);
    expect(errors(draft)).toEqual([]);
    const compiled = compileCase(draft, scenario);
    if (!compiled.ok) throw new Error(compiled.errors.join('; '));
    const loaded = loadCase(JSON.parse(JSON.stringify(compiled.case)));
    if (!loaded.ok) throw new Error(loaded.errors.join('; '));
    const statusWhenHelpCalledAt = (sec: number) =>
      runSession({ pack: loaded.loaded.pack, learner: learner(at(sec, { type: 'call_help' }))(), maxSec: LIMIT + 30 }).archive.snapshot.actions.find((a) => a.actionId === ACTION)?.status;
    // Done up to the second before; at the limit's own second it is already too late, and after it.
    expect([LIMIT - 5, LIMIT - 1, LIMIT, LIMIT + 1, LIMIT + 5].map(statusWhenHelpCalledAt)).toEqual(['done', 'done', 'missed', 'missed', 'missed']);
  });
});


describe('the bundled case, where a library item marks an action and the case writes nothing', () => {
  // The app's own case and library, as the editor holds them: the case
  // file whole, and the draft without the four names the editor keeps.
  const kept = new Set(['id', 'version', 'scenario', 'patient']);
  const own = Object.fromEntries(Object.entries(bundledCase as Record<string, unknown>).filter(([name]) => !kept.has(name)));
  const shipped = bundledLibrary as Record<string, unknown>;
  const made = assembleCase(bundledCase, shipped);
  if (!made.ok) throw new Error(made.errors.join('; '));
  const file = made.file;
  const draft = own as Draft;
  const MARKED = 'verify-iv';
  const inherited = file.actions[MARKED];
  const again = (changed: Draft) => {
    const reopened = JSON.parse(JSON.stringify(changed)) as Draft;
    const next = assembleCase({ ...(bundledCase as Record<string, unknown>), ...reopened }, shipped);
    if (!next.ok) throw new Error(next.errors.join('; '));
    return { reopened, file: next.file };
  };

  it('starts with the library’s word for it, a time limit included, and none of the case’s', () => {
    expect((draft as { actions?: unknown }).actions).toBeUndefined();
    expect(inherited.deadline).toBeDefined();
    expect(actionRule(draft, file, MARKED)).toMatchObject({ from: 'library', parts: { done: inherited.done, deadline: inherited.deadline } });
  });

  it('keeps the time limit when the same choice is picked again, when another is, and through a save and reopen', () => {
    const same = withDone(draft, file, MARKED, inherited.done);
    expect(same).toBeDefined();
    const first = again(same!);
    expect(first.file.actions[MARKED]).toEqual(inherited);
    expect(actionRule(first.reopened, first.file, MARKED)).toMatchObject({ from: 'case', parts: { done: inherited.done, deadline: inherited.deadline } });

    const other = withDone(first.reopened, first.file, MARKED, help);
    expect(other).toBeDefined();
    const second = again(other!);
    expect(second.file.actions[MARKED]).toEqual({ ...inherited, done: help });
    expect(actionRule(second.reopened, second.file, MARKED).parts.deadline).toEqual(inherited.deadline);
  });

  it('“Take back” leaves the library’s word as it was, time limit and all', () => {
    const picked = again(withDone(draft, file, MARKED, help)!);
    const back = again(withoutActionRule(picked.reopened, MARKED));
    expect((back.reopened as { actions?: unknown }).actions).toBeUndefined();
    expect(back.file.actions[MARKED]).toEqual(inherited);
    expect(actionRule(back.reopened, back.file, MARKED)).toMatchObject({ from: 'library', parts: { deadline: inherited.deadline } });
  });
});
