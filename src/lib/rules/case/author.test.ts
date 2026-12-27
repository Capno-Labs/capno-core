import { describe as group, expect, it } from 'vitest';
import type { Scenario } from '../../engine';
import scenarioJson from '../../../scenarios/induction-hypotension.json';
import type { LearnerAction } from '../protocol';
import { BUILT_IN_LIBRARY } from '../builtin';
import { SCRIPTED_PATIENT, type PatientKind } from '../session';
import { at, learner, runSession } from '../testkit';
import { authoredRule, blankCase, catalog, choices, describe, standing, triggers, withAction, withItem, withoutItem, withShelved, withTrigger, type Draft } from './author';
import { compileCase } from './compile';
import { loadCase } from './load';
import type { Criterion } from './schema';

/**
 * EVERYTHING BELOW IS MADE UP FOR THE TEST, NOT TEACHING CONTENT.
 *
 * The library here exists to exercise what an authoring page asks of a
 * case file. Its medications are not medications ("Test pressor"), and
 * every strength, amount, band, share, limit, range and time in it is an
 * arbitrary number chosen to be easy to tell apart in a test. None of it
 * is a dose, a threshold or a criterion anyone should teach or learn from.
 *
 * The one real thing is the scenario: the app's own induction-hypotension
 * scenario, unmodified, whose event, phase and expected-action ids the
 * made-up items name.
 *
 * Simulation only — not for clinical use.
 */
const scenario = scenarioJson as unknown as Scenario;

const MADE_UP = 'Made up for the test, not teaching content.';

/** A made-up library: items a case can `use`, by made-up ids. */
const LIBRARY: Record<string, unknown> = {
  'medications/test-pressor': {
    label: 'Test pressor',
    note: MADE_UP,
    medications: {
      // No amount is one tap away: the stepper is the only way.
      test_pressor: { label: 'Test pressor', class: 'test_pressor_class', unit: 'mcg', route: 'iv', syringe: { perMl: 3, presets: [], step: 1, color: '#123abc' } },
    },
  },
  'medications/test-fluid': {
    label: 'Test fluid',
    medications: { test_fluid: { label: 'Test fluid', class: 'test_fluid_class', unit: 'mL', bag: { presets: [11, 22], step: 11 } } },
  },
  'machine/test-machine': {
    label: 'Test machine',
    machine: {
      test_dial: { label: 'Test dial', unit: 'ticks', min: 0, max: 9, step: 1, initial: 4, dot: '#0f0' },
      test_cuff: { label: 'Test cuff every', unit: 's', effect: 'nibp_interval', min: 31, max: 99, step: 1, initial: null },
    },
  },
  'steps/test-steps': { label: 'Test steps', steps: { test_step_one: 'Test step one done', test_step_two: 'Test step two done' } },
  'findings/test-findings': { label: 'Test findings', findings: { test_look: { label: 'Test look', tell: 'Nothing new to see.' } } },
  // A finding that reads a fact the scripted patient does not supply.
  'findings/test-gauge': {
    label: 'Test gauge',
    findings: {
      test_gauge: { label: 'Test gauge', tell: 'The made-up gauge reads low.', instead: [{ when: { fact: 'madeUpFact', gt: 1 }, tell: 'The made-up gauge reads high.' }] },
    },
  },
  // An item that builds on others: what it uses comes with it.
  'problems/test-problem': {
    label: 'Test problem',
    note: MADE_UP,
    use: ['medications/test-pressor', 'medications/test-fluid'],
    topics: { test_problem: 'Test problem named', test_cause_a: 'Test cause A', test_cause_b: 'Test cause B' },
    statements: [
      { kind: 'recognise', heading: 'I see', topics: ['test_problem'] },
      { kind: 'differential', heading: 'It could be', topics: ['test_cause_a', 'test_cause_b'] },
    ],
    named: { 'the fall has come': { atItsTime: 'post-induction-hypotension' } },
    phases: [{ from: 'induction', to: 'post_induction', when: 'the fall has come' }],
    actions: {
      'recognize-hypotension': { opens: 'the fall has come', done: { say: 'recognise', topic: 'test_problem' } },
      'administer-vasopressor': { done: { giveClass: 'test_pressor_class' } },
      'give-fluid-bolus': { done: { fluid: 'test_fluid', atLeastMl: 11 } },
      'consider-causes': { done: { say: 'differential', count: 2, distinct: 'topic' } },
    },
    events: [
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
      { fire: 'fluid-bolus-effect', on: { fluid: 'test_fluid', atLeastMl: 11 }, when: 'the fall has come' },
      { id: 'help-answered', on: { calledForHelp: true }, log: 'Made-up help is coming.' },
    ],
  },
  // An item that names an expected action this scenario does not have.
  'problems/test-elsewhere': {
    label: 'Test problem for another scenario',
    actions: { 'made-up-action': { done: { calledForHelp: true } } },
  },
  // An id that does not start with a kind: told by what it holds.
  'made-up/extra-steps': { label: 'Extra test steps', steps: { test_step_three: 'Test step three done' } },
  // Not an item at all.
  'steps/not-an-item': { nonsense: true },
};

/** A stand-in for a kind of patient a host might offer. It computes
 *  nothing: it is here because it puts no limit on the facts a rule tests. */
const MADE_UP_KIND: PatientKind = {
  ...SCRIPTED_PATIENT,
  id: 'made-up-kind',
  parseSpec: (raw) => ({ ok: true, spec: raw }),
  factNames: undefined,
};

const blank = blankCase(scenario);
const using = (...ids: string[]) => ids.reduce(withItem, blank);
/** A case with the made-up problem, machine, steps and findings in it. */
const full = using('problems/test-problem', 'machine/test-machine', 'steps/test-steps', 'findings/test-findings');
const whole = (draft: Draft) => {
  const stands = standing(draft, scenario, LIBRARY);
  if (!stands.file) throw new Error(stands.errors.join('; '));
  return stands.file;
};
const timed = scenario.events.filter((e) => e.autoAtSec !== undefined);
const untimed = scenario.events.filter((e) => e.autoAtSec === undefined);
const firing = (draft: Draft, eventId: string) => (draft.events as { fire?: string }[]).filter((e) => e.fire === eventId);

