import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { scoreSession, SimulationEngine, type Scenario } from '../../engine';
import scenarioJson from '../../../scenarios/induction-hypotension.json';
import { trayShelves } from '../../station/tray';
import { learnerActionSchema } from '../protocol';
import { lintPack, parsePack, SCRIPTED_PATIENT, type PatientKind } from '../session';
import { at, learner, replaySession, runSession, type RunResult } from '../testkit';
import {
  assembleCase,
  caseLayoutSchema,
  compileCase,
  ENGINE_CUFF_SEC,
  learnerView,
  learnerViewSchema,
  LIMITS,
  loadCase,
  mustCompile,
  OPENING_LIMITS,
  paced,
  STATEMENT_KINDS,
  tooMuch,
  TRAY_LIMITS,
  type Pace,
  type RawCase,
} from './index';

/**
 * EVERYTHING BELOW IS MADE UP FOR THE TEST, NOT TEACHING CONTENT.
 *
 * The library and the cases here exist to exercise the format and the
 * compiler. Their medications are not medications ("Test pressor"), and
 * every strength, amount, band, share, limit, range and time in them is an
 * arbitrary number chosen to be easy to tell apart in a test. None of it
 * is a dose, a threshold or a criterion anyone should teach or learn from.
 *
 * The one real thing is the scenario: the app's own induction-hypotension
 * scenario, unmodified, whose event, phase and expected-action ids the
 * case names.
 *
 * Simulation only — not for clinical use.
 */
const scenario = scenarioJson as unknown as Scenario;

/** Untyped on purpose: a test that breaks a case in one place has to reach
 *  into it. */
type Loose = Record<string, any>;

/** A made-up library: items a case can `use`, by made-up ids. */
const LIBRARY: Record<string, unknown> = {
  'made-up/pressor': {
    label: 'Made-up pressor',
    note: 'Made up for the test, not teaching content.',
    medications: {
      test_pressor: {
        label: 'Test pressor',
        class: 'test_pressor_class',
        unit: 'mcg',
        route: 'iv',
        syringe: { perMl: 3, presets: [7, 8, 9], step: 1, color: '#123abc' },
      },
    },
  },
  'made-up/fluid': {
    medications: {
      test_fluid: { label: 'Test fluid', class: 'test_fluid_class', unit: 'mL', bag: { presets: [11, 22], step: 11 } },
    },
  },
  'made-up/machine': {
    machine: {
      test_dial: { label: 'Test dial', unit: 'ticks', min: 0, max: 9, step: 1, initial: 4, dot: '#0f0' },
      test_cuff: { label: 'Test cuff every', unit: 's', effect: 'nibp_interval', min: 31, max: 99, step: 1, initial: null },
    },
  },
  'made-up/steps': { steps: { test_step_one: 'Test step one done', test_step_two: 'Test step two done' } },
  'made-up/findings': {
    findings: {
      test_list: { label: 'Test list', tell: 'On the list: {patient.allergies}' },
      test_look: {
        id: 'looked',
        label: 'Test look',
        tell: 'Nothing new to see.',
        instead: [{ when: 'the fall has come', tell: 'Something new to see.' }],
      },
    },
  },
  // An item that builds on others: what it uses is laid down before it.
  'made-up/problem': {
    use: ['made-up/pressor', 'made-up/fluid'],
    topics: {
      test_problem: 'Test problem named',
      test_cause_a: 'Test cause A',
      test_cause_b: 'Test cause B',
      test_better: 'Test response seen',
    },
    statements: [
      { kind: 'recognise', heading: 'I see', topics: ['test_problem'] },
      { kind: 'differential', heading: 'It could be', topics: ['test_cause_a', 'test_cause_b'] },
      { kind: 'reassess', heading: 'Now I see', topics: ['test_better'] },
    ],
    named: {
      'the fall has come': { atItsTime: 'post-induction-hypotension' },
      'pressor was given': { total: 'test_pressor', unit: 'mcg', gt: 0 },
    },
    actions: {
      'verify-iv': { done: { step: 'test_step_one' } },
      'recognize-hypotension': {
        opens: 'the fall has come',
        done: { say: 'recognise', topic: 'test_problem' },
        hints: [{ tier: 1, afterSec: 11, say: 'Test hint: say what you see.' }],
      },
      'administer-vasopressor': { opens: 'the fall has come', done: { giveClass: 'test_pressor_class' } },
      'give-fluid-bolus': { opens: 'the fall has come', done: { fluid: 'test_fluid', atLeastMl: 11 } },
      'reduce-volatile-agent': { opens: 'the fall has come', done: { turn: 'test_dial', change: 'down' } },
      'recheck-bp-cycle': { opens: 'the fall has come', done: { set: 'test_cuff', lte: 66 } },
      'consider-causes': { done: { say: 'differential', count: 2, distinct: 'topic' } },
      'reassess-response': { opens: 'pressor was given', done: { say: 'reassess', topic: 'test_better' } },
    },
    events: [
      { fire: 'propofol-induction', when: { step: 'test_step_two' } },
      { fire: 'post-induction-hypotension', when: 'the fall has come', then: { phase: 'post_induction' } },
      {
        respond: 'test_pressor',
        unit: 'mcg',
        usual: { from: 7, to: 9 },
        event: 'phenylephrine-effect',
        from: 'post-induction-hypotension',
        below: { id: 'made-up-too-little', label: 'Made-up: too little', description: 'A quarter of the change. Made up for the test.', share: 0.25 },
        above: { id: 'made-up-too-much', label: 'Made-up: too much', description: 'Three times the change. Made up for the test.', share: 3 },
        overNote: 'Test note: over the made-up total.',
      },
      { limit: 'test_fluid', unit: 'mL', total: 33, overNote: 'Test note: over the made-up volume.' },
      { fire: 'fluid-bolus-effect', on: { fluid: 'test_fluid', atLeastMl: 11 } },
      { id: 'help-answered', on: { calledForHelp: true }, log: 'Help is coming. Next: {label:surgical-incision}' },
    ],
  },
};

/** A made-up case on the scripted patient. */
const CASE = {
  id: 'made-up-case',
  version: '0.0.0',
  scenario: 'induction-hypotension',
  patient: 'scripted',
  offer: { name: 'Made-up case', says: 'A case made up for the test.' },
  notice: 'A made-up test case. Simulation only, not for clinical use.',
  note: 'Made up for the test, not teaching content.',
  use: ['made-up/steps', 'made-up/machine', 'made-up/findings', 'made-up/problem'],
  phases: [{ from: 'preinduction', to: 'induction', when: { step: 'test_step_one' } }],
  events: [{ id: 'opening-line', log: 'Started. {notice}', when: { fact: 'elapsedSec', gte: 0 } }],
  copies: [{ id: 'made-up-copy', of: 'surgical-incision', label: 'Made-up copy', adds: 'Added by the test.' }],
  ends: [{ outcome: 'time', when: { atScenarioEnd: true } }],
};

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
/** The case whole, with what it uses of the library written into it:
 *  something a test can break in one place. */
const whole = (): Loose => {
  const assembled = assembleCase(CASE, LIBRARY);
  if (!assembled.ok) throw new Error(assembled.errors.join('; '));
  return clone(assembled.file);
};
const errorsOf = (raw: unknown, library: Record<string, unknown> = {}, against: Scenario = scenario) => {
  const compiled = compileCase(raw, against, { library });
  return compiled.ok ? [] : compiled.errors;
};
/** The errors of the whole case with one thing changed. */
const broken = (change: (c: Loose) => void) => {
  const c = whole();
  change(c);
  return errorsOf(c).join('\n');
};
const compiledCase = (raw: unknown = CASE, library = LIBRARY): { pack: Loose; layout: Loose } & RawCase => {
  const compiled = compileCase(raw, scenario, { library });
  if (!compiled.ok) throw new Error(compiled.errors.join('; '));
  return compiled.case as { pack: Loose; layout: Loose } & RawCase;
};
const loaded = (() => {
  const result = loadCase(compiledCase());
  if (!result.ok) throw new Error(result.errors.join('; '));
  return result.loaded;
})();
const { pack, layout } = loaded;
const event = (id: string) => scenario.events.find((e) => e.id === id)!;

describe('a made-up case', () => {
  it('compiles to a pack the rules runtime accepts, with nothing for its lint to say', () => {
    const raw = compiledCase();
    const parsed = parsePack(raw.pack);
    expect(parsed.ok ? [] : parsed.errors).toEqual([]);
    expect(lintPack(pack).problems).toEqual([]);
    // The two expected actions the made-up case says nothing about.
    expect(lintPack(pack).unobserved).toEqual(['preoxygenate', 'titrate-induction-dose']);
    expect(pack.kind).toBe(SCRIPTED_PATIENT);
    expect(raw.offer).toEqual(CASE.offer);
    expect(raw.notice).toBe(CASE.notice);
  });

  it('is the same case every time, and leaves what it was given alone', () => {
    const before = JSON.stringify([CASE, LIBRARY, scenario]);
    const first = compileCase(CASE, scenario, { library: LIBRARY });
    const second = compileCase(clone(CASE), scenario, { library: clone(LIBRARY) });
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    expect(JSON.stringify([CASE, LIBRARY, scenario])).toBe(before);
  });

  it('adds events to the scenario and changes nothing else in it', () => {
    const { events, ...rest } = pack.scenario;
    const { events: own, ...original } = scenario;
    expect(rest).toEqual(original);
    expect(events.slice(0, own.length)).toEqual(own);
    expect(events.slice(own.length).map((e) => e.id)).toEqual(['made-up-too-little', 'made-up-too-much', 'made-up-copy']);
  });

  it('scales a response by the share of its change from where the patient stood', () => {
    const from = event('post-induction-hypotension').effects[0].vitals as Record<string, number>;
    const usual = event('phenylephrine-effect');
    const to = usual.effects[0].vitals as Record<string, number>;
    for (const [id, share] of [
      ['made-up-too-little', 0.25],
      ['made-up-too-much', 3],
    ] as const) {
      const added = pack.scenario.events.find((e) => e.id === id)!;
      expect(added.effects).toHaveLength(1);
      expect(added.effects[0].overSec).toBe(usual.effects[0].overSec);
      expect(added.actionIds).toEqual(usual.actionIds);
      for (const key of Object.keys(to)) {
        expect((added.effects[0].vitals as Record<string, number>)[key]).toBe(Math.round(from[key] + (to[key] - from[key]) * share));
      }
    }
    // A share of the whole change is the change itself.
    const same = compiledCase({ ...whole(), events: whole().events.map((e: Loose) => ('respond' in e ? { ...e, below: { ...e.below, share: 1 } } : e)) });
    expect(same.pack.scenario.events.find((e: Loose) => e.id === 'made-up-too-little').effects[0].vitals).toEqual(to);
  });

  it('copies an event under another name, with what the case adds to it', () => {
    const of = event('surgical-incision');
    const copy = pack.scenario.events.find((e) => e.id === 'made-up-copy')!;
    expect(copy).toEqual({ ...of, id: 'made-up-copy', label: 'Made-up copy', description: `${of.description} Added by the test.` });
  });

  it('keeps the author’s link from a copy to its original in the compiled case, and only where there is a copy', () => {
    expect(pack.copies).toEqual({ 'made-up-copy': 'surgical-incision' });
    const none = compiledCase({ ...whole(), copies: [] });
    expect(none.pack).not.toHaveProperty('copies');
    // The scenario it runs is the same with the link or without: a record replays under either.
    expect(pack.scenario.events.find((e) => e.id === 'made-up-copy')).not.toHaveProperty('of');
  });

  it('keeps the optional mark on an event it makes from a marked one, unless a rule fires it', () => {
    const marked = { ...scenario, events: scenario.events.map((e) => ({ ...e, optional: true })) };
    const compiled = compileCase(CASE, marked, { library: LIBRARY });
    if (!compiled.ok) throw new Error(compiled.errors.join('; '));
    const events: Loose[] = (compiled.case as Loose).pack.scenario.events;
    const own = new Set(scenario.events.map((e) => e.id));
    expect(events.filter((e) => own.has(e.id)).every((e) => e.optional === true)).toBe(true);
    const made = (list: Loose[]) => list.filter((e) => !own.has(e.id)).map((e) => [e.id, e.optional]);
    // The scaled responses are fired by the rule they are for; nothing fires the copy.
    expect(made(events)).toEqual([['made-up-too-little', undefined], ['made-up-too-much', undefined], ['made-up-copy', true]]);
    const ruled = compileCase({ ...CASE, events: [...CASE.events, { fire: 'made-up-copy', when: { step: 'test_step_one' } }] }, marked, { library: LIBRARY });
    if (!ruled.ok) throw new Error(ruled.errors.join('; '));
    expect(made((ruled.case as Loose).pack.scenario.events)).toContainEqual(['made-up-copy', undefined]);
  });

  it('writes amounts in the medication’s own unit, a hair inside each edge', () => {
    const { rules, reactions } = pack.director;
    const band = (id: string) => reactions.find((r) => r.id === id)!;
    // 7 to 9 mcg, which the patient keeps in mg.
    expect(band('test_pressor').when).toEqual({ fact: 'test_pressor.totalMg', gte: 7 / 1000 - 1e-6, lte: 9 / 1000 + 1e-6 });
    expect(band('test_pressor-below').when).toEqual({ fact: 'test_pressor.totalMg', lt: 7 / 1000 - 1e-6 });
    expect(band('test_pressor-above').when).toEqual({ fact: 'test_pressor.totalMg', gt: 9 / 1000 + 1e-6 });
    expect(rules.find((r) => r.id === 'test_fluid-over-total')!.when).toEqual({ fact: 'test_fluid.totalMl', gt: 33 + 1e-6 });
  });

  it('takes a time and a length from the scenario instead of repeating them', () => {
    const { rules, end, detectors } = pack.director;
    const onset = { fact: 'elapsedSec', gte: event('post-induction-hypotension').autoAtSec };
    expect(rules.find((r) => r.id === 'post-induction-hypotension')!.when).toEqual(onset);
    expect(detectors.find((d) => d.actionId === 'administer-vasopressor')!.opens).toEqual(onset);
    expect(end).toEqual([{ outcome: 'time', when: { fact: 'elapsedSec', gte: scenario.estimatedMinutes * 60 } }]);
  });

  it('puts the notice, an event’s label and the patient’s own lists where a line asks for them', () => {
    const { rules, reactions } = pack.director;
    expect(rules.find((r) => r.id === 'opening-line')!.do).toEqual([{ log: `Started. ${CASE.notice}` }]);
    expect(reactions.find((r) => r.id === 'help-answered')!.do).toEqual([{ log: `Help is coming. Next: ${event('surgical-incision').label}` }]);
    expect(reactions.find((r) => r.id === 'finding-test_list')!.do).toEqual([{ tell: `On the list: ${scenario.patient.allergies.join('; ')}` }]);
  });

  it('answers a finding one way at a time', () => {
    const answers = pack.director.reactions.filter((r) => r.on.action === 'ask' && r.on.where?.what === 'test_look');
    const fallen = { fact: 'elapsedSec', gte: event('post-induction-hypotension').autoAtSec };
    expect(answers).toMatchObject([
      { id: 'looked-instead-1', when: fallen, do: [{ tell: 'Something new to see.' }] },
      { id: 'looked', when: { not: { any: [fallen] } }, do: [{ tell: 'Nothing new to see.' }] },
    ]);
    const two = compiledCase(
      ((c) => {
        c.findings.test_look.instead.push({ when: { give: 'test_pressor' }, tell: 'Something else to see.' });
        return c;
      })(whole()),
    );
    const given = { action: 'drug', where: { agent: 'test_pressor' } };
    const second = two.pack.director.reactions.find((r: Loose) => r.id === 'looked-instead-2');
    expect(second.when).toEqual({ all: [given, { not: { any: [fallen] } }] });
    expect(two.pack.director.reactions.find((r: Loose) => r.id === 'looked').when).toEqual({ not: { any: [fallen, given] } });
    // A finding with nothing else to say is asked and answered with no condition.
    expect(pack.director.reactions.find((r) => r.id === 'finding-test_list')!.when).toBeUndefined();
  });

  it('compiles an answer nobody is named for to the line and nothing else, as it did before an answer could name anyone', () => {
    const answers = compiledCase().pack.director.reactions.filter((r: Loose) => r.on.action === 'ask');
    expect(answers).toHaveLength(3);
    for (const answer of answers) expect(answer.do.map((effect: Loose) => Object.keys(effect))).toEqual([['tell']]);
    expect(JSON.stringify(compiledCase())).not.toContain('speaker');
  });
});

