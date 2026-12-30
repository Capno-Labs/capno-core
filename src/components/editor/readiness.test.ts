import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { lintScenario } from '@/lib/engine/lint';
import { validateScenario } from '@/lib/engine/schema';
import type { Scenario } from '@/lib/engine/types';
import { BUILT_IN_SCENARIOS } from '@/lib/scenarios/registry';
import { BUILT_IN_LIBRARY, caseFileFor } from '@/lib/rules/builtin';
import { standing, type Draft } from '@/lib/rules/case';
import { itemsFor, plainMessage, readinessItems, ruleItems, ruleProblems, sourceItems } from './readiness';
import { blankScenario, STARTING_TEXT, startingText } from './startingText';

const anaphylaxis = () =>
  JSON.parse(JSON.stringify(BUILT_IN_SCENARIOS.find((s) => s.id === 'anaphylaxis'))) as Scenario;

const check = (s: Scenario) => readinessItems(s, validateScenario(s).errors, lintScenario(s));
const at = (s: Scenario, path: string) => check(s).find((item) => item.path === path);

/** Nothing a reader of the form could not make sense of. */
const RAW = /\b(events|phases|expectedActions|rubric|baselineVitals|tags)\.\w|Too small|Too big|Invalid input|Invalid option|received|[<>]=?\s*\d|\bid\b/;