group('a blank case', () => {
  it('stands, with every action the instructor’s to mark and nothing on the learner’s screen', () => {
    const stands = standing(blank, scenario, LIBRARY);
    expect(stands.errors).toEqual([]);
    expect(stands.unmarked).toEqual(scenario.expectedActions.map((a) => a.id));
    expect(stands.view).toMatchObject({ drugs: [], fluids: [], controls: [], steps: [], findings: [], statements: [] });
    // The view names the patient and never the scenario.
    expect(stands.view!.patient).toContain(scenario.patient.name);
    expect('title' in stands.view!).toBe(false);
    expect(blank).toMatchObject({ id: 'custom-induction-hypotension', scenario: scenario.id, patient: 'scripted', use: [] });
    expect(blankCase(scenario, 'made-up-id').id).toBe('made-up-id');
  });

  it('keeps the scenario’s own timed events at their times, and leaves the rest to the instructor', () => {
    const stands = standing(blank, scenario, LIBRARY);
    expect(timed.map((e) => e.id)).toEqual(['post-induction-hypotension']);
    expect(stands.unfired).toEqual(untimed.map((e) => e.id));
    expect(triggers(stands.file!, scenario)).toEqual({ 'post-induction-hypotension': ["once, when at 3:00, the scenario's time for it"] });
  });

  it('runs to the scenario’s end by itself', () => {
    const compiled = compileCase(blank, scenario);
    if (!compiled.ok) throw new Error(compiled.errors.join('; '));
    const loaded = loadCase(compiled.case);
    if (!loaded.ok) throw new Error(loaded.errors.join('; '));
    const lengthSec = scenario.estimatedMinutes * 60;
    const run = runSession({ pack: loaded.loaded.pack, learner: learner()(), maxSec: lengthSec + 60 });
    expect(run.outcome).toBe('time');
    expect(run.archive.snapshot.elapsedSec).toBeCloseTo(lengthSec, 0);
    const log = run.archive.snapshot.log;
    expect(log.find((l) => l.label === timed[0].label)?.t).toBe(timed[0].autoAtSec);
    // Nothing in a blank case marks an action: each is still open at the
    // end, which the engine records as missed.
    expect(run.archive.snapshot.actions.map((a) => a.status)).toEqual(scenario.expectedActions.map(() => 'missed'));
  });
});

group('the library, as an author browses it', () => {
  const items = catalog(LIBRARY, scenario);
  const item = (id: string, from = items) => from.find((i) => i.id === id)!;

  it('lists every item by kind, problems first, and leaves out what is not an item', () => {
    expect(items.map((i) => [i.kind, i.id])).toEqual([
      ['problems', 'problems/test-problem'],
      ['problems', 'problems/test-elsewhere'],
      ['medications', 'medications/test-fluid'],
      ['medications', 'medications/test-pressor'],
      ['machine', 'machine/test-machine'],
      ['steps', 'made-up/extra-steps'],
      ['steps', 'steps/test-steps'],
      ['findings', 'findings/test-findings'],
      ['findings', 'findings/test-gauge'],
    ]);
    expect(item('medications/test-pressor')).toEqual({
      id: 'medications/test-pressor',
      kind: 'medications',
      kindLabel: 'Medications and fluids',
      label: 'Test pressor',
      note: MADE_UP,
      brings: [{ part: 'Medications', what: ['Test pressor'] }],
      uses: [],
    });
    // An item with no label of its own is shown by its id.
    expect(catalog({ 'steps/bare': { steps: { test_step_one: 'Test step one done' } } }, scenario)[0]).toMatchObject({ label: 'steps/bare', kindLabel: 'Steps' });
  });

  it('tells an item whose id names no kind by what it holds', () => {
    const told = catalog(
      {
        'made-up/a': { medications: { test_fluid: { label: 'Test fluid', class: 'test_fluid_class', unit: 'mL', bag: { presets: [11], step: 11 } } } },
        'made-up/b': { machine: { test_dial: { label: 'Test dial', min: 0, max: 9, step: 1, initial: null } } },
        'made-up/c': { findings: { test_look: { label: 'Test look', tell: 'Nothing new to see.' } } },
        'made-up/d': { actions: { 'verify-iv': { done: { calledForHelp: true } } } },
        'made-up/e': { use: ['made-up/a'] },
      },
      scenario,
    );
    expect(Object.fromEntries(told.map((i) => [i.id, i.kind]))).toEqual({
      'made-up/a': 'medications',
      'made-up/b': 'machine',
      'made-up/c': 'findings',
      'made-up/d': 'problems',
      'made-up/e': 'problems',
    });
  });

  it('lists a set of shelves under Shelves, by its id or by what it holds, with the shelves it brings by name', () => {
    // A FIXTURE: shelves made up for the test, whose names say nothing of what is on them.
    const shelves = [
      { id: 'fixture_one', label: 'Fixture shelf one', items: ['test_pressor'] },
      { id: 'fixture_two', label: 'Fixture shelf two', items: ['test_fluid'] },
    ];
    const told = catalog(
      {
        ...LIBRARY,
        'shelves/fixture': { label: 'Fixture shelves', use: ['medications/test-pressor', 'medications/test-fluid'], shelves },
        // An id that names no kind: told by what it holds, though it uses other items as a problem does.
        'made-up/fixture-shelves': { use: ['medications/test-pressor', 'medications/test-fluid'], shelves },
        // With a rule in it, it is a problem that also lays the tray out.
        'made-up/fixture-problem': { use: ['medications/test-pressor', 'medications/test-fluid'], shelves, actions: { 'verify-iv': { done: { give: 'test_pressor' } } } },
      },
      scenario,
    );
    const of = (id: string) => told.find((i) => i.id === id)!;
    expect(of('shelves/fixture')).toEqual({
      id: 'shelves/fixture',
      kind: 'shelves',
      kindLabel: 'Shelves',
      label: 'Fixture shelves',
      brings: [{ part: 'Shelves', what: ['Fixture shelf one', 'Fixture shelf two'] }],
      uses: ['medications/test-pressor', 'medications/test-fluid'],
    });
    expect(of('made-up/fixture-shelves').kind).toBe('shelves');
    expect(of('made-up/fixture-problem').kind).toBe('problems');
    // After medications and before the machine, where the tray is.
    expect([...new Set(told.map((i) => i.kind))]).toEqual(['problems', 'medications', 'shelves', 'machine', 'steps', 'findings']);
    // Shelves over things the case does not have cannot go in, and say why.
    expect(catalog({ 'shelves/alone': { shelves } }, scenario)[0].unfit).toBe('shelves.fixture_one: "test_pressor" is not one of the case\'s medications or the machine\'s controls');
  });

  it('says what each item brings, with the expected actions in the scenario’s words', () => {
    const problem = item('problems/test-problem');
    expect(problem.uses).toEqual(['medications/test-pressor', 'medications/test-fluid']);
    expect(problem.brings).toEqual([
      { part: 'Statements', what: ['I see', 'It could be'] },
      {
        part: 'Expected actions',
        what: ['recognize-hypotension', 'administer-vasopressor', 'give-fluid-bolus', 'consider-causes'].map((id) => scenario.expectedActions.find((a) => a.id === id)!.label),
      },
      { part: 'Phases', what: ['induction to post_induction'] },
    ]);
    expect(item('machine/test-machine').brings).toEqual([{ part: 'Controls', what: ['Test dial', 'Test cuff every'] }]);
    expect(item('steps/test-steps').brings).toEqual([{ part: 'Steps', what: ['Test step one done', 'Test step two done'] }]);
    expect(item('findings/test-findings').brings).toEqual([{ part: 'Findings', what: ['Test look'] }]);
    // An action the scenario does not have is shown as written.
    expect(item('problems/test-elsewhere').brings).toEqual([{ part: 'Expected actions', what: ['made-up-action'] }]);
  });

  it('says why an item that names something the scenario lacks cannot go in', () => {
    expect(item('problems/test-elsewhere').unfit).toBe('Written for another scenario (actions.made-up-action: the scenario has no such expected action)');
    const unfit = items.filter((i) => i.unfit !== undefined).map((i) => i.id);
    expect(unfit).toEqual(['problems/test-elsewhere', 'findings/test-gauge']);
    // An event and a time the scenario lacks are said the same way.
    const others = catalog(
      {
        'problems/no-event': { events: [{ fire: 'made-up-event', when: { calledForHelp: true } }] },
        'problems/no-time': { events: [{ fire: 'surgical-incision', when: { atItsTime: 'surgical-incision' } }] },
        'problems/no-phase': { phases: [{ from: 'made-up-phase', to: 'induction', when: { calledForHelp: true } }] },
      },
      scenario,
    );
    expect(others.map((i) => i.unfit)).toEqual([
      'Written for another scenario (events.0: there is no event "made-up-event")',
      'Written for another scenario (phases.0: the scenario has no phase "made-up-phase")',
      'Written for another scenario (events.0: the scenario gives "surgical-incision" no time of its own)',
    ]);
  });

  it('tries an item against the draft’s kind of patient, which is the host’s to offer', () => {
    expect(item('findings/test-gauge').unfit).toBe('Needs another kind of patient (a rule tests "madeUpFact", which a scripted patient cannot supply)');
    const like = { patient: 'made-up-kind', physiology: { madeUpSetting: 1 } };
    const offered = catalog(LIBRARY, scenario, like, { kinds: [MADE_UP_KIND] });
    expect(offered.filter((i) => i.unfit !== undefined).map((i) => i.id)).toEqual(['problems/test-elsewhere']);
    // No kind of patient is built in besides the scripted one.
    const notOffered = catalog(LIBRARY, scenario, like);
    expect(item('findings/test-gauge', notOffered).unfit).toMatch(/"made-up-kind" is not a patient this host runs \(scripted\)/);
  });
});

