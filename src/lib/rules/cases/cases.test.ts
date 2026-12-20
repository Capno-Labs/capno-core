import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ActionStatus, ArchivedSession, Scenario } from '../../engine';
import { BUILT_IN_SCENARIOS } from '../../scenarios/registry';
import { BUILT_IN_CASES, BUILT_IN_LIBRARY, caseFor, compileBuiltIn, compileRulesFor, shippedRulesFor } from '../builtin';
import { assembleCase, compileCase } from '../case';
import type { LearnerAction } from '../protocol';
import { BrainSession, lintPack, STEP_SEC, type Pack } from '../session';
import { at, learner, once, replaySession, runSession, TEST_ENDED_AT, type VirtualLearner } from '../testkit';

/**
 * The cases the app ships: each compiles against its bundled scenario,
 * changes nothing in it, and runs as its notes say. The doses a test
 * learner gives below are the scenario's own figures, or chosen to fall
 * on one side of them.
 */

const bundled = (id: string): Scenario => {
  const scenario = BUILT_IN_SCENARIOS.find((s) => s.id === id);
  if (!scenario) throw new Error(`no bundled scenario "${id}"`);
  return scenario;
};

const hypotension = bundled('induction-hypotension');
const pack = (): Pack => {
  const built = compileBuiltIn(hypotension);
  if (!built.ok) throw new Error(built.errors.join('; '));
  return built.pack;
};

const give = (item: string, amount: number, unit: 'mg' | 'mcg' | 'mL'): LearnerAction => ({ type: 'give', item, amount, unit, route: 'iv' });
const step = (what: string): LearnerAction => ({ type: 'perform', what });
const set = (target: string, value: number, change?: 'on' | 'down'): LearnerAction => ({
  type: 'set',
  target,
  value,
  ...(change ? { change } : {}),
});
const low = (ctx: { facts: Record<string, unknown> }) => typeof ctx.facts.map === 'number' && ctx.facts.map < 65;

/** A learner who inducts with a reduced dose and starts the volatile agent. */
const induction = (propofolMg: number) => [
  at(5, step('preox')),
  at(8, step('verify_iv')),
  at(20, give('propofol', propofolMg, 'mg')),
  at(40, set('volatile', 2, 'on')),
];

const run = (who: () => VirtualLearner, maxSec = 420) => runSession({ pack: pack(), learner: who(), maxSec });
const fired = (archive: ArchivedSession) => archive.snapshot.firedEventIds;
const mark = (archive: ArchivedSession, actionId: string): ActionStatus | undefined =>
  archive.snapshot.actions.find((a) => a.actionId === actionId)?.status;
const firedAt = (archive: ArchivedSession, label: string) => archive.snapshot.log.find((l) => l.kind === 'event' && l.label === label)?.t;