describe('what a case uses of the library', () => {
  it('is laid down once, in the order named, under the case’s own parts', () => {
    const c = whole();
    expect(c.use).toEqual([]);
    expect(Object.keys(c.steps)).toEqual(['test_step_one', 'test_step_two']);
    // The problem brings what it uses before itself.
    expect(Object.keys(c.medications)).toEqual(['test_pressor', 'test_fluid']);
    // Lists run on: the library's entries first, then the case's own.
    expect(c.events.at(-1).id).toBe('opening-line');
    // Written whole, it compiles to the same case with no library at all.
    const alone = compileCase(c, scenario);
    expect(alone.ok && alone.case).toEqual(compiledCase());
  });

  it('lets a case replace what an item brings, where it stood', () => {
    const changed = { ...clone(CASE), steps: { test_step_one: 'Replaced by the case' } };
    const assembled = assembleCase(changed, LIBRARY);
    if (!assembled.ok) throw new Error(assembled.errors.join('; '));
    expect(Object.keys(assembled.file.steps)).toEqual(['test_step_one', 'test_step_two']);
    expect(assembled.file.steps.test_step_one).toBe('Replaced by the case');
  });

  it('lays an item down once however often it is named, itself included', () => {
    const library = { ...LIBRARY, 'made-up/steps': { use: ['made-up/steps', 'made-up/fluid'], steps: { test_step_one: 'Test step one done', test_step_two: 'Test step two done' } } };
    const assembled = assembleCase({ ...clone(CASE), use: [...CASE.use, 'made-up/steps', 'made-up/problem'] }, library);
    expect(assembled.ok && Object.keys(assembled.file.medications)).toEqual(['test_fluid', 'test_pressor']);
    expect(assembled.ok && assembled.file.events).toHaveLength(7);
  });

  it('does not compile for an item the library does not have, or one that is not an item', () => {
    const missing = { ...clone(CASE), use: ['made-up/no-such-item'] };
    expect(errorsOf(missing, LIBRARY).join('\n')).toMatch(/use: the library has no "made-up\/no-such-item"/);
    expect(errorsOf(CASE).join('\n')).toMatch(/use: the library has no "made-up\/steps"/);
    // A name every object has is not an item of the library.
    expect(errorsOf({ ...clone(CASE), use: ['constructor'] }, LIBRARY).join('\n')).toMatch(/use: the library has no "constructor"/);
    const inner = { ...LIBRARY, 'made-up/problem': { use: ['made-up/no-such-item'] } };
    expect(errorsOf(CASE, inner).join('\n')).toMatch(/library "made-up\/problem": the library has no "made-up\/no-such-item"/);
    const notAnItem = { ...LIBRARY, 'made-up/steps': { steps: { test_step_one: 'Test step one done' }, nonsense: true } };
    expect(errorsOf(CASE, notAnItem).join('\n')).toMatch(/library "made-up\/steps"/);
    const assembled = assembleCase(missing, LIBRARY);
    expect(assembled.ok ? '' : assembled.errors.join()).toMatch(/the library has no "made-up\/no-such-item"/);
  });
});