group('a criterion in plain words', () => {
  const file = whole(full);
  const say = (c: Criterion) => describe(c, file, scenario);

  it('uses the case’s own names for what a learner does', () => {
    expect(say({ give: 'test_pressor' })).toBe('Test pressor is given');
    expect(say({ giveClass: 'test_pressor_class' })).toBe('a test_pressor_class is given');
    expect(say({ total: 'test_fluid', unit: 'mL', gte: 22 })).toBe('Test fluid: at least 22 mL in all');
    expect(say({ fluid: 'test_fluid', atLeastMl: 11 })).toBe('one bolus of at least 11 mL of Test fluid');
    expect(say({ turn: 'test_dial', change: 'on' })).toBe('Test dial is turned on');
    expect(say({ turn: 'test_dial', change: 'up' })).toBe('Test dial is turned up');
    expect(say({ turn: 'test_dial', change: 'down' })).toBe('Test dial is turned down');
    expect(say({ turn: 'test_dial', change: 'off' })).toBe('Test dial is turned off');
    expect(say({ set: 'test_cuff', gte: 31, lte: 66 })).toBe('Test cuff every reads between 31 and 66 s');
    expect(say({ step: 'test_step_one' })).toBe('“Test step one done” is reported');
    expect(say({ ask: 'test_look' })).toBe('“Test look” is asked');
    expect(say({ calledForHelp: true })).toBe('help is called');
  });

  it('says what is said, by kind', () => {
    expect(say({ say: 'recognise', topic: 'test_problem' })).toBe('Test problem named is recognised');
    expect(say({ say: 'differential', topic: 'test_cause_a' })).toBe('Test cause A is considered');
    expect(say({ say: 'differential', count: 2, distinct: 'topic' })).toBe('2 different things are considered');
    expect(say({ say: 'plan' })).toBe('1 thing is planned');
    expect(say({ say: 'reassess', count: 3 })).toBe('3 things are reassessed');
  });

  it('says an amount by its bounds', () => {
    const total = (b: object) => say({ total: 'test_pressor', unit: 'mcg', ...b });
    expect(total({ gte: 7, lte: 9 })).toBe('Test pressor: between 7 and 9 mcg in all');
    expect(total({ gt: 7, lt: 9 })).toBe('Test pressor: above 7 and below 9 mcg in all');
    expect(total({ gt: 7 })).toBe('Test pressor: more than 7 mcg in all');
    expect(total({ lte: 9 })).toBe('Test pressor: at most 9 mcg in all');
    expect(total({ lt: 9 })).toBe('Test pressor: less than 9 mcg in all');
    expect(total({})).toBe('Test pressor: any amount in all');
    expect(say({ set: 'test_dial', gt: 4 })).toBe('Test dial reads more than 4 ticks');
  });

  it('says the scenario’s times, facts, and combinations', () => {
    expect(say({ atItsTime: 'post-induction-hypotension' })).toBe("at 3:00, the scenario's time for it");
    expect(say({ atItsTime: 'surgical-incision' })).toBe("the scenario's time for “Surgical incision”");
    expect(say({ atScenarioEnd: true })).toBe("the scenario's 15 minutes have run");
    expect(say({ fact: 'madeUpFact', gte: 5, forSec: 30 })).toBe('madeUpFact at least 5, held for 30 s');
    expect(say({ fact: 'madeUpFlag', eq: true })).toBe('madeUpFlag is true');
    expect(say({ all: [{ give: 'test_pressor' }, { not: { fact: 'madeUpFlag', eq: true } }] })).toBe('all of: Test pressor is given; not (madeUpFlag is true)');
    expect(say({ any: [{ step: 'test_step_one' }, { step: 'test_step_two' }] })).toBe('any of: “Test step one done” is reported; “Test step two done” is reported');
    // One of one is said as itself.
    expect(say({ any: [{ give: 'test_fluid' }] })).toBe('Test fluid is given');
    expect(say({ all: [{ give: 'test_fluid' }] })).toBe('Test fluid is given');
    // A named criterion is shown by its name, which is written to be read.
    expect(say('the fall has come')).toBe('the fall has come');
  });

  it('shows a name the case does not have as written', () => {
    expect(say({ give: 'made_up_missing' })).toBe('made_up_missing is given');
    expect(say({ turn: 'constructor', change: 'up' })).toBe('constructor is turned up');
    expect(say({ step: 'constructor' })).toBe('“constructor” is reported');
    expect(say({ ask: 'made_up_missing' })).toBe('“made_up_missing” is asked');
    expect(say({ say: 'plan', topic: 'made_up_missing' })).toBe('made_up_missing is planned');
    expect(say({ atItsTime: 'made-up-event' })).toBe("the scenario's time for “made-up-event”");
    expect(say({ happened: 'surgical-incision' })).toBe('“Surgical incision” has happened');
    expect(say({ happened: 'made-up-event' })).toBe('“made-up-event” has happened');
  });
});