describe('every case the app ships', () => {
  it.each(Object.keys(BUILT_IN_CASES))('%s compiles against its bundled scenario, with nothing to lint', (id) => {
    const built = compileBuiltIn(bundled(id));
    expect(built.ok ? '' : built.errors.join('\n')).toBe('');
    if (built.ok) expect(lintPack(built.pack)).toEqual({ problems: [], unobserved: [] });
  });

  it.each(Object.keys(BUILT_IN_CASES))('%s leaves its scenario exactly as it is', (id) => {
    const scenario = bundled(id);
    const built = compileBuiltIn(scenario);
    if (!built.ok) throw new Error(built.errors.join('; '));
    expect(built.pack.scenario).toEqual(scenario);
  });

  it('draws each drug up in a syringe of the size its library item gives', () => {
    const drugs = caseFor(hypotension)?.view.drugs ?? [];
    expect(Object.fromEntries(drugs.map((d) => [d.id, d.sizeMl]))).toEqual({
      propofol: 20,
      fentanyl: 5,
      rocuronium: 10,
      phenylephrine: 10,
      ephedrine: 10,
    });
    // A size is the barrel a station draws: every amount offered fits in it.
    for (const d of drugs) for (const amount of d.presets) expect(amount, d.id).toBeLessThanOrEqual((d.sizeMl ?? 0) * d.perMl);
  });

  it.each(Object.keys(BUILT_IN_CASES))('%s ships no opening for learners: a station is sent for it what it always was', (id) => {
    expect(BUILT_IN_CASES[id]).not.toHaveProperty('opening');
    const view = caseFor(bundled(id))!.view;
    expect('opening' in view).toBe(false);
    expect(Object.keys(view).sort()).toEqual(['controls', 'drugs', 'findings', 'fluids', 'patient', 'statements', 'steps']);
  });

  it.each(Object.keys(BUILT_IN_CASES))('%s ships no shelves: its tray is one list, and a station is sent for it what it always was', (id) => {
    expect(BUILT_IN_CASES[id]).not.toHaveProperty('shelves');
    // The library has shelves to use (the standard tray, `tray.test.ts`): a
    // shipped case uses none of them, itself or through an item it uses.
    const assembled = assembleCase(BUILT_IN_CASES[id], BUILT_IN_LIBRARY);
    if (!assembled.ok) throw new Error(assembled.errors.join('; '));
    expect(assembled.file.shelves).toEqual([]);
    const view = caseFor(bundled(id))!.view;
    expect('shelves' in view).toBe(false);
    for (const fluid of view.fluids) expect('strength' in fluid).toBe(false);
    // And no syringe of it carries a marking: each label is its colour, as it was.
    for (const drug of view.drugs) expect('marking' in drug).toBe(false);
  });

  /**
   * The bundled case, as bytes. A case that names no shelves has to go on
   * compiling to exactly what it did, and a station has to be sent for it
   * exactly what it was. These two figures were taken from the app as it
   * stood before a case could lay its tray out in shelves: the sha256 of
   * what the shipped case file compiles to (pack, layout, offer and
   * notice, as JSON), and of the view a station is sent for it. A change
   * to the format that moved a byte of either shows here.
   *
   * They also move, as they should, when the case file, a library item it
   * uses or its scenario is changed on purpose. Then look at what changed,
   * see that it is what was meant, and put the new figures here.
   */
  it('induction hypotension compiles to the bytes it did before a case could have shelves, and is sent the same view', () => {
    const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
    const compiled = compileCase(BUILT_IN_CASES['induction-hypotension'], hypotension, { library: BUILT_IN_LIBRARY });
    if (!compiled.ok) throw new Error(compiled.errors.join('; '));
    expect(sha256(compiled.case)).toBe('84e4279adea32b3a8294d085ceb327b0389ae2184f311f3676db519ce746646a');
    expect(sha256(caseFor(hypotension)!.view)).toBe('dc3ffacafe5a735c8a09a68c29efa03d03c11a8aaa1e7d505c4e3779b6debbcb');
  });

  it('offers rules for a scenario that has a case, and none for one that has not', () => {
    expect(caseFor(hypotension)?.pack.id).toBe('induction-hypotension-rules');
    const without = BUILT_IN_SCENARIOS.find((s) => !(s.id in BUILT_IN_CASES));
    expect(without && caseFor(without)).toBeNull();
  });

  it('offers none for a scenario edited so that the case no longer fits it', () => {
    const edited = { ...hypotension, events: hypotension.events.filter((e) => e.id !== 'phenylephrine-effect') };
    expect(caseFor(edited)).toBeNull();
  });
});