describe('readiness checklist', () => {
  it('has nothing to fix in any built-in case', () => {
    for (const s of BUILT_IN_SCENARIOS) {
      expect(check(s).filter((item) => item.level === 'fix'), s.id).toEqual([]);
    }
  });

  it('names a plain field by its label', () => {
    const s = anaphylaxis();
    s.title = '';
    expect(at(s, 'title')).toMatchObject({
      level: 'fix',
      section: 'basics',
      where: 'Title',
      field: 'Title',
      message: 'This cannot be blank.',
    });
  });

  it('names a starting vital and says the limit', () => {
    const s = anaphylaxis();
    s.baselineVitals.hr = 400;
    expect(at(s, 'baselineVitals.hr')).toMatchObject({
      section: 'start',
      where: 'Heart rate',
      message: 'Must be 300 or less.',
    });
  });

  it('explains the pulse-pressure rule without field keys', () => {
    const s = anaphylaxis();
    s.baselineVitals.dbp = s.baselineVitals.sbp;
    const item = at(s, 'baselineVitals.dbp');
    expect(item?.where).toBe('Diastolic BP');
    expect(item?.message).toMatch(/^Diastolic BP must be at least \d+ mmHg below systolic BP\.$/);
  });

  it('names an event by its label and points at its card', () => {
    const s = anaphylaxis();
    const i = s.events.findIndex((e) => e.effects.some((fx) => fx.vitals));
    s.events[i].effects[0].vitals = { ...s.events[i].effects[0].vitals, hr: 999 };
    const item = check(s).find((x) => x.path === `events.${i}.effects.0.vitals.hr`);
    expect(item).toMatchObject({
      level: 'fix',
      section: 'progression',
      anchorId: `event-${s.events[i].id}`,
      field: 'Heart rate',
    });
    expect(item?.where).toContain(`“${s.events[i].label}”`);
    expect(item?.where).toContain('Heart rate');
  });

  it('says which change when an event has several', () => {
    const s = anaphylaxis();
    s.events[0].effects = [{}, { overSec: -5 }];
    expect(at(s, 'events.0.effects.1.overSec')).toMatchObject({ field: 'Takes', message: 'Must be 0 or more.' });
    expect(at(s, 'events.0.effects.1.overSec')?.where).toContain('(change 2)');
  });

  it('still places an unnamed phase, event or action', () => {
    const s = anaphylaxis();
    s.phases[1].label = '';
    s.events[2].label = '';
    s.expectedActions[0].label = '';
    expect(at(s, 'phases.1.label')).toMatchObject({ where: 'Phase 2, name', anchorId: `phase-${s.phases[1].id}` });
    expect(at(s, 'events.2.label')).toMatchObject({ where: 'An unnamed event, What happens', field: 'What happens' });
    expect(at(s, 'expectedActions.0.label')).toMatchObject({
      where: 'An unnamed action',
      anchorId: `action-${s.expectedActions[0].id}`,
    });
  });

  it('sends scoring problems to Review & publish', () => {
    const s = anaphylaxis();
    s.rubric[0].actionIds.push('no-such-action');
    const item = check(s).find((x) => x.path.startsWith('rubric.0.actionIds'));
    expect(item).toMatchObject({ level: 'fix', section: 'review', anchorId: 'rubric-0' });
    expect(item?.where).toBe(`Scoring category “${s.rubric[0].label}”`);
    expect(item?.message).toContain('no longer exists');
  });

  it('turns authoring notes into "worth a look" items on their event', () => {
    const s = anaphylaxis();
    s.events[1].phaseHint = 'no-such-phase';
    s.events[1].autoAtSec = s.estimatedMinutes * 60 + 60;
    const items = check(s).filter((x) => x.path.startsWith('events.1.'));
    expect(items.map((x) => x.level)).toEqual(['look', 'look']);
    expect(items.map((x) => x.field)).toEqual(['Phase', 'At']);
    expect(itemsFor(check(s), 'progression')).toEqual(expect.arrayContaining(items));
  });

  it('never shows a JSON path or a schema phrase', () => {
    const s = anaphylaxis();
    s.title = '';
    s.summary = '';
    s.tags.trainingLevels = [];
    s.tags.topics = [];
    s.learningObjectives = [];
    s.patient.name = '';
    s.patient.age = 300;
    s.patient.airway.mallampati = 7 as never;
    s.baselineVitals.spo2 = 140;
    s.baselineVitals.rhythm = 'nonsense' as never;
    s.monitoring = { nibpIntervalSec: 5 };
    s.phases[0].label = '';
    s.events[0].label = '';
    s.events[0].autoAtSec = -1;
    s.events[1].category = 'nope' as never;
    s.events[1].actionIds = ['gone'];
    s.events[2].id = s.events[1].id;
    s.expectedActions[0].points = 1.5;
    s.expectedActions[1].phase = 'gone';
    s.rubric[0].label = '';
    s.version = '';
    const items = check(s).filter((x) => x.level === 'fix');
    // Cross-reference checks only run once the shape is valid; they are covered below.
    expect(items.length).toBeGreaterThanOrEqual(15);
    for (const item of items) {
      expect(item.section, item.path).not.toBeNull();
      expect(`${item.where} — ${item.message}`, item.path).not.toMatch(RAW);
      expect(item.where, item.path).not.toBe(item.path);
    }
  });

  it('explains broken links between events, actions and phases', () => {
    const s = anaphylaxis();
    s.events[1].actionIds = ['gone'];
    s.events[2].id = s.events[1].id;
    s.expectedActions[1].phase = 'gone';
    const items = check(s).filter((x) => x.level === 'fix');
    expect(items).toHaveLength(3);
    for (const item of items) expect(`${item.where} — ${item.message}`, item.path).not.toMatch(RAW);
    expect(at(s, 'expectedActions.1.phase')).toMatchObject({ field: 'Phase' });
  });

  it('keeps a message it does not know, as a sentence', () => {
    expect(plainMessage('high limit must be above the low limit')).toBe('High limit must be above the low limit.');
  });

  it('keeps pathless problems, with no section', () => {
    const [item] = readinessItems(anaphylaxis(), ['Invalid JSON: Unexpected token }'], []);
    expect(item).toMatchObject({ level: 'fix', section: null, message: 'Invalid JSON: Unexpected token }.' });
  });
});

/**
 * plainMessage reads zod's English wording, so each pattern is checked here
 * against a message zod itself produces for that rule — not a copied string.
 */
