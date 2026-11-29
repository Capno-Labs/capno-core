import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { lintScenario } from '@/lib/engine/lint';
import { validateScenario } from '@/lib/engine/schema';
import type { Scenario } from '@/lib/engine/types';
import { BUILT_IN_SCENARIOS } from '@/lib/scenarios/registry';
import { itemsFor, plainMessage, readinessItems } from './readiness';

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