group('what an author can pick from', () => {
  it('one choice for each thing a learner can do with what the case has', () => {
    const offered = choices(whole(full), scenario);
    expect(offered.map((c) => [c.group, c.label])).toEqual([
      ['Given', 'Test pressor is given'],
      ['Given', 'Test fluid is given'],
      // A fluid is also offered by its first amount.
      ['Given', 'Test fluid: at least 11 mL in all'],
      // The cuff's interval is the session's own, not something to mark.
      ['Turned', 'Test dial is turned on'],
      ['Turned', 'Test dial is turned up'],
      ['Turned', 'Test dial is turned down'],
      ['Turned', 'Test dial is turned off'],
      ['Reported', '“Test step one done” is reported'],
      ['Reported', '“Test step two done” is reported'],
      ['Reported', 'help is called'],
      ['Said', 'Test problem named is recognised'],
      ['Said', 'Test cause A is considered'],
      ['Said', 'Test cause B is considered'],
      ['Asked', '“Test look” is asked'],
    ]);
    expect(offered[2].criterion).toEqual({ total: 'test_fluid', unit: 'mL', gte: 11 });
    expect(offered[10].criterion).toEqual({ say: 'recognise', topic: 'test_problem' });
    // Every choice is a criterion the case accepts where it is written.
    for (const choice of offered) {
      expect(standing(withAction(full, 'verify-iv', choice.criterion), scenario, LIBRARY).errors, choice.label).toEqual([]);
    }
  });

  it('a bag with no amount one tap away is offered as given, and not by an amount it does not have', () => {
    const library = { ...LIBRARY, 'medications/test-fluid': { medications: { test_fluid: { label: 'Test fluid', class: 'test_fluid_class', unit: 'mL', bag: { presets: [], step: 11, strength: 'fixture strength' } } } } };
    const stands = standing(using('medications/test-fluid'), scenario, library);
    expect(stands.errors).toEqual([]);
    expect(choices(stands.file!, scenario).map((c) => c.label)).toEqual(['Test fluid is given', 'help is called']);
    expect(stands.view!.fluids).toEqual([{ id: 'test_fluid', label: 'Test fluid', unit: 'mL', presets: [], step: 11, strength: 'fixture strength' }]);
  });

  it('something counted one at a time is offered as given, and that choice is one the case accepts', () => {
    // A FIXTURE: a made-up medication that is counted, with made-up words for what one of it is.
    const library = {
      ...LIBRARY,
      'medications/test-counted': {
        label: 'Fixture',
        note: MADE_UP,
        medications: { test_counted: { label: 'Fixture', class: 'fixture_counted_class', unit: 'mg', counted: { presets: [], step: 7, strength: 'fixture words' } } },
      },
    };
    // The catalogue lists it like any medication, and it fits.
    const row = catalog(library, scenario).find((i) => i.id === 'medications/test-counted')!;
    expect(row).toEqual({ id: 'medications/test-counted', kind: 'medications', kindLabel: 'Medications and fluids', label: 'Fixture', note: MADE_UP, brings: [{ part: 'Medications', what: ['Fixture'] }], uses: [] });
    const stands = standing(using('medications/test-counted'), scenario, library);
    expect(stands.errors).toEqual([]);
    expect(stands.view!.counted).toEqual([{ id: 'test_counted', label: 'Fixture', unit: 'mg', presets: [], step: 7, strength: 'fixture words' }]);
    expect([stands.view!.drugs, stands.view!.fluids]).toEqual([[], []]);
    const offered = choices(stands.file!, scenario);
    expect(offered.map((c) => c.label)).toEqual(['Fixture is given', 'help is called']);
    for (const choice of offered) {
      expect(standing(withAction(using('medications/test-counted'), 'verify-iv', choice.criterion), scenario, library).errors, choice.label).toEqual([]);
    }
    // An amount of it is said in its own unit.
    expect(describe({ total: 'test_counted', unit: 'mg', gte: 7, lte: 14 }, stands.file!, scenario)).toBe('Fixture: between 7 and 14 mg in all');
    // A bolus of it is refused where it is written, in words an author can act on.
    expect(standing(withAction(using('medications/test-counted'), 'verify-iv', { fluid: 'test_counted', atLeastMl: 1 }), scenario, library).errors).toEqual([
      'actions.verify-iv: "test_counted" is counted in mg, not given by volume: name it with "give", "giveClass" or "total"',
    ]);
  });

  it('none for what the case lacks', () => {
    expect(choices(whole(blank), scenario).map((c) => c.label)).toEqual(['help is called']);
    const steps = choices(whole(using('steps/test-steps')), scenario);
    expect(steps.map((c) => c.group)).toEqual(['Reported', 'Reported', 'Reported']);
  });
});