describe('plainMessage against what zod emits', () => {
  const messageOf = (schema: z.ZodTypeAny, input: unknown): string => {
    const result = schema.safeParse(input);
    if (result.success) throw new Error('expected the input to be rejected');
    return result.error.issues[0].message;
  };

  it.each<[string, z.ZodTypeAny, unknown, string]>([
    ['blank text', z.string().min(1), '', 'This cannot be blank.'],
    ['text too short', z.string().min(3), 'a', 'Must be at least 3 characters.'],
    ['text too long', z.string().max(5), 'abcdefgh', 'Must be 5 characters or fewer.'],
    ['empty list', z.array(z.string()).min(1), [], 'Add at least one.'],
    ['list too short', z.array(z.string()).min(2), ['a'], 'Add at least 2.'],
    ['list too long', z.array(z.string()).max(1), ['a', 'b'], 'No more than 1 allowed.'],
    ['number below a floor', z.number().min(30), 1, 'Must be 30 or more.'],
    ['number below a negative floor', z.number().min(-5), -9, 'Must be -5 or more.'],
    ['number above a ceiling', z.number().max(250), 999, 'Must be 250 or less.'],
    ['number above a decimal ceiling', z.number().max(0.5), 2, 'Must be 0.5 or less.'],
    ['number not positive', z.number().positive(), 0, 'Must be more than 0.'],
    ['number not under a limit', z.number().lt(10), 10, 'Must be less than 10.'],
    ['fraction where a whole number is needed', z.number().int(), 1.5, 'Must be a whole number.'],
    ['missing number', z.number(), undefined, 'A value is needed here.'],
    ['cleared number field (NaN)', z.number(), Number.NaN, 'A value is needed here.'],
    ['null text', z.string(), null, 'A value is needed here.'],
    ['missing field', z.object({ a: z.string() }), {}, 'A value is needed here.'],
    ['infinite number', z.number(), Number.POSITIVE_INFINITY, 'Must be a number.'],
    [
      'value outside a short list of allowed numbers',
      z.union([z.literal(1), z.literal(2)]),
      7,
      'This is not one of the available choices. Pick one from the list.',
    ],
    [
      'value outside a list of choices',
      z.enum(['a', 'b']),
      'c',
      'This is not one of the available choices. Pick one from the list.',
    ],
  ])('%s', (_name, schema, input, plain) => {
    expect(plainMessage(messageOf(schema, input))).toBe(plain);
  });

  it('uses the list-specific wording for the two tag lists', () => {
    const empty = messageOf(z.array(z.string()).min(1), []);
    expect(plainMessage(empty, 'tags.trainingLevels')).toBe('Pick at least one training level.');
    expect(plainMessage(empty, 'tags.topics')).toBe('Pick a curriculum area or add a topic.');
  });

  it('passes a message it does not know through as a sentence', () => {
    expect(plainMessage('something unexpected')).toBe('Something unexpected.');
  });
});

