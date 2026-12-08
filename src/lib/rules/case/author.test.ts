import { describe as group, expect, it } from 'vitest';
import type { Scenario } from '../../engine';
import scenarioJson from '../../../scenarios/induction-hypotension.json';
import type { LearnerAction } from '../protocol';
import { SCRIPTED_PATIENT, type PatientKind } from '../session';
import { at, learner, runSession } from '../testkit';
import { authoredRule, blankCase, catalog, choices, describe, standing, triggers, withAction, withItem, withoutItem, withTrigger, type Draft } from './author';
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
});