group('dropping items in and taking them out', () => {
  it('a problem brings what it uses, marks its actions and lays out the learner’s screen', () => {
    const stands = standing(using('problems/test-problem'), scenario, LIBRARY);
    expect(stands.errors).toEqual([]);
    const marked = ['recognize-hypotension', 'administer-vasopressor', 'give-fluid-bolus', 'consider-causes'];
    expect(stands.unmarked).toEqual(scenario.expectedActions.map((a) => a.id).filter((id) => !marked.includes(id)));
    expect(stands.unfired).not.toContain('phenylephrine-effect');
    expect(stands.unfired).not.toContain('fluid-bolus-effect');
    // A syringe with no amount one tap away is still a syringe.
    expect(stands.view!.drugs).toEqual([{ id: 'test_pressor', label: 'Test pressor', unit: 'mcg', perMl: 3, presets: [], step: 1, color: '#123abc' }]);
    expect(stands.view!.fluids.map((f) => f.label)).toEqual(['Test fluid']);
    expect(stands.view!.statements.map((s) => s.heading)).toEqual(['I see', 'It could be']);
  });

  it('is done once, after what is already there, and can be taken out again', () => {
    const once = withItem(blank, 'medications/test-pressor');
    expect(once.use).toEqual(['medications/test-pressor']);
    expect(blank.use).toEqual([]);
    expect(withItem(once, 'medications/test-pressor')).toBe(once);
    const twice = withItem(once, 'steps/test-steps');
    expect(twice.use).toEqual(['medications/test-pressor', 'steps/test-steps']);
    expect(withoutItem(twice, 'medications/test-pressor').use).toEqual(['steps/test-steps']);
    expect(withoutItem(once, 'medications/test-pressor')).toEqual(blank);
    expect(standing(once, scenario, LIBRARY).view!.drugs.map((d) => d.id)).toEqual(['test_pressor']);
    // What the case wrote about an item's parts stays when the item goes.
    const marked = withAction(once, 'verify-iv', { give: 'test_pressor' });
    expect(withoutItem(marked, 'medications/test-pressor').actions).toEqual(marked.actions);
    // A draft whose list of items is not a list is read as having none.
    expect(withItem({ ...blank, use: 'junk' }, 'steps/test-steps').use).toEqual(['steps/test-steps']);
    expect(withoutItem({ ...blank, use: null }, 'steps/test-steps').use).toEqual([]);
  });

  it('an item in the wrong scenario does not stand, and says why', () => {
    const stands = standing(using('problems/test-elsewhere'), scenario, LIBRARY);
    expect(stands.errors).toEqual(['actions.made-up-action: the scenario has no such expected action']);
    expect(stands.view).toBeUndefined();
    // The case is still shown whole.
    expect(stands.file).toBeDefined();
  });

  it('a case on a host’s kind of patient stands only where the host offers that kind', () => {
    const draft = { ...using('findings/test-gauge'), patient: 'made-up-kind' };
    expect(standing(draft, scenario, LIBRARY).errors.join('\n')).toMatch(/"made-up-kind" is not a patient this host runs/);
    const stands = standing(draft, scenario, LIBRARY, { kinds: [MADE_UP_KIND] });
    expect(stands.errors).toEqual([]);
    expect(stands.view!.findings).toEqual([{ id: 'test_gauge', label: 'Test gauge' }]);
  });
});