describe('induction hypotension, by its rules', () => {
  /** Do something a while after the pressure first reads low. */
  const afterLow =
    (sec: number, ...acts: LearnerAction[]) =>
    () => {
      let lowAt: number | null = null;
      let done = false;
      return (ctx: Parameters<VirtualLearner>[0]) => {
        if (lowAt === null && low(ctx)) lowAt = ctx.t;
        if (done || lowAt === null || ctx.t < lowAt + sec) return;
        done = true;
        for (const act of acts) ctx.post(act);
      };
    };

  /** Recognises the fall and treats it at once, all while the pressure is low. */
  const managed = learner(
    ...induction(100),
    once(
      low,
      { type: 'state', kind: 'recognise', topic: 'hypotension' },
      give('phenylephrine', 100, 'mcg'),
      give('crystalloid', 250, 'mL'),
      set('volatile', 1, 'down'),
      set('cuff', 60),
    ),
    afterLow(5, { type: 'state', kind: 'differential', topic: 'drug_effect' }, { type: 'state', kind: 'differential', topic: 'hypovolemia' }),
    // Once the pressure is clearly back above the scenario's 65.
    once((ctx) => typeof ctx.facts.map === 'number' && ctx.facts.map > 68 && ctx.t >= 300, {
      type: 'state',
      kind: 'reassess',
      topic: 'pressure_response',
    }),
    at(400, step('ready_for_incision')),
  );

  it('fires the scenario’s own events when what each describes is done', () => {
    const { archive } = run(managed);
    expect(fired(archive)).toEqual(
      expect.arrayContaining([
        'propofol-induction',
        'start-sevoflurane',
        'post-induction-hypotension',
        'phenylephrine-effect',
        'fluid-bolus-effect',
        'reduce-volatile-effect',
        'vitals-stabilize',
        'surgical-incision',
      ]),
    );
    // The fall is the scenario's, at the scenario's time.
    expect(firedAt(archive, 'Post-induction hypotension onset')).toBe(180);
    // No rule makes the patient worse: that event is the instructor's.
    expect(fired(archive)).not.toContain('worsening-hypotension');
    expect(fired(archive)).not.toContain('ephedrine-effect');
  });

  it('answers phenylephrine at the scenario’s 100 mcg in total, and not before', () => {
    const titrated = run(learner(...induction(100), once(low, give('phenylephrine', 50, 'mcg')), afterLow(5, give('phenylephrine', 50, 'mcg'))));
    const response = hypotension.events.find((e) => e.id === 'phenylephrine-effect')!.label;
    const lowAt = titrated.archive.snapshot.log.find((l) => /Phenylephrine/.test(l.label) && l.kind !== 'event')?.t ?? Number.NaN;
    // Not at the first 50 mcg: five seconds later, at the second.
    expect(firedAt(titrated.archive, response)).toBeGreaterThanOrEqual(lowAt + 5);
    const half = run(learner(...induction(100), once(low, give('phenylephrine', 50, 'mcg'))));
    expect(fired(half.archive)).not.toContain('phenylephrine-effect');
    // The mark does not look at the dose: a vasopressor was given.
    expect(mark(half.archive, 'administer-vasopressor')).toBe('done');
  });

  it('moves nothing for a treatment given while the pressure is not low, and still records and marks it', () => {
    // Each response is written as where a low pressure goes: on a normal
    // pressure it would bring the pressure down.
    const early = run(
      learner(...induction(100), at(60, give('phenylephrine', 100, 'mcg'), give('ephedrine', 10, 'mg'), give('crystalloid', 250, 'mL'), set('volatile', 1, 'down'))),
      150,
    );
    for (const id of ['phenylephrine-effect', 'ephedrine-effect', 'fluid-bolus-effect', 'reduce-volatile-effect', 'vitals-stabilize']) {
      expect(fired(early.archive), id).not.toContain(id);
    }
    expect(early.archive.snapshot.vitals.sbp).toBeGreaterThan(110);
    expect(mark(early.archive, 'give-fluid-bolus')).toBe('done');
    expect(early.inputLog.filter((entry) => 'action' in entry && entry.action.type === 'give')).toHaveLength(4);
  });

  it('does not let treatment given before the fall stop it', () => {
    const early = run(
      learner(...induction(100), at(60, give('phenylephrine', 100, 'mcg'), give('crystalloid', 250, 'mL'), set('volatile', 1, 'down'))),
      330,
    );
    expect(fired(early.archive)).toContain('post-induction-hypotension');
    expect(fired(early.archive)).not.toContain('vitals-stabilize');
    // The scenario's fall, 72/40, with nothing given for it.
    expect(early.archive.snapshot.vitals.sbp).toBe(72);
  });

  it('stabilizes when the last of the three is done after the fall, in whatever order', () => {
    const fluidFirst = run(
      learner(
        ...induction(100),
        at(60, give('crystalloid', 250, 'mL')),
        once(low, give('phenylephrine', 100, 'mcg')),
        afterLow(20, set('volatile', 1, 'down')),
      ),
    );
    expect(fired(fluidFirst.archive)).toContain('vitals-stabilize');
    expect(fluidFirst.archive.snapshot.phaseId).toBe('resolution');
    const stabilizedAt = firedAt(fluidFirst.archive, hypotension.events.find((e) => e.id === 'vitals-stabilize')!.label);
    const fellAt = firedAt(fluidFirst.archive, 'Post-induction hypotension onset');
    expect(stabilizedAt).toBeGreaterThan(fellAt ?? Number.POSITIVE_INFINITY);
  });

  it('marks each expected action by the scenario’s own words for it', () => {
    const { archive } = run(managed);
    for (const action of hypotension.expectedActions) expect(mark(archive, action.id), action.id).toBe('done');
    expect(archive.snapshot.phaseId).toBe('resolution');
  });

  it('judges the induction dose by the scenario’s two figures, and nothing in between', () => {
    // 82 kg: 100 mg is 1.2 mg/kg, 140 mg is 1.7, 170 mg is 2.1.
    expect(mark(run(learner(...induction(100)), 60).archive, 'titrate-induction-dose')).toBe('done');
    expect(mark(run(learner(...induction(170)), 60).archive, 'titrate-induction-dose')).toBe('incorrect');
    const between = mark(run(learner(...induction(140)), 60).archive, 'titrate-induction-dose');
    expect(between).not.toBe('done');
    expect(between).not.toBe('incorrect');
  });

  it('answers ephedrine at the scenario’s 5 mg, and says so past the label’s 50 mg in total', () => {
    // The first while the pressure is low, the rest at times of their own.
    const doses = [once(low, give('ephedrine', 10, 'mg')), ...[1, 2, 3, 4, 5].map((i) => at(330 + 10 * i, give('ephedrine', 10, 'mg')))];
    const { archive } = run(learner(...induction(100), ...doses));
    expect(fired(archive)).toContain('ephedrine-effect');
    const labels = archive.snapshot.log.map((l) => l.label);
    expect(labels).toContain('Ephedrine: more than 50 mg in total');
    const under = run(learner(...induction(100), ...doses.slice(0, 5)));
    expect(under.archive.snapshot.log.map((l) => l.label)).not.toContain('Ephedrine: more than 50 mg in total');
  });

  it('sends a learner no prompt in any mode: when to prompt is not the scenario’s to say', () => {
    for (const mode of ['guided', 'practice', 'exam'] as const) {
      const { outs } = runSession({ pack: pack(), learner: learner(...induction(100))(), mode, maxSec: 300 });
      expect(outs.filter((o) => o.type === 'cue')).toEqual([]);
    }
  });

  it('runs again exactly from its inputs', () => {
    const first = run(managed);
    const again = replaySession({
      pack: pack(),
      inputLog: first.inputLog,
      totalSteps: Math.round(first.archive.snapshot.elapsedSec / STEP_SEC),
    });
    expect(JSON.stringify(again.archive)).toBe(JSON.stringify(first.archive));
  });
});

