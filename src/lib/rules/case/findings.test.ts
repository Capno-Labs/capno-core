import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../engine/types';
import { BUILT_IN_SCENARIOS } from '../../scenarios/registry';
import { BUILT_IN_LIBRARY, caseFileFor, shippedRulesFor } from '../builtin';
import { standing, type Draft } from './author';
import { broughtBy, MOST_OTHER_ANSWERS, newQuestionId, questionId, questions, speakers, waitedFor, withAnswer, withoutAnswer, withoutQuestion, withQuestion, withSpeaker } from './findings';

/**
 * The edits an authoring form makes to what learners can ask and are told.
 * Every question, answer and name below is made up for the test: none is
 * clinical content, and none is in the app.
 */

const scenario = (): Scenario => JSON.parse(JSON.stringify(BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension'))) as Scenario;
/** The case whole, as the editor checks it. */
const stands = (s: Scenario, rules: Draft) => standing(caseFileFor({ ...s, rules }) as Draft, s, BUILT_IN_LIBRARY);
/** What the library items a case names bring it, as the form asks for it. */
const brings = (s: Scenario, rules: Draft) => broughtBy(caseFileFor({ ...s, rules }) as Draft, BUILT_IN_LIBRARY);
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

describe('a question written into a case', () => {
  it('goes in last, stands, and is on the station by its words', () => {
    const s = scenario();
    const before = frozen(shipped());
    const had = Object.keys(stands(s, before).file!.findings);
    const draft = withQuestion(before, 'made-up-question', { label: 'A made-up question', tell: 'A made-up answer.' });
    const now = stands(s, draft);
    expect(now.errors).toEqual([]);
    expect(Object.keys(now.file!.findings)).toEqual([...had, 'made-up-question']);
    expect(now.view!.findings.at(-1)).toEqual({ id: 'made-up-question', label: 'A made-up question' });
    // Nothing else in the case is touched.
    const { findings: _a, ...rest } = draft;
    const { findings: _b, ...was } = before;
    expect(rest).toEqual(was);
  });

  it('is changed a field at a time, and what it had besides stays', () => {
    let draft: Draft = { findings: { q: { label: 'First words', tell: 'First answer', note: 'A note of the author’s', instead: [{ when: { calledForHelp: true }, tell: 'Then this' }] } } };
    draft = withQuestion(draft, 'q', { label: 'Second words' });
    draft = withQuestion(draft, 'q', { tell: 'Second answer' });
    expect(draft.findings).toEqual({
      q: { label: 'Second words', tell: 'Second answer', note: 'A note of the author’s', instead: [{ when: { calledForHelp: true }, tell: 'Then this' }] },
    });
  });

  it('is given to someone, and taken back from them', () => {
    let draft: Draft = { cast: { helper: 'A made-up helper' }, findings: { q: { label: 'Words', tell: 'Answer' } } };
    draft = withQuestion(draft, 'q', { speaker: 'helper' });
    expect((draft.findings as Record<string, { speaker?: string }>).q.speaker).toBe('helper');
    expect(stands(scenario(), draft).errors).toEqual([]);
    draft = withQuestion(draft, 'q', { speaker: undefined });
    expect(draft.findings).toEqual({ q: { label: 'Words', tell: 'Answer' } });
  });

  it('with someone the case has not named does not stand, and says who', () => {
    const draft = withQuestion({ findings: { q: { label: 'Words', tell: 'Answer' } } }, 'q', { speaker: 'nobody-here' });
    expect(stands(scenario(), draft).errors.join('\n')).toContain('"nobody-here" is not one of the case\'s cast');
  });

  it('is taken out, and the last one takes the list with it', () => {
    const draft: Draft = { use: [], findings: { a: { label: 'A', tell: 'a' }, b: { label: 'B', tell: 'b' } } };
    const one = withoutQuestion(draft, 'a');
    expect(one.findings).toEqual({ b: { label: 'B', tell: 'b' } });
    expect(withoutQuestion(one, 'b')).toEqual({ use: [] });
    expect(withoutQuestion(one, 'not-there')).toBe(one);
  });

  it('survives a draft that is not what the format expects', () => {
    for (const odd of [{ findings: 7 }, { findings: ['x'] }, { findings: null }, {}] as Draft[]) {
      expect(() => withQuestion(odd, 'q', { label: 'Words', tell: 'Answer' })).not.toThrow();
      expect(withQuestion(odd, 'q', { label: 'Words', tell: 'Answer' }).findings).toEqual({ q: { label: 'Words', tell: 'Answer' } });
      expect(withoutQuestion(odd, 'q')).toBe(odd);
      expect(withAnswer(odd, 'q', undefined, { tell: 'x' })).toBe(odd);
      expect(withoutAnswer(odd, 'q', 0)).toBe(odd);
      expect(() => questions(odd, undefined)).not.toThrow();
      expect(waitedFor(odd, 'q', undefined)).toBe(false);
    }
  });
});

describe('another answer, told instead while something is so', () => {
  const base = (): Draft => ({ findings: { q: { label: 'Words', tell: 'Answer' } } });

  it('is added after those there, changed in place, and stands', () => {
    let draft = withAnswer(base(), 'q', undefined, { when: { calledForHelp: true } });
    draft = withAnswer(draft, 'q', 0, { tell: 'A different made-up answer' });
    expect(draft.findings).toEqual({ q: { label: 'Words', tell: 'Answer', instead: [{ when: { calledForHelp: true }, tell: 'A different made-up answer' }] } });
    expect(stands(scenario(), draft).errors).toEqual([]);
    draft = withAnswer(draft, 'q', undefined, { when: { calledForHelp: true }, tell: 'A third' });
    expect((draft.findings as Record<string, { instead: unknown[] }>).q.instead).toHaveLength(2);
  });

  it('half written (no words yet) is kept in the draft and said by the check, not dropped', () => {
    const draft = withAnswer(base(), 'q', undefined, { when: { calledForHelp: true } });
    expect(questions(draft, undefined)[0].instead).toEqual([{ when: { calledForHelp: true }, tell: '' }]);
    expect(stands(scenario(), draft).errors.length).toBeGreaterThan(0);
  });

  it('has its own speaker, which the question’s does not give it', () => {
    let draft: Draft = { cast: { helper: 'A made-up helper' }, ...base() };
    draft = withAnswer(draft, 'q', undefined, { when: { calledForHelp: true }, tell: 'Then this', speaker: 'helper' });
    expect(questions(draft, undefined)[0]).toMatchObject({ instead: [{ speaker: 'helper' }] });
    expect(questions(draft, undefined)[0].speaker).toBeUndefined();
    draft = withAnswer(draft, 'q', 0, { speaker: undefined });
    expect(questions(draft, undefined)[0].instead[0].speaker).toBeUndefined();
  });

  it('is taken off, and the last one takes the list with it', () => {
    let draft = withAnswer(base(), 'q', undefined, { when: { calledForHelp: true }, tell: 'One' });
    draft = withAnswer(draft, 'q', undefined, { when: { calledForHelp: true }, tell: 'Two' });
    draft = withoutAnswer(draft, 'q', 0);
    expect((draft.findings as Record<string, { instead: { tell: string }[] }>).q.instead.map((o) => o.tell)).toEqual(['Two']);
    expect(withoutAnswer(draft, 'q', 0).findings).toEqual({ q: { label: 'Words', tell: 'Answer' } });
    expect(withoutAnswer(draft, 'q', 5)).toBe(draft);
    expect(withAnswer(draft, 'q', 5, { tell: 'x' })).toBe(draft);
  });

  it('stops at the most the format takes', () => {
    let draft = base();
    for (let i = 0; i < MOST_OTHER_ANSWERS; i += 1) draft = withAnswer(draft, 'q', undefined, { when: { calledForHelp: true }, tell: `Answer ${i + 1}` });
    expect(stands(scenario(), draft).errors).toEqual([]);
    expect(withAnswer(draft, 'q', undefined, { when: { calledForHelp: true }, tell: 'One too many' })).toBe(draft);
  });

  it('is not given to a question the case does not have', () => {
    const draft = base();
    expect(withAnswer(draft, 'other', undefined, { tell: 'x' })).toBe(draft);
  });
});

describe('the questions of a case, as a form lists them', () => {
  it('are in the station’s order: those its library items bring, then its own, each said to be whose it is', () => {
    const s = scenario();
    const draft = withQuestion(shipped(), 'made-up-question', { label: 'A made-up question', tell: 'A made-up answer.' });
    const file = stands(s, draft).file!;
    const all = questions(draft, brings(s, draft));
    expect(all.map((q) => q.id)).toEqual(Object.keys(file.findings));
    expect(all.map((q) => q.mine)).toEqual(Object.keys(file.findings).map((id) => id === 'made-up-question'));
    expect(all.at(-1)).toEqual({ id: 'made-up-question', label: 'A made-up question', tell: 'A made-up answer.', instead: [], mine: true });
    expect(all.filter((q) => !q.mine).length, 'the shipped case has questions from its library').toBeGreaterThan(0);
  });

  it('stay as they are while one of the case’s own is half written and the case cannot be read whole', () => {
    const s = scenario();
    const whole = withQuestion(shipped(), 'made-up-question', { label: 'A made-up question', tell: 'A made-up answer.' });
    const half = withQuestion(whole, 'made-up-question', { tell: '' });
    expect(stands(s, half).file).toBeUndefined();
    expect(brings(s, half)).toEqual(brings(s, whole));
    expect(questions(half, brings(s, half)).map((q) => [q.id, q.mine])).toEqual(questions(whole, brings(s, whole)).map((q) => [q.id, q.mine]));
  });

  it('are the case’s own alone when what the library brings is not known', () => {
    const draft: Draft = { use: ['no/such-item'], findings: { q: { label: '', tell: 7 } } };
    expect(brings(scenario(), draft)).toBeUndefined();
    expect(questions(draft, undefined)).toEqual([{ id: 'q', label: '', tell: '', instead: [], mine: true }]);
  });

  it('one of the case’s own that has the id of a library question says whose place it has taken', () => {
    const s = scenario();
    const brought = brings(s, shipped())!;
    const [libraryId, libraryQuestion] = Object.entries(brought.findings)[0];
    // However it got there: the case file typed by hand, an item put in after the question was written.
    const draft = withQuestion(shipped(), libraryId, { label: 'A made-up question', tell: 'A made-up answer.' });
    const all = questions(draft, brings(s, draft));
    expect(all.filter((q) => q.id === libraryId)).toEqual([
      { id: libraryId, label: 'A made-up question', tell: 'A made-up answer.', instead: [], mine: true, inPlaceOf: libraryQuestion.label },
    ]);
    // And the case whole agrees: the library's answer is not the one told.
    expect(stands(s, draft).file!.findings[libraryId].tell).toBe('A made-up answer.');
  });
});

describe('the order the form lists questions in', () => {
  /** The station's order, from the case compiled as a run would have it. */
  const onStation = (s: Scenario, rules: Draft) => stands(s, rules).view!.findings.map((f) => f.id);
  const listed = (s: Scenario, rules: Draft) => questions(rules, brings(s, rules)).map((q) => q.id);

  it('is the station’s after a question is added and after it is removed', () => {
    const s = scenario();
    const added = withQuestion(shipped(), 'made-up-question', { label: 'A made-up question', tell: 'A made-up answer.' });
    expect(listed(s, added)).toEqual(onStation(s, added));
    expect(listed(s, withoutQuestion(added, 'made-up-question'))).toEqual(onStation(s, shipped()));
  });

  it('is the station’s when one of the case’s own stands in place of a library question: it keeps that one’s place', () => {
    const s = scenario();
    const ids = Object.keys(brings(s, shipped())!.findings);
    expect(ids.length).toBeGreaterThan(1);
    for (const replaced of [ids[0], ids.at(-1)!]) {
      const draft = withQuestion(shipped(), replaced, { label: 'A made-up replacement', tell: 'A made-up answer.' });
      expect(listed(s, draft), replaced).toEqual(onStation(s, draft));
      expect(listed(s, draft), replaced).toEqual(ids);
      expect(questions(draft, brings(s, draft)).find((q) => q.id === replaced)).toMatchObject({ mine: true, inPlaceOf: expect.any(String) });
    }
  });

  it('is the station’s for an id that is a whole number, typed into the case file: it goes first on both', () => {
    const s = scenario();
    const draft = withQuestion(withQuestion(shipped(), 'made-up-question', { label: 'A made-up question', tell: 'Answer.' }), '123', { label: 'One two three', tell: 'Answer.' });
    expect(stands(s, draft).errors).toEqual([]);
    expect(listed(s, draft)).toEqual(onStation(s, draft));
    expect(listed(s, draft)[0]).toBe('123');
  });

  it('a new question is never given such an id, so it goes last where its author put it', () => {
    const s = scenario();
    expect(questionId('123', [])).toBe('question-123');
    expect(questionId('007', ['question-007'])).toBe('question-007-2');
    expect(questionId('12 3', [])).toBe('12-3');
    const id = newQuestionId('123', shipped(), brings(s, shipped()))!;
    const draft = withQuestion(shipped(), id, { label: '123', tell: 'A made-up answer.' });
    expect(listed(s, draft)).toEqual(onStation(s, draft));
    expect(listed(s, draft).at(-1)).toBe(id);
  });
});

describe('a question something waits for', () => {
  const none = { findings: {}, cast: {} };

  it('is said to be waited for, by an action, an event or another question’s answer, and not otherwise', () => {
    const base: Draft = { findings: { q: { label: 'Words', tell: 'Answer' }, r: { label: 'Other words', tell: 'Other answer' } } };
    expect(waitedFor(base, 'q', none)).toBe(false);
    expect(waitedFor({ ...base, actions: { a: { done: { ask: 'q' } } } }, 'q', none)).toBe(true);
    expect(waitedFor({ ...base, actions: { a: { done: { ask: 'q' } } } }, 'r', none)).toBe(false);
    expect(waitedFor({ ...base, events: [{ fire: 'e', when: { all: [{ ask: 'q' }] } }] }, 'q', none)).toBe(true);
    expect(waitedFor(withAnswer(base, 'r', undefined, { when: { ask: 'q' }, tell: 'x' }), 'q', none)).toBe(true);
    // What its own answers wait on is another question's business, not its own.
    expect(waitedFor(withAnswer(base, 'q', undefined, { when: { ask: 'r' }, tell: 'x' }), 'q', none)).toBe(false);
    expect(waitedFor(withAnswer(base, 'q', undefined, { when: { ask: 'r' }, tell: 'x' }), 'r', none)).toBe(true);
    // And where what the library brings is not known, nothing is assumed to come back.
    expect(waitedFor({ ...base, actions: { a: { done: { ask: 'q' } } } }, 'q', undefined)).toBe(true);
  });

  it('is not said of a question whose own other answer waits for it: that answer goes with it', () => {
    const s = scenario();
    const draft = withAnswer(withQuestion(shipped(), 'made-up-question', { label: 'A made-up question', tell: 'A made-up answer.' }), 'made-up-question', undefined, {
      when: { ask: 'made-up-question' },
      tell: 'A made-up answer the second time.',
    });
    expect(stands(s, draft).errors).toEqual([]);
    expect(waitedFor(draft, 'made-up-question', brings(s, draft))).toBe(false);
    // The warning would have been false: the case runs before and after the removal.
    expect(stands(s, withoutQuestion(draft, 'made-up-question')).errors).toEqual([]);
  });

  it('is not said of one that stands in place of a library question: removed, the library’s is there to be asked', () => {
    const s = scenario();
    const [libraryId] = Object.keys(brings(s, shipped())!.findings);
    let draft = withQuestion(shipped(), libraryId, { label: 'A made-up replacement', tell: 'A made-up answer.' });
    draft = withQuestion(draft, 'made-up-question', { label: 'A made-up question', tell: 'A made-up answer.' });
    draft = withAnswer(draft, 'made-up-question', undefined, { when: { ask: libraryId }, tell: 'A made-up answer after the other is asked.' });
    expect(stands(s, draft).errors).toEqual([]);
    expect(waitedFor(draft, libraryId, brings(s, draft))).toBe(false);
    expect(stands(s, withoutQuestion(draft, libraryId)).errors).toEqual([]);
  });

  it('is said where the removal really would stop the rules, and the rules do then stop', () => {
    const s = scenario();
    let draft = withQuestion(shipped(), 'made-up-question', { label: 'A made-up question', tell: 'A made-up answer.' });
    draft = withQuestion(draft, 'another-made-up', { label: 'Another made-up question', tell: 'Another made-up answer.' });
    draft = withAnswer(draft, 'another-made-up', undefined, { when: { ask: 'made-up-question' }, tell: 'A made-up answer after the other is asked.' });
    expect(stands(s, draft).errors).toEqual([]);
    expect(waitedFor(draft, 'made-up-question', brings(s, draft))).toBe(true);
    expect(stands(s, withoutQuestion(draft, 'made-up-question')).errors.join('\n')).toContain('"made-up-question" is not one of the case\'s findings');
  });
});

describe('an id for a new question', () => {
  it('is made from its words, and is not one already taken', () => {
    expect(questionId('A Made-Up question?', [])).toBe('a-made-up-question');
    expect(questionId('A Made-Up question?', ['a-made-up-question'])).toBe('a-made-up-question-2');
    expect(questionId('A Made-Up question?', ['a-made-up-question', 'a-made-up-question-2'])).toBe('a-made-up-question-3');
    // Nothing an id can hold: the word it is given, or "question".
    expect(questionId('¿…?', [])).toBe('question');
    expect(questionId('質問', [], 'person')).toBe('person');
    // Accents are taken off, not turned into hyphens.
    expect(questionId('Éte Über', [])).toBe('ete-uber');
    // Never longer than the format's ids take, also with a number on the end.
    const long = questionId('x'.repeat(200), []);
    expect(long.length).toBe(48);
    expect(questionId('x'.repeat(200), [long]).length).toBeLessThanOrEqual(64);
  });

  it('a word every object has is only ever a key of the case’s own', () => {
    const id = questionId('Constructor', []);
    expect(id).toBe('constructor');
    const draft = withQuestion({}, id, { label: 'Constructor', tell: 'A made-up answer.' });
    expect(questions(draft, { findings: {}, cast: {} })).toEqual([{ id: 'constructor', label: 'Constructor', tell: 'A made-up answer.', instead: [], mine: true }]);
    expect(waitedFor(draft, 'constructor', { findings: {}, cast: {} })).toBe(false);
    expect(withoutQuestion(draft, 'constructor')).toEqual({});
    expect(withoutQuestion({}, 'constructor')).toEqual({});
    expect(stands(scenario(), draft).errors).toEqual([]);
  });

  it('makes a question that stands under it', () => {
    const id = questionId('A made-up question, with punctuation!', []);
    expect(stands(scenario(), withQuestion({}, id, { label: 'A made-up question, with punctuation!', tell: 'Answer' })).errors).toEqual([]);
  });
});

describe('a new question while another is half written', () => {
  it('never takes the id of one a library item brings, whatever state the rest of the case is in', () => {
    const s = scenario();
    const brought = brings(s, shipped())!;
    const [libraryId, libraryQuestion] = Object.entries(brought.findings)[0];

    // With a question half written the case cannot be read whole...
    const half = withQuestion(shipped(), 'made-up-question', { label: 'A made-up question', tell: '' });
    expect(stands(s, half).file).toBeUndefined();
    // ...and the id that is free in the draft alone is the library's.
    expect(questionId(libraryId, Object.keys(half.findings as object))).toBe(libraryId);
    // What the library brings is still known, so a new question gets another.
    const id = newQuestionId(libraryId, half, brings(s, half));
    expect(id).not.toBeNull();
    expect(id).not.toBe(libraryId);
    expect(Object.keys(brought.findings)).not.toContain(id);

    // Both finished, the library's question is still the library's.
    const finished = withQuestion(withQuestion(half, id!, { label: 'Another made-up question', tell: 'Another made-up answer.' }), 'made-up-question', {
      tell: 'A made-up answer.',
    });
    const again = stands(s, finished);
    expect(again.errors).toEqual([]);
    expect(again.file!.findings[libraryId]).toEqual(libraryQuestion);
    expect(questions(finished, brings(s, finished)).some((q) => q.inPlaceOf !== undefined)).toBe(false);
  });

  it('is not named at all while what the library brings is not known', () => {
    const draft: Draft = { use: ['no/such-item'] };
    expect(brings(scenario(), draft)).toBeUndefined();
    expect(newQuestionId('A made-up question', draft, undefined)).toBeNull();
  });

  it('nobody of the scenario’s cast is offered then either, and the case’s own still are', () => {
    const s = scenario();
    s.cast = [{ role: 'Someone Else' }];
    const draft: Draft = { use: ['no/such-item'], cast: { helper: 'A made-up helper' } };
    expect(speakers(draft, undefined, s)).toEqual([{ id: 'helper', name: 'A made-up helper', fromScene: false }]);
    // Half written but with a library that reads, they are offered: naming one cannot collide.
    const half: Draft = { cast: { helper: 'A made-up helper' }, findings: { q: { label: 'Words', tell: '' } } };
    expect(stands(s, half).file).toBeUndefined();
    expect(speakers(half, brings(s, half), s).map((p) => p.id)).toEqual(['helper', 'someone-else']);
  });

  it('someone of the scenario’s cast is not given the id of one a library item’s cast has', () => {
    const s = scenario();
    s.cast = [{ role: 'Helper' }];
    // A library with a cast of its own, made up for the test: the app's has none.
    const library = { 'people/helper': { cast: { helper: 'The library’s helper' } } };
    const draft = { ...(caseFileFor({ ...s, rules: { use: ['people/helper'] } }) as Draft) };
    const brought = broughtBy(draft, library);
    expect(brought?.cast).toEqual({ helper: 'The library’s helper' });
    expect(speakers({ use: ['people/helper'] }, brought, s)).toEqual([
      { id: 'helper', name: 'The library’s helper', fromScene: false },
      { id: 'helper-2', name: 'Helper', fromScene: true },
    ]);
  });
});

describe('every edit', () => {
  it('leaves the draft it was given exactly as it was', () => {
    const draft = frozen<Draft>({
      cast: { helper: 'A made-up helper' },
      findings: { q: { label: 'Words', tell: 'Answer', instead: [{ when: { calledForHelp: true }, tell: 'Then this' }] }, r: { label: 'Other', tell: 'Other' } },
    });
    const was = JSON.stringify(draft);
    expect(() => {
      withQuestion(draft, 'q', { label: 'New words', speaker: 'helper' });
      withQuestion(draft, 'new', { label: 'New', tell: 'New' });
      withoutQuestion(draft, 'q');
      withAnswer(draft, 'q', undefined, { when: { calledForHelp: true }, tell: 'More' });
      withAnswer(draft, 'q', 0, { tell: 'Changed', speaker: 'helper' });
      withoutAnswer(draft, 'q', 0);
      withSpeaker(draft, { id: 'other', name: 'Another made-up person' });
    }).not.toThrow();
    expect(JSON.stringify(draft)).toBe(was);
  });

  it('takes an other answer that is not written as one, and leaves the rest of it', () => {
    const draft: Draft = { findings: { q: { label: 'Words', tell: 'Answer', instead: ['not an answer', { when: { calledForHelp: true }, tell: 'Then this' }] } } };
    const next = withAnswer(draft, 'q', 0, { tell: 'Now it is one' });
    expect((next.findings as Record<string, { instead: unknown[] }>).q.instead).toEqual([{ tell: 'Now it is one' }, { when: { calledForHelp: true }, tell: 'Then this' }]);
  });
});

describe('who can answer', () => {
  it('is the case’s cast, then the scenario’s people the case has not named', () => {
    const s = scenario();
    // Made up for the test.
    s.cast = [{ role: 'A made-up helper' }, { role: 'Someone Else' }, { role: '  ' }];
    const draft: Draft = { cast: { helper: 'A made-up helper' } };
    expect(speakers(draft, brings(s, draft), s)).toEqual([
      { id: 'helper', name: 'A made-up helper', fromScene: false },
      { id: 'someone-else', name: 'Someone Else', fromScene: true },
    ]);
  });

  it('one of the scenario’s is written into the case as they are picked, and then an answer of theirs stands', () => {
    const s = scenario();
    s.cast = [{ role: 'Someone Else' }];
    let draft: Draft = { findings: { q: { label: 'Words', tell: 'Answer' } } };
    const [person] = speakers(draft, brings(s, draft), s);
    draft = withQuestion(withSpeaker(draft, person), 'q', { speaker: person.id });
    expect(draft.cast).toEqual({ 'someone-else': 'Someone Else' });
    expect(stands(s, draft).errors).toEqual([]);
    expect(speakers(draft, brings(s, draft), s)).toEqual([{ id: 'someone-else', name: 'Someone Else', fromScene: false }]);
    // Named already, they keep the name they have.
    expect(withSpeaker(draft, { id: 'someone-else', name: 'Another name' })).toBe(draft);
  });

  it('an id that one of the scenario’s people would take is not taken twice', () => {
    const s = scenario();
    s.cast = [{ role: 'Helper' }];
    const named: Draft = { cast: { helper: 'Somebody the case named' } };
    expect(speakers(named, brings(s, named), s)).toEqual([
      { id: 'helper', name: 'Somebody the case named', fromScene: false },
      { id: 'helper-2', name: 'Helper', fromScene: true },
    ]);
  });
});