group('putting things on the tray’s shelves', () => {
  // A FIXTURE: shelf names made up for the test, which say nothing of what is on them.
  const start = using('problems/test-problem', 'machine/test-machine');
  const shelve = (draft: Draft, itemId: string, shelfId: string | undefined, label?: string, library = LIBRARY) =>
    withShelved(draft, standing(draft, scenario, library).file!, itemId, shelfId, label);

  it('makes a shelf for the first thing put on it, named as asked, and adds to it after that', () => {
    const one = shelve(start, 'test_pressor', 'fixture_one', 'Fixture shelf one');
    expect(one.shelves).toEqual([{ id: 'fixture_one', label: 'Fixture shelf one', items: ['test_pressor'] }]);
    expect(start.shelves).toBeUndefined();
    // A control goes on a shelf as a medication does. The name is the shelf's: a second one is not taken.
    const two = shelve(one, 'test_dial', 'fixture_one', 'Another name');
    expect(two.shelves).toEqual([{ id: 'fixture_one', label: 'Fixture shelf one', items: ['test_pressor', 'test_dial'] }]);
    const stands = standing(two, scenario, LIBRARY);
    expect(stands.errors).toEqual([]);
    expect(stands.view!.shelves).toStrictEqual([{ label: 'Fixture shelf one', items: ['test_pressor', 'test_dial'] }]);
    // The fluid is on no shelf, and the case still stands: a station draws it under its last tab.
    expect(stands.view!.fluids.map((f) => f.id)).toEqual(['test_fluid']);
    // With no name given a new shelf is named by its id, cut to what a tab holds.
    expect(shelve(start, 'test_pressor', 'a_shelf_id_longer_than_a_tab_holds').shelves).toEqual([
      { id: 'a_shelf_id_longer_than_a_tab_holds', label: 'a_shelf_id_longer_than_a', items: ['test_pressor'] },
    ]);
  });

  it('moves a thing from the shelf it was on, since it goes on one, and lets an emptied shelf go', () => {
    const one = shelve(shelve(start, 'test_pressor', 'fixture_one', 'Fixture shelf one'), 'test_fluid', 'fixture_one');
    const moved = shelve(one, 'test_fluid', 'fixture_two', 'Fixture shelf two');
    // A new shelf goes last, and the one the thing left stays where it was.
    expect(moved.shelves).toEqual([
      { id: 'fixture_one', label: 'Fixture shelf one', items: ['test_pressor'] },
      { id: 'fixture_two', label: 'Fixture shelf two', items: ['test_fluid'] },
    ]);
    expect(standing(moved, scenario, LIBRARY).errors).toEqual([]);
    const emptied = shelve(moved, 'test_pressor', 'fixture_two');
    expect(emptied.shelves).toEqual([{ id: 'fixture_two', label: 'Fixture shelf two', items: ['test_fluid', 'test_pressor'] }]);
    // Taken off with no shelf named, it is on none.
    expect(shelve(emptied, 'test_fluid', undefined).shelves).toEqual([{ id: 'fixture_two', label: 'Fixture shelf two', items: ['test_pressor'] }]);
    expect(shelve(shelve(emptied, 'test_fluid', undefined), 'test_pressor', undefined).shelves).toEqual([]);
  });

  it('keeps the shelves in the order they stand in: a change to one does not move its tab, or any other', () => {
    let draft = start;
    for (const [item, shelf] of [['test_pressor', 'fixture_one'], ['test_fluid', 'fixture_two'], ['test_dial', 'fixture_three']]) draft = shelve(draft, item, shelf);
    const order = (of: Draft) => (of.shelves as { id: string }[]).map((shelf) => shelf.id);
    expect(order(draft)).toEqual(['fixture_one', 'fixture_two', 'fixture_three']);
    // Something more on the first, and something moved from the last to the middle one.
    expect(order(shelve(draft, 'test_cuff', 'fixture_one'))).toEqual(['fixture_one', 'fixture_two', 'fixture_three']);
    const moved = shelve(shelve(draft, 'test_cuff', 'fixture_three'), 'test_dial', 'fixture_two');
    expect(moved.shelves).toEqual([
      { id: 'fixture_one', label: 'fixture_one', items: ['test_pressor'] },
      { id: 'fixture_two', label: 'fixture_two', items: ['test_fluid', 'test_dial'] },
      { id: 'fixture_three', label: 'fixture_three', items: ['test_cuff'] },
    ]);
    expect(standing(moved, scenario, LIBRARY).view!.shelves!.map((shelf) => shelf.label)).toEqual(['fixture_one', 'fixture_two', 'fixture_three']);
  });

  it('changes nothing when the thing is already there, or was on no shelf to be taken off', () => {
    const one = shelve(start, 'test_pressor', 'fixture_one', 'Fixture shelf one');
    expect(shelve(one, 'test_pressor', 'fixture_one')).toBe(one);
    expect(shelve(one, 'test_fluid', undefined)).toBe(one);
    expect(shelve(start, 'test_pressor', undefined)).toBe(start);
  });

  it('writes a shelf a library item brought into the case with the change, and the case’s own then stands where the item’s stood', () => {
    const library = {
      ...LIBRARY,
      'shelves/fixture': {
        label: 'Fixture shelves',
        shelves: [
          { id: 'fixture_one', label: 'Fixture shelf one', items: ['test_pressor'], note: MADE_UP },
          { id: 'fixture_two', label: 'Fixture shelf two', items: ['test_fluid'] },
        ],
      },
    };
    const brought = withItem(start, 'shelves/fixture');
    expect(brought.shelves).toBeUndefined();
    expect(standing(brought, scenario, library).view!.shelves!.map((shelf) => shelf.items)).toEqual([['test_pressor'], ['test_fluid']]);
    const added = shelve(brought, 'test_dial', 'fixture_two', undefined, library);
    expect(added.shelves).toEqual([{ id: 'fixture_two', label: 'Fixture shelf two', items: ['test_fluid', 'test_dial'] }]);
    expect(standing(added, scenario, library).view!.shelves).toStrictEqual([
      { label: 'Fixture shelf one', items: ['test_pressor'] },
      { label: 'Fixture shelf two', items: ['test_fluid', 'test_dial'] },
    ]);
    // Moved between two of the item's shelves, both are written, each whole, note and all. The case
    // wrote the second before the first, and the tabs stay in the item's order all the same.
    const moved = shelve(added, 'test_dial', 'fixture_one', undefined, library);
    expect(moved.shelves).toEqual([
      { id: 'fixture_two', label: 'Fixture shelf two', items: ['test_fluid'] },
      { id: 'fixture_one', label: 'Fixture shelf one', items: ['test_pressor', 'test_dial'], note: MADE_UP },
    ]);
    const stands = standing(moved, scenario, library);
    expect(stands.errors).toEqual([]);
    expect(stands.view!.shelves).toStrictEqual([
      { label: 'Fixture shelf one', items: ['test_pressor', 'test_dial'] },
      { label: 'Fixture shelf two', items: ['test_fluid'] },
    ]);
    // The item's shelf cannot be emptied from the case: its own stands again, and the case says what is wrong.
    const emptied = shelve(brought, 'test_pressor', 'fixture_two', undefined, library);
    expect(emptied.shelves).toEqual([{ id: 'fixture_two', label: 'Fixture shelf two', items: ['test_fluid', 'test_pressor'] }]);
    expect(standing(emptied, scenario, library).errors).toEqual(['shelves.fixture_two: "test_pressor" is already on the shelf "fixture_one": a thing goes on one shelf']);
  });

  it('a shelf that names something the case does not have is refused where it is written', () => {
    const draft = shelve(start, 'no_such_item', 'fixture_one', 'Fixture shelf one');
    expect(standing(draft, scenario, LIBRARY).errors).toEqual(['shelves.fixture_one: "no_such_item" is not one of the case\'s medications or the machine\'s controls']);
    // A draft whose shelves are not shelves is read as having none of its own: not a list (the
    // record they were once written as, say), or a list of what is not a shelf.
    const whole = standing(start, scenario, LIBRARY).file!;
    const made = [{ id: 'fixture_one', label: 'Fixture shelf one', items: ['test_pressor'] }];
    expect(withShelved({ ...start, shelves: 'junk' }, whole, 'test_pressor', 'fixture_one', 'Fixture shelf one').shelves).toEqual(made);
    expect(withShelved({ ...start, shelves: { fixture_one: { label: 'Fixture', items: ['test_fluid'] } } }, whole, 'test_pressor', 'fixture_one', 'Fixture shelf one').shelves).toEqual(made);
    expect(withShelved({ ...start, shelves: [null, 'junk'] }, whole, 'test_pressor', 'fixture_one', 'Fixture shelf one').shelves).toEqual([null, 'junk', ...made]);
  });
});

group('what counts as an expected action', () => {
  const start = using('medications/test-pressor', 'steps/test-steps');

  it('is said in the case itself, and taken back', () => {
    const marked = withAction(start, 'verify-iv', { step: 'test_step_one' });
    const stands = standing(marked, scenario, LIBRARY);
    expect(stands.errors).toEqual([]);
    expect(stands.unmarked).not.toContain('verify-iv');
    expect(stands.unmarked).toHaveLength(scenario.expectedActions.length - 1);
    expect(describe(stands.file!.actions['verify-iv'].done, stands.file!, scenario)).toBe('“Test step one done” is reported');
    expect(withAction(marked, 'verify-iv', undefined)).toEqual({ ...start, actions: {} });
    expect(start.actions).toBeUndefined();
  });

  it('replaces the criterion and keeps what else the case says of the action', () => {
    const hinted = { ...start, actions: { 'verify-iv': { done: { step: 'test_step_one' }, opens: { step: 'test_step_two' }, note: MADE_UP } } };
    const changed = withAction(hinted, 'verify-iv', { give: 'test_pressor' });
    expect(changed.actions).toEqual({ 'verify-iv': { done: { give: 'test_pressor' }, opens: { step: 'test_step_two' }, note: MADE_UP } });
    expect(standing(changed, scenario, LIBRARY).errors).toEqual([]);
  });

  it('the case’s own word stands over a library item’s, which is given back when it is cleared', () => {
    const draft = withAction(using('problems/test-problem'), 'give-fluid-bolus', { total: 'test_fluid', unit: 'mL', gte: 22 });
    const stands = standing(draft, scenario, LIBRARY);
    expect(stands.errors).toEqual([]);
    expect(describe(stands.file!.actions['give-fluid-bolus'].done, stands.file!, scenario)).toBe('Test fluid: at least 22 mL in all');
    const back = standing(withAction(draft, 'give-fluid-bolus', undefined), scenario, LIBRARY);
    expect(describe(back.file!.actions['give-fluid-bolus'].done, back.file!, scenario)).toBe('one bolus of at least 11 mL of Test fluid');
    expect(back.unmarked).not.toContain('give-fluid-bolus');
  });

  it('a criterion that names something the case does not have is refused where it is written', () => {
    const stands = standing(withAction(start, 'verify-iv', { give: 'test_fluid' }), scenario, LIBRARY);
    expect(stands.errors).toEqual(['actions.verify-iv: "test_fluid" is not one of the case\'s medications']);
  });
});