describe('a fault no field of the form reaches', () => {
  const apply = (s: Scenario, patch: Partial<Scenario>): Scenario => ({ ...s, ...patch });

  it('never sends anyone to the JSON: every message of every fault says what to do on the form', () => {
    const s = anaphylaxis();
    s.events[1].actionIds = ['gone'];
    s.events[2].id = s.events[1].id;
    s.expectedActions[1].phase = 'gone';
    s.rubric[0].actionIds = [...s.rubric[0].actionIds, 'gone'];
    const items = check(s);
    expect(items.filter((x) => x.level === 'fix').length).toBeGreaterThanOrEqual(4);
    for (const item of items) expect(item.message, item.path).not.toMatch(/JSON/i);
  });

  it('two events with one ID: the checklist gives the second its own, and the case is sound again', () => {
    const s = anaphylaxis();
    s.events[2].id = s.events[1].id;
    const item = check(s).find((x) => x.path === 'events.2.id')!;
    expect(item.message).toBe(`Another event has the same ID (“${s.events[1].id}”), so the case cannot tell them apart. “Give it its own ID” puts this one right.`);
    expect(item.fix?.label).toBe('Give it its own ID');
    const next = apply(s, item.fix!.patch);
    expect(new Set(next.events.map((e) => e.id)).size).toBe(next.events.length);
    expect(next.events[1]).toEqual(s.events[1]);
    expect({ ...next.events[2], id: '' }).toEqual({ ...s.events[2], id: '' });
    expect(validateScenario(next).ok).toBe(true);
    expect(check(next).filter((x) => x.level === 'fix')).toEqual([]);
  });

  it('an event linked to an action that is gone: the checklist takes that link off and keeps the others', () => {
    const s = anaphylaxis();
    const real = s.expectedActions[0].id;
    s.events[1].actionIds = [real, 'gone'];
    s.events[3].actionIds = ['gone'];
    const first = check(s).find((x) => x.path.startsWith('events.1.actionIds'))!;
    expect(first.message).toBe('It is linked to an action that no longer exists. “Remove the link” puts this one right.');
    expect(first.fix?.label).toBe('Remove the link');
    let next = apply(s, first.fix!.patch);
    expect(next.events[1].actionIds).toEqual([real]);
    // Each fix is its own event's: the other is still to do.
    const second = check(next).find((x) => x.path.startsWith('events.3.actionIds'))!;
    next = apply(next, second.fix!.patch);
    expect(next.events[3]).not.toHaveProperty('actionIds');
    expect(check(next).filter((x) => x.level === 'fix')).toEqual([]);
  });

  it('the sentence read where the checklist’s fixes are not offered names no button', () => {
    // The run-sheet review reads the same sentences and has no such buttons.
    expect(plainMessage('duplicate event id "x"')).toBe('Another event has the same ID (“x”), so the case cannot tell them apart.');
    expect(plainMessage('event references unknown action "gone"')).toBe('It is linked to an action that no longer exists.');
  });

  it('a fault the form does reach offers no fix of the checklist’s own', () => {
    const s = anaphylaxis();
    s.title = '';
    s.expectedActions[1].phase = 'gone';
    expect(check(s).filter((x) => x.level === 'fix').every((x) => x.fix === undefined)).toBe(true);
  });
});

describe('the text a new case starts with', () => {
  it('is flagged field by field on a new case, as worth a look and never as a fault', () => {
    const s = blankScenario();
    expect(startingText(s).map((x) => x.path)).toEqual(['title', 'summary', 'learningObjectives.0', 'expectedActions.0.label']);
    const flagged = check(s).filter((x) => x.message.startsWith('This is still the text a new case starts with'));
    expect(flagged.map((x) => [x.level, x.section, x.where])).toEqual([
      ['look', 'basics', 'Title'],
      ['look', 'basics', 'Summary'],
      ['look', 'basics', 'Objectives'],
      ['look', 'progression', 'Action “Example expected action”'],
    ]);
    expect(flagged[3].anchorId).toBe('action-example-action');
    expect(check(s).filter((x) => x.level === 'fix')).toEqual([]);
  });

  it('is what a new case really starts with: the words are the editor’s own', () => {
    const s = blankScenario();
    expect([s.title, s.summary, s.learningObjectives[0], s.expectedActions[0].label]).toEqual(Object.values(STARTING_TEXT));
  });

  it('goes from the list as each field is written, and no bundled case has any', () => {
    const s = blankScenario();
    s.title = 'A case of my own';
    s.expectedActions[0].label = 'Call for help';
    expect(startingText(s).map((x) => x.path)).toEqual(['summary', 'learningObjectives.0']);
    s.summary = `  ${STARTING_TEXT.summary} `;
    expect(startingText(s).map((x) => x.path)).toContain('summary');
    for (const bundled of BUILT_IN_SCENARIOS) expect(startingText(bundled), bundled.id).toEqual([]);
  });
});