describe('a case file with a problem', () => {
  it('does not compile for a scenario it was not written for', () => {
    expect(broken((c) => (c.scenario = 'another-scenario'))).toMatch(/scenario: this case is written for "another-scenario", not "induction-hypotension"/);
    const other = { ...scenario, id: 'another-scenario' };
    expect(errorsOf(whole(), {}, other).join('\n')).toMatch(/scenario: this case is written for "induction-hypotension", not "another-scenario"/);
  });

  it('does not compile for a key the format does not have', () => {
    expect(broken((c) => (c.actions['verify-iv'].doen = { step: 'test_step_one' }))).toMatch(/actions\.verify-iv/);
    expect(broken((c) => (c.tray = {}))).toMatch(/tray|Unrecognized/i);
    expect(broken((c) => (c.events[0].fires = 'x'))).toMatch(/events\.0/);
    expect(errorsOf('not a case').join('\n')).toMatch(/^case: /);
    expect(errorsOf({ id: 'x' }).length).toBeGreaterThan(0);
  });

  it('does not compile when it names something the scenario does not have', () => {
    expect(broken((c) => (c.events[0].fire = 'no-such-event'))).toMatch(/events\.0: there is no event "no-such-event"/);
    expect(broken((c) => (c.actions['no-such-action'] = { done: 'the fall has come' }))).toMatch(/actions\.no-such-action: the scenario has no such expected action/);
    expect(broken((c) => (c.phases[0].to = 'no-such-phase'))).toMatch(/phases\.0: the scenario has no phase "no-such-phase"/);
    expect(broken((c) => (c.events[1].then.phase = 'no-such-phase'))).toMatch(/events\.1: the scenario has no phase "no-such-phase"/);
    expect(broken((c) => (c.events[5].log = '{label:no-such-event}'))).toMatch(/events\.5: the scenario has no event "no-such-event"/);
    expect(broken((c) => (c.copies[0].of = 'no-such-event'))).toMatch(/copies\.0: the scenario has no event "no-such-event"/);
    expect(broken((c) => (c.events[2].event = 'no-such-event'))).toMatch(/events\.2: the scenario has no event "no-such-event"/);
    expect(broken((c) => (c.events[2].from = 'no-such-event'))).toMatch(/events\.2: the scenario has no event "no-such-event"/);
    expect(broken((c) => (c.named['the fall has come'] = { atItsTime: 'phenylephrine-effect' }))).toMatch(/the scenario gives "phenylephrine-effect" no time of its own/);
    expect(broken((c) => (c.named['the fall has come'] = { not: { happened: 'no-such-event' } }))).toMatch(/named\.the fall has come: there is no event "no-such-event"/);
  });

  it('a criterion that waits for an event to have happened becomes the runtime’s own condition, for a scenario event or one the case adds', () => {
    const waits = (eventId: string) => {
      const c = whole();
      c.named['the fall has come'] = { happened: eventId };
      expect(errorsOf(c)).toEqual([]);
      return JSON.stringify(compiledCase(c).pack.director);
    };
    expect(waits('phenylephrine-effect')).toContain('{"event":"phenylephrine-effect"}');
    const copy = whole().copies[0].id as string;
    expect(waits(copy)).toContain(`{"event":"${copy}"}`);
    expect(broken((c) => (c.findings.test_list.tell = '{patient.nonsense}'))).toMatch(/findings\.test_list: the scenario's patient has no list "nonsense"/);
    expect(broken((c) => (c.findings.test_list.tell = '{patient.name}'))).toMatch(/the scenario's patient has no list "name"/);
    expect(broken((c) => (c.findings.test_list.tell = '{patient.constructor}'))).toMatch(/the scenario's patient has no list "constructor"/);
  });

  it('does not compile for a notice it does not have', () => {
    expect(
      broken((c) => {
        delete c.notice;
      }),
    ).toMatch(/events\.6: the case has no notice to write/);
  });

  it('does not compile when it names something the case does not have', () => {
    const done = (criterion: unknown) => broken((c) => (c.actions['verify-iv'].done = criterion));
    expect(done({ step: 'no_such_step' })).toMatch(/actions\.verify-iv: "no_such_step" is not one of the case's steps/);
    expect(done({ give: 'no_such_medication' })).toMatch(/"no_such_medication" is not one of the case's medications/);
    expect(done({ fluid: 'no_such_medication', atLeastMl: 1 })).toMatch(/"no_such_medication" is not one of the case's medications/);
    expect(done({ total: 'no_such_medication', unit: 'mg', gt: 0 })).toMatch(/"no_such_medication" is not one of the case's medications/);
    expect(done({ giveClass: 'no_such_class' })).toMatch(/no medication of the case is of the class "no_such_class"/);
    expect(done({ turn: 'no_such_control', change: 'on' })).toMatch(/"no_such_control" is not one of the machine's controls/);
    expect(done({ set: 'no_such_control', gt: 0 })).toMatch(/"no_such_control" is not one of the machine's controls/);
    expect(done({ ask: 'no_such_finding' })).toMatch(/"no_such_finding" is not one of the case's findings/);
    expect(done({ say: 'recognise', topic: 'no_such_topic' })).toMatch(/"no_such_topic" is not one of the case's topics/);
    expect(done('no such name')).toMatch(/there is no named criterion "no such name"/);
    expect(broken((c) => (c.statements[0].topics = ['no_such_topic']))).toMatch(/statements\.0: "no_such_topic" is not one of the case's topics/);
    expect(broken((c) => (c.findings.test_look.instead[0].when = 'no such name'))).toMatch(/findings\.test_look\.instead\.0: there is no named criterion "no such name"/);
    expect(broken((c) => (c.actions['recognize-hypotension'].hints[0].when = 'no such name'))).toMatch(/actions\.recognize-hypotension\.hints\.0: there is no named criterion "no such name"/);
    expect(broken((c) => (c.actions['recognize-hypotension'].hints[0].when = { step: 'no_such_step' }))).toMatch(/actions\.recognize-hypotension\.hints\.0: "no_such_step" is not one of the case's steps/);
    expect(broken((c) => (c.named['the fall has come'] = { not: 'the fall has come' }))).toMatch(/the named criterion "the fall has come" refers to itself/);
  });

  it('does not take a name every object has for something of the case', () => {
    const done = (criterion: unknown) => broken((c) => (c.actions['verify-iv'].done = criterion));
    expect(done({ total: 'constructor', unit: 'mg', gt: 0 })).toMatch(/"constructor" is not one of the case's medications/);
    expect(done({ give: 'toString' })).toMatch(/"toString" is not one of the case's medications/);
    expect(done({ step: 'hasOwnProperty' })).toMatch(/"hasOwnProperty" is not one of the case's steps/);
    expect(done('constructor')).toMatch(/there is no named criterion "constructor"/);
  });

  it('does not compile for an amount in a unit that does not measure the medication', () => {
    expect(broken((c) => (c.named['pressor was given'] = { total: 'test_fluid', unit: 'mg', gte: 1 }))).toMatch(/"test_fluid" is written in mL, which mg does not measure/);
    expect(broken((c) => (c.events[2].unit = 'mL'))).toMatch(/"test_pressor" is written in mcg, which mL does not measure/);
    expect(broken((c) => (c.events[2].usual = { from: 9, to: 7 }))).toMatch(/events\.2: the usual amounts are the wrong way round/);
  });

  it('does not compile for two rules of one name, or an event added twice', () => {
    expect(broken((c) => (c.events[6].id = 'help-answered'))).toMatch(/two rules are called "help-answered"/);
    expect(broken((c) => (c.events[0].id = 'post-induction-hypotension'))).toMatch(/two rules are called "post-induction-hypotension"/);
    expect(broken((c) => (c.copies[0].id = 'phenylephrine-effect'))).toMatch(/copies\.0: there is already an event "phenylephrine-effect"/);
    expect(broken((c) => (c.copies[0].id = 'made-up-too-much'))).toMatch(/copies\.0: there is already an event "made-up-too-much"/);
  });

  it('does not compile when what an event answers is not one thing a learner does', () => {
    expect(broken((c) => (c.events[4].on = 'the fall has come'))).toMatch(/events\.4: "on" must be one thing a learner does/);
    expect(broken((c) => (c.events[4].on = { say: 'differential', count: 2 }))).toMatch(/events\.4: "on" must be one thing a learner does/);
  });

  it('does not compile for an entry that says nothing that happens, or has nothing to be named after', () => {
    expect(broken((c) => (c.events[0] = { when: 'the fall has come' }))).toMatch(/events\.0/);
    expect(broken((c) => (c.events[0] = { log: 'A line', when: 'the fall has come' }))).toMatch(/events\.0: needs an id/);
  });

  it('does not compile for a line given to someone who is not in the cast, or a speaker with no line', () => {
    const said = { id: 'said', tell: 'Made-up line.', speaker: 'made_up_surgeon', when: 'the fall has come' };
    expect(broken((c) => (c.events[0] = said))).toMatch(/events\.0: "made_up_surgeon" is not one of the case's cast/);
    expect(broken((c) => ((c.cast = { made_up_surgeon: 'The made-up surgeon' }), (c.events[0] = said)))).toBe('');
    expect(broken((c) => (c.events[0] = { id: 'silent', log: 'A line', speaker: 'made_up_surgeon', when: 'the fall has come' }))).toMatch(/names a speaker and no line/);
    // A line with nothing else has nothing to be named after, like a log line.
    expect(broken((c) => (c.events[0] = { tell: 'Made-up line.', when: 'the fall has come' }))).toMatch(/events\.0: needs an id/);
  });

  it('does not compile for an answer given to someone who is not in the cast, the finding’s own or one it gives instead', () => {
    expect(broken((c) => (c.findings.test_look.speaker = 'made_up_surgeon'))).toMatch(/findings\.test_look: "made_up_surgeon" is not one of the case's cast/);
    expect(broken((c) => (c.findings.test_look.instead[0].speaker = 'made_up_nurse'))).toMatch(/findings\.test_look\.instead\.0: "made_up_nurse" is not one of the case's cast/);
    // Each is looked up for itself: one in the cast does not let another in.
    const one = broken((c) => ((c.cast = { made_up_surgeon: 'The made-up surgeon' }), (c.findings.test_look.speaker = 'made_up_surgeon'), (c.findings.test_look.instead[0].speaker = 'made_up_nurse')));
    expect(one).toMatch(/findings\.test_look\.instead\.0: "made_up_nurse" is not one of the case's cast/);
    expect(one).not.toMatch(/made_up_surgeon/);
    // A key that is not the format's is an error, on an answer as anywhere.
    expect(broken((c) => (c.findings.test_look.instead[0].speeker = 'made_up_nurse'))).toMatch(/findings\.test_look\.instead\.0/);
  });

  it('does not compile for a response that cannot be scaled', () => {
    const twice = { ...scenario, events: scenario.events.map((e) => (e.id === 'phenylephrine-effect' ? { ...e, effects: [...e.effects, ...e.effects] } : e)) };
    expect(errorsOf(whole(), {}, twice).join('\n')).toMatch(/events\.2: "phenylephrine-effect" must have exactly one effect to be scaled/);
  });

  it('does not compile for what only a patient that computes numbers can have', () => {
    expect(broken((c) => (c.copies[0].without = 'computed'))).toMatch(/copies\.0: a scripted patient computes no numbers to leave out/);
    expect(broken((c) => (c.copies[0].without = ['computed', 'rhythm']))).toMatch(/copies\.0: a scripted patient computes no numbers to leave out/);
    expect(broken((c) => (c.monitoring = { cuffAtPace: true }))).toMatch(/monitoring: the cuff can only keep a pace the patient has/);
    // No pace is built in: a name is one the host offers, or nothing.
    expect(broken((c) => (c.physiology = { pace: 'no-such-pace' }))).toMatch(/physiology\.pace: there is no pace "no-such-pace"/);
    expect(broken((c) => (c.physiology = { pace: 'lab' }))).toMatch(/physiology\.pace: there is no pace "lab"/);
    expect(broken((c) => (c.physiology = { pace: { divideBy: 0, longestSec: 1 } }))).toMatch(/physiology\.pace: divideBy[\s\S]*physiology\.pace: shortestSec/);
  });

  it('compiles, and still does not load, when its rules ask the scripted patient for what it cannot do', () => {
    const raw = compiledCase(
      ((c) => {
        c.events.push({ signal: 'made-up-signal', when: { give: 'test_pressor' } });
        return c;
      })(whole()),
    );
    const result = loadCase(raw);
    expect(result.ok ? '' : result.errors.join('\n')).toMatch(/a rule signals "made-up-signal", and a scripted patient takes no signals/);
    const unknownFact = compiledCase(
      ((c) => {
        c.ends.push({ outcome: 'made-up', when: { fact: 'madeUpFact', gt: 1 } });
        return c;
      })(whole()),
    );
    const refused = loadCase(unknownFact);
    expect(refused.ok ? '' : refused.errors.join('\n')).toMatch(/a rule tests "madeUpFact", which a scripted patient cannot supply/);
  });

  it('throws from mustCompile, with every problem in the message', () => {
    expect(() => mustCompile({ ...whole(), scenario: 'another-scenario' }, scenario)).toThrow(/the case does not compile: scenario: this case is written for "another-scenario"/);
    expect(mustCompile(CASE, scenario, { library: LIBRARY })).toEqual(compiledCase());
  });
});

describe('a file made to cost more than a case can', () => {
  it('is measured without being read: depth and size', () => {
    expect(tooMuch(CASE)).toBeUndefined();
    expect(tooMuch(null)).toBeUndefined();
    expect(tooMuch('a string')).toBeUndefined();
    let deep: unknown = 1;
    for (let i = 0; i < LIMITS.depth; i++) deep = [deep];
    expect(tooMuch(deep)).toBeUndefined();
    expect(tooMuch([deep])).toBe(`a case nests at most ${LIMITS.depth} deep`);
    expect(tooMuch(Array.from({ length: LIMITS.values - 1 }, () => 0))).toBeUndefined();
    expect(tooMuch(Array.from({ length: LIMITS.values }, () => 0))).toBe(`a case holds at most ${LIMITS.values} values`);
  });

  it('nested a hundred thousand deep is refused before it is read, not run out of stack', () => {
    let deep: unknown = { give: 'test_pressor' };
    for (let i = 0; i < 100000; i++) deep = { not: deep };
    const c = whole();
    c.named.deep = deep;
    expect(errorsOf(c).join('\n')).toBe('case: a case nests at most 24 deep');
    const assembled = assembleCase(c, LIBRARY);
    expect(assembled.ok ? '' : assembled.errors.join()).toBe('case: a case nests at most 24 deep');
  });

  it('holding more values than a case does is refused', () => {
    const c = whole();
    c.steps = Object.fromEntries(Array.from({ length: LIMITS.values + 1 }, (_, i) => [`s${i}`, 'A step']));
    expect(errorsOf(c).join('\n')).toBe('case: a case holds at most 20000 values');
  });

  it('named criteria that use each other twice over stop at a count, not at millions', () => {
    const c = whole();
    c.named.n0 = { give: 'test_pressor' };
    for (let i = 1; i <= 40; i++) c.named[`n${i}`] = { all: [`n${i - 1}`, `n${i - 1}`] };
    c.events.push({ id: 'doubling', log: 'A line', when: 'n40' });
    const errors = errorsOf(c);
    expect(errors.join('\n')).toMatch(/case: its criteria come to more than 5000 once the named ones are written out/);
    // Said once, however far over the count it would have gone.
    expect(errors.filter((e) => e.startsWith('case: its criteria'))).toHaveLength(1);
  });

  it('long lists and long lines are refused where they are written', () => {
    const answer = { when: 'the fall has come', tell: 'Something.' };
    expect(broken((c) => (c.findings.test_look.instead = Array.from({ length: 9 }, () => answer)))).toMatch(/findings\.test_look\.instead/);
    expect(broken((c) => (c.findings.test_look.tell = 'x'.repeat(401)))).toMatch(/findings\.test_look\.tell/);
    expect(broken((c) => (c.events[5].log = 'x'.repeat(401)))).toMatch(/events\.5/);
    expect(broken((c) => (c.notice = 'x'.repeat(401)))).toMatch(/notice/);
    expect(broken((c) => (c.note = 'x'.repeat(2001)))).toMatch(/note/);
    expect(broken((c) => (c.named.many = { any: Array.from({ length: 33 }, () => 'the fall has come') }))).toMatch(/named\.many/);
    expect(broken((c) => (c.use = Array.from({ length: 65 }, () => 'made-up/steps')))).toMatch(/use/);
    expect(broken((c) => (c.medications.test_pressor.syringe.presets = [1, 2, 3, 4, 5]))).toMatch(/medications\.test_pressor\.syringe\.presets/);
    expect(broken((c) => (c.id = 'x'.repeat(65)))).toMatch(/id/);
  });

  it('a colour is a hex colour and nothing else', () => {
    expect(broken((c) => (c.medications.test_pressor.syringe.color = 'url(https://example.test/x.png)'))).toMatch(/medications\.test_pressor\.syringe\.color/);
    expect(broken((c) => (c.medications.test_pressor.syringe.sizeMl = -1))).toMatch(/medications\.test_pressor\.syringe\.sizeMl/);
    expect(broken((c) => (c.machine.test_dial.dot = 'red; background: url(x)'))).toMatch(/machine\.test_dial\.dot/);
  });
});

describe('a host’s own kind of patient, its paces and its items', () => {
  /** A stand-in for a patient that computes two of the vitals. It computes
   *  nothing: it is here for what the compiler and the loader ask a kind. */
  const MADE_UP_KIND: PatientKind = {
    ...SCRIPTED_PATIENT,
    id: 'made-up-kind',
    ownedVitals: ['sbp', 'dbp'],
    parseSpec: (raw) => ({ ok: true, spec: raw }),
    factNames: undefined,
    signalNames: () => ['made-up-signal'],
    create: (ctx) => ({ ...SCRIPTED_PATIENT.create(ctx), signal: () => undefined }),
  };
  /** A made-up pace, with something of the host's own on it. */
  const MADE_UP_PACE: Pace & { madeUpExtra: number } = { divideBy: 2, longestSec: 100, shortestSec: 1, madeUpExtra: 5 };
  const options = { kinds: [MADE_UP_KIND], paces: { 'made-up-pace': MADE_UP_PACE } };
  const HOSTED = {
    id: 'made-up-hosted-case',
    version: '0.0.0',
    scenario: 'induction-hypotension',
    patient: 'made-up-kind',
    note: 'Made up for the test, not teaching content.',
    physiology: { pace: 'made-up-pace', madeUpSetting: 1 },
    monitoring: { cuffAtPace: true },
    medications: {
      test_pressor: { label: 'Test pressor', class: 'test_pressor_class', unit: 'mcg', item: 'host-item-a', syringe: { perMl: 3, presets: [7], step: 1, color: '#123abc' } },
      test_fluid: { label: 'Test fluid', class: 'test_fluid_class', unit: 'mL', bag: { presets: [11], step: 11 } },
    },
    machine: { test_dial: { label: 'Test dial', min: 0, max: 9, step: 1, initial: null, item: 'host-item-b' } },
    copies: [{ id: 'made-up-stripped', of: 'worsening-hypotension', without: 'computed' }],
    events: [
      { fire: 'made-up-stripped', on: { give: 'test_pressor' } },
      { signal: 'made-up-signal', when: { give: 'test_pressor' } },
    ],
  };
  const hosted = (raw: unknown = HOSTED) => {
    const compiled = compileCase(raw, scenario, options);
    if (!compiled.ok) throw new Error(compiled.errors.join('; '));
    return compiled.case as { pack: Loose; layout: Loose } & RawCase;
  };

  it('are the host’s to offer: none is built in', () => {
    const errors = compileCase(HOSTED, scenario);
    expect(errors.ok ? '' : errors.errors.join('\n')).toMatch(/physiology\.pace: there is no pace "made-up-pace"/);
    expect(errors.ok ? '' : errors.errors.join('\n')).toMatch(/copies\.0: a made-up-kind patient computes no numbers to leave out/);
    const refused = loadCase(hosted());
    expect(refused.ok ? '' : refused.errors.join('\n')).toMatch(/"made-up-kind" is not a patient this host runs \(scripted\)/);
    const result = loadCase(hosted(), [MADE_UP_KIND]);
    expect(result.ok ? [] : result.errors).toEqual([]);
    expect(result.ok && result.loaded.pack.kind).toBe(MADE_UP_KIND);
  });

  it('hands the patient its settings, with what each medication and control is to it and the pace whole', () => {
    expect(hosted().pack.physiology).toEqual({
      madeUpSetting: 1,
      gives: { test_pressor: 'host-item-a' },
      turns: { test_dial: 'host-item-b' },
      pace: MADE_UP_PACE,
    });
    const inline = hosted({ ...HOSTED, physiology: { pace: { divideBy: 4, longestSec: 50, shortestSec: 2, madeUpExtra: 6 } } });
    expect(inline.pack.physiology.pace).toEqual({ divideBy: 4, longestSec: 50, shortestSec: 2, madeUpExtra: 6 });
    // A scripted case has no settings to hand on.
    expect('physiology' in compiledCase().pack).toBe(false);
  });

  it('leaves out of a copied event the numbers the patient computes, and the rhythm when asked', () => {
    const of = event('worsening-hypotension');
    const stripped = hosted().pack.scenario.events.find((e: Loose) => e.id === 'made-up-stripped');
    const { sbp, dbp, ...kept } = of.effects[0].vitals as Record<string, number>;
    expect([sbp, dbp].every((n) => typeof n === 'number')).toBe(true);
    expect(stripped.effects[0].vitals).toEqual(kept);
    expect(stripped.effects[0].overSec).toBe(of.effects[0].overSec);

    const rhythmic = { ...scenario, events: scenario.events.map((e) => (e.id === of.id ? { ...e, effects: e.effects.map((x) => ({ ...x, rhythm: 'sinus_tach' as const })) } : e)) };
    const effectOf = (without: unknown) => {
      const compiled = compileCase({ ...HOSTED, copies: [{ ...HOSTED.copies[0], without }] }, rhythmic, options);
      if (!compiled.ok) throw new Error(compiled.errors.join('; '));
      return (compiled.case.pack as Loose).scenario.events.find((e: Loose) => e.id === 'made-up-stripped').effects[0];
    };
    expect(effectOf(undefined).rhythm).toBe('sinus_tach');
    expect(effectOf(undefined).vitals).toEqual(of.effects[0].vitals);
    expect(effectOf(['rhythm']).rhythm).toBeUndefined();
    expect(effectOf(['rhythm']).vitals).toEqual(of.effects[0].vitals);
    expect(effectOf(['computed', 'rhythm'])).toEqual({ vitals: kept, overSec: of.effects[0].overSec });
  });

  it('cycles the cuff at the patient’s pace, from the scenario’s interval or the engine’s', () => {
    expect(hosted().pack.scenario.monitoring).toEqual({ nibpIntervalSec: paced(ENGINE_CUFF_SEC, MADE_UP_PACE) });
    const own = { ...scenario, monitoring: { nibpIntervalSec: 60, v5: true } };
    const compiled = compileCase(HOSTED, own, options);
    expect(compiled.ok && (compiled.case.pack as Loose).scenario.monitoring).toEqual({ nibpIntervalSec: 30, v5: true });
    // A case that does not ask leaves the scenario's monitoring as it is.
    expect('monitoring' in compiledCase().pack.scenario).toBe(false);
  });

  it('holds the engine’s cuff interval to the engine', () => {
    expect(scenario.monitoring).toBeUndefined();
    const engine = new SimulationEngine(scenario, 'TEST');
    engine.start();
    for (let sec = 1; sec < ENGINE_CUFF_SEC; sec++) engine.tick(1);
    expect(engine.snapshot().nibp?.atSec).toBe(0);
    engine.tick(1);
    expect(engine.snapshot().nibp?.atSec).toBe(ENGINE_CUFF_SEC);
  });

  it('paces by dividing and holding within limits, and not at all with no pace', () => {
    const pace: Pace = { divideBy: 2, longestSec: 100, shortestSec: 1 };
    expect([0, 1, 10, 180, 1000].map((sec) => paced(sec, pace))).toEqual([0, 1, 5, 90, 100]);
    expect(paced(180)).toBe(180);
  });
});

describe('a compiled case run by the rules runtime', () => {
  const RUN_SEC = scenario.estimatedMinutes * 60;
  /** A learner who presses everything the made-up case has, at made-up times. */
  const thorough = learner(
    at(5, { type: 'perform', what: 'test_step_one' }),
    at(10, { type: 'perform', what: 'test_step_two' }),
    at(20, { type: 'ask', what: 'test_list' }),
    at(30, { type: 'ask', what: 'test_look' }),
    at(200, { type: 'state', kind: 'recognise', topic: 'test_problem' }),
    at(205, { type: 'give', item: 'test_pressor', amount: 8, unit: 'mcg' }),
    at(210, { type: 'give', item: 'test_fluid', amount: 22, unit: 'mL' }),
    at(215, { type: 'set', target: 'test_dial', value: 3, change: 'down' }),
    at(220, { type: 'set', target: 'test_cuff', value: 60 }),
    at(225, { type: 'state', kind: 'differential', topic: 'test_cause_a' }),
    at(230, { type: 'state', kind: 'differential', topic: 'test_cause_b' }),
    at(235, { type: 'ask', what: 'test_look' }),
    at(240, { type: 'call_help' }),
    at(300, { type: 'state', kind: 'reassess', topic: 'test_better' }),
  );
  const run = runSession({ pack, learner: thorough(), maxSec: RUN_SEC + 10 });
  const statusOf = (r: RunResult, actionId: string) => r.archive.snapshot.actions.find((a) => a.actionId === actionId)?.status;
  const labels = (r: RunResult) => r.archive.snapshot.log.map((l) => l.label);
  const told = (r: RunResult) => r.outs.flatMap((o) => (o.type === 'told' ? [o.say] : []));

  it('ends by itself when the scenario’s own length has run', () => {
    expect(run.outcome).toBe('time');
    expect(run.archive.snapshot.elapsedSec).toBeCloseTo(RUN_SEC, 0);
  });

  it('marks what the case says counts, and leaves the rest', () => {
    for (const id of ['verify-iv', 'recognize-hypotension', 'administer-vasopressor', 'give-fluid-bolus', 'reduce-volatile-agent', 'recheck-bp-cycle', 'consider-causes', 'reassess-response']) {
      expect(statusOf(run, id), id).toBe('done');
    }
    for (const id of ['preoxygenate', 'titrate-induction-dose']) expect(statusOf(run, id), id).not.toBe('done');
    expect(run.archive.score).toEqual(scoreSession(pack.scenario, run.archive.snapshot.actions));
    expect(run.archive.score.earned).toBeGreaterThan(0);
  });

  it('fires the scenario’s own events by the case’s rules, and reaches the phase they name', () => {
    expect(run.archive.snapshot.firedEventIds).toEqual(['propofol-induction', 'post-induction-hypotension', 'phenylephrine-effect', 'fluid-bolus-effect']);
    expect(run.archive.snapshot.phaseId).toBe('post_induction');
    expect(run.archive.snapshot.vitals).toMatchObject(event('fluid-bolus-effect').effects[0].vitals!);
  });

  it('writes its lines in the log and tells the learner what they asked for', () => {
    expect(labels(run)).toContain(`Started. ${CASE.notice}`);
    expect(labels(run)).toContain('Test pressor 8 mcg IV');
    expect(labels(run)).toContain(`Help is coming. Next: ${event('surgical-incision').label}`);
    expect(told(run)).toEqual([`On the list: ${scenario.patient.allergies.join('; ')}`, 'Nothing new to see.', 'Something new to see.']);
  });

  it('tells the learners a line when something happens, from one of the cast or from nobody, and a case with no cast compiles as it did', () => {
    expect(compiledCase().pack.cast).toBeUndefined();
    const withLines = whole();
    withLines.cast = { made_up_surgeon: 'The made-up surgeon' };
    withLines.events = [
      ...withLines.events,
      { id: 'surgeon-speaks', tell: 'Made-up line: starting now.', speaker: 'made_up_surgeon', when: { fact: 'elapsedSec', gte: 5 } },
      { id: 'room-is-told', tell: 'Made-up line: nobody in particular.', when: { fact: 'elapsedSec', gte: 8 } },
      { id: 'answered', tell: 'Made-up line: help is on its way.', speaker: 'made_up_surgeon', on: { calledForHelp: true } },
    ];
    const spoken = compiledCase(withLines, {});
    expect(spoken.pack.cast).toEqual({ made_up_surgeon: { label: 'The made-up surgeon' } });
    const parsed = parsePack(spoken.pack);
    if (!parsed.ok) throw new Error(parsed.errors.join('; '));
    expect(lintPack(parsed.pack).problems).toEqual([]);
    const r = runSession({ pack: parsed.pack, learner: learner(at(12, { type: 'call_help' }), at(14, { type: 'call_help' }))(), maxSec: 20 });
    const lines = r.outs.flatMap((o) => (o.type === 'told' ? [{ atSec: Math.round(o.atSec), say: o.say, speaker: o.speaker }] : []));
    expect(lines).toEqual([
      { atSec: 5, say: 'Made-up line: starting now.', speaker: 'made_up_surgeon' },
      { atSec: 8, say: 'Made-up line: nobody in particular.', speaker: undefined },
      // What answers something a learner does is said every time.
      { atSec: 12, say: 'Made-up line: help is on its way.', speaker: 'made_up_surgeon' },
      { atSec: 14, say: 'Made-up line: help is on its way.', speaker: 'made_up_surgeon' },
    ]);
    // In the log under the speaker's name, as a finding's answer is.
    expect(labels(r)).toEqual(expect.arrayContaining(['The made-up surgeon: Made-up line: starting now.', 'Told: Made-up line: nobody in particular.']));
  });

  it('gives a finding’s answer to whoever it names, each answer its own, and leaves an answer nobody is named for as it was', () => {
    const asked = whole();
    asked.cast = { made_up_surgeon: 'The made-up surgeon', made_up_nurse: 'The made-up nurse' };
    asked.findings.test_look.speaker = 'made_up_surgeon';
    asked.findings.test_look.instead[0].speaker = 'made_up_nurse';
    const spoken = compiledCase(asked, {});
    const answer = (id: string) => spoken.pack.director.reactions.find((r: Loose) => r.id === id).do;
    expect(answer('looked')).toStrictEqual([{ tell: 'Nothing new to see.', speaker: 'made_up_surgeon' }]);
    expect(answer('looked-instead-1')).toStrictEqual([{ tell: 'Something new to see.', speaker: 'made_up_nurse' }]);
    expect(answer('finding-test_list')).toStrictEqual([{ tell: `On the list: ${scenario.patient.allergies.join('; ')}` }]);

    const result = loadCase(spoken);
    if (!result.ok) throw new Error(result.errors.join('; '));
    expect(lintPack(result.loaded.pack).problems).toEqual([]);
    // The same learner as above: the list at 20 s, the look at 30 s and again at 235 s, once the fall has come.
    const r = runSession({ pack: result.loaded.pack, learner: thorough(), maxSec: RUN_SEC + 10 });
    expect(r.outs.flatMap((o) => (o.type === 'told' ? [{ say: o.say, speaker: o.speaker }] : []))).toEqual([
      { say: `On the list: ${scenario.patient.allergies.join('; ')}`, speaker: undefined },
      { say: 'Nothing new to see.', speaker: 'made_up_surgeon' },
      { say: 'Something new to see.', speaker: 'made_up_nurse' },
    ]);
    // In the log as that person's line, the way a told line with a speaker is; with nobody named, as before.
    const said = labels(r).filter((label) => /new to see|On the list/.test(label));
    expect(said).toEqual([
      `Told: On the list: ${scenario.patient.allergies.join('; ')}`,
      'The made-up surgeon: Nothing new to see.',
      'The made-up nurse: Something new to see.',
    ]);
    expect(labels(run).filter((label) => /new to see|On the list/.test(label))).toEqual([
      `Told: On the list: ${scenario.patient.allergies.join('; ')}`,
      'Told: Nothing new to see.',
      'Told: Something new to see.',
    ]);
    // Who answers changes the words in the log and nothing else of the record.
    const { log: _spokenLog, ...restSpoken } = r.archive.snapshot;
    const { log: _plainLog, ...restPlain } = run.archive.snapshot;
    expect(JSON.stringify(restSpoken)).toBe(JSON.stringify(restPlain));
    expect(JSON.stringify(r.archive.score)).toBe(JSON.stringify(run.archive.score));
    // And it replays from its inputs byte for byte, like any other.
    const again = replaySession({ pack: result.loaded.pack, inputLog: r.inputLog, totalSteps: Math.round(r.archive.snapshot.elapsedSec * 10) });
    expect(JSON.stringify(again.archive)).toBe(JSON.stringify(r.archive));
  });

  it('answers an amount by the band its total falls in', () => {
    const giving = (...amounts: number[]) =>
      runSession({
        pack,
        learner: learner(...amounts.map((amount, i) => at(200 + i * 20, { type: 'give', item: 'test_pressor', amount, unit: 'mcg' })))(),
        maxSec: 300,
      });
    const firedBy = (r: RunResult) => r.archive.snapshot.firedEventIds.filter((id) => id !== 'post-induction-hypotension');
    expect(firedBy(giving(1))).toEqual(['made-up-too-little']);
    expect(firedBy(giving(7))).toEqual(['phenylephrine-effect']);
    // Two halves count as the whole: 3.5 and 3.5 are 7, the band's own edge.
    expect(firedBy(giving(3.5, 3.5))).toEqual(['made-up-too-little', 'phenylephrine-effect']);
    expect(firedBy(giving(9))).toEqual(['phenylephrine-effect']);
    const over = giving(9, 1);
    expect(firedBy(over)).toEqual(['phenylephrine-effect', 'made-up-too-much']);
    expect(labels(over)).toContain('Test note: over the made-up total.');
    expect(labels(giving(9))).not.toContain('Test note: over the made-up total.');
  });

  it('says its hint to a learner who waits, in a mode that coaches', () => {
    const idle = runSession({ pack, learner: learner()(), mode: 'guided', maxSec: 300 });
    expect(idle.outs.flatMap((o) => (o.type === 'cue' ? [o.say] : []))).toContain('Test hint: say what you see.');
  });

  it('says a hint that is for one situation only in that situation', () => {
    const HINT = 'Test hint: say what you see.';
    /** The case with its hint made a hint for one situation. */
    const hintFor = (when: unknown) => {
      const c = whole();
      c.actions['recognize-hypotension'].hints[0].when = when;
      const compiled = compileCase(c, scenario);
      if (!compiled.ok) throw new Error(compiled.errors.join('; '));
      const result = loadCase(compiled.case);
      if (!result.ok) throw new Error(result.errors.join('; '));
      return result.loaded.pack;
    };
    const cues = (of: typeof pack, ...script: ReturnType<typeof at>[]) =>
      runSession({ pack: of, learner: learner(...script)(), mode: 'guided', maxSec: 300 }).outs.flatMap((o) => (o.type === 'cue' ? [{ say: o.say, atSec: Math.round(o.atSec) }] : []));
    const falls = event('post-induction-hypotension').autoAtSec!;
    const step = at(falls + 30, { type: 'perform', what: 'test_step_one' });
    // For a learner who has not yet done the step: said to one who waits, 11 s into the window.
    const before = hintFor({ not: { step: 'test_step_one' } });
    expect(cues(before)).toEqual([{ say: HINT, atSec: falls + 11 }]);
    // For one who has done it: not said until then, and 11 s after it, not 11 s into the window.
    const after = hintFor({ step: 'test_step_one' });
    expect(cues(after)).toEqual([]);
    expect(cues(after, step)).toEqual([{ say: HINT, atSec: falls + 41 }]);
    // The condition is written out with the rest of the rules, a named one included.
    const named = hintFor('pressor was given');
    const detector = (named as unknown as Loose).director.detectors.find((d: Loose) => d.actionId === 'recognize-hypotension');
    expect(detector.hints).toEqual([{ tier: 1, afterSec: 11, say: HINT, when: { fact: expect.stringMatching(/^test_pressor\.total/), gt: 0 } }]);
  });

  it('is reproduced from its input log byte for byte, under even and uneven frame times', () => {
    const steps = run.archive.snapshot.elapsedSec * 10;
    const totalSteps = Math.round(steps);
    const again = replaySession({ pack, inputLog: run.inputLog, totalSteps });
    expect(JSON.stringify(again.archive)).toBe(JSON.stringify(run.archive));
    expect(JSON.stringify(again.trace)).toBe(JSON.stringify(run.trace));
    const uneven = replaySession({ pack, inputLog: run.inputLog, totalSteps, hostDt: (call) => [0.03, 0.1, 0.07, 0.016][call % 4] });
    expect(JSON.stringify(uneven.archive)).toBe(JSON.stringify(run.archive));
    // And the same case compiled again runs to the same record.
    const recompiled = loadCase(compiledCase());
    if (!recompiled.ok) throw new Error(recompiled.errors.join('; '));
    const second = runSession({ pack: recompiled.loaded.pack, learner: thorough(), maxSec: RUN_SEC + 10 });
    expect(JSON.stringify(second.archive)).toBe(JSON.stringify(run.archive));
  });
});

describe('the layout, checked against its pack', () => {
  const problems = (edit: (raw: { pack: Loose; layout: Loose }) => void) => {
    const raw = clone(compiledCase());
    edit(raw);
    const result = loadCase(raw);
    return result.ok ? '' : result.errors.join('\n');
  };

  it('is what the case said of the tray and the machine, in its order', () => {
    expect(layout).toEqual({
      syringes: { test_pressor: { perMl: 3, presets: [7, 8, 9], step: 1, color: '#123abc' } },
      bags: { test_fluid: { presets: [11, 22], step: 11 } },
      controls: {
        test_dial: { min: 0, max: 9, step: 1, initial: 4, dot: '#0f0' },
        test_cuff: { min: 31, max: 99, step: 1, initial: null },
      },
      steps: ['test_step_one', 'test_step_two'],
      findings: ['test_list', 'test_look'],
      statements: [
        { kind: 'recognise', heading: 'I see', topics: ['test_problem'] },
        { kind: 'differential', heading: 'It could be', topics: ['test_cause_a', 'test_cause_b'] },
        { kind: 'reassess', heading: 'Now I see', topics: ['test_better'] },
      ],
    });
  });

  it('does not load with a button for something the pack lacks', () => {
    const found = problems((raw) => {
      raw.layout.steps.push('no_such_step');
      raw.layout.findings.push('no_such_finding');
      raw.layout.syringes.no_such_medication = { perMl: 3, presets: [7], step: 1, color: '#fff' };
      raw.layout.controls.no_such_control = { min: 0, max: 1, step: 1, initial: null };
      raw.layout.statements[0].topics.push('no_such_topic');
    });
    expect(found).toMatch(/step "no_such_step" is not in the pack's procedures/);
    expect(found).toMatch(/finding "no_such_finding" is not in the pack's questions/);
    expect(found).toMatch(/syringe "no_such_medication" is not in the pack's formulary/);
    expect(found).toMatch(/control "no_such_control" is not in the pack's controls/);
    expect(found).toMatch(/statement "no_such_topic" is not in the pack's topics/);
  });

  it('does not load with something the pack offers and the screen has no place for', () => {
    const found = problems((raw) => {
      delete raw.layout.syringes.test_pressor;
      delete raw.layout.controls.test_dial;
      raw.layout.steps = ['test_step_one'];
      raw.layout.findings = ['test_list'];
      raw.layout.statements = raw.layout.statements.filter((g: Loose) => g.kind !== 'reassess');
    });
    expect(found).toMatch(/"test_pressor" is in the formulary and nowhere on the learner's screen/);
    expect(found).toMatch(/control "test_dial" is in the pack and nowhere on the learner's screen/);
    expect(found).toMatch(/"test_step_two" is in the pack's procedures and nowhere on the learner's screen/);
    expect(found).toMatch(/"test_look" is in the pack's questions and nowhere on the learner's screen/);
    expect(found).toMatch(/"test_better" is in the pack's topics and nowhere on the learner's screen/);
  });

  it('does not load with something shown twice, in the wrong vessel, or outside its range', () => {
    const found = problems((raw) => {
      raw.layout.steps.push('test_step_one');
      raw.layout.statements.push({ kind: 'recognise', heading: 'Again', topics: ['test_problem', 'test_problem'] });
      raw.layout.bags.test_pressor = { presets: [7], step: 1 };
      raw.layout.syringes.test_fluid = { perMl: 3, presets: [7], step: 1, color: '#fff' };
      raw.layout.controls.test_dial = { min: 9, max: 0, step: 1, initial: 4 };
      raw.layout.controls.test_cuff.initial = 100;
    });
    expect(found).toMatch(/step "test_step_one" is shown twice/);
    expect(found).toMatch(/two groups of statements of kind "recognise"/);
    expect(found).toMatch(/statement "test_problem" is shown twice under "Again"/);
    expect(found).toMatch(/bag "test_pressor" holds something given in mcg/);
    expect(found).toMatch(/syringe "test_fluid" holds something given by volume/);
    expect(found).toMatch(/control "test_dial" has no range/);
    expect(found).toMatch(/control "test_cuff" starts outside its range/);
  });

  it('takes a size for a syringe, and checks it against what the syringe offers', () => {
    const sized = clone(compiledCase());
    // Made up: 3 mL of 3 to the mL holds the 7, 8 and 9 it offers.
    sized.layout.syringes.test_pressor.sizeMl = 3;
    const loaded = loadCase(sized);
    if (!loaded.ok) throw new Error(loaded.errors.join('; '));
    expect(loaded.loaded.layout.syringes.test_pressor.sizeMl).toBe(3);
    expect(learnerView(loaded.loaded.pack, loaded.loaded.layout).drugs[0].sizeMl).toBe(3);
    // Without one, nothing is said of it.
    expect('sizeMl' in learnerView(pack, layout).drugs[0]).toBe(false);

    expect(problems((raw) => (raw.layout.syringes.test_pressor.sizeMl = 2))).toMatch(/syringe "test_pressor" offers an amount it does not hold/);
    expect(problems((raw) => Object.assign(raw.layout.syringes.test_pressor, { sizeMl: 3, per: 'puff' }))).toMatch(
      /syringe "test_pressor" has a size and is not drawn up in a syringe/,
    );
    expect(problems((raw) => (raw.layout.syringes.test_pressor.sizeMl = 0))).toMatch(/layout\.syringes\.test_pressor\.sizeMl/);
  });

  it('does not load with a layout that is not one, or a pack that is not one', () => {
    expect(problems((raw) => (raw.layout.director = {}))).toMatch(/^layout\./);
    expect(problems((raw) => (raw.layout.syringes.test_pressor.color = 'red'))).toMatch(/layout\.syringes\.test_pressor\.color/);
    expect(problems((raw) => (raw.pack.nonsense = true))).not.toBe('');
    expect(caseLayoutSchema.safeParse(compiledCase().layout).success).toBe(true);
  });

  it('names its kinds of statement as the protocol does', () => {
    for (const kind of STATEMENT_KINDS) {
      expect(learnerActionSchema.safeParse({ type: 'state', kind, topic: 'test_problem' }).success, kind).toBe(true);
    }
    expect(learnerActionSchema.safeParse({ type: 'state', kind: 'made-up-kind', topic: 'test_problem' }).success).toBe(false);
  });
});

describe('what a learner’s screen is sent', () => {
  const view = learnerView(pack, layout);
  const sent = JSON.stringify(view);

  it('is names, units and ranges', () => {
    const { patient } = scenario;
    expect(view).toEqual({
      patient: `${patient.name}, ${patient.age} y, ${patient.weightKg} kg`,
      drugs: [{ id: 'test_pressor', label: 'Test pressor', unit: 'mcg', perMl: 3, presets: [7, 8, 9], step: 1, color: '#123abc' }],
      fluids: [{ id: 'test_fluid', label: 'Test fluid', unit: 'mL', presets: [11, 22], step: 11 }],
      controls: [
        { id: 'test_dial', label: 'Test dial', unit: 'ticks', min: 0, max: 9, step: 1, initial: 4, dot: '#0f0' },
        { id: 'test_cuff', label: 'Test cuff every', unit: 's', min: 31, max: 99, step: 1, initial: null },
      ],
      steps: [
        { id: 'test_step_one', label: 'Test step one done' },
        { id: 'test_step_two', label: 'Test step two done' },
      ],
      findings: [
        { id: 'test_list', label: 'Test list' },
        { id: 'test_look', label: 'Test look' },
      ],
      statements: [
        { kind: 'recognise', heading: 'I see', topics: [{ id: 'test_problem', label: 'Test problem named' }] },
        {
          kind: 'differential',
          heading: 'It could be',
          topics: [
            { id: 'test_cause_a', label: 'Test cause A' },
            { id: 'test_cause_b', label: 'Test cause B' },
          ],
        },
        { kind: 'reassess', heading: 'Now I see', topics: [{ id: 'test_better', label: 'Test response seen' }] },
      ],
    });
  });

  it('is plain JSON that its own schema accepts unchanged', () => {
    expect(learnerViewSchema.parse(JSON.parse(sent))).toEqual(view);
  });

  it('holds none of the rules, the criteria, the answers or the marks', () => {
    // Nothing of the director: no rule, no criterion, no hint, no answer.
    for (const key of ['director', 'detectors', 'reactions', 'rules', 'transitions', 'opens', 'done', 'when', 'fact', 'elapsedSec', 'totalMg', 'hints', 'tell']) {
      expect(sent, key).not.toContain(`"${key}"`);
    }
    for (const text of ['Test hint', 'Nothing new to see', 'Something new to see', 'On the list', 'Test note', 'Help is coming', CASE.notice, CASE.offer.says]) {
      expect(sent, text).not.toContain(text);
    }
    // What a criterion matches on that a learner has no use for.
    for (const text of ['test_pressor_class', 'test_fluid_class', 'nibp_interval', 'made-up-too-little', 'made-up-copy']) {
      expect(sent, text).not.toContain(text);
    }
    // Nothing of the scenario but the patient's name, age and weight: not
    // its title, its expected actions, its events, its rubric or its debrief.
    expect(sent).not.toContain(scenario.title);
    for (const action of scenario.expectedActions) {
      expect(sent, action.id).not.toContain(action.id);
      expect(sent, action.id).not.toContain(action.label);
    }
    for (const e of pack.scenario.events) {
      expect(sent, e.id).not.toContain(e.id);
      expect(sent, e.id).not.toContain(e.label);
    }
    for (const phase of scenario.phases) expect(sent, phase.id).not.toContain(`"${phase.id}"`);
    for (const key of ['points', 'rubric', 'debrief', 'status', 'score', 'vitals', 'baselineVitals', 'sbp', 'summary', 'learningObjectives']) {
      expect(sent, key).not.toContain(`"${key}"`);
    }
    for (const item of [...scenario.patient.medications, ...scenario.patient.pmh, ...scenario.patient.allergies]) {
      expect(sent, item).not.toContain(item);
    }
  });

  it('drops anything more a host tries to send with it', () => {
    const more = { ...clone(view), director: pack.director, marks: [{ actionId: 'verify-iv', status: 'done' }], title: scenario.title };
    more.drugs[0] = { ...more.drugs[0], class: 'test_pressor_class' } as (typeof more.drugs)[number];
    const parsed = learnerViewSchema.parse(more);
    expect(parsed).toEqual(view);
    expect(Object.keys(parsed).sort()).toEqual(['controls', 'drugs', 'findings', 'fluids', 'patient', 'statements', 'steps']);
  });

  it('offers only what both the pack and the layout have', () => {
    const fewer = learnerView({ ...pack, formulary: {}, controls: {} }, layout);
    expect(fewer.drugs).toEqual([]);
    expect(fewer.fluids).toEqual([]);
    expect(fewer.controls).toEqual([]);
  });
});

describe('a case’s opening for learners', () => {
  /**
   * A FIXTURE: lines made up for the test. They say nothing about a
   * patient or a case and are not something to teach from.
   */
  const OPENING = [
    { tell: 'Fixture opening line one: made up for the test.' },
    { tell: 'Fixture opening line two: someone in the room says it.', speaker: 'made_up_nurse', note: 'Made up for the test.' },
    { tell: 'Fixture opening line three: nobody in particular.' },
  ];
  const CAST = { made_up_nurse: 'The made-up nurse' };
  const opened = (change: (c: Loose) => void = () => undefined) => {
    const c = whole();
    c.cast = { ...CAST };
    c.opening = clone(OPENING);
    change(c);
    return c;
  };
  const errors = (change: (c: Loose) => void) => errorsOf(opened(change)).join('\n');
  const loadedCase = (raw: RawCase) => {
    const result = loadCase(raw);
    if (!result.ok) throw new Error(result.errors.join('; '));
    return result.loaded;
  };
  const withOpening = loadedCase(compiledCase(opened(), {}));
  const view = learnerView(withOpening.pack, withOpening.layout);

  it('is laid out in the order written, each line with the cast member who says it, and the notes left behind', () => {
    expect(withOpening.layout.opening).toStrictEqual([
      { say: 'Fixture opening line one: made up for the test.' },
      { say: 'Fixture opening line two: someone in the room says it.', speaker: 'made_up_nurse' },
      { say: 'Fixture opening line three: nobody in particular.' },
    ]);
  });

  it('is sent to a learner’s screen with the view, under the names the cast gives its speakers, and nothing else is', () => {
    expect(view.opening).toStrictEqual([
      { say: 'Fixture opening line one: made up for the test.' },
      { say: 'Fixture opening line two: someone in the room says it.', speaker: 'The made-up nurse' },
      { say: 'Fixture opening line three: nobody in particular.' },
    ]);
    // Everything else of the view is what the case is sent without one.
    const { opening: _opening, ...rest } = view;
    expect(rest).toEqual(learnerView(pack, layout));
    // Plain JSON its own schema takes unchanged: what a station parses on arrival.
    const sent = JSON.stringify(view);
    expect(learnerViewSchema.parse(JSON.parse(sent))).toStrictEqual(view);
    // The lines and the speaker's name, and nothing of how the case wrote them.
    for (const key of ['tell', 'note', 'when', 'made_up_nurse', 'Made up for the test.']) expect(sent, key).not.toContain(`"${key}"`);
    expect(sent).not.toContain(scenario.title);
  });

  it('is not there at all for a case that has none: the layout and the view are what they were', () => {
    expect('opening' in compiledCase().layout).toBe(false);
    expect('opening' in layout).toBe(false);
    expect('opening' in learnerView(pack, layout)).toBe(false);
    expect(Object.keys(learnerViewSchema.parse(learnerView(pack, layout))).sort()).toEqual(['controls', 'drugs', 'findings', 'fluids', 'patient', 'statements', 'steps']);
    // An opening written and left empty is none.
    const empty = compiledCase(opened((c) => (c.opening = [])), {});
    expect('opening' in empty.layout).toBe(false);
    expect(JSON.stringify(empty.layout)).toBe(JSON.stringify(compiledCase(opened((c) => delete c.opening), {}).layout));
  });

  it('is layout and nothing of the pack: the session runs, logs and replays the same with it or without', () => {
    const without = loadedCase(compiledCase(opened((c) => delete c.opening), {}));
    expect(JSON.stringify(compiledCase(opened(), {}).pack)).toBe(JSON.stringify(compiledCase(opened((c) => delete c.opening), {}).pack));
    const script = () =>
      learner(
        at(5, { type: 'perform', what: 'test_step_one' }),
        at(20, { type: 'ask', what: 'test_list' }),
        at(205, { type: 'give', item: 'test_pressor', amount: 8, unit: 'mcg' }),
        at(240, { type: 'call_help' }),
      )();
    // Each to the case's own end, so the record holds a whole run.
    const maxSec = scenario.estimatedMinutes * 60 + 10;
    const a = runSession({ pack: withOpening.pack, learner: script(), maxSec });
    const b = runSession({ pack: without.pack, learner: script(), maxSec });
    expect(b.outcome).toBe('time');
    expect(JSON.stringify(a.archive)).toBe(JSON.stringify(b.archive));
    expect(JSON.stringify(a.inputLog)).toBe(JSON.stringify(b.inputLog));
    // Not a line of it is in the record, the log, or anything the session said back.
    const said = JSON.stringify([a.archive, a.outs, a.inputLog, a.trace]);
    for (const line of OPENING) expect(said).not.toContain(line.tell);
    expect(said).not.toContain('Fixture opening');
    // A record made by the case without an opening replays against the case with one, byte for byte.
    const again = replaySession({ pack: withOpening.pack, inputLog: b.inputLog, totalSteps: Math.round(b.archive.snapshot.elapsedSec * 10) });
    expect(JSON.stringify(again.archive)).toBe(JSON.stringify(b.archive));
  });

  it('does not compile for a line given to someone who is not in the cast', () => {
    expect(errors((c) => (c.opening[1].speaker = 'made_up_surgeon'))).toMatch(/opening\.1: "made_up_surgeon" is not one of the case's cast/);
    expect(errors((c) => delete c.cast)).toMatch(/opening\.1: "made_up_nurse" is not one of the case's cast/);
    expect(errors(() => undefined)).toBe('');
  });

  it('holds at most twelve lines, each within the format’s length for written words, and no key the format does not have', () => {
    expect(OPENING_LIMITS).toEqual({ lines: 12, length: 400 });
    const line = (i: number) => ({ tell: `Fixture opening line ${i}.` });
    expect(errors((c) => (c.opening = Array.from({ length: OPENING_LIMITS.lines }, (_, i) => line(i))))).toBe('');
    expect(errors((c) => (c.opening = Array.from({ length: OPENING_LIMITS.lines + 1 }, (_, i) => line(i))))).toMatch(/^opening: /);
    expect(errors((c) => (c.opening[0].tell = 'x'.repeat(OPENING_LIMITS.length)))).toBe('');
    expect(errors((c) => (c.opening[0].tell = 'x'.repeat(OPENING_LIMITS.length + 1)))).toMatch(/opening\.0\.tell/);
    // The same length the format gives any written words: a finding's answer of that length compiles, one longer does not.
    expect(broken((c) => (c.findings.test_look.tell = 'x'.repeat(OPENING_LIMITS.length)))).toBe('');
    expect(broken((c) => (c.findings.test_look.tell = 'x'.repeat(OPENING_LIMITS.length + 1)))).toMatch(/findings\.test_look\.tell/);
    expect(errors((c) => (c.opening[0].tell = ''))).toMatch(/opening\.0\.tell/);
    expect(errors((c) => (c.opening[0] = { say: 'Fixture.' }))).toMatch(/opening\.0/);
    expect(errors((c) => (c.opening[0].when = { calledForHelp: true }))).toMatch(/opening\.0/);
    expect(errors((c) => (c.opening = 'Fixture opening as one string.'))).toMatch(/^opening: /);
  });

  it('is shown as it is written: nothing is put into a line', () => {
    const quoted = loadedCase(compiledCase(opened((c) => (c.opening[0].tell = 'Fixture: {patient.allergies} {notice} {label:surgical-incision}')), {}));
    expect(learnerView(quoted.pack, quoted.layout).opening![0]).toEqual({ say: 'Fixture: {patient.allergies} {notice} {label:surgical-incision}' });
  });

  it('is the case’s own: a library item cannot bring one', () => {
    const c = whole();
    c.use = ['made-up/opening'];
    const found = errorsOf(c, { 'made-up/opening': { opening: clone(OPENING) } }).join('\n');
    expect(found).toMatch(/library "made-up\/opening"/);
  });

  it('does not load, written by hand into a layout, when a line is given to someone the pack’s cast does not list or it is too long', () => {
    const raw = clone(compiledCase(opened(), {}));
    raw.layout.opening[0].speaker = 'made_up_surgeon';
    const result = loadCase(raw);
    expect(result.ok ? '' : result.errors.join('\n')).toMatch(/opening line 1 is given to "made_up_surgeon", who is not in the pack's cast/);
    const long = clone(compiledCase(opened(), {}));
    long.layout.opening = Array.from({ length: OPENING_LIMITS.lines + 1 }, () => ({ say: 'Fixture.' }));
    const refused = loadCase(long);
    expect(refused.ok ? '' : refused.errors.join('\n')).toMatch(/^layout\.opening/);
    // The name goes to a station with the line, and a station takes a name no longer than a line. The case
    // format holds a cast's names to that already; a pack written by hand does not, and without this check
    // the case loads and its station refuses the whole view.
    const named = clone(compiledCase(opened(), {}));
    named.pack.cast.made_up_nurse.label = 'x'.repeat(OPENING_LIMITS.length + 1);
    const tooLong = loadCase(named);
    expect(tooLong.ok ? '' : tooLong.errors.join('\n')).toMatch(/opening line 2 is given to "made_up_nurse", whose name is longer than 400 characters/);
    named.pack.cast.made_up_nurse.label = 'x'.repeat(OPENING_LIMITS.length);
    const fits = loadedCase(named);
    expect(learnerViewSchema.safeParse(learnerView(fits.pack, fits.layout)).success).toBe(true);
  });

  it('arrives at a station no longer and no wider than it was sent: the view’s own schema holds the same limits and drops any other key', () => {
    const base = learnerView(pack, layout);
    const parse = (opening: unknown) => learnerViewSchema.safeParse({ ...base, opening });
    expect(parse(Array.from({ length: OPENING_LIMITS.lines }, () => ({ say: 'Fixture.' }))).success).toBe(true);
    expect(parse(Array.from({ length: OPENING_LIMITS.lines + 1 }, () => ({ say: 'Fixture.' }))).success).toBe(false);
    expect(parse([{ say: 'x'.repeat(OPENING_LIMITS.length + 1) }]).success).toBe(false);
    expect(parse([{ say: '' }]).success).toBe(false);
    const more = parse([{ say: 'Fixture.', speaker: 'The made-up nurse', when: { fact: 'map', lt: 1 }, note: 'Fixture.', tell: 'Fixture.' }]);
    expect(more.success && more.data.opening).toStrictEqual([{ say: 'Fixture.', speaker: 'The made-up nurse' }]);
  });
});

describe('a tray laid out in shelves', () => {
  /**
   * A FIXTURE: shelves made up for the test, over the made-up case's own
   * made-up tray and machine. Their names say nothing of what is on them.
   */
  const SHELVES = [
    { id: 'fixture_second', label: 'Fixture shelf two', items: ['test_fluid', 'test_dial'], note: 'Made up for the test.' },
    { id: 'fixture_first', label: 'Fixture shelf one', items: ['test_pressor'] },
  ];
  const AS_LAID = [
    { id: 'fixture_second', label: 'Fixture shelf two', items: ['test_fluid', 'test_dial'] },
    { id: 'fixture_first', label: 'Fixture shelf one', items: ['test_pressor'] },
  ];
  /** Where each made-up shelf stands in the list as written. */
  const SECOND = 0;
  const FIRST = 1;
  /** As a station is sent them: each shelf's name and what is on it, without the shelf's own id. */
  const AS_SENT = AS_LAID.map(({ label, items }) => ({ label, items }));
  const shelved = (change: (c: Loose) => void = () => undefined) => {
    const c = whole();
    c.shelves = clone(SHELVES);
    change(c);
    return c;
  };
  const errors = (change: (c: Loose) => void) => errorsOf(shelved(change)).join('\n');
  const loadedCase = (raw: RawCase) => {
    const result = loadCase(raw);
    if (!result.ok) throw new Error(result.errors.join('; '));
    return result.loaded;
  };
  const withShelves = loadedCase(compiledCase(shelved(), {}));
  const view = learnerView(withShelves.pack, withShelves.layout);

  it('is laid out in the order written, a medication or a control on each, and the notes left behind', () => {
    expect(withShelves.layout.shelves).toStrictEqual(AS_LAID);
    expect(lintPack(withShelves.pack).problems).toEqual([]);
  });

  it('is sent to a learner’s screen with the view as a list of names and ids, and nothing else of the view changes', () => {
    expect(view.shelves).toStrictEqual(AS_SENT);
    const { shelves: _shelves, ...rest } = view;
    expect(rest).toEqual(learnerView(pack, layout));
    // Plain JSON its own schema takes unchanged: what a station parses on arrival.
    const sent = JSON.stringify(view);
    expect(learnerViewSchema.parse(JSON.parse(sent))).toStrictEqual(view);
    // Every id on a shelf is one the view already holds, and a shelf brings no words but its name.
    const offered = [...view.drugs, ...view.fluids, ...view.controls].map((entry) => entry.id);
    for (const shelf of view.shelves!) for (const item of shelf.items) expect(offered).toContain(item);
    expect(sent).not.toContain('"note"');
    expect(sent).not.toContain('Made up for the test.');
    // A shelf's own id is the author's word for it. Nothing on a station reads it, and it is not sent.
    expect(sent).not.toContain('fixture_first');
    expect(sent).not.toContain('fixture_second');
  });

  it('is not there at all for a case that names none: the layout and the view are what they were', () => {
    expect('shelves' in compiledCase().layout).toBe(false);
    expect('shelves' in layout).toBe(false);
    expect('shelves' in learnerView(pack, layout)).toBe(false);
    // Shelves written and left empty are none, byte for byte.
    const empty = compiledCase(shelved((c) => (c.shelves = [])), {});
    expect(JSON.stringify(empty)).toBe(JSON.stringify(compiledCase(whole(), {})));
  });

  it('is layout and nothing of the pack: the session runs, logs and replays the same with it or without', () => {
    const without = loadedCase(compiledCase(whole(), {}));
    expect(JSON.stringify(compiledCase(shelved(), {}).pack)).toBe(JSON.stringify(compiledCase(whole(), {}).pack));
    const script = () =>
      learner(
        at(5, { type: 'perform', what: 'test_step_one' }),
        at(205, { type: 'give', item: 'test_pressor', amount: 8, unit: 'mcg' }),
        at(210, { type: 'give', item: 'test_fluid', amount: 22, unit: 'mL' }),
        at(215, { type: 'set', target: 'test_dial', value: 3, change: 'down' }),
      )();
    const maxSec = scenario.estimatedMinutes * 60 + 10;
    const a = runSession({ pack: withShelves.pack, learner: script(), maxSec });
    const b = runSession({ pack: without.pack, learner: script(), maxSec });
    expect(b.outcome).toBe('time');
    expect(JSON.stringify(a.archive)).toBe(JSON.stringify(b.archive));
    expect(JSON.stringify([a.archive, a.outs, a.inputLog, a.trace])).not.toContain('Fixture shelf');
    // A record the case left before it had shelves replays against the case with them, byte for byte.
    const again = replaySession({ pack: withShelves.pack, inputLog: b.inputLog, totalSteps: Math.round(b.archive.snapshot.elapsedSec * 10) });
    expect(JSON.stringify(again.archive)).toBe(JSON.stringify(b.archive));
  });

  it('does not compile for an item the case does not have, or one on two shelves, and says so in plain words', () => {
    expect(errors(() => undefined)).toBe('');
    expect(errors((c) => c.shelves[FIRST].items.push('no_such_item'))).toBe(
      'shelves.fixture_first: "no_such_item" is not one of the case\'s medications or the machine\'s controls',
    );
    expect(errors((c) => c.shelves[FIRST].items.push('test_fluid'))).toBe(
      'shelves.fixture_first: "test_fluid" is already on the shelf "fixture_second": a thing goes on one shelf',
    );
    expect(errors((c) => c.shelves[FIRST].items.push('test_dial'))).toMatch(/"test_dial" is already on the shelf "fixture_second"/);
    expect(errors((c) => c.shelves[FIRST].items.push('test_pressor'))).toBe('shelves.fixture_first: "test_pressor" is on this shelf twice');
    // A step, a finding or a name every object has is not something a shelf holds.
    expect(errors((c) => (c.shelves[FIRST].items = ['test_step_one']))).toMatch(/"test_step_one" is not one of the case's medications or the machine's controls/);
    expect(errors((c) => (c.shelves[FIRST].items = ['constructor']))).toMatch(/"constructor" is not one of the case's medications or the machine's controls/);
    // An id that is both a medication and a control cannot be told apart on a shelf.
    const both = errors((c) => {
      c.machine.test_pressor = { label: 'Test dial two', min: 0, max: 9, step: 1, initial: null };
    });
    expect(both).toBe('shelves.fixture_first: "test_pressor" is both a medication and a control in this case, so a shelf cannot say which it holds');
  });

  it('holds an id, a short name, at least one item, and no key the format does not have', () => {
    expect(TRAY_LIMITS).toEqual({ shelves: 8, label: 24, items: 32, strength: 32 });
    expect(errors((c) => (c.shelves[FIRST].label = 'x'.repeat(TRAY_LIMITS.label)))).toBe('');
    // Each is refused in words an author can act on, once, and not in the schema library's own.
    // What is wrong with one shelf as written is said of its place in the list it is written in.
    expect(errors((c) => (c.shelves[FIRST].label = 'x'.repeat(TRAY_LIMITS.label + 1)))).toBe("shelves.1.label: a shelf's name is at most 24 characters");
    expect(errors((c) => (c.shelves[FIRST].label = ''))).toBe('shelves.1.label: a shelf needs a name');
    // A name of nothing but spaces would be a tab with no name.
    expect(errors((c) => (c.shelves[FIRST].label = '   '))).toBe('shelves.1.label: a shelf needs a name');
    expect(errors((c) => (c.shelves[FIRST].items = []))).toBe('shelves.1.items: a shelf holds at least one thing');
    expect(errors((c) => (c.shelves[FIRST].items = Array.from({ length: TRAY_LIMITS.items + 1 }, () => 'test_pressor')))).toBe(
      'shelves.1.items: a shelf holds at most 32 things',
    );
    expect(errors((c) => (c.shelves[FIRST].colour = '#f00'))).toMatch(/^shelves\.1/);
    // A shelf that is not written as one, or that leaves its name or its items out, is told so in the same words.
    expect(errors((c) => (c.shelves = ['test_pressor']))).toBe('shelves.0: a shelf is written with its "id", "label" and "items"');
    expect(errors((c) => delete c.shelves[FIRST].label)).toBe('shelves.1.label: a shelf needs a name');
    expect(errors((c) => delete c.shelves[FIRST].items)).toBe('shelves.1.items: a shelf holds at least one thing');
    // Its id is the word the case knows it by: a shelf has one, of an id's length.
    expect(errors((c) => delete c.shelves[SECOND].id)).toBe('shelves.0.id: a shelf needs an id');
    expect(errors((c) => (c.shelves[SECOND].id = ''))).toBe('shelves.0.id: a shelf needs an id');
    expect(errors((c) => (c.shelves[SECOND].id = 'x'.repeat(64)))).toBe('');
    expect(errors((c) => (c.shelves[SECOND].id = 'x'.repeat(65)))).toBe("shelves.0.id: a shelf's id is at most 64 characters");
  });

  it('is written once in a list: two shelves of one id in the same file are refused, in a case and in a library item', () => {
    const again = { id: 'fixture_second', label: 'Fixture shelf two, again', items: ['test_pressor'] };
    expect(errors((c) => (c.shelves = [c.shelves[SECOND], again]))).toBe('shelves.1.id: there is already a shelf "fixture_second" in this list: a shelf is written once');
    const twice = { 'made-up/shelves': { shelves: [SHELVES[FIRST], { ...SHELVES[FIRST], label: 'Fixture shelf one, again' }] } };
    expect(errorsOf({ ...whole(), use: ['made-up/shelves'] }, twice).join('\n')).toBe(
      'library "made-up/shelves": shelves.1.id: there is already a shelf "fixture_first" in this list: a shelf is written once',
    );
  });

  it('holds at most eight shelves, the library’s and the case’s own counted together', () => {
    const many = (count: number) => {
      const c = whole();
      c.medications = Object.fromEntries(
        Array.from({ length: count }, (_, i) => [`fixture_item_${i}`, { label: `Fixture item ${i}`, class: 'fixture', unit: 'mg', syringe: { perMl: 1, presets: [], step: 1, color: '#123abc' } }]),
      );
      // The made-up rules name the made-up tray's own two, which this tray leaves out.
      Object.assign(c, { named: {}, actions: {}, events: [], phases: [], findings: {} });
      c.shelves = Array.from({ length: count }, (_, i) => ({ id: `fixture_shelf_${i}`, label: `Fixture shelf ${i}`, items: [`fixture_item_${i}`] }));
      return c;
    };
    expect(errorsOf(many(TRAY_LIMITS.shelves)).join('\n')).toBe('');
    expect(errorsOf(many(TRAY_LIMITS.shelves + 1)).join('\n')).toBe('shelves: a tray has at most 8 shelves');
    // Eight of the case's own and a ninth a library item brings, with something of its own on it.
    const brought = {
      medications: { fixture_item_more: { label: 'Fixture item more', class: 'fixture', unit: 'mg', syringe: { perMl: 1, presets: [], step: 1, color: '#123abc' } } },
      shelves: [{ id: 'fixture_shelf_more', label: 'Fixture shelf more', items: ['fixture_item_more'] }],
    };
    const nine: Loose = { ...many(TRAY_LIMITS.shelves), use: ['made-up/shelf'] };
    expect(errorsOf(nine, { 'made-up/shelf': brought }).join('\n')).toBe('shelves: a tray has at most 8 shelves');
    expect(errorsOf({ ...nine, shelves: nine.shelves.slice(1) }, { 'made-up/shelf': brought }).join('\n')).toBe('');
    // A shelf the case restates is the one shelf it was: eight, with one of them given again by the case.
    const restated = { ...brought, shelves: [{ id: 'fixture_shelf_0', label: 'Fixture shelf more', items: ['fixture_item_more'] }] };
    expect(errorsOf({ ...nine, shelves: [...nine.shelves.slice(1), { id: 'fixture_shelf_0', label: 'Fixture shelf 0', items: ['fixture_item_0', 'fixture_item_more'] }] }, { 'made-up/shelf': restated }).join('\n')).toBe('');
  });

  it('compiles with a medication on no shelf: the station draws it under a last tab, so a saved case that gains one shelf still runs', () => {
    const one = compiledCase(shelved((c) => c.shelves.splice(SECOND, 1)), {});
    expect(one.layout.shelves).toStrictEqual([AS_LAID[FIRST]]);
    const { pack: p, layout: l } = loadedCase(one);
    // The view still offers everything: what is on no shelf is in its lists, and on no shelf of the view.
    const sent = learnerView(p, l);
    expect(sent.fluids.map((f) => f.id)).toEqual(['test_fluid']);
    expect(sent.shelves).toStrictEqual([AS_SENT[FIRST]]);
  });

  it('can be brought by a library item, in the order the item writes them, and checked like the case’s own', () => {
    const library = { 'made-up/shelves': { shelves: clone(SHELVES) } };
    const using = { ...whole(), use: ['made-up/shelves'] };
    expect(compiledCase(using, library).layout.shelves).toStrictEqual(AS_LAID);
    const broken = { 'made-up/shelves': { shelves: [{ id: 'fixture_first', label: 'Fixture shelf one', items: ['no_such_item'] }] } };
    expect(errorsOf(using, broken).join('\n')).toMatch(/shelves\.fixture_first: "no_such_item" is not one of the case's medications/);
  });

  /**
   * The one thing a record by id gave that a list has to be given: a later
   * shelf of an id already there takes the earlier one's place. Without
   * it, a case that changed the name of a shelf it uses, or put one more
   * thing on it, would move that shelf's tab to the end of the row.
   */
  it('assembles what the case uses first, in the order used, then the case’s own: a shelf of an id already there replaces the earlier one where it stood', () => {
    const laid = (file: Loose, library: Record<string, unknown>) => compiledCase(file, library).layout.shelves;
    const library = { 'made-up/shelves': { shelves: clone(SHELVES) } };
    const using = { ...whole(), use: ['made-up/shelves'] };
    // The case restates the first tab's shelf, its name and what is on it, and the tab does not move.
    const restated = { id: 'fixture_second', label: 'Fixture shelf two, again', items: ['test_dial', 'test_fluid'] };
    expect(laid({ ...using, shelves: [restated] }, library)).toStrictEqual([restated, AS_LAID[FIRST]]);
    // A shelf of the case's own that is new goes after what it was given, in the order written,
    // and the order the case writes the ones it restates in moves nothing.
    const added = { id: 'fixture_third', label: 'Fixture shelf three', items: ['test_cuff'] };
    const later = { id: 'fixture_first', label: 'Fixture shelf one, again', items: ['test_pressor'] };
    expect(laid({ ...using, shelves: [added, later, restated] }, library)).toStrictEqual([restated, later, added]);
    // The note goes with the entry it was written on: a restated shelf does not keep the earlier one's.
    const assembled = assembleCase({ ...using, shelves: [restated] }, library);
    expect(assembled.ok && assembled.file.shelves).toStrictEqual([restated, SHELVES[FIRST]]);
    // Two items that bring a shelf of one id: the later one's stands, where the earlier one's stood.
    const two = {
      'made-up/shelves': { shelves: clone(SHELVES) },
      'made-up/more-shelves': { shelves: [added, restated] },
    };
    expect(laid({ ...whole(), use: ['made-up/shelves', 'made-up/more-shelves'] }, two)).toStrictEqual([restated, AS_LAID[FIRST], added]);
    expect(laid({ ...whole(), use: ['made-up/more-shelves', 'made-up/shelves'] }, two)).toStrictEqual([added, AS_LAID[SECOND], AS_LAID[FIRST]]);
    // What is on a restated shelf is checked as it now stands, against the other shelves as they now stand.
    const clash = { id: 'fixture_second', label: 'Fixture shelf two', items: ['test_pressor'] };
    expect(errorsOf({ ...using, shelves: [clash] }, library).join('\n')).toBe('shelves.fixture_first: "test_pressor" is already on the shelf "fixture_second": a thing goes on one shelf');
  });

  /**
   * Why shelves are a list. A custom scenario carries its case file in its
   * `rules`, and a scenario saved to the cloud is kept in a PostgreSQL
   * `jsonb` column (`db/schema.sql`). `jsonb` "does not preserve the order
   * of object keys" (the PostgreSQL manual, "JSON Types"): it keeps an
   * object's keys sorted, the shorter key first and keys of one length by
   * their bytes. It keeps a list as written. `stored` is that store, as
   * far as order goes: what a file is when it comes back from it.
   */
  const stored = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(stored);
    if (value === null || typeof value !== 'object') return value;
    const bytes = (key: string) => Buffer.from(key, 'utf8');
    const keys = Object.keys(value).sort((a, b) => bytes(a).length - bytes(b).length || Buffer.compare(bytes(a), bytes(b)));
    return Object.fromEntries(keys.map((key) => [key, stored((value as Loose)[key])]));
  };

  it('comes back from a store that sorts every object’s keys with its shelves in the order written, where a record by id would not', () => {
    const written = shelved();
    const back = stored(clone(written)) as Loose;
    // The store is one that reorders: the file's own keys come back sorted, and so do a shelf's.
    expect(Object.keys(back)).not.toEqual(Object.keys(written));
    expect(Object.keys(back.shelves[SECOND])).toEqual(['id', 'note', 'items', 'label']);
    expect(back).toEqual(written);
    // And the case compiles to the same shelves in the same order, for the layout and for a station.
    const before = loadedCase(compiledCase(written, {}));
    const after = loadedCase(compiledCase(back, {}));
    expect(before.layout.shelves).toStrictEqual(AS_LAID);
    expect(after.layout.shelves).toStrictEqual(AS_LAID);
    expect(JSON.stringify(after.layout.shelves)).toBe(JSON.stringify(before.layout.shelves));
    expect(JSON.stringify(learnerView(after.pack, after.layout).shelves)).toBe(JSON.stringify(view.shelves));

    // The same shelves written the old way, a record by id. The store hands them back in another
    // order (the shorter id first), which is the order their tabs would have been drawn in.
    const record = Object.fromEntries(SHELVES.map(({ id, ...shelf }) => [id, shelf]));
    expect(Object.keys(record)).toEqual(['fixture_second', 'fixture_first']);
    expect(Object.keys(stored(record) as Loose)).toEqual(['fixture_first', 'fixture_second']);
    // So a record is not a way to write shelves: it is refused, as written and as stored, in words that say what they are.
    const refusal = 'shelves: a tray\'s shelves are a list, in the order their tabs are shown, each with its "id", "label" and "items"';
    expect(errors((c) => (c.shelves = record))).toBe(refusal);
    expect(errorsOf(stored(shelved((c) => (c.shelves = record)))).join('\n')).toBe(refusal);
    expect(errorsOf({ ...whole(), use: ['made-up/shelves'] }, { 'made-up/shelves': { shelves: record } }).join('\n')).toBe(`library "made-up/shelves": ${refusal}`);
  });

  it('does not load, written by hand into a layout, with a shelf that holds what the layout lacks, a thing twice, or too much', () => {
    const problems = (edit: (raw: { pack: Loose; layout: Loose }) => void) => {
      const raw = clone(compiledCase(shelved(), {}));
      edit(raw);
      const result = loadCase(raw);
      return result.ok ? '' : result.errors.join('\n');
    };
    expect(problems(() => undefined)).toBe('');
    expect(problems((raw) => raw.layout.shelves[1].items.push('no_such_item'))).toMatch(/shelf "fixture_first" holds "no_such_item", which is not a syringe, a bag, something counted or a control of this case/);
    expect(problems((raw) => raw.layout.shelves[1].items.push('test_fluid'))).toMatch(/"test_fluid" is on two shelves, "fixture_second" and "fixture_first"/);
    expect(problems((raw) => raw.layout.shelves[1].items.push('test_pressor'))).toMatch(/shelf "fixture_first" holds "test_pressor" twice/);
    expect(problems((raw) => raw.layout.shelves.push({ id: 'fixture_first', label: 'Fixture shelf again', items: ['test_cuff'] }))).toMatch(/shelf "fixture_first" is laid out twice/);
    expect(problems((raw) => (raw.layout.shelves[0].label = 'x'.repeat(TRAY_LIMITS.label + 1)))).toMatch(/^layout\.shelves\.0\.label/);
    expect(problems((raw) => (raw.layout.shelves[0].label = ' '))).toMatch(/^layout\.shelves\.0\.label/);
    expect(problems((raw) => (raw.layout.shelves[0].note = 'Fixture.'))).toMatch(/^layout\.shelves\.0/);
    const nine = Array.from({ length: TRAY_LIMITS.shelves + 1 }, (_, i) => ({ id: `fixture_${i}`, label: 'Fixture', items: ['test_pressor'] }));
    expect(problems((raw) => (raw.layout.shelves = nine))).toMatch(/^layout\.shelves/);
  });

  it('is sent with what the view offers of it, and not sent empty', () => {
    const fewer = learnerView({ ...withShelves.pack, formulary: {} }, withShelves.layout);
    expect(fewer.shelves).toStrictEqual([{ label: 'Fixture shelf two', items: ['test_dial'] }]);
    expect('shelves' in learnerView({ ...withShelves.pack, formulary: {}, controls: {} }, withShelves.layout)).toBe(false);
  });

  it('arrives at a station no longer and no wider than it was sent: the view’s own schema holds the same limits and drops any other key', () => {
    const base = learnerView(pack, layout);
    const parse = (shelves: unknown) => learnerViewSchema.safeParse({ ...base, shelves });
    const shelf = (i: number) => ({ label: `Fixture ${i}`, items: ['test_pressor'] });
    expect(parse(Array.from({ length: TRAY_LIMITS.shelves }, (_, i) => shelf(i))).success).toBe(true);
    expect(parse(Array.from({ length: TRAY_LIMITS.shelves + 1 }, (_, i) => shelf(i))).success).toBe(false);
    expect(parse([{ ...shelf(0), label: 'x'.repeat(TRAY_LIMITS.label + 1) }]).success).toBe(false);
    expect(parse([{ ...shelf(0), items: [] }]).success).toBe(false);
    // A shelf's own id is one of the keys dropped: a host that parses what it is about to send cannot send it.
    const more = parse([{ ...shelf(0), id: 'fixture_id', note: 'Fixture.', when: { fact: 'map', lt: 1 }, marks: ['verify-iv'] }]);
    expect(more.success && more.data.shelves).toStrictEqual([shelf(0)]);
  });

  /**
   * The view's schema as a station page had it before a case could have
   * shelves, copied here whole and not kept up with the one in `view.ts`.
   * It stands for a station page that was opened before the app was
   * updated and is still open when a newer controller sends it a view.
   */
  const olderViewSchema = (() => {
    const id = z.string().min(1).max(64);
    const named = z.object({ id, label: z.string() });
    return z.object({
      patient: z.string(),
      drugs: z.array(
        z.object({
          id,
          label: z.string(),
          unit: z.enum(['mcg', 'mg', 'g', 'units']),
          perMl: z.number().positive(),
          per: z.enum(['puff']).optional(),
          presets: z.array(z.number().positive()),
          step: z.number().positive(),
          sizeMl: z.number().positive().optional(),
          color: z.string(),
        }),
      ),
      fluids: z.array(z.object({ id, label: z.string(), unit: z.enum(['mL', 'L']), presets: z.array(z.number().positive()).min(1), step: z.number().positive() })),
      controls: z.array(
        z.object({ id, label: z.string(), unit: z.string().optional(), min: z.number(), max: z.number(), step: z.number().positive(), initial: z.number().nullable(), dot: z.string().optional() }),
      ),
      steps: z.array(named),
      findings: z.array(named),
      // The kinds are the protocol's own list, which is the one it was then.
      statements: z.array(z.object({ kind: z.enum(STATEMENT_KINDS), heading: z.string(), topics: z.array(named).min(1) })),
      opening: z.array(z.object({ say: z.string().min(1).max(400), speaker: z.string().min(1).max(400).optional() })).max(12).optional(),
    });
  })();

  it('leaves an older station page its flat tray: a page that does not know of shelves drops them, and reads the rest as it always did', () => {
    // The older schema is a fair copy: a view with no shelves reads the same through it and through today's.
    const plain = JSON.parse(JSON.stringify(learnerView(pack, layout)));
    expect(olderViewSchema.parse(plain)).toStrictEqual(learnerViewSchema.parse(plain));
    // Sent a view with shelves, the older page has every drug, fluid and control, a control a shelf lists included, and no shelves.
    const older = olderViewSchema.parse(JSON.parse(JSON.stringify(view)));
    expect('shelves' in older).toBe(false);
    expect(older).toStrictEqual(olderViewSchema.parse(plain));
    expect(older.controls.map((c) => c.id)).toEqual(['test_dial', 'test_cuff']);
  });

  it('an older station page does not take a bag with no amount one tap away: it refuses that view whole, and that is the one thing here an older page cannot read', () => {
    const c = shelved();
    c.medications.test_fluid.bag = { presets: [], step: 11, strength: 'fixture strength' };
    const bare = loadedCase(compiledCase(c, {}));
    const sent = JSON.parse(JSON.stringify(learnerView(bare.pack, bare.layout)));
    expect(learnerViewSchema.safeParse(sent).success).toBe(true);
    expect(olderViewSchema.safeParse(sent).success).toBe(false);
    // With one amount offered it reads again, the strength dropped and "bag" read in its place.
    sent.fluids[0].presets = [11];
    const older = olderViewSchema.parse(sent);
    expect(older.fluids).toStrictEqual([{ id: 'test_fluid', label: 'Test fluid', unit: 'mL', presets: [11], step: 11 }]);
  });
});

describe('a bag with no amount one tap away, and a strength to read', () => {
  /** A FIXTURE: the made-up fluid's bag with no amounts offered and made-up words for its strength. */
  const BAG = { presets: [], step: 11, strength: 'fixture strength' };
  const bagged = (change: (c: Loose) => void = () => undefined) => {
    const c = whole();
    c.medications.test_fluid.bag = clone(BAG);
    change(c);
    return c;
  };
  const errors = (change: (c: Loose) => void) => errorsOf(bagged(change)).join('\n');
  const loadedBag = (() => {
    const result = loadCase(compiledCase(bagged(), {}));
    if (!result.ok) throw new Error(result.errors.join('; '));
    return result.loaded;
  })();

  it('compiles and loads, with nothing for the lint to say, and is sent with its strength and no amounts', () => {
    expect(loadedBag.layout.bags).toStrictEqual({ test_fluid: BAG });
    expect(lintPack(loadedBag.pack).problems).toEqual([]);
    const view = learnerView(loadedBag.pack, loadedBag.layout);
    expect(view.fluids).toStrictEqual([{ id: 'test_fluid', label: 'Test fluid', unit: 'mL', presets: [], step: 11, strength: 'fixture strength' }]);
    expect(learnerViewSchema.parse(JSON.parse(JSON.stringify(view)))).toStrictEqual(view);
    // A bag that says no strength is sent none, as before.
    expect('strength' in learnerView(pack, layout).fluids[0]).toBe(false);
  });

  it('is the same pack: the amounts offered and the strength are how a bag is drawn, and nothing of the rules', () => {
    expect(JSON.stringify(compiledCase(bagged(), {}).pack)).toBe(JSON.stringify(compiledCase(whole(), {}).pack));
  });

  it('is still a volume to the rules: a bolus of a size and a total in mL count as they did', () => {
    const falls = event('post-induction-hypotension').autoAtSec!;
    const run = runSession({
      pack: loadedBag.pack,
      // What the stepper gives: one step, then two.
      learner: learner(at(falls + 10, { type: 'give', item: 'test_fluid', amount: 11, unit: 'mL' }), at(falls + 20, { type: 'give', item: 'test_fluid', amount: 33, unit: 'mL' }))(),
      maxSec: falls + 60,
    });
    expect(run.outs.filter((o) => o.type === 'refused')).toEqual([]);
    expect(run.archive.snapshot.actions.find((a) => a.actionId === 'give-fluid-bolus')?.status).toBe('done');
    expect(run.archive.snapshot.firedEventIds).toContain('fluid-bolus-effect');
    const labels = run.archive.snapshot.log.map((l) => l.label);
    expect(labels).toContain('Test fluid 11 mL');
    // Over the made-up total of 33 mL once the second is in.
    expect(labels).toContain('Test note: over the made-up volume.');
  });

  it('holds a few words for a strength, on a bag only', () => {
    expect(errors((c) => (c.medications.test_fluid.bag.strength = 'x'.repeat(TRAY_LIMITS.strength)))).toBe('');
    expect(errors((c) => (c.medications.test_fluid.bag.strength = 'x'.repeat(TRAY_LIMITS.strength + 1)))).toBe(
      "medications.test_fluid.bag.strength: a bag's strength is at most 32 characters",
    );
    // No words, or only spaces, would be a tile that reads blank where it read "bag".
    for (const blank of ['', '  ']) {
      expect(errors((c) => (c.medications.test_fluid.bag.strength = blank))).toBe('medications.test_fluid.bag.strength: a strength needs some words: write them, or leave it out');
    }
    expect(errors((c) => (c.medications.test_pressor.syringe.strength = 'fixture strength'))).toMatch(/medications\.test_pressor\.syringe/);
    // Still at most four amounts, and still a step.
    expect(errors((c) => (c.medications.test_fluid.bag.presets = [1, 2, 3, 4, 5]))).toMatch(/medications\.test_fluid\.bag\.presets/);
    expect(errors((c) => delete c.medications.test_fluid.bag.step)).toMatch(/medications\.test_fluid\.bag\.step/);
  });
});

describe('a marking on a syringe’s label', () => {
  /** A FIXTURE: the made-up pressor's syringe with a marking. Which marking a real drug takes is its library item's to say. */
  const marked = (marking: unknown = 'stripes') => {
    const c = whole();
    c.medications.test_pressor.syringe.marking = marking;
    return c;
  };
  const load = (raw: Loose) => {
    const result = loadCase(compiledCase(raw, {}));
    if (!result.ok) throw new Error(result.errors.join('; '));
    return result.loaded;
  };
  const plain = learnerView(pack, layout);

  it.each(['stripes', 'bar'] as const)('compiles and loads as %s, with nothing for the lint to say, and is sent with the rest of the syringe', (marking) => {
    const { pack: markedPack, layout: markedLayout } = load(marked(marking));
    expect(lintPack(markedPack).problems).toEqual([]);
    expect(markedLayout.syringes.test_pressor).toStrictEqual({ perMl: 3, presets: [7, 8, 9], step: 1, color: '#123abc', marking });
    const view = learnerView(markedPack, markedLayout);
    expect(view.drugs).toStrictEqual([{ id: 'test_pressor', label: 'Test pressor', unit: 'mcg', perMl: 3, presets: [7, 8, 9], step: 1, color: '#123abc', marking }]);
    // As it arrives: plain JSON its own schema accepts unchanged.
    expect(learnerViewSchema.parse(JSON.parse(JSON.stringify(view)))).toStrictEqual(view);
    // And nothing else of the view moves.
    const { drugs: _drugs, ...rest } = view;
    const { drugs: _plainDrugs, ...plainRest } = plain;
    expect(JSON.stringify(rest)).toBe(JSON.stringify(plainRest));
  });

  it('is not there at all for a syringe that has none: the layout and the view are what they were', () => {
    expect('marking' in layout.syringes.test_pressor).toBe(false);
    expect(plain.drugs.some((drug) => 'marking' in drug)).toBe(false);
    // The marked view less its one key is the plain view, byte for byte.
    const { pack: markedPack, layout: markedLayout } = load(marked());
    const view = learnerView(markedPack, markedLayout);
    const without = { ...view, drugs: view.drugs.map(({ marking: _marking, ...drug }) => drug) };
    expect(JSON.stringify(without)).toBe(JSON.stringify(plain));
  });

  it('is how a label is drawn and nothing of the pack: the session runs, logs and replays the same with it or without', () => {
    const withMarking = load(marked('bar'));
    const without = load(whole());
    expect(JSON.stringify(compiledCase(marked('bar'), {}).pack)).toBe(JSON.stringify(compiledCase(whole(), {}).pack));
    const script = () =>
      learner(at(5, { type: 'perform', what: 'test_step_one' }), at(205, { type: 'give', item: 'test_pressor', amount: 8, unit: 'mcg' }), at(210, { type: 'give', item: 'test_fluid', amount: 22, unit: 'mL' }))();
    const maxSec = scenario.estimatedMinutes * 60 + 10;
    const a = runSession({ pack: withMarking.pack, learner: script(), maxSec });
    const b = runSession({ pack: without.pack, learner: script(), maxSec });
    expect(b.outcome).toBe('time');
    expect(b.archive.snapshot.firedEventIds).toContain('phenylephrine-effect');
    expect(JSON.stringify(a.archive)).toBe(JSON.stringify(b.archive));
    expect(JSON.stringify(a.outs)).toBe(JSON.stringify(b.outs));
    // No word of it in the record, the log, or anything the session said back.
    expect(JSON.stringify([a.archive, a.outs, a.inputLog, a.trace])).not.toMatch(/marking|stripes|"bar"/);
    // A record the case left before its syringe had a marking replays against the case with one, byte for byte.
    const again = replaySession({ pack: withMarking.pack, inputLog: b.inputLog, totalSteps: Math.round(b.archive.snapshot.elapsedSec * 10) });
    expect(JSON.stringify(again.archive)).toBe(JSON.stringify(b.archive));
  });

  it('is one of the two the format has: any other is refused, in a case and in a library item, and a bag takes none', () => {
    const refusal = "medications.test_pressor.syringe.marking: a syringe's marking is one of: stripes, bar; leave it out for a plain label";
    for (const other of ['dots', 'STRIPES', '', 7, true, null, ['stripes']]) expect(errorsOf(marked(other)).join('\n'), JSON.stringify(other)).toBe(refusal);
    const item = { medications: { test_marked: { label: 'Test marked', class: 'test_class', unit: 'mg', syringe: { perMl: 1, presets: [], step: 1, color: '#123abc', marking: 'dots' } } } };
    expect(errorsOf({ ...CASE, use: ['made-up/marked'] }, { 'made-up/marked': item }).join('\n')).toMatch(/library "made-up\/marked": medications\.test_marked\.syringe\.marking: a syringe's marking is one of: stripes, bar/);
    const bagged = whole();
    bagged.medications.test_fluid.bag.marking = 'stripes';
    expect(errorsOf(bagged).join('\n')).toMatch(/medications\.test_fluid\.bag: Unrecognized key: "marking"/);
  });

  it('does not load, written by hand into a layout, with a marking the format does not have', () => {
    const raw = compiledCase(marked(), {});
    expect(loadCase(raw).ok).toBe(true);
    raw.layout.syringes.test_pressor.marking = 'dots';
    expect(loadCase(raw).ok).toBe(false);
  });

  /**
   * The view's schema as a station page had it before a syringe could
   * carry a marking, copied here whole and not kept up with the one in
   * `view.ts`. It stands for a station page that was opened before the
   * app was updated and is still open when a newer controller sends it a
   * view.
   */
  const olderViewSchema = (() => {
    const id = z.string().min(1).max(64);
    const named = z.object({ id, label: z.string() });
    return z.object({
      patient: z.string(),
      drugs: z.array(
        z.object({
          id,
          label: z.string(),
          unit: z.enum(['mcg', 'mg', 'g', 'units']),
          perMl: z.number().positive(),
          per: z.enum(['puff']).optional(),
          presets: z.array(z.number().positive()),
          step: z.number().positive(),
          sizeMl: z.number().positive().optional(),
          color: z.string(),
        }),
      ),
      fluids: z.array(
        z.object({ id, label: z.string(), unit: z.enum(['mL', 'L']), presets: z.array(z.number().positive()), step: z.number().positive(), strength: z.string().min(1).max(32).optional() }),
      ),
      controls: z.array(
        z.object({ id, label: z.string(), unit: z.string().optional(), min: z.number(), max: z.number(), step: z.number().positive(), initial: z.number().nullable(), dot: z.string().optional() }),
      ),
      steps: z.array(named),
      findings: z.array(named),
      // The kinds are the protocol's own list, which is the one it was then.
      statements: z.array(z.object({ kind: z.enum(STATEMENT_KINDS), heading: z.string(), topics: z.array(named).min(1) })),
      opening: z.array(z.object({ say: z.string().min(1).max(400), speaker: z.string().min(1).max(400).optional() })).max(12).optional(),
      shelves: z.array(z.object({ label: z.string().min(1).max(24), items: z.array(id).min(1).max(32) })).max(8).optional(),
    });
  })();

  it('leaves an older station page its tray: a page that does not know of markings drops them, and draws every syringe as it always did', () => {
    // The older schema is a fair copy: a view with no marking reads the same through it and through today's.
    const sentPlain = JSON.parse(JSON.stringify(plain));
    expect(olderViewSchema.parse(sentPlain)).toStrictEqual(learnerViewSchema.parse(sentPlain));
    for (const marking of ['stripes', 'bar']) {
      const { pack: markedPack, layout: markedLayout } = load(marked(marking));
      const older = olderViewSchema.parse(JSON.parse(JSON.stringify(learnerView(markedPack, markedLayout))));
      expect(older.drugs.some((drug) => 'marking' in drug)).toBe(false);
      expect(older).toStrictEqual(olderViewSchema.parse(sentPlain));
    }
  });

  it('is read as none by a station that has no drawing for it: a marking a page does not know is not a reason to refuse the view', () => {
    const sent = JSON.parse(JSON.stringify(plain)) as { drugs: Record<string, unknown>[] };
    for (const unknown of ['dots', 7, null, { stripes: true }]) {
      sent.drugs[0].marking = unknown;
      const read = learnerViewSchema.safeParse(sent);
      expect(read.success, JSON.stringify(unknown)).toBe(true);
      // Nothing of it is left to draw or to send on, and the rest of the view stands.
      expect(read.success && read.data.drugs[0].marking).toBeUndefined();
      expect(read.success && JSON.stringify(read.data)).toBe(JSON.stringify(plain));
    }
    // The two it draws are kept.
    for (const known of ['stripes', 'bar']) {
      sent.drugs[0].marking = known;
      expect(learnerViewSchema.parse(sent).drugs[0].marking).toBe(known);
    }
  });
});

describe('a medication counted one container at a time', () => {
  /**
   * FIXTURES: three made-up medications that are neither drawn up nor
   * hung, but counted. One in milligrams, with words for what one of it is
   * and an amount one tap away; one in grams, with a route; one in units,
   * with nothing to read. Every figure is arbitrary.
   */
  const COUNTED = {
    test_counted: { label: 'Fixture', class: 'fixture_counted_class', unit: 'mg', counted: { presets: [14], step: 7, strength: 'fixture words' } },
    test_gram: { label: 'Fixture gram', class: 'fixture_gram_class', unit: 'g', route: 'iv', counted: { presets: [], step: 2 } },
    test_unit: { label: 'Fixture unit', class: 'fixture_unit_class', unit: 'units', counted: { presets: [], step: 1 } },
  };
  const IDS = Object.keys(COUNTED);
  const counting = (change: (c: Loose) => void = () => undefined) => {
    const c = whole();
    Object.assign(c.medications, clone(COUNTED));
    change(c);
    return c;
  };
  const errors = (change: (c: Loose) => void) => errorsOf(counting(change)).join('\n');
  /** Why a case that compiles does not load: what the layout's own check says. */
  const loadErrors = (change: (c: Loose) => void) => {
    const result = loadCase(compiledCase(counting(change), {}));
    return result.ok ? '' : result.errors.join('\n');
  };
  /** Why a layout written by hand does not load. */
  const problems = (edit: (raw: { pack: Loose; layout: Loose }) => void) => {
    const raw = clone(compiledCase(counting(), {}));
    edit(raw);
    const result = loadCase(raw);
    return result.ok ? '' : result.errors.join('\n');
  };
  const load = (raw: Loose) => {
    const result = loadCase(compiledCase(raw, {}));
    if (!result.ok) throw new Error(result.errors.join('; '));
    return result.loaded;
  };
  const withCounted = load(counting());
  const view = learnerView(withCounted.pack, withCounted.layout);
  const plain = learnerView(pack, layout);
  const AS_SENT = [
    { id: 'test_counted', label: 'Fixture', unit: 'mg', presets: [14], step: 7, strength: 'fixture words' },
    { id: 'test_gram', label: 'Fixture gram', unit: 'g', presets: [], step: 2 },
    { id: 'test_unit', label: 'Fixture unit', unit: 'units', presets: [], step: 1 },
  ];
  const labelsOf = (r: RunResult) => r.archive.snapshot.log.map((l) => l.label);
  const give = (sec: number, item: string, amount: number, unit: 'mg' | 'g' | 'units' | 'mL') => at(sec, { type: 'give', item, amount, unit });

  it('compiles and loads in milligrams, grams and units, with nothing for the lint to say, and is sent as a list of its own', () => {
    expect(withCounted.layout.counted).toStrictEqual({
      test_counted: { presets: [14], step: 7, strength: 'fixture words' },
      test_gram: { presets: [], step: 2 },
      test_unit: { presets: [], step: 1 },
    });
    expect(lintPack(withCounted.pack).problems).toEqual([]);
    expect(view.counted).toStrictEqual(AS_SENT);
    // As it arrives: plain JSON its own schema accepts unchanged.
    expect(learnerViewSchema.parse(JSON.parse(JSON.stringify(view)))).toStrictEqual(view);
    // None of it is among the drugs or the fluids, and nothing else of the view moves.
    expect([...view.drugs, ...view.fluids].map((entry) => entry.id)).toEqual(['test_pressor', 'test_fluid']);
    const { counted: _counted, ...rest } = view;
    expect(JSON.stringify(rest)).toBe(JSON.stringify(plain));
    // A name, a unit, a step, amounts and a few words: not its class, its route or anything a rule reads.
    const sent = JSON.stringify(view.counted);
    for (const text of ['fixture_counted_class', 'fixture_gram_class', 'fixture_unit_class', '"class"', '"route"', '"iv"', '"note"']) expect(sent, text).not.toContain(text);
    expect(Object.keys(learnerViewSchema.parse(JSON.parse(JSON.stringify(view)))).sort()).toEqual(['controls', 'counted', 'drugs', 'findings', 'fluids', 'patient', 'statements', 'steps']);
  });

  it('is not there at all for a case that counts nothing: the layout, the pack and the view are what they were', () => {
    expect('counted' in compiledCase().layout).toBe(false);
    // Loading fills nothing in: a loaded layout has the keys it always had.
    expect('counted' in layout).toBe(false);
    expect(Object.keys(layout).sort()).toEqual(['bags', 'controls', 'findings', 'statements', 'steps', 'syringes']);
    // Not in the pack either: no entry of its formulary says whether it is counted.
    expect(JSON.stringify(compiledCase())).not.toContain('counted');
    expect('counted' in plain).toBe(false);
    expect(Object.keys(learnerViewSchema.parse(JSON.parse(JSON.stringify(plain)))).sort()).toEqual(['controls', 'drugs', 'findings', 'fluids', 'patient', 'statements', 'steps']);
    // A layout that is handed an empty list of them sends none.
    const empty = clone(compiledCase());
    empty.layout.counted = {};
    const loadedEmpty = loadCase(empty);
    if (!loadedEmpty.ok) throw new Error(loadedEmpty.errors.join('; '));
    expect(JSON.stringify(learnerView(loadedEmpty.loaded.pack, loadedEmpty.loaded.layout))).toBe(JSON.stringify(plain));
  });

  it('is a drug to the pack, with one flag in its formulary: its amounts and its words are how it is drawn, and nothing of the rules', () => {
    const packOf = (c: Loose) => compiledCase(c, {}).pack;
    const flagged = packOf(counting());
    expect(flagged.formulary.test_counted).toStrictEqual({ label: 'Fixture', class: 'fixture_counted_class', unit: 'mg', counted: true });
    expect(flagged.formulary.test_gram).toStrictEqual({ label: 'Fixture gram', class: 'fixture_gram_class', unit: 'g', route: 'iv', counted: true });
    expect(flagged.formulary.test_unit).toStrictEqual({ label: 'Fixture unit', class: 'fixture_unit_class', unit: 'units', counted: true });
    // What is drawn up or hung is as it was: no flag.
    expect(flagged.formulary.test_pressor).toStrictEqual(compiledCase().pack.formulary.test_pressor);
    expect(flagged.formulary.test_fluid).toStrictEqual(compiledCase().pack.formulary.test_fluid);
    // With no words and no amount one tap away, it is the same pack.
    const bare = counting((c) => (c.medications.test_counted.counted = { presets: [], step: 7 }));
    expect(JSON.stringify(packOf(bare))).toBe(JSON.stringify(flagged));
    expect(load(bare).layout.counted!.test_counted).toStrictEqual({ presets: [], step: 7 });
    expect('strength' in learnerView(load(bare).pack, load(bare).layout).counted![0]).toBe(false);
    // Drawn up in syringes instead, the pack is the same but for that flag.
    const syringed = packOf(
      counting((c) => {
        for (const id of IDS) {
          delete c.medications[id].counted;
          c.medications[id].syringe = { perMl: 1, presets: [], step: 1, color: '#123abc' };
        }
      }),
    );
    const unflagged = clone(flagged);
    for (const id of IDS) delete unflagged.formulary[id].counted;
    expect(JSON.stringify(unflagged)).toBe(JSON.stringify(syringed));
  });

  it('holds a step, at most four amounts and a few words, and no key the format does not have', () => {
    expect(errors(() => undefined)).toBe('');
    expect(errors((c) => (c.medications.test_counted.counted.strength = 'x'.repeat(TRAY_LIMITS.strength)))).toBe('');
    expect(errors((c) => (c.medications.test_counted.counted.strength = 'x'.repeat(TRAY_LIMITS.strength + 1)))).toBe(
      "medications.test_counted.counted.strength: a counted medication's strength is at most 32 characters",
    );
    // No words, or only spaces, would be a tile that reads blank.
    for (const blank of ['', '  ']) {
      expect(errors((c) => (c.medications.test_counted.counted.strength = blank))).toBe(
        'medications.test_counted.counted.strength: a strength needs some words: write them, or leave it out',
      );
    }
    // It has no strength per mL, no colour and no size: those are a syringe's.
    for (const key of ['perMl', 'color', 'sizeMl', 'marking', 'per']) {
      expect(errors((c) => (c.medications.test_counted.counted[key] = 1)), key).toMatch(new RegExp(`medications\\.test_counted\\.counted: Unrecognized key: "${key}"`));
    }
    expect(errors((c) => (c.medications.test_counted.counted.presets = [7, 14, 21, 28, 35]))).toMatch(/medications\.test_counted\.counted\.presets/);
    expect(errors((c) => delete c.medications.test_counted.counted.step)).toMatch(/medications\.test_counted\.counted\.step/);
    expect(errors((c) => (c.medications.test_counted.counted.step = 0))).toMatch(/medications\.test_counted\.counted\.step/);
    // In a library item too.
    const item = { medications: { test_item: { label: 'Fixture item', class: 'fixture_item_class', unit: 'mg', counted: { presets: [], step: 1, strength: ' ' } } } };
    expect(errorsOf({ ...CASE, use: [...CASE.use, 'made-up/counted'] }, { ...LIBRARY, 'made-up/counted': item }).join('\n')).toBe(
      'library "made-up/counted": medications.test_item.counted.strength: a strength needs some words: write them, or leave it out',
    );
  });

  it('does not load counted by volume, in two containers, or offering an amount that is not a whole number of what one holds, and says so in plain words', () => {
    expect(loadErrors(() => undefined)).toBe('');
    // A volume is hung in a bag: what is counted is a mass or units.
    for (const volume of ['mL', 'L']) {
      expect(loadErrors((c) => (c.medications.test_counted.unit = volume)), volume).toBe('counted "test_counted" holds something given by volume');
    }
    // One container: a syringe and counted, or a bag and counted.
    const twice = '"test_counted" is in more than one container: a medication is drawn up in a syringe, hung in a bag or counted, and only one of these';
    expect(loadErrors((c) => (c.medications.test_counted.syringe = { perMl: 1, presets: [], step: 1, color: '#123abc' }))).toBe(twice);
    expect(loadErrors((c) => (c.medications.test_counted.bag = { presets: [], step: 1 })).split('\n')).toEqual([
      'bag "test_counted" holds something given in mg: a bag holds a volume, and what is given one at a time is "counted"',
      twice,
    ]);
    // A bag in units is pointed at what it should be.
    expect(
      loadErrors((c) => {
        delete c.medications.test_unit.counted;
        c.medications.test_unit.bag = { presets: [], step: 1 };
      }),
    ).toBe('bag "test_unit" holds something given in units: a bag holds a volume, and what is given one at a time is "counted"');
    // An amount one tap away is some whole number of containers.
    const fraction = 'counted "test_counted" offers an amount that is not a whole number of what one holds';
    expect(loadErrors((c) => (c.medications.test_counted.counted.presets = [7, 10]))).toBe(fraction);
    expect(loadErrors((c) => (c.medications.test_counted.counted.presets = [3.5]))).toBe(fraction);
    expect(loadErrors((c) => (c.medications.test_counted.counted.presets = [7, 14, 21, 700]))).toBe('');
    // Three tenths is three of a tenth, whatever floating point makes of the division.
    expect(loadErrors((c) => (c.medications.test_counted.counted = { presets: [0.3, 0.7], step: 0.1 }))).toBe('');
  });

  it('does not load, written by hand into a layout, with something counted the pack lacks, or one the pack has and the screen has no place for', () => {
    expect(problems(() => undefined)).toBe('');
    expect(problems((raw) => (raw.layout.counted.no_such_medication = { presets: [], step: 1 }))).toBe('counted "no_such_medication" is not in the pack\'s formulary');
    expect(problems((raw) => delete raw.layout.counted.test_unit)).toBe('"test_unit" is in the formulary and nowhere on the learner\'s screen');
    expect(problems((raw) => delete raw.layout.counted)).toMatch(/"test_counted" is in the formulary and nowhere on the learner's screen/);
    expect(problems((raw) => (raw.layout.syringes.test_gram = { perMl: 1, presets: [], step: 1, color: '#123abc' }))).toMatch(/"test_gram" is in more than one container/);
    expect(problems((raw) => (raw.layout.counted.test_counted.strength = 'x'.repeat(TRAY_LIMITS.strength + 1)))).toMatch(/^layout\.counted\.test_counted\.strength/);
    expect(problems((raw) => (raw.layout.counted.test_counted.strength = ' '))).toMatch(/^layout\.counted\.test_counted\.strength/);
    expect(problems((raw) => (raw.layout.counted.test_counted.color = '#123abc'))).toMatch(/^layout\.counted\.test_counted/);
  });

  it('goes on a shelf like anything else that is given, and on no shelf is still on the tray', () => {
    const shelved = counting((c) => (c.shelves = [{ id: 'fixture_shelf', label: 'Fixture shelf', items: ['test_unit', 'test_pressor', 'test_counted'] }]));
    expect(errorsOf(shelved).join('\n')).toBe('');
    const on = load(shelved);
    expect(on.layout.shelves).toStrictEqual([{ id: 'fixture_shelf', label: 'Fixture shelf', items: ['test_unit', 'test_pressor', 'test_counted'] }]);
    const sent = learnerView(on.pack, on.layout);
    expect(sent.shelves).toStrictEqual([{ label: 'Fixture shelf', items: ['test_unit', 'test_pressor', 'test_counted'] }]);
    // A station draws it on its shelf, in the order written, and what is on none under a last tab.
    const tabs = trayShelves(sent)!;
    expect(tabs.map((tab) => [tab.label, tab.items.map((item) => `${item.kind} ${item.id}`)])).toEqual([
      ['Fixture shelf', ['counted test_unit', 'drug test_pressor', 'counted test_counted']],
      ['Other', ['fluid test_fluid', 'counted test_gram']],
    ]);
    // Written by hand, a shelf may hold it, and may not hold what the layout lacks.
    const raw = clone(compiledCase(shelved, {}));
    raw.layout.shelves[0].items.push('no_such_item');
    const refused = loadCase(raw);
    expect(refused.ok ? '' : refused.errors.join('\n')).toBe('shelf "fixture_shelf" holds "no_such_item", which is not a syringe, a bag, something counted or a control of this case');
  });

  it('is found by a rule that looks for a drug given, its class or its total, in any unit of its measure, and is refused to one that looks for a bolus of fluid', () => {
    const ruled = counting((c) => {
      c.events.push(
        { id: 'fixture-given', log: 'Fixture: given.', on: { give: 'test_counted' } },
        { id: 'fixture-class', log: 'Fixture: one of its class.', on: { giveClass: 'fixture_unit_class' } },
        { id: 'fixture-mg', log: 'Fixture: 14 mg in all.', when: { total: 'test_counted', unit: 'mg', gte: 14 } },
        { id: 'fixture-g', log: 'Fixture: 4 g in all.', when: { total: 'test_gram', unit: 'g', gte: 4 } },
        { id: 'fixture-g-as-mg', log: 'Fixture: 4000 mg in all.', when: { total: 'test_gram', unit: 'mg', gte: 4000 } },
        { id: 'fixture-units', log: 'Fixture: 2 units in all.', when: { total: 'test_unit', unit: 'units', gte: 2 } },
        { limit: 'test_unit', unit: 'units', total: 2, overNote: 'Fixture: over the made-up count.' },
        {
          respond: 'test_gram',
          unit: 'g',
          usual: { from: 4, to: 6 },
          event: 'ephedrine-effect',
          from: 'post-induction-hypotension',
          below: { id: 'fixture-gram-little', label: 'Fixture: little', description: 'Half of the change. Made up for the test.', share: 0.5 },
          above: { id: 'fixture-gram-much', label: 'Fixture: much', description: 'Twice the change. Made up for the test.', share: 2 },
          overNote: 'Fixture: over the made-up weight.',
        },
      );
    });
    const ruledPack = load(ruled).pack;
    expect(lintPack(ruledPack).problems).toEqual([]);
    // One container, then another, of each: what the stepper sets, and nothing anyone should give.
    const run = runSession({
      pack: ruledPack,
      learner: learner(give(200, 'test_counted', 7, 'mg'), give(205, 'test_counted', 7, 'mg'), give(210, 'test_gram', 2, 'g'), give(215, 'test_gram', 2, 'g'), give(220, 'test_unit', 1, 'units'), give(225, 'test_unit', 2, 'units'))(),
      maxSec: 260,
    });
    expect(run.outs.filter((o) => o.type === 'refused')).toEqual([]);
    const lines = labelsOf(run);
    const times = (line: string) => lines.filter((l) => l === line).length;
    expect(times('Fixture: given.')).toBe(2);
    expect(times('Fixture: one of its class.')).toBe(2);
    for (const once of ['Fixture: 14 mg in all.', 'Fixture: 4 g in all.', 'Fixture: 4000 mg in all.', 'Fixture: 2 units in all.', 'Fixture: over the made-up count.']) expect(times(once), once).toBe(1);
    // Answered by the band its total falls in: 2 g is under the usual 4 to 6, and 4 g is in it.
    expect(run.archive.snapshot.firedEventIds.filter((id) => id !== 'post-induction-hypotension')).toEqual(['fixture-gram-little', 'ephedrine-effect']);
    expect(times('Fixture: over the made-up weight.')).toBe(0);
    // A bolus of it is not something that can happen: the rule is refused, not left never true.
    expect(errors((c) => (c.actions['give-fluid-bolus'].done = { fluid: 'test_counted', atLeastMl: 1 }))).toBe(
      'actions.give-fluid-bolus: "test_counted" is counted in mg, not given by volume: name it with "give", "giveClass" or "total"',
    );
    expect(errors((c) => c.events.push({ id: 'fixture-bolus', log: 'Fixture.', on: { fluid: 'test_unit', atLeastMl: 1 } }))).toMatch(/"test_unit" is counted in units, not given by volume/);
    // And a total in a unit that does not measure it is refused as for any medication.
    expect(errors((c) => (c.named['pressor was given'] = { total: 'test_counted', unit: 'mL', gte: 1 }))).toMatch(/"test_counted" is written in mg, which mL does not measure/);
    expect(errors((c) => (c.named['pressor was given'] = { total: 'test_unit', unit: 'mg', gte: 1 }))).toMatch(/"test_unit" is written in units, which mg does not measure/);
  });

  it('is written in the log in its own unit, with its route where it has one, and one of what is counted in units reads "1 unit"', () => {
    const STOPPED_AT_SEC = 260;
    const c = counting((c) => (c.medications.test_drawn_unit = { label: 'Fixture drawn unit', class: 'fixture_drawn_class', unit: 'units', syringe: { perMl: 1, presets: [], step: 1, color: '#123abc' } }));
    const run = runSession({
      pack: load(c).pack,
      learner: learner(
        give(200, 'test_counted', 14, 'mg'),
        give(205, 'test_gram', 2, 'g'),
        give(210, 'test_unit', 1, 'units'),
        give(215, 'test_unit', 2, 'units'),
        give(220, 'test_drawn_unit', 1, 'units'),
        // In another unit of its measure it is still written in its own.
        give(225, 'test_gram', 500, 'mg'),
        // One of something counted in grams or in milligrams is one gram or one milligram: "unit" is for units alone.
        give(227, 'test_gram', 1, 'g'),
        give(228, 'test_counted', 1, 'mg'),
        // In a unit that does not measure it, it is refused in words and nothing is written.
        give(230, 'test_counted', 60, 'mL'),
      )(),
      maxSec: STOPPED_AT_SEC,
    });
    const given = labelsOf(run).filter((line) => line.startsWith('Fixture'));
    expect(given).toEqual(['Fixture 14 mg', 'Fixture gram 2 g IV', 'Fixture unit 1 unit', 'Fixture unit 2 units', 'Fixture drawn unit 1 units', 'Fixture gram 0.5 g IV', 'Fixture gram 1 g IV', 'Fixture 1 mg']);
    expect(run.outs.filter((o) => o.type === 'refused').map((o) => (o.type === 'refused' ? o.reason : ''))).toEqual(['Fixture is given in mg, not mL']);
    // It replays from its inputs byte for byte, like any other: ten steps to the second, to where the run was stopped.
    const again = replaySession({ pack: load(c).pack, inputLog: run.inputLog, totalSteps: STOPPED_AT_SEC * 10 });
    expect(JSON.stringify(again.archive)).toBe(JSON.stringify(run.archive));
    expect(JSON.stringify(again.outs)).toBe(JSON.stringify(run.outs));
  });

  /**
   * The view's schema as a station page had it before anything could be
   * counted, copied here whole and not kept up with the one in `view.ts`.
   * It stands for a station page that was opened before the app was
   * updated and is still open when a newer controller sends it a view.
   */
  const olderViewSchema = (() => {
    const id = z.string().min(1).max(64);
    const named = z.object({ id, label: z.string() });
    return z.object({
      patient: z.string(),
      drugs: z.array(
        z.object({
          id,
          label: z.string(),
          unit: z.enum(['mcg', 'mg', 'g', 'units']),
          perMl: z.number().positive(),
          per: z.enum(['puff']).optional(),
          presets: z.array(z.number().positive()),
          step: z.number().positive(),
          sizeMl: z.number().positive().optional(),
          color: z.string(),
          marking: z.enum(['stripes', 'bar']).optional().catch(undefined),
        }),
      ),
      fluids: z.array(
        z.object({ id, label: z.string(), unit: z.enum(['mL', 'L']), presets: z.array(z.number().positive()), step: z.number().positive(), strength: z.string().min(1).max(32).optional() }),
      ),
      controls: z.array(
        z.object({ id, label: z.string(), unit: z.string().optional(), min: z.number(), max: z.number(), step: z.number().positive(), initial: z.number().nullable(), dot: z.string().optional() }),
      ),
      steps: z.array(named),
      findings: z.array(named),
      // The kinds are the protocol's own list, which is the one it was then.
      statements: z.array(z.object({ kind: z.enum(STATEMENT_KINDS), heading: z.string(), topics: z.array(named).min(1) })),
      opening: z.array(z.object({ say: z.string().min(1).max(400), speaker: z.string().min(1).max(400).optional() })).max(12).optional(),
      shelves: z.array(z.object({ label: z.string().min(1).max(24), items: z.array(id).min(1).max(32) })).max(8).optional(),
    });
  })();

  it('leaves an older station page its tray: a page that does not know of what is counted drops it, and reads the rest as it always did', () => {
    // The older schema is a fair copy: a view with nothing counted reads the same through it and through today's.
    const sentPlain = JSON.parse(JSON.stringify(plain));
    expect(olderViewSchema.parse(sentPlain)).toStrictEqual(learnerViewSchema.parse(sentPlain));
    // Sent a view with things counted, the older page has every drug, fluid and control it had, and nothing counted.
    const older = olderViewSchema.parse(JSON.parse(JSON.stringify(view)));
    expect('counted' in older).toBe(false);
    expect(older).toStrictEqual(olderViewSchema.parse(sentPlain));
    expect(JSON.stringify(older)).not.toMatch(/test_counted|test_gram|test_unit|fixture words/);
  });

  it('leaves an older station page its shelves: an id it does not hold is skipped, and a shelf of nothing it can draw is no tab', () => {
    const shelved = load(
      counting((c) => {
        c.shelves = [
          { id: 'fixture_mixed', label: 'Fixture mixed', items: ['test_counted', 'test_pressor', 'test_dial'] },
          { id: 'fixture_counted_only', label: 'Fixture counted only', items: ['test_gram', 'test_unit'] },
        ];
      }),
    );
    const sent = JSON.parse(JSON.stringify(learnerView(shelved.pack, shelved.layout)));
    // Today's page draws both shelves, and the fluid no shelf lists under a last one.
    expect(trayShelves(learnerViewSchema.parse(sent))!.map((tab) => [tab.label, tab.items.map((item) => item.id)])).toEqual([
      ['Fixture mixed', ['test_counted', 'test_pressor', 'test_dial']],
      ['Fixture counted only', ['test_gram', 'test_unit']],
      ['Other', ['test_fluid']],
    ]);
    // The older page takes the view, and draws what it knows of it.
    const older = olderViewSchema.parse(sent);
    expect(older.shelves).toStrictEqual([
      { label: 'Fixture mixed', items: ['test_counted', 'test_pressor', 'test_dial'] },
      { label: 'Fixture counted only', items: ['test_gram', 'test_unit'] },
    ]);
    expect(trayShelves(older)!.map((tab) => [tab.label, tab.items.map((item) => item.id)])).toEqual([
      ['Fixture mixed', ['test_pressor', 'test_dial']],
      ['Other', ['test_fluid']],
    ]);
  });

  it('is never sent among the drugs or the fluids, which an older station page would misread or refuse whole', () => {
    const sent = JSON.parse(JSON.stringify(view)) as { drugs: unknown[]; fluids: unknown[]; counted?: unknown[] };
    const [one] = sent.counted!;
    delete sent.counted;
    expect(olderViewSchema.safeParse(sent).success).toBe(true);
    // As a fluid: a unit that is not a volume, and the page refuses the view.
    expect(olderViewSchema.safeParse({ ...sent, fluids: [...sent.fluids, one] }).success).toBe(false);
    // As a drug: it has no strength per mL and no colour, and the page refuses the view.
    expect(olderViewSchema.safeParse({ ...sent, drugs: [...sent.drugs, one] }).success).toBe(false);
    // What the view is built from puts none there, whatever unit a pack written by hand gives it.
    for (const unit of ['mg', 'g', 'mcg', 'units', 'mL', 'L'] as const) {
      const odd = clone(withCounted.pack);
      odd.formulary!.test_counted.unit = unit;
      const built = learnerView(odd, withCounted.layout);
      expect([...built.drugs, ...built.fluids].map((entry) => entry.id), unit).toEqual(['test_pressor', 'test_fluid']);
      // In a volume it is not sent at all.
      expect((built.counted ?? []).some((entry) => entry.id === 'test_counted'), unit).toBe(unit !== 'mL' && unit !== 'L');
    }
  });

  it('arrives at a station no longer than it was sent: the view’s own schema holds the same limit on its words and drops any other key', () => {
    const parse = (counted: unknown) => learnerViewSchema.safeParse({ ...plain, counted });
    const one = { id: 'test_counted', label: 'Fixture', unit: 'mg', presets: [], step: 7 };
    expect(parse([one]).success).toBe(true);
    expect(parse([{ ...one, strength: 'x'.repeat(TRAY_LIMITS.strength) }]).success).toBe(true);
    expect(parse([{ ...one, strength: 'x'.repeat(TRAY_LIMITS.strength + 1) }]).success).toBe(false);
    expect(parse([{ ...one, strength: '' }]).success).toBe(false);
    expect(parse([{ ...one, unit: 'mL' }]).success).toBe(false);
    expect(parse([{ ...one, step: 0 }]).success).toBe(false);
    // A host that parses what it is about to send cannot send its class, its route or its note.
    const more = parse([{ ...one, class: 'fixture_counted_class', route: 'iv', note: 'Fixture.', when: { fact: 'map', lt: 1 } }]);
    expect(more.success && more.data.counted).toStrictEqual([one]);
  });
});