group('what sets off an event', () => {
  const start = using('medications/test-pressor', 'steps/test-steps');
  const event = 'surgical-incision';

  it('is one rule for the event, which replaces what was said before and goes when cleared', () => {
    const first = withTrigger(start, event, { give: 'test_pressor' });
    expect(firing(first, event)).toEqual([{ id: authoredRule(event), fire: event, when: { give: 'test_pressor' } }]);
    expect(authoredRule(event)).toBe('author-surgical-incision');
    const stands = standing(first, scenario, LIBRARY);
    expect(stands.errors).toEqual([]);
    expect(stands.unfired).not.toContain(event);
    const second = withTrigger(first, event, { step: 'test_step_two' });
    expect(firing(second, event)).toEqual([{ id: authoredRule(event), fire: event, when: { step: 'test_step_two' } }]);
    expect(triggers(whole(second), scenario)[event]).toEqual(['once, when “Test step two done” is reported']);
    expect(withTrigger(second, event, undefined)).toEqual(start);
    // The draft it was given is left as it was.
    expect(firing(first, event)).toHaveLength(1);
    expect(firing(start, event)).toHaveLength(0);
  });

  it('writes one rule for each event, and leaves the other events’ rules alone', () => {
    const two = withTrigger(withTrigger(start, event, { give: 'test_pressor' }), 'vitals-stabilize', { step: 'test_step_one' });
    expect(firing(two, event)).toHaveLength(1);
    expect(firing(two, 'vitals-stabilize')).toEqual([{ id: 'author-vitals-stabilize', fire: 'vitals-stabilize', when: { step: 'test_step_one' } }]);
    // The blank case's own timing of another event is still there.
    expect(firing(two, timed[0].id)).toEqual([{ fire: timed[0].id, when: { atItsTime: timed[0].id } }]);
    expect(standing(two, scenario, LIBRARY).errors).toEqual([]);
    const cleared = withTrigger(two, event, undefined);
    expect(firing(cleared, event)).toEqual([]);
    expect(firing(cleared, 'vitals-stabilize')).toHaveLength(1);
  });

  it('replaces a blank case’s own timing of an event', () => {
    const moved = withTrigger(start, timed[0].id, { give: 'test_pressor' });
    expect(firing(moved, timed[0].id)).toEqual([{ id: authoredRule(timed[0].id), fire: timed[0].id, when: { give: 'test_pressor' } }]);
    expect(standing(moved, scenario, LIBRARY).errors).toEqual([]);
  });

  it('leaves a rule written any other way alone', () => {
    const own = [
      { id: 'made-up-rule', fire: event, when: { step: 'test_step_one' } },
      { fire: event, on: { give: 'test_pressor' }, when: { step: 'test_step_one' } },
      { id: 'made-up-line', log: 'A made-up line.', when: { step: 'test_step_two' } },
    ];
    const draft = { ...start, events: [...(start.events as unknown[]), ...own] };
    const beside = withTrigger(draft, event, { step: 'test_step_two' });
    expect(firing(beside, event)).toEqual([own[0], own[1], { id: authoredRule(event), fire: event, when: { step: 'test_step_two' } }]);
    expect(withTrigger(beside, event, undefined)).toEqual(draft);
    // Entries that are not rules at all are carried, not read.
    const junk = withTrigger({ ...start, events: [1, null, 'x'] }, event, { calledForHelp: true });
    expect(junk.events).toEqual([1, null, 'x', { id: authoredRule(event), fire: event, when: { calledForHelp: true } }]);
    expect(withTrigger({ ...start, events: 'junk' }, event, undefined).events).toEqual([]);
  });

  it('is said in words for every way a case sets an event off', () => {
    const draft = withTrigger(full, event, { all: [{ give: 'test_pressor' }, { step: 'test_step_one' }] });
    expect(triggers(whole(draft), scenario)).toEqual({
      // An amount answered by how much has been given in all.
      'phenylephrine-effect': ['Test pressor: 7 to 9 mcg in all'],
      // Every time a learner does something, while something holds.
      'fluid-bolus-effect': ['each time one bolus of at least 11 mL of Test fluid, while the fall has come'],
      // Once, at the scenario's own time and by the author's rule.
      'post-induction-hypotension': ["once, when at 3:00, the scenario's time for it"],
      [event]: ['once, when all of: Test pressor is given; “Test step one done” is reported'],
    });
    // Two rules for one event are both said, in the order they are tried.
    const both = { ...draft, events: [...(draft.events as unknown[]), { id: 'made-up-again', fire: event, on: { calledForHelp: true } }] };
    expect(triggers(whole(both), scenario)[event]).toEqual(['once, when all of: Test pressor is given; “Test step one done” is reported', 'each time help is called']);
  });
});

