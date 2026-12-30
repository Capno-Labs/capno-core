import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../engine/types';
import { BUILT_IN_SCENARIOS } from '../../scenarios/registry';
import { BUILT_IN_LIBRARY, caseFileFor, shippedRulesFor } from '../builtin';
import { choices, standing, type Draft } from './author';
import {
  broughtSaid,
  kindsFree,
  MOST_HEADINGS,
  MOST_UNDER_HEADING,
  newStepId,
  newTopicId,
  said,
  saidWaitedFor,
  steps,
  stepWaitedFor,
  withHeading,
  withHeadingKind,
  withHeadingWords,
  withOffered,
  withoutHeading,
  withoutLoose,
  withoutSaid,
  withoutStep,
  withSaid,
  withSaidWords,
  withStep,
  type BroughtSaid,
} from './said';

/**
 * The edits an authoring form makes to the steps a learner reports and to
 * what a learner can say. Every step, heading and thing to say below is
 * made up for the test: none is clinical content, and none is in the app.
 */

const scenario = (): Scenario => JSON.parse(JSON.stringify(BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension'))) as Scenario;
/** The case whole, as the editor checks it. */
const stands = (s: Scenario, rules: Draft) => standing(caseFileFor({ ...s, rules }) as Draft, s, BUILT_IN_LIBRARY);
/** What the library items a case names bring it, as the form asks for it. */
const brings = (s: Scenario, rules: Draft) => broughtSaid(caseFileFor({ ...s, rules }) as Draft, BUILT_IN_LIBRARY);
const shipped = (): Draft => JSON.parse(JSON.stringify(shippedRulesFor('induction-hypotension'))) as Draft;
const frozen = <T>(value: T): T => {
  const walk = (v: unknown): void => {
    if (v !== null && typeof v === 'object') {
      Object.freeze(v);
      Object.values(v).forEach(walk);
    }
  };
  walk(value);
  return value;
};
/** A draft saved and opened again, as the editor keeps it. */
const reopened = (draft: Draft): Draft => JSON.parse(JSON.stringify(draft)) as Draft;
/** Nothing brought: a case that names no library item. */
const NONE: BroughtSaid = { steps: {}, topics: {}, statements: [] };

describe('a step written into a case', () => {
  it('goes in last, stands, is on the station by its words and can be waited for', () => {
    const s = scenario();
    const before = frozen(shipped());
    const brought = brings(s, before)!;
    const had = Object.keys(stands(s, before).file!.steps);
    const id = newStepId('A made-up step', before, brought)!;
    expect(id).toBe('a-made-up-step');
    const draft = withStep(before, id, 'A made-up step');
    const now = stands(s, draft);
    expect(now.errors).toEqual([]);
    expect(Object.keys(now.file!.steps)).toEqual([...had, id]);
    expect(now.view!.steps.at(-1)).toEqual({ id, label: 'A made-up step' });
    expect(choices(now.file!, s).some((c) => JSON.stringify(c.criterion) === JSON.stringify({ step: id }))).toBe(true);
    // Nothing else in the case is touched.
    const { steps: _a, ...rest } = draft;
    expect(rest).toEqual(before);
  });

  it('is listed after the library’s, each said to be whose it is', () => {
    const s = scenario();
    const draft = withStep(shipped(), 'made-up', 'A made-up step');
    const listed = steps(draft, brings(s, draft));
    expect(listed.readable).toBe(true);
    expect(listed.steps.at(-1)).toEqual({ id: 'made-up', label: 'A made-up step', mine: true });
    expect(listed.steps.slice(0, -1).every((step) => !step.mine && step.label !== '')).toBe(true);
    expect(listed.steps.map((step) => step.id)).toContain('verify_iv');
  });

  it('is changed, saved and opened again, and taken out; the last one takes the list with it', () => {
    let draft: Draft = { use: [], note: 'kept' };
    draft = withStep(draft, 'a', 'First words');
    draft = withStep(draft, 'b', 'Other words');
    draft = withStep(draft, 'a', 'Second words');
    draft = reopened(draft);
    expect(steps(draft, NONE).steps).toEqual([
      { id: 'a', label: 'Second words', mine: true },
      { id: 'b', label: 'Other words', mine: true },
    ]);
    const one = withoutStep(draft, 'a');
    expect(one.steps).toEqual({ b: 'Other words' });
    expect(withoutStep(one, 'b')).toEqual({ use: [], note: 'kept' });
    expect(withoutStep(one, 'not-there')).toBe(one);
  });

  it('half written (its words rubbed out) is kept in the draft and said by the check, not dropped', () => {
    const s = scenario();
    const draft = withStep(withStep(shipped(), 'made-up', 'A made-up step'), 'made-up', '');
    expect(steps(draft, brings(s, draft)).steps.at(-1)).toEqual({ id: 'made-up', label: '', mine: true });
    expect(stands(s, draft).errors.length).toBeGreaterThan(0);
  });

  it('never takes an id the case or its library has, nor a whole number, and is not named blind', () => {
    const s = scenario();
    const draft = shipped();
    const brought = brings(s, draft)!;
    expect(newStepId('verify iv', draft, brought)).toBe('verify-iv');
    expect(newStepId('Mask ventilation', { steps: { 'mask-ventilation': 'x' } }, brought)).toBe('mask-ventilation-2');
    expect(newStepId('12', draft, brought)).toBe('step-12');
    expect(newStepId('???', draft, brought)).toBe('step');
    expect(newStepId('A made-up step', draft, undefined)).toBeNull();
  });

  it('with the id of a library item’s stands in place of it, says so, and gives it back when taken out', () => {
    const s = scenario();
    const draft = withStep(shipped(), 'verify_iv', 'Made-up words in its place');
    const brought = brings(s, draft)!;
    const mine = steps(draft, brought).steps.find((step) => step.id === 'verify_iv')!;
    expect(mine).toEqual({ id: 'verify_iv', label: 'Made-up words in its place', mine: true, inPlaceOf: brought.steps.verify_iv });
    // It keeps the library step's place on the station.
    expect(steps(draft, brought).steps.map((step) => step.id)).toEqual(Object.keys(brought.steps));
    // The library's rule waits for this step, and taking the case's out gives the library's back.
    expect(stepWaitedFor(draft, 'verify_iv', brought)).toBe(false);
    expect(stands(s, withoutStep(draft, 'verify_iv')).errors).toEqual([]);
  });

  it('that something in the case waits for says so before it is taken out', () => {
    const draft: Draft = { steps: { a: 'A', b: 'B' }, actions: { x: { done: { all: [{ step: 'a' }, { calledForHelp: true }] } } } };
    expect(stepWaitedFor(draft, 'a', NONE)).toBe(true);
    expect(stepWaitedFor(draft, 'b', NONE)).toBe(false);
    // A stepper's size is a number under the same key, and is not a wait.
    expect(stepWaitedFor({ steps: { a: 'A' }, machine: { dial: { step: 1 } } }, 'a', NONE)).toBe(false);
  });

  it('leaves alone what is not written as steps are', () => {
    for (const odd of [{ steps: 7 }, { steps: ['x'] }, { steps: null }] as Draft[]) {
      expect(steps(odd, NONE)).toEqual({ readable: false, steps: [] });
      expect(withStep(odd, 'a', 'Words')).toBe(odd);
      expect(withoutStep(odd, 'a')).toBe(odd);
      expect(stepWaitedFor(odd, 'a', NONE)).toBe(false);
    }
    // One entry that is not words is shown as written and not written over; the others are still edited.
    const mixed: Draft = { steps: { a: { label: 'not words' }, b: 'B' } };
    expect(steps(mixed, NONE).steps).toEqual([
      { id: 'a', label: '', mine: true, written: true },
      { id: 'b', label: 'B', mine: true },
    ]);
    expect(withStep(mixed, 'a', 'Words')).toBe(mixed);
    expect(withStep(mixed, 'b', 'New words').steps).toEqual({ a: { label: 'not words' }, b: 'New words' });
    expect(withStep({}, 'a', 'Words')).toEqual({ steps: { a: 'Words' } });
  });
});

describe('a heading of things to say', () => {
  it('is written with its first thing to say, after the library’s, and stands', () => {
    const s = scenario();
    const before = frozen(shipped());
    const brought = brings(s, before)!;
    expect(kindsFree(before, brought)).toEqual(['plan']);
    const draft = withHeading(before, brought, 'plan', ' A made-up heading ', ' a made-up thing ');
    expect(draft.statements).toEqual([{ kind: 'plan', heading: 'A made-up heading', topics: ['a-made-up-thing'] }]);
    expect(draft.topics).toEqual({ 'a-made-up-thing': 'a made-up thing' });
    const now = stands(s, draft);
    expect(now.errors).toEqual([]);
    expect(now.view!.statements.at(-1)).toEqual({ kind: 'plan', heading: 'A made-up heading', topics: [{ id: 'a-made-up-thing', label: 'a made-up thing' }] });
    expect(choices(now.file!, s).some((c) => JSON.stringify(c.criterion) === JSON.stringify({ say: 'plan', topic: 'a-made-up-thing' }))).toBe(true);
    const { statements: _s, topics: _t, ...rest } = draft;
    expect(rest).toEqual(before);
    // The form lists the library's three, read only, then the case's.
    const shown = said(draft, brought);
    expect(shown.readable).toBe(true);
    expect(shown.headings.map((h) => [h.kind, h.mine, h.at])).toEqual([
      ['recognise', false, undefined],
      ['differential', false, undefined],
      ['reassess', false, undefined],
      ['plan', true, 0],
    ]);
    expect(shown.loose).toEqual([]);
    expect(kindsFree(draft, brought)).toEqual([]);
  });

  it('is refused where its kind is taken, a word is missing, the case has its four, or the library is not known', () => {
    const s = scenario();
    const draft = shipped();
    const brought = brings(s, draft)!;
    expect(withHeading(draft, brought, 'recognise', 'Heading', 'thing')).toBe(draft);
    expect(withHeading(draft, brought, 'plan', '  ', 'thing')).toBe(draft);
    expect(withHeading(draft, brought, 'plan', 'Heading', '  ')).toBe(draft);
    expect(withHeading(draft, undefined, 'plan', 'Heading', 'thing')).toBe(draft);
    let full: Draft = {};
    for (const kind of ['recognise', 'differential', 'plan', 'reassess'] as const) full = withHeading(full, NONE, kind, `Heading ${kind}`, `thing ${kind}`);
    expect((full.statements as unknown[]).length).toBe(MOST_HEADINGS);
    expect(kindsFree(full, NONE)).toEqual([]);
    expect(withHeading(full, NONE, 'plan', 'Another', 'thing')).toBe(full);
  });

  it('has its words and its kind changed, and what is under it stays', () => {
    let draft = withHeading({}, NONE, 'plan', 'First heading', 'a thing');
    draft = withHeading(draft, NONE, 'reassess', 'Other heading', 'another thing');
    draft = withHeadingWords(draft, 0, 'Second heading');
    draft = withHeadingKind(draft, NONE, 0, 'recognise');
    expect(draft.statements).toEqual([
      { kind: 'recognise', heading: 'Second heading', topics: ['a-thing'] },
      { kind: 'reassess', heading: 'Other heading', topics: ['another-thing'] },
    ]);
    // Not to a kind another heading has, in the case or in its library.
    expect(withHeadingKind(draft, NONE, 0, 'reassess')).toBe(draft);
    expect(withHeadingKind(draft, { ...NONE, statements: [{ kind: 'plan', heading: 'Theirs', topics: ['x'] }] }, 0, 'plan')).toBe(draft);
    expect(withHeadingKind(draft, NONE, 0, 'recognise')).toEqual(draft);
    expect(withHeadingWords(draft, 5, 'x')).toBe(draft);
    // Rubbed out, it is kept and said by the check.
    const blank = withHeadingWords(draft, 0, '');
    expect(said(blank, NONE).headings[0].heading).toBe('');
    expect(stands(scenario(), { ...shipped(), ...blank }).errors.length).toBeGreaterThan(0);
  });

  it('is taken out with the words the case wrote for it alone; the last one takes both lists with it', () => {
    let draft: Draft = { use: [] };
    draft = withHeading(draft, NONE, 'plan', 'One', 'only here');
    draft = withHeading(draft, NONE, 'reassess', 'Two', 'here too');
    draft = withOffered(draft, NONE, 0, 'here-too');
    const one = withoutHeading(draft, NONE, 0);
    expect(one).toEqual({ use: [], statements: [{ kind: 'reassess', heading: 'Two', topics: ['here-too'] }], topics: { 'here-too': 'here too' } });
    expect(withoutHeading(one, NONE, 0)).toEqual({ use: [] });
    expect(withoutHeading(one, NONE, 3)).toBe(one);
  });
});

describe('a thing to say under one of the case’s headings', () => {
  const base = () => withHeading({}, NONE, 'plan', 'A heading', 'first thing');

  it('is added last, changed, saved and opened again', () => {
    let draft = withSaid(base(), NONE, 0, ' second thing ');
    draft = withSaidWords(draft, 'first-thing', 'first thing, reworded');
    draft = reopened(draft);
    expect(said(draft, NONE).headings[0].topics).toEqual([
      { id: 'first-thing', label: 'first thing, reworded', mine: true, known: true },
      { id: 'second-thing', label: 'second thing', mine: true, known: true },
    ]);
    expect(stands(scenario(), { ...shipped(), ...draft }).errors).toEqual([]);
    expect(withSaid(draft, NONE, 0, '   ')).toBe(draft);
    expect(withSaid(draft, undefined, 0, 'third')).toBe(draft);
    expect(withSaid(draft, NONE, 4, 'third')).toBe(draft);
    expect(withSaidWords(draft, 'not-there', 'x')).toBe(draft);
  });

  it('half written (its words rubbed out) is kept and said by the check', () => {
    const draft = withSaidWords(base(), 'first-thing', '');
    expect(said(draft, NONE).headings[0].topics[0]).toEqual({ id: 'first-thing', label: '', mine: true, known: true });
    expect(stands(scenario(), { ...shipped(), ...draft }).errors.length).toBeGreaterThan(0);
  });

  it('is taken off with its words, but the last one under a heading stays', () => {
    let draft = withSaid(base(), NONE, 0, 'second thing');
    draft = withoutSaid(draft, NONE, 0, 'first-thing');
    expect(draft).toEqual({ statements: [{ kind: 'plan', heading: 'A heading', topics: ['second-thing'] }], topics: { 'second-thing': 'second thing' } });
    expect(withoutSaid(draft, NONE, 0, 'second-thing')).toBe(draft);
    expect(withoutSaid(draft, NONE, 0, 'not-there')).toBe(draft);
  });

  it('keeps its words while another of the case’s headings offers it', () => {
    let draft = withSaid(base(), NONE, 0, 'second thing');
    draft = withHeading(draft, NONE, 'reassess', 'Other', 'third thing');
    draft = withOffered(draft, NONE, 1, 'first-thing');
    expect(withOffered(draft, NONE, 1, 'first-thing')).toBe(draft);
    expect(withOffered(draft, NONE, 1, 'nobody-has-words-for-this')).toBe(draft);
    draft = withoutSaid(draft, NONE, 0, 'first-thing');
    expect(draft.topics).toEqual({ 'first-thing': 'first thing', 'second-thing': 'second thing', 'third-thing': 'third thing' });
    draft = withoutSaid(draft, NONE, 1, 'first-thing');
    expect(draft.topics).toEqual({ 'second-thing': 'second thing', 'third-thing': 'third thing' });
  });

  it('of the library’s is offered under a heading of the case’s and taken off again, its words never the case’s', () => {
    const s = scenario();
    const before = shipped();
    const brought = brings(s, before)!;
    let draft = withHeading(before, brought, 'plan', 'A made-up heading', 'a made-up thing');
    draft = withOffered(draft, brought, 0, 'hypotension');
    expect(draft.topics).toEqual({ 'a-made-up-thing': 'a made-up thing' });
    expect(said(draft, brought).headings.at(-1)!.topics.at(-1)).toEqual({ id: 'hypotension', label: brought.topics.hypotension, mine: false, known: true });
    expect(stands(s, draft).errors).toEqual([]);
    expect(withSaidWords(draft, 'hypotension', 'x')).toBe(draft);
    draft = withoutSaid(draft, brought, 0, 'hypotension');
    expect(draft.statements).toEqual([{ kind: 'plan', heading: 'A made-up heading', topics: ['a-made-up-thing'] }]);
    expect(stands(s, draft).errors).toEqual([]);
  });

  it('never takes an id the case or its library has, and stops at the most a heading holds', () => {
    const s = scenario();
    const brought = brings(s, shipped())!;
    expect(newTopicId('hypotension', {}, brought)).toBe('hypotension-2');
    expect(newTopicId('7', {}, brought)).toBe('topic-7');
    expect(newTopicId('x', {}, undefined)).toBeNull();
    let draft = base();
    for (let n = 2; n <= MOST_UNDER_HEADING; n += 1) draft = withSaid(draft, NONE, 0, `thing ${n}`);
    expect(said(draft, NONE).headings[0].topics).toHaveLength(MOST_UNDER_HEADING);
    expect(withSaid(draft, NONE, 0, 'one too many')).toBe(draft);
    expect(withOffered({ ...draft, topics: { ...(draft.topics as object), extra: 'extra' } }, NONE, 0, 'extra').statements).toEqual(draft.statements);
  });

  it('that something in the case waits for says so, by its kind', () => {
    const draft: Draft = { ...base(), events: [{ id: 'r', when: { any: [{ say: 'plan', topic: 'first-thing' }] }, tell: 'x' }] };
    expect(saidWaitedFor(draft, 'first-thing')).toBe(true);
    expect(saidWaitedFor(draft, 'first-thing', 'plan')).toBe(true);
    expect(saidWaitedFor(draft, 'first-thing', 'reassess')).toBe(false);
    expect(saidWaitedFor(draft, 'second-thing')).toBe(false);
    expect(saidWaitedFor(base(), 'first-thing')).toBe(false);
  });
});

describe('what a case already has, opened in the form', () => {
  it('shows words no heading offers, and they are offered or taken out only when asked', () => {
    const draft: Draft = { ...withHeading({}, NONE, 'plan', 'A heading', 'first thing'), topics: { 'first-thing': 'first thing', spare: 'a spare thing' } };
    expect(said(draft, NONE).loose).toEqual([{ id: 'spare', label: 'a spare thing', mine: true, known: true }]);
    expect(withoutLoose(draft, NONE, 'first-thing')).toBe(draft);
    expect(withoutLoose(draft, NONE, 'not-there')).toBe(draft);
    expect(said(withOffered(draft, NONE, 0, 'spare'), NONE).loose).toEqual([]);
    expect(withoutLoose(draft, NONE, 'spare').topics).toEqual({ 'first-thing': 'first thing' });
  });

  it('shows a thing nobody has words for, and one that stands in place of the library’s', () => {
    const s = scenario();
    const brought = brings(s, shipped())!;
    const draft: Draft = { statements: [{ kind: 'plan', heading: 'A heading', topics: ['nowhere', 'hypotension'] }], topics: { hypotension: 'made-up words in its place' } };
    expect(said(draft, brought).headings.at(-1)!.topics).toEqual([
      { id: 'nowhere', label: '', mine: false, known: false },
      { id: 'hypotension', label: 'made-up words in its place', mine: true, known: true, inPlaceOf: brought.topics.hypotension },
    ]);
    // The library's own headings read the case's words too, as the station does.
    expect(said(draft, brought).headings[0].topics.find((t) => t.id === 'hypotension')!.label).toBe('made-up words in its place');
  });

  it('keeps the case’s words in place of the library’s while a library heading still offers the thing', () => {
    const s = scenario();
    const brought = brings(s, shipped())!;
    const words = { hypotension: 'made-up words in its place' };
    const draft: Draft = { ...shipped(), statements: [{ kind: 'plan', heading: 'A heading', topics: ['hypotension', 'drug_effect'] }], topics: words };
    // Taken off the case's heading, the words stay: the library's heading reads them.
    const off = withoutSaid(draft, brought, 0, 'hypotension');
    expect(off.statements).toEqual([{ kind: 'plan', heading: 'A heading', topics: ['drug_effect'] }]);
    expect(off.topics).toEqual(words);
    expect(said(off, brought).headings[0].topics.find((t) => t.id === 'hypotension')!.label).toBe('made-up words in its place');
    expect(said(off, brought).loose).toEqual([]);
    // So does taking the whole heading out.
    const gone = withoutHeading(draft, brought, 0);
    expect(gone.statements).toBeUndefined();
    expect(gone.topics).toEqual(words);
    expect(stands(s, gone).view!.statements[0].topics.find((t) => t.id === 'hypotension')!.label).toBe('made-up words in its place');
    // And they are not offered as words nobody reads.
    expect(withoutLoose(gone, brought, 'hypotension')).toBe(gone);
    // While the library is not known nothing is taken out blind.
    const mine = withSaid(withHeading({}, NONE, 'plan', 'A heading', 'first thing'), NONE, 0, 'second thing');
    expect(withoutSaid(mine, undefined, 0, 'first-thing').topics).toEqual({ 'first-thing': 'first thing', 'second-thing': 'second thing' });
    expect(withoutHeading(mine, undefined, 0).topics).toEqual({ 'first-thing': 'first thing', 'second-thing': 'second thing' });
    expect(withoutLoose(withoutHeading(mine, undefined, 0), undefined, 'first-thing')).toEqual(withoutHeading(mine, undefined, 0));
  });

  it('leaves alone a heading that is not written as one, and edits the others by their own place', () => {
    const odd = { kind: 'plan', heading: 'Kept as written', topics: ['a'], extra: true };
    const draft: Draft = { statements: [odd, { kind: 'reassess', heading: 'Fine', topics: ['a'] }], topics: { a: 'a thing' } };
    const shown = said(draft, NONE);
    expect(shown.readable).toBe(true);
    expect(shown.headings.map((h) => [h.at, h.readable, h.heading])).toEqual([
      [0, false, 'Kept as written'],
      [1, true, 'Fine'],
    ]);
    expect(shown.loose).toEqual([]);
    expect(withHeadingWords(draft, 0, 'x')).toBe(draft);
    expect(withHeadingKind(draft, NONE, 0, 'recognise')).toBe(draft);
    expect(withSaid(draft, NONE, 0, 'x')).toBe(draft);
    expect(withoutHeading(draft, NONE, 0)).toBe(draft);
    expect(kindsFree(draft, NONE)).toEqual(['recognise', 'differential']);
    const next = withSaid(draft, NONE, 1, 'another thing');
    expect((next.statements as unknown[])[0]).toBe(odd);
    expect((next.statements as { topics: string[] }[])[1].topics).toEqual(['a', 'another-thing']);
    // Taking the readable one out keeps the words the unread one lists.
    expect(withoutHeading(draft, NONE, 1)).toEqual({ statements: [odd], topics: { a: 'a thing' } });
  });

  it('changes nothing where the headings are not a list or the words not a record', () => {
    for (const odd of [{ statements: 7 }, { statements: {} }, { topics: ['x'] }, { topics: 7, statements: [{ kind: 'plan', heading: 'H', topics: ['a'] }] }] as Draft[]) {
      expect(said(odd, NONE).readable).toBe(false);
      expect(said(odd, NONE).headings.every((h) => !h.readable)).toBe(true);
      expect(withHeading(odd, NONE, 'recognise', 'Heading', 'thing')).toBe(odd);
      expect(withHeadingWords(odd, 0, 'x')).toBe(odd);
      expect(withSaid(odd, NONE, 0, 'x')).toBe(odd);
      expect(withOffered(odd, NONE, 0, 'a')).toBe(odd);
      expect(withoutSaid(odd, NONE, 0, 'a')).toBe(odd);
      expect(withoutHeading(odd, NONE, 0)).toBe(odd);
      expect(withoutLoose(odd, NONE, 'a')).toBe(odd);
      expect(() => saidWaitedFor(odd, 'a')).not.toThrow();
    }
    // Words that are not words are shown as written and not written over or taken out.
    const mixed: Draft = { statements: [{ kind: 'plan', heading: 'H', topics: ['a', 'b'] }], topics: { a: { not: 'words' }, b: 'b thing' } };
    expect(said(mixed, NONE).headings[0].topics[0]).toEqual({ id: 'a', label: '', mine: true, known: true, written: true });
    expect(withSaidWords(mixed, 'a', 'x')).toBe(mixed);
    expect(withoutSaid(mixed, NONE, 0, 'a').topics).toEqual({ a: { not: 'words' }, b: 'b thing' });
  });

  it('the bundled case is the same after a thing is added and taken off again', () => {
    const s = scenario();
    const before = shipped();
    const brought = brings(s, before)!;
    let draft = withHeading(before, brought, 'plan', 'A made-up heading', 'a made-up thing');
    draft = withSaid(draft, brought, 0, 'another made-up thing');
    draft = withStep(draft, newStepId('A made-up step', draft, brought)!, 'A made-up step');
    draft = reopened(draft);
    draft = withoutStep(draft, 'a-made-up-step');
    draft = withoutSaid(draft, brought, 0, 'another-made-up-thing');
    draft = withoutHeading(draft, brought, 0);
    expect(draft).toEqual(before);
    expect(stands(s, draft).errors).toEqual([]);
  });
});
