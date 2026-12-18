import { describe, expect, it } from 'vitest';
import { scoreSession, SimulationEngine, type Scenario } from '../../engine';
import scenarioJson from '../../../scenarios/induction-hypotension.json';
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