describe('induction hypotension, with a mark taken back', () => {
  type Move = [atSec: number, who: 'learner' | 'instructor', input: unknown];
  /** The bundled case with the learners' and the instructor's moves, each at its second. */
  function steered(moves: Move[], untilSec = 60) {
    const session = new BrainSession(pack(), { sessionId: 'TEST', mode: 'exam' });
    session.start();
    for (let i = 0; i < Math.round(untilSec / STEP_SEC); i++) {
      for (const [atSec, who, input] of moves) {
        if (Math.abs(atSec - i * STEP_SEC) > 1e-9) continue;
        if (who === 'learner') session.post([input]);
        else session.override([input]);
      }
      session.step(STEP_SEC);
    }
    const steps = session.stepCount;
    const inputLog = session.inputs();
    return { archive: session.end(TEST_ENDED_AT), steps, inputLog };
  }
  const preoxygenate = hypotension.expectedActions.find((a) => a.id === 'preoxygenate')!;
  const marked = (archive: ArchivedSession) =>
    archive.snapshot.log.filter((l) => l.kind === 'action' && l.label === preoxygenate.label).map((l) => l.detail);
  const oxygenOn: LearnerAction = { type: 'set', target: 'o2_flow', change: 'on' };
  const slip = { type: 'mark_action', actionId: 'preoxygenate', status: 'done' };
  const takenBack = { type: 'clear_mark', actionId: 'preoxygenate' };

  it('preoxygenation marked done by mistake, the induction given, the oxygen turned on only then, the mark cleared: missed', () => {
    const run = steered([
      [5, 'instructor', slip],
      [20, 'learner', give('propofol', 100, 'mg')],
      [30, 'learner', oxygenOn],
      [40, 'instructor', takenBack],
    ]);
    // The rules reached "missed" at the induction, under the mark, and the clearing brings it.
    expect(marked(run.archive)).toEqual(['done', 'mark cleared (was done)', 'missed']);
    expect(mark(run.archive, 'preoxygenate')).toBe('missed');

    // It is what the rules say with no mark at all.
    const noSlip = steered([
      [20, 'learner', give('propofol', 100, 'mg')],
      [30, 'learner', oxygenOn],
    ]);
    expect(marked(noSlip.archive)).toEqual(['missed']);
    expect(run.archive.score).toEqual(noSlip.archive.score);

    const again = replaySession({ pack: pack(), inputLog: run.inputLog, totalSteps: run.steps });
    expect(JSON.stringify(again.archive)).toBe(JSON.stringify(run.archive));
  });

  it('the oxygen turned on before the induction, under the same mistaken mark: done when the mark is cleared', () => {
    const run = steered([
      [5, 'instructor', slip],
      [10, 'learner', oxygenOn],
      [20, 'learner', give('propofol', 100, 'mg')],
      [40, 'instructor', takenBack],
    ]);
    expect(marked(run.archive)).toEqual(['done', 'mark cleared (was done)', 'done']);
    expect(mark(run.archive, 'preoxygenate')).toBe('done');
  });

  it('the mark cleared before the induction: the rules carry on, and judge at the induction', () => {
    const late = steered([
      [5, 'instructor', slip],
      [10, 'instructor', takenBack],
      [20, 'learner', give('propofol', 100, 'mg')],
      [30, 'learner', oxygenOn],
    ]);
    expect(marked(late.archive)).toEqual(['done', 'mark cleared (was done)', 'missed']);
    const inTime = steered([
      [5, 'instructor', slip],
      [10, 'instructor', takenBack],
      [15, 'learner', oxygenOn],
      [20, 'learner', give('propofol', 100, 'mg')],
    ]);
    expect(marked(inTime.archive)).toEqual(['done', 'mark cleared (was done)', 'done']);
  });
});