group('whether a draft stands', () => {
  it('reports an id the scenario lacks where it is written', () => {
    const action = standing(withAction(blank, 'made-up-action', { calledForHelp: true }), scenario, LIBRARY);
    expect(action.errors).toEqual(['actions.made-up-action: the scenario has no such expected action']);
    const fired = standing(withTrigger(blank, 'made-up-event', { calledForHelp: true }), scenario, LIBRARY);
    expect(fired.errors).toEqual(['events.1: there is no event "made-up-event"']);
    const time = standing(withTrigger(blank, 'surgical-incision', { atItsTime: 'surgical-incision' }), scenario, LIBRARY);
    expect(time.errors).toEqual(['events.1: the scenario gives "surgical-incision" no time of its own']);
    const phase = standing({ ...blank, phases: [{ from: 'induction', to: 'made-up-phase', when: { calledForHelp: true } }] }, scenario, LIBRARY);
    expect(phase.errors).toEqual(['phases.0: the scenario has no phase "made-up-phase"']);
    const other = standing({ ...blank, scenario: 'made-up-scenario' }, scenario, LIBRARY);
    expect(other.errors).toEqual(['scenario: this case is written for "made-up-scenario", not "induction-hypotension"']);
    for (const stands of [action, fired, time, phase, other]) {
      expect(stands.view).toBeUndefined();
      expect(stands.file).toBeDefined();
    }
  });

  it('reports an item the library lacks', () => {
    const stands = standing(using('medications/made-up-missing'), scenario, LIBRARY);
    expect(stands.errors).toEqual(['use: the library has no "medications/made-up-missing"']);
    expect(standing(using('steps/not-an-item'), scenario, LIBRARY).errors.join('\n')).toMatch(/library "steps\/not-an-item"/);
    expect(standing(using('steps/test-steps'), scenario, {}).errors).toEqual(['use: the library has no "steps/test-steps"']);
  });

  it('never throws on junk: a file that cannot be checked is one that does not stand', () => {
    const junk: unknown[] = [null, undefined, 7, 'a case', [], [blank], {}, { id: 'x' }, { ...blank, use: 7 }, { ...blank, events: [7] }, { ...blank, actions: [] }, { ...blank, made_up_key: true }];
    for (const draft of junk) {
      const stands = standing(draft as Draft, scenario, LIBRARY);
      expect(stands.errors.length, JSON.stringify(draft)).toBeGreaterThan(0);
      expect(stands.view).toBeUndefined();
      expect(stands.unmarked).toEqual([]);
      expect(stands.unfired).toEqual([]);
    }
    // A junk library is no library.
    expect(standing(using('steps/test-steps'), scenario, { 'steps/test-steps': 7 }).errors.length).toBeGreaterThan(0);
  });

  it('a draft made to break the checker is one that does not stand, and nothing is thrown', () => {
    let deep: unknown = { give: 'test_pressor' };
    for (let i = 0; i < 5000; i++) deep = { not: deep };
    const stands = standing({ ...blank, named: { deep } }, scenario, LIBRARY);
    expect(stands.errors).toEqual(['case: a case nests at most 24 deep']);
    expect(stands.file).toBeUndefined();
    // Whatever goes wrong inside, the page is told, not crashed.
    const hostile = new Proxy(
      {},
      {
        ownKeys: () => {
          throw new Error('boom');
        },
      },
    );
    expect(standing(hostile as Draft, scenario, LIBRARY).errors[0]).toMatch(/could not be checked \(boom\)/);
  });
});

group('a case written on the page', () => {
  it('runs as a session: what the learner does marks the action and fires the event', () => {
    const action = scenario.expectedActions.find((a) => a.id === 'verify-iv')!;
    const event = scenario.events.find((e) => e.id === 'surgical-incision')!;
    let draft = using('medications/test-pressor', 'machine/test-machine', 'steps/test-steps', 'findings/test-findings');
    draft = withAction(draft, action.id, { step: 'test_step_one' });
    draft = withTrigger(draft, event.id, { give: 'test_pressor' });
    expect(standing(draft, scenario, LIBRARY).errors).toEqual([]);

    const compiled = compileCase(draft, scenario, { library: LIBRARY });
    if (!compiled.ok) throw new Error(compiled.errors.join('; '));
    // As a page would keep it for a session: through JSON and back.
    const loaded = loadCase(JSON.parse(JSON.stringify(compiled.case)));
    if (!loaded.ok) throw new Error(loaded.errors.join('; '));
    const give: LearnerAction = { type: 'give', item: 'test_pressor', amount: 7, unit: 'mcg' };
    const run = runSession({
      pack: loaded.loaded.pack,
      learner: learner(at(20, { type: 'perform', what: 'test_step_one' }), at(40, give))(),
      maxSec: 240,
    });
    const status = (id: string) => run.archive.snapshot.actions.find((a) => a.actionId === id)?.status;
    expect(status(action.id)).toBe('done');
    expect(status('preoxygenate')).not.toBe('done');
    const log = run.archive.snapshot.log;
    expect(log.find((l) => l.label === event.label)?.t).toBe(40);
    // The scenario's own timed event still comes at its time.
    expect(log.find((l) => l.label === timed[0].label)?.t).toBe(timed[0].autoAtSec);
  });

  it('marks an action when something counted one at a time is given: the choice the page offers for it is live in a run', () => {
    // A FIXTURE: a made-up medication that is counted. Its figures are arbitrary.
    const library = { ...LIBRARY, 'medications/test-counted': { medications: { test_counted: { label: 'Fixture', class: 'fixture_counted_class', unit: 'mg', counted: { presets: [], step: 7 } } } } };
    const action = scenario.expectedActions.find((a) => a.id === 'verify-iv')!;
    const base = withItem(blank, 'medications/test-counted');
    const offered = choices(standing(base, scenario, library).file!, scenario).find((c) => c.label === 'Fixture is given')!;
    const draft = withAction(base, action.id, offered.criterion);
    const compiled = compileCase(draft, scenario, { library });
    if (!compiled.ok) throw new Error(compiled.errors.join('; '));
    const loaded = loadCase(JSON.parse(JSON.stringify(compiled.case)));
    if (!loaded.ok) throw new Error(loaded.errors.join('; '));
    const status = (learnerActs: ReturnType<ReturnType<typeof learner>>) =>
      runSession({ pack: loaded.loaded.pack, learner: learnerActs, maxSec: 120 }).archive.snapshot.actions.find((a) => a.actionId === action.id)?.status;
    // One of it, as its stepper sets: an amount of the fixture's, and nothing anyone should give.
    expect(status(learner(at(20, { type: 'give', item: 'test_counted', amount: 7, unit: 'mg' }))())).toBe('done');
    expect(status(learner()())).not.toBe('done');
  });
});

group('the app’s own library, as an author browses it', () => {
  const rows = catalog(BUILT_IN_LIBRARY, scenario);

  it('has a row for every item, and none that does not fit the scenario it is bundled with', () => {
    expect(rows.map((row) => row.id).sort()).toEqual(Object.keys(BUILT_IN_LIBRARY).sort());
    expect(rows).toHaveLength(59);
    expect(rows.filter((row) => row.unfit !== undefined).map((row) => [row.id, row.unfit])).toEqual([]);
  });
});