describe('rules that do not run', () => {
  const induction = () => JSON.parse(JSON.stringify(BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension'))) as Scenario;
  const stands = (s: Scenario) => standing(caseFileFor(s) as Draft, s, BUILT_IN_LIBRARY);

  it('are nothing to list when the case has none, or when they run', () => {
    const s = induction();
    expect(ruleItems(s, null)).toEqual([]);
    s.rules = { ends: [{ outcome: 'time', when: { atScenarioEnd: true } }] };
    expect(ruleItems(s, stands(s))).toEqual([]);
  });

  it('are listed one by one, each where the Learner station step shows it, with its row to show', () => {
    const s = induction();
    // Made up for the test: rules that name things the case does not have.
    s.rules = {
      actions: { 'verify-iv': { done: { step: 'made_up_step' } } },
      events: [{ fire: 'surgical-incision', when: { give: 'made_up_drug' } }],
      ends: [{ outcome: 'time', when: { atScenarioEnd: true } }],
    };
    const items = ruleItems(s, stands(s));
    expect(items.map((x) => [x.level, x.section, x.where, x.selector])).toEqual([
      ['look', 'rules', `What sets off “${s.events.find((e) => e.id === 'surgical-incision')!.label}”`, '[data-event="surgical-incision"]'],
      ['look', 'rules', `What counts as “${s.expectedActions.find((a) => a.id === 'verify-iv')!.label}”`, '[data-action="verify-iv"]'],
    ]);
    expect(items[0].message).toBe('The rules do not run until this is put right. "made_up_drug" is not one of the case\'s medications.');
    for (const item of items) expect(`${item.where} — ${item.message}`).not.toMatch(/\b(events|actions|phases)\.\w|JSON/);
  });

  it('a wrong shape is said in the form’s words, not the schema’s', () => {
    const s = induction();
    s.rules = { actions: { 'verify-iv': { done: { total: 'made_up_drug', unit: 'mg', gte: 'lots' } } } };
    const items = ruleItems(s, stands(s));
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(item.message).toBe('The rules do not run until this is put right. This part is not written in a way the rules can read.');
      expect(item.where).toBe(`What counts as “${s.expectedActions.find((a) => a.id === 'verify-iv')!.label}”`);
    }
  });

  it('an id that could not stand in a selector gives the item no row to show', () => {
    const s = induction();
    s.expectedActions[1].id = 'made"up]';
    s.rules = { actions: { 'made"up]': { done: { step: 'made_up_step' } } } };
    const items = ruleItems(s, stands(s));
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((x) => x.selector === undefined)).toBe(true);
  });

  it('past a dozen, the rest are counted and not listed', () => {
    const s = induction();
    s.rules = { actions: Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`made-up-${i}`, { done: { calledForHelp: true } }])) };
    const items = ruleItems(s, stands(s));
    expect(items).toHaveLength(13);
    expect(items.at(-1)!.message).toBe('And 3 more to put right in the rules.');
    expect(ruleProblems(s, stands(s)).more).toBe(3);
    expect(ruleProblems(s, stands(s)).problems).toHaveLength(12);
  });

  it('the learner-station form’s own card is told each problem with its place, its words and its row', () => {
    const s = induction();
    // Made up for the test, as above.
    s.rules = {
      actions: { 'verify-iv': { done: { step: 'made_up_step' } } },
      events: [{ fire: 'surgical-incision', when: { give: 'made_up_drug' } }],
      ends: [{ outcome: 'time', when: { atScenarioEnd: true } }],
    };
    expect(ruleProblems(s, stands(s))).toEqual({
      problems: [
        {
          where: `What sets off “${s.events.find((e) => e.id === 'surgical-incision')!.label}”`,
          what: '"made_up_drug" is not one of the case\'s medications.',
          selector: '[data-event="surgical-incision"]',
        },
        {
          where: `What counts as “${s.expectedActions.find((a) => a.id === 'verify-iv')!.label}”`,
          what: '"made_up_step" is not one of the case\'s steps.',
          selector: '[data-action="verify-iv"]',
        },
      ],
      more: 0,
    });
    expect(ruleProblems(s, null)).toEqual({ problems: [], more: 0 });
  });

  it('a library item the app does not have is a problem with no row to show', () => {
    const s = induction();
    s.rules = { use: ['no/such-item'] };
    expect(ruleProblems(s, stands(s)).problems).toEqual([{ where: 'From the library', what: 'The library has no "no/such-item".' }]);
  });

  it('a part with a name the rules do not know is named, so a misspelling can be found', () => {
    const s = induction();
    s.rules = { actoins: {}, use: [] };
    expect(ruleProblems(s, stands(s)).problems).toEqual([
      { where: 'This case', what: 'It has a part named “actoins”, which the rules do not know. Check the spelling, or take it out.' },
    ]);
    s.rules = { actoins: {}, evnets: [] };
    expect(ruleProblems(s, stands(s)).problems[0].what).toBe(
      'It has parts named “actoins”, “evnets”, which the rules do not know. Check the spelling, or take them out.',
    );
  });

  it('a list that is too long is said as a size', () => {
    const s = induction();
    s.rules = { opening: Array.from({ length: 13 }, (_, i) => ({ text: `Line ${i + 1}, made up for the test` })) };
    expect(ruleProblems(s, stands(s)).problems).toEqual([{ where: 'The opening for learners', what: 'No more than 12 allowed.' }]);
  });

  it('one place said several times over by the checker is listed once', () => {
    const s = induction();
    // A prompt written with the wrong parts: the checker has four things to say of it.
    s.rules = { actions: { 'verify-iv': { done: { calledForHelp: true }, hints: [{ after: 'soon', text: '' }] } } };
    const raw = stands(s).errors;
    expect(raw.length).toBeGreaterThan(1);
    const { problems, more } = ruleProblems(s, stands(s));
    expect(new Set(problems.map((p) => `${p.where}|${p.what}`)).size).toBe(problems.length);
    expect(problems.length).toBeLessThan(raw.length);
    expect(more).toBe(0);
  });

  it('two rows with the same label and the same problem are two problems, each with its own row', () => {
    const s = induction();
    // Made up for the test: two actions and two events given one label each.
    s.expectedActions[1].label = s.expectedActions[0].label;
    s.events[1].label = s.events[0].label;
    const [a, b] = s.expectedActions.map((x) => x.id);
    const [e, f] = s.events.map((x) => x.id);
    s.rules = {
      actions: { [a]: { done: { step: 'made_up_step' } }, [b]: { done: { step: 'made_up_step' } } },
      events: [
        { fire: e, when: { give: 'made_up_drug' } },
        { fire: f, when: { give: 'made_up_drug' } },
      ],
    };
    const selectors = ruleProblems(s, stands(s)).problems.map((p) => p.selector);
    expect(selectors.sort()).toEqual([`[data-action="${a}"]`, `[data-action="${b}"]`, `[data-event="${e}"]`, `[data-event="${f}"]`].sort());
    expect(ruleItems(s, stands(s)).map((x) => x.selector).sort()).toEqual(selectors.sort());
  });
});