describe('a scenario that carries its own rules', () => {
  const shippedRules = shippedRulesFor('induction-hypotension')!;
  /** A copy of the bundled scenario, as the editor saves one, with rules of its own. */
  const copy = (rules: Record<string, unknown>): Scenario => ({ ...hypotension, id: 'my-hypotension', version: '2.3.0', rules });

  it('gives the rules the app ships for a scenario as a scenario would carry them, and none where it ships none', () => {
    expect(Object.keys(shippedRules)).toEqual(expect.arrayContaining(['use', 'events', 'ends']));
    for (const name of ['id', 'version', 'scenario', 'patient']) expect(shippedRules).not.toHaveProperty(name);
    expect(shippedRulesFor('laryngospasm-lma')).toBeUndefined();
  });

  it('runs by them, named after itself', () => {
    const own = copy(shippedRules);
    const built = compileRulesFor(own);
    expect(built.ok ? '' : built.errors.join('\n')).toBe('');
    if (!built.ok) return;
    expect(built.pack.id).toBe('my-hypotension-rules');
    expect(built.pack.version).toBe('2.3.0');
    expect(built.pack.scenario).toEqual(own);
    expect(caseFor(own)?.pack.id).toBe('my-hypotension-rules');
    // The same rules as the shipped ones, on a copy of the same scenario.
    expect(built.pack.director).toEqual(pack().director);
    const { archive } = runSession({ pack: built.pack, learner: learner(...induction(100))(), maxSec: 60 });
    expect(fired(archive)).toContain('propofol-induction');
  });

  it('can carry an opening for learners in its rules, sent with the view and no part of how it runs', () => {
    // A FIXTURE: lines made up for the test, which say nothing about a patient.
    const opening = [{ tell: 'Fixture opening line: made up for the test.' }, { tell: 'Fixture line for someone to say.', speaker: 'fixture_nurse' }];
    const plain = compileRulesFor(copy(shippedRules));
    const opened = compileRulesFor(copy({ ...shippedRules, cast: { fixture_nurse: 'The fixture nurse' }, opening }));
    if (!plain.ok || !opened.ok) throw new Error('the rules do not compile');
    expect(opened.view.opening).toEqual([{ say: 'Fixture opening line: made up for the test.' }, { say: 'Fixture line for someone to say.', speaker: 'The fixture nurse' }]);
    const { opening: _opening, ...rest } = opened.view;
    expect(rest).toEqual(plain.view);
    // The rules are the same rules: only the cast, which the opening's speaker needs, is added.
    expect(opened.pack.director).toEqual(plain.pack.director);
    const { cast, scenario: openedScenario, kind: _kind, ...packRest } = opened.pack;
    const { scenario: plainScenario, kind: _plainKind, ...plainRest } = plain.pack;
    expect(cast).toEqual({ fixture_nurse: { label: 'The fixture nurse' } });
    expect(JSON.stringify(packRest)).toBe(JSON.stringify(plainRest));
    expect(JSON.stringify(packRest)).not.toContain('Fixture');
    // The scenario is carried as it was written, its rules block whole, as
    // it always is: that block is where this scenario's opening is written.
    const { rules: openedRules, ...openedDoc } = openedScenario;
    const { rules: _plainRules, ...plainDoc } = plainScenario;
    expect(openedDoc).toEqual(plainDoc);
    expect(openedRules).toHaveProperty('opening', opening);
    // Run the same way, the two leave the same log, marks, score and history.
    const worked = (of: Pack) => runSession({ pack: of, learner: learner(...induction(100), at(50, { type: 'ask', what: 'allergies' }))(), maxSec: 120 });
    const a = worked(opened.pack).archive;
    const b = worked(plain.pack).archive;
    expect(JSON.stringify([a.snapshot, a.score, a.history])).toBe(JSON.stringify([b.snapshot, b.score, b.history]));
    expect(JSON.stringify([a.snapshot, a.score, a.history])).not.toContain('Fixture');
    const refused = compileRulesFor(copy({ ...shippedRules, opening }));
    expect(refused.ok ? '' : refused.errors.join(' ')).toMatch(/opening\.1: "fixture_nurse" is not one of the case's cast/);
  });

  it('can lay its tray out in shelves in its rules, sent with the view and no part of how it runs', () => {
    // A FIXTURE: shelves made up for the test over the bundled case's own tray and machine.
    // Their names say nothing of what is on them, and the bundled case is not shipped this way.
    const shelves = [
      { id: 'fixture_one', label: 'Fixture shelf one', items: ['propofol', 'fentanyl', 'rocuronium'] },
      { id: 'fixture_two', label: 'Fixture shelf two', items: ['phenylephrine', 'crystalloid', 'cuff'], note: 'Made up for the test.' },
    ];
    const plain = compileRulesFor(copy(shippedRules));
    const shelved = compileRulesFor(copy({ ...shippedRules, shelves }));
    if (!plain.ok || !shelved.ok) throw new Error('the rules do not compile');
    expect(shelved.view.shelves).toStrictEqual([
      { label: 'Fixture shelf one', items: ['propofol', 'fentanyl', 'rocuronium'] },
      { label: 'Fixture shelf two', items: ['phenylephrine', 'crystalloid', 'cuff'] },
    ]);
    // Ephedrine is on neither: it is still offered, and a station draws it under its last tab.
    expect(shelved.view.drugs.map((d) => d.id)).toContain('ephedrine');
    const { shelves: _shelves, ...rest } = shelved.view;
    expect(JSON.stringify(rest)).toBe(JSON.stringify(plain.view));
    // The same pack but for the scenario's own copy of its rules, where the shelves are written.
    const { scenario: shelvedScenario, kind: _kind, ...packRest } = shelved.pack;
    const { scenario: plainScenario, kind: _plainKind, ...plainRest } = plain.pack;
    expect(JSON.stringify(packRest)).toBe(JSON.stringify(plainRest));
    expect(JSON.stringify(packRest)).not.toContain('Fixture');
    const { rules: shelvedRules, ...shelvedDoc } = shelvedScenario;
    const { rules: _plainRules, ...plainDoc } = plainScenario;
    expect(shelvedDoc).toEqual(plainDoc);
    expect(shelvedRules).toHaveProperty('shelves', shelves);
    // Run the same way, the two leave the same log, marks, score and history.
    const worked = (of: Pack) => runSession({ pack: of, learner: learner(...induction(100), at(50, give('crystalloid', 250, 'mL')), at(60, set('cuff', 60)))(), maxSec: 120 });
    const a = worked(shelved.pack).archive;
    const b = worked(plain.pack).archive;
    expect(JSON.stringify([a.snapshot, a.score, a.history])).toBe(JSON.stringify([b.snapshot, b.score, b.history]));
    expect(JSON.stringify([a.snapshot, a.score, a.history])).not.toContain('Fixture');
    const refused = compileRulesFor(copy({ ...shippedRules, shelves: [{ id: 'fixture_one', label: 'Fixture shelf one', items: ['no_such_item'] }] }));
    expect(refused.ok ? '' : refused.errors.join(' ')).toMatch(/shelves\.fixture_one: "no_such_item" is not one of the case's medications or the machine's controls/);
  });

  it('runs by its own before the ones the app ships for its id', () => {
    const emptied: Scenario = { ...hypotension, rules: { use: [], ends: [{ outcome: 'time', when: { atScenarioEnd: true } }] } };
    const built = compileRulesFor(emptied);
    expect(built.ok ? '' : built.errors.join('\n')).toBe('');
    if (built.ok) expect(built.pack.director.detectors ?? []).toEqual([]);
  });

  it('is offered no rules, and told why, when they name what it does not have', () => {
    const broken = copy({ ...shippedRules, events: [{ id: 'x', fire: 'no-such-event', when: { step: 'preox' } }] });
    const built = compileRulesFor(broken);
    expect(built.ok).toBe(false);
    if (!built.ok) expect(built.errors.join(' ')).toMatch(/no-such-event/);
    expect(caseFor(broken)).toBeNull();
    const nonsense = compileRulesFor(copy({ use: 'everything' }));
    expect(nonsense.ok).toBe(false);
  });

  it('cannot give itself another scenario’s name', () => {
    const built = compileRulesFor(copy({ ...shippedRules, scenario: 'laryngospasm-lma' }));
    expect(built.ok && built.pack.scenario.id).toBe('my-hypotension');
  });
});