describe('a drug of the case’s own with no source', () => {
  // Made up for the test: "Fixture drug" is not a drug and its numbers are arbitrary.
  const drug = { label: 'Fixture drug', class: 'fixture-drug', unit: 'mg', syringe: { perMl: 3, presets: [], step: 1, color: '#123abc' } };

  it('is worth a look on the Learner station step, with its row to show, and never something to fix', () => {
    expect(sourceItems({ medications: { 'fixture-drug': drug } })).toEqual([
      {
        level: 'look',
        section: 'rules',
        path: 'rules',
        where: 'Learner station, “Fixture drug”',
        message: 'This drug of the case’s own has no source yet. Write where its strength and amounts come from before learners use it.',
        selector: '[data-own-drug="fixture-drug"]',
      },
    ]);
  });

  it('is not listed once a source is written, nor for a case with no rules or none of its own drugs', () => {
    expect(sourceItems({ medications: { 'fixture-drug': { ...drug, note: 'made-up/source' } } })).toEqual([]);
    expect(sourceItems({ medications: { 'fixture-drug': { ...drug, note: '  ' } } })).toHaveLength(1);
    for (const rules of [undefined, null, [], 'text', {}, { use: ['shelves/standard'] }]) expect(sourceItems(rules)).toEqual([]);
  });

  it('names one with no name, and gives no row for an id that cannot stand in a selector', () => {
    const [item] = sourceItems({ medications: { 'Not "an" id': { ...drug, label: ' ' } } });
    expect(item.where).toBe('Learner station, a drug of this case’s own');
    expect(item).not.toHaveProperty('selector');
  });
});
