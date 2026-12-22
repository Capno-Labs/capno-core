import { describe, expect, it } from 'vitest';
import type { ArchivedSession, Scenario } from '../engine';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import { validateArchivedSession } from '../store/sessionExport';
import { RulesRun } from '../store/rulesRun';
import { BUILT_IN_CASES, BUILT_IN_LIBRARY, caseFor } from './builtin';
import { compileCase, learnerView, loadCase } from './case';
import { PROTOCOL_VERSION } from './protocol';
import { checkReplay, checkReplayOf } from './replayArchive';

/**
 * A session run by a case's rules, saved with its inputs, and run again
 * from them. The run here is the faculty controller's own (`RulesRun`),
 * with a learner station's actions and the instructor's controls.
 */

const scenario: Scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension')!;
const shipped = caseFor(scenario)!;
const ENDED = '2026-01-01T00:20:00.000Z';
const give = (item: string, amount: number, unit: string) => ({ type: 'give', item, amount, unit, route: 'iv' });

/** A case worked through: induction, the fall, treatment, the instructor's own hand. */
function run(resumeAt?: number): ArchivedSession {
  let live = new RulesRun(shipped.pack, 'RU1E', 'automatic', 'faculty', shipped.view);
  let done = 0;
  const until = (sec: number) => {
    // In whole seconds: a run does not make up more than two at once.
    for (; done < sec; done++) {
      live.advance(1);
      if (resumeAt !== undefined && done + 1 === resumeAt) {
        // The page is reloaded: the run is rebuilt from where it stood.
        live = new RulesRun(shipped.pack, 'RU1E', 'automatic', 'faculty', shipped.view, live.place()!);
      }
    }
  };
  live.send([{ type: 'command', command: { name: 'set_pre_brief', on: true } }]);
  live.send([{ type: 'start' }]);
  until(10);
  live.post([{ type: 'perform', what: 'verify_iv' }, give('propofol', 100, 'mg')], 'station-a');
  until(40);
  live.post([{ type: 'set', target: 'volatile', value: 2, change: 'on' }], 'station-a');
  live.send([{ type: 'command', command: { name: 'add_note', text: 'Slow to preoxygenate.' } }]);
  live.send([{ type: 'pause' }]);
  until(45);
  live.send([{ type: 'resume' }]);
  until(250);
  live.post([give('phenylephrine', 100, 'mcg'), give('crystalloid', 250, 'mL')], 'station-b');
  live.send([{ type: 'mark_action', actionId: 'preoxygenate', status: 'missed' }]);
  live.send([{ type: 'command', command: { name: 'set_vital', key: 'hr', value: 88, overSec: 3 } }]);
  until(300);
  return live.end(ENDED);
}

/**
 * The same case with marks taken back and the patient returned to its start
 * values: the rules' own mark cleared while the clock runs, the instructor's
 * own cleared after the learners did the thing (the rules' verdict comes),
 * one cleared while the clock is held, one refused, and the return while a
 * response is still on its way.
 */
function steered(resumeAt?: number): ArchivedSession {
  let live = new RulesRun(shipped.pack, 'RU2E', 'automatic', 'faculty', shipped.view);
  let done = 0;
  const until = (sec: number) => {
    for (; done < sec; done++) {
      live.advance(1);
      if (resumeAt !== undefined && done + 1 === resumeAt) {
        live = new RulesRun(shipped.pack, 'RU2E', 'automatic', 'faculty', shipped.view, live.place()!);
      }
    }
  };
  const clear = (actionId: string) => live.send([{ type: 'clear_mark', actionId }]);
  live.send([{ type: 'start' }]);
  until(5);
  live.post([{ type: 'perform', what: 'verify_iv' }], 'station-a');
  until(8);
  // The rules marked it; cleared, it is the instructor's for the rest of the run.
  clear('verify-iv');
  // The instructor's own mark, with the thing done under it.
  live.send([{ type: 'mark_action', actionId: 'preoxygenate', status: 'missed' }]);
  until(12);
  live.post([{ type: 'perform', what: 'preox' }], 'station-a');
  until(16);
  // Cleared: the rules hand over what they reached while it stood.
  clear('preoxygenate');
  until(20);
  live.post([give('propofol', 100, 'mg')], 'station-a');
  until(40);
  live.post([{ type: 'set', target: 'volatile', value: 2, change: 'on' }], 'station-a');
  live.send([{ type: 'mark_action', actionId: 'recheck-bp-cycle', status: 'done' }]);
  until(50);
  live.send([{ type: 'pause' }]);
  // While the clock is held: one cleared at once, and one refused (it is not marked).
  clear('recheck-bp-cycle');
  clear('consider-causes');
  live.send([{ type: 'resume' }]);
  until(280);
  // The pressure has fallen; the response to this is still on its way at the return.
  live.post([give('phenylephrine', 100, 'mcg')], 'station-b');
  until(290);
  live.send([{ type: 'command', command: { name: 'return_to_start', overSec: 10 } }]);
  until(305);
  // The rules go on reading the numbers: the pressure is back, so this now counts.
  live.post([{ type: 'state', kind: 'reassess', topic: 'pressure_response' }], 'station-b');
  until(320);
  return live.end(ENDED);
}

describe('a session saved with its inputs', () => {
  it('runs again to the same record when marks were cleared in it and the patient was returned to its start values', () => {
    const saved = steered();
    expect(checkReplay(saved, scenario)).toEqual({ state: 'same' });

    // What the record holds of the two acts: each as an input, at its step.
    const overrides = saved.replay!.inputLog.flatMap((e) => ('override' in e ? [e.override as { type: string; actionId?: string; command?: { name: string } }] : []));
    expect(overrides.filter((o) => o.type === 'clear_mark').map((o) => o.actionId)).toEqual(['verify-iv', 'preoxygenate', 'recheck-bp-cycle', 'consider-causes']);
    expect(overrides.filter((o) => o.type === 'command').map((o) => o.command)).toEqual([{ name: 'return_to_start', overSec: 10 }]);

    // And what came of them.
    const mark = (id: string) => saved.snapshot.actions.find((a) => a.actionId === id)?.status;
    const lines = (id: string) => {
      const { label } = scenario.expectedActions.find((a) => a.id === id)!;
      return saved.snapshot.log.filter((l) => l.kind === 'action' && l.label === label).map((l) => l.detail);
    };
    // The rules' mark, cleared: not marked again, missed at the end.
    expect(lines('verify-iv')).toEqual(['done', 'mark cleared (was done)']);
    expect(mark('verify-iv')).toBe('missed');
    // The instructor's, cleared: the verdict the rules reached under it.
    expect(lines('preoxygenate')).toEqual(['missed', 'mark cleared (was missed)', 'done']);
    expect(mark('preoxygenate')).toBe('done');
    // Cleared while held, with nothing reached: unmarked, missed at the end.
    expect(lines('recheck-bp-cycle')).toEqual(['done', 'mark cleared (was done)']);
    expect(mark('recheck-bp-cycle')).toBe('missed');
    // Refused: no line.
    expect(lines('consider-causes')).toEqual([]);
    expect(saved.snapshot.log.filter((l) => l.label === 'Returned to start values')).toEqual([
      expect.objectContaining({ kind: 'vital_change', detail: 'over 10s' }),
    ]);
    expect(saved.snapshot.vitals.sbp).toBe(scenario.baselineVitals.sbp);
    expect(mark('reassess-response')).toBe('done');
  });

  describe('who each entry came from', () => {
    const DIFFERS = { state: 'differs', parts: ['snapshot'] };
    /** The record as a file gives it back, for a test to change. */
    const kept = () => JSON.parse(JSON.stringify(run())) as ArchivedSession;
    const propofol = (a: ArchivedSession) => a.snapshot.log.find((l) => l.label.startsWith('Propofol 100 mg'))!;

    it('is what the inputs say it is, or the record differs: another station, another way in, none', () => {
      const saved = kept();
      expect(propofol(saved).from).toEqual({ via: 'touch', by: 'station-a' });
      expect(checkReplay(saved, scenario)).toEqual({ state: 'same' });
      propofol(saved).from = { via: 'touch', by: 'station-b' };
      expect(checkReplay(saved, scenario)).toEqual(DIFFERS);
      propofol(saved).from = { via: 'voice', by: 'station-a' };
      expect(checkReplay(saved, scenario)).toEqual(DIFFERS);
      delete propofol(saved).from;
      expect(checkReplay(saved, scenario)).toEqual(DIFFERS);
    });

    it('is not on a line that is not a learner’s', () => {
      const saved = kept();
      saved.snapshot.log.find((l) => l.kind === 'note')!.from = { via: 'touch', by: 'station-a' };
      expect(checkReplay(saved, scenario)).toEqual(DIFFERS);
    });

    it('is not asked of a record that says it of no line, as those from before it was written do not', () => {
      const saved = kept();
      for (const line of saved.snapshot.log) delete line.from;
      expect(checkReplay(saved, scenario)).toEqual({ state: 'same' });
    });
  });

  it('runs again to the same record when the page was reloaded while a mark stood, and while the patient was on its way back', () => {
    const whole = JSON.stringify(steered());
    // At 14 s the instructor's mark stands and the rules have reached their
    // own verdict under it: the reload has to bring that back from the inputs.
    for (const reloadedAt of [14, 60, 295]) {
      const interrupted = steered(reloadedAt);
      expect(checkReplay(interrupted, scenario), `reloaded at ${reloadedAt} s`).toEqual({ state: 'same' });
      expect(JSON.stringify(interrupted), `reloaded at ${reloadedAt} s`).toBe(whole);
    }
  });

  it('is still the same record, with those inputs in it, after going out to a file and back', () => {
    const back = validateArchivedSession(JSON.parse(JSON.stringify(steered())));
    expect(back.ok).toBe(true);
    if (back.ok) expect(checkReplay(back.session, scenario)).toEqual({ state: 'same' });
  });

  it('carries the case it ran, the protocol, and every input with its step', () => {
    const { replay } = run();
    expect(replay).toMatchObject({
      caseId: shipped.pack.id,
      caseVersion: shipped.pack.version,
      protocol: PROTOCOL_VERSION,
      started: true,
    });
    expect(replay!.steps).toBeGreaterThan(2500);
    const kinds = replay!.inputLog.map((e) => ('action' in e ? 'learner' : 'instructor'));
    expect(kinds.filter((k) => k === 'learner').length).toBe(5);
    expect(kinds.filter((k) => k === 'instructor').length).toBeGreaterThanOrEqual(6);
    expect(replay!.inputLog.every((e, i, all) => i === 0 || e.step >= all[i - 1].step)).toBe(true);
  });

  it('runs again to the same record', () => {
    expect(checkReplay(run(), scenario)).toEqual({ state: 'same' });
  });

  it('runs again to the same record after the controller’s page was reloaded in the middle of it', () => {
    const interrupted = run(120);
    expect(checkReplay(interrupted, scenario)).toEqual({ state: 'same' });
    // And it is the record an uninterrupted run leaves.
    expect(JSON.stringify(interrupted)).toBe(JSON.stringify(run()));
  });

  it('is still the same after going out to a file and back', () => {
    const file = JSON.parse(JSON.stringify(run()));
    const back = validateArchivedSession(file);
    expect(back.ok).toBe(true);
    if (back.ok) expect(checkReplay(back.session, scenario)).toEqual({ state: 'same' });
  });

  it('is the same record against the same case given an opening for learners: an opening is no part of how a session runs', () => {
    // A FIXTURE: the shipped case file with a made-up cast member and a
    // made-up opening. The words say nothing about a patient. The case is
    // not shipped this way.
    const file = JSON.parse(JSON.stringify(BUILT_IN_CASES[scenario.id])) as Record<string, unknown>;
    const withOpening = {
      ...file,
      cast: { fixture_nurse: 'The fixture nurse' },
      opening: [{ tell: 'Fixture opening line: made up for the test.' }, { tell: 'Fixture line for someone to say.', speaker: 'fixture_nurse' }],
    };
    const compiled = compileCase(withOpening, scenario, { library: BUILT_IN_LIBRARY });
    if (!compiled.ok) throw new Error(compiled.errors.join('; '));
    const loaded = loadCase(compiled.case);
    if (!loaded.ok) throw new Error(loaded.errors.join('; '));
    expect(learnerView(loaded.loaded.pack, loaded.loaded.layout).opening).toHaveLength(2);
    // A record the shipped case left, before the case had an opening.
    const saved = run();
    expect(checkReplayOf(saved, loaded.loaded.pack)).toEqual({ state: 'same' });
    expect(JSON.stringify(saved)).not.toContain('Fixture');
  });

  it('is the same record against the same case with its tray laid out in shelves and a bag redrawn: where a thing is on the tray is no part of how a session runs', () => {
    // A FIXTURE: the shipped case file with made-up shelves over its own
    // tray and machine, and its one bag given no amounts and made-up words
    // for a strength. The case is not shipped this way.
    const file = JSON.parse(JSON.stringify(BUILT_IN_CASES[scenario.id])) as Record<string, unknown>;
    const library = JSON.parse(JSON.stringify(BUILT_IN_LIBRARY)) as Record<string, { medications: Record<string, { bag?: unknown }> }>;
    library['medications/crystalloid'].medications.crystalloid.bag = { presets: [], step: 250, strength: 'fixture strength' };
    const withShelves = {
      ...file,
      shelves: [
        { id: 'fixture_one', label: 'Fixture shelf one', items: ['propofol', 'fentanyl', 'rocuronium', 'phenylephrine', 'ephedrine'] },
        { id: 'fixture_two', label: 'Fixture shelf two', items: ['crystalloid', 'volatile'] },
      ],
    };
    const compiled = compileCase(withShelves, scenario, { library });
    if (!compiled.ok) throw new Error(compiled.errors.join('; '));
    const loaded = loadCase(compiled.case);
    if (!loaded.ok) throw new Error(loaded.errors.join('; '));
    const view = learnerView(loaded.loaded.pack, loaded.loaded.layout);
    expect(view.shelves).toHaveLength(2);
    expect(view.fluids).toEqual([{ id: 'crystalloid', label: "Lactated Ringer's", unit: 'mL', presets: [], step: 250, strength: 'fixture strength' }]);
    // The pack is the shipped case's pack, byte for byte: nothing of the shelves or the bag is in it.
    const { kind: _kind, ...packed } = loaded.loaded.pack;
    const { kind: _shippedKind, ...shippedPack } = shipped.pack;
    expect(JSON.stringify(packed)).toBe(JSON.stringify(shippedPack));
    // A record the shipped case left, with a fluid given and a control turned, before the case had shelves.
    const saved = run();
    expect(checkReplayOf(saved, loaded.loaded.pack)).toEqual({ state: 'same' });
    expect(JSON.stringify(saved)).not.toContain('ixture');
  });

  it('runs again to the same record when something counted one at a time was given, in the same protocol as before anything could be', () => {
    // A FIXTURE: the shipped case file with two made-up medications that
    // are counted and not drawn up or hung. Their figures are arbitrary.
    // The case is not shipped this way.
    const file = JSON.parse(JSON.stringify(BUILT_IN_CASES[scenario.id])) as Record<string, unknown>;
    const counting = {
      ...file,
      medications: {
        fixture_counted: { label: 'Fixture', class: 'fixture_counted_class', unit: 'mg', route: 'iv', counted: { presets: [], step: 7, strength: 'fixture words' } },
        fixture_unit: { label: 'Fixture unit', class: 'fixture_unit_class', unit: 'units', counted: { presets: [], step: 1 } },
      },
    };
    const compiled = compileCase(counting, scenario, { library: BUILT_IN_LIBRARY });
    if (!compiled.ok) throw new Error(compiled.errors.join('; '));
    const loaded = loadCase(compiled.case);
    if (!loaded.ok) throw new Error(loaded.errors.join('; '));
    const { pack, layout } = loaded.loaded;
    const view = learnerView(pack, layout);
    expect(view.counted).toHaveLength(2);
    const live = new RulesRun(pack, 'RU1E', 'automatic', 'faculty', view);
    live.send([{ type: 'start' }]);
    for (let sec = 0; sec < 10; sec++) live.advance(1);
    // What a station sends for each: the item, an amount and its unit, and no route.
    live.post([{ type: 'give', item: 'fixture_counted', amount: 14, unit: 'mg' }, { type: 'give', item: 'fixture_unit', amount: 1, unit: 'units' }], 'station-a');
    for (let sec = 10; sec < 20; sec++) live.advance(1);
    live.post([{ type: 'give', item: 'fixture_unit', amount: 2, unit: 'units' }], 'station-b');
    for (let sec = 20; sec < 40; sec++) live.advance(1);
    const saved = live.end(ENDED);
    const lines = saved.snapshot.log.map((line) => line.label);
    expect(lines).toEqual(expect.arrayContaining(['Fixture 14 mg IV', 'Fixture unit 1 unit', 'Fixture unit 2 units']));
    expect(checkReplayOf(saved, pack)).toEqual({ state: 'same' });
    // Out to a file and back, it is still the same.
    const back = validateArchivedSession(JSON.parse(JSON.stringify(saved)));
    expect(back.ok).toBe(true);
    if (back.ok) expect(checkReplayOf(back.session, pack)).toEqual({ state: 'same' });
    // A give of something counted is a give: no new action, unit or route, and the protocol's number is what it was.
    expect(saved.replay!.protocol).toBe(8);
    expect(PROTOCOL_VERSION).toBe(8);
    // And a record the shipped case left replays against the shipped case as it did: nothing counted is in it.
    expect(JSON.stringify(run())).not.toMatch(/"counted"|ixture/);
  });

  it('says a record that gave dantrolene, hydrocortisone or magnesium sulfate in millilitres differs now that the tray counts them by mass, and leaves any other record the same', () => {
    // The three as the library first had them, for one day: counted in
    // millilitres of the mixed solution, each in a bag. Kept here, frozen,
    // to stand for a record made then.
    const AS_FIRST_PUBLISHED = {
      'medications/dantrolene': { dantrolene: { label: 'Dantrolene', class: 'dantrolene', unit: 'mL', route: 'iv', bag: { presets: [], step: 60, strength: '20 mg vial + 60 mL sterile water' } } },
      'medications/magnesium_sulfate': { magnesium_sulfate: { label: 'Magnesium sulfate', class: 'magnesium', unit: 'mL', route: 'iv', bag: { presets: [], step: 50, strength: '2 g/50 mL (40 mg/mL)' } } },
      'medications/hydrocortisone': { hydrocortisone: { label: 'Hydrocortisone', class: 'corticosteroid', unit: 'mL', route: 'iv', bag: { presets: [], step: 2, strength: '100 mg in 2 mL when mixed' } } },
    };
    const then = { ...BUILT_IN_LIBRARY, ...Object.fromEntries(Object.entries(AS_FIRST_PUBLISHED).map(([id, medications]) => [id, { medications }])) };
    // A FIXTURE: a case that is the Emergency shelf and nothing else. It has no rule: nothing in it marks or moves anything.
    const trayOnly = (library: Record<string, unknown>) => {
      const compiled = compileCase({ id: 'tray-fixture', version: '0.0.1', scenario: scenario.id, patient: 'scripted', use: ['shelves/emergency'] }, scenario, { library });
      if (!compiled.ok) throw new Error(compiled.errors.join('; '));
      const loaded = loadCase(compiled.case);
      if (!loaded.ok) throw new Error(loaded.errors.join('; '));
      return { pack: loaded.loaded.pack, view: learnerView(loaded.loaded.pack, loaded.loaded.layout) };
    };
    const before = trayOnly(then);
    const now = trayOnly(BUILT_IN_LIBRARY);
    expect(before.view.fluids.map((fluid) => fluid.id)).toEqual(['sodium_bicarbonate', 'dantrolene', 'lipid_emulsion', 'magnesium_sulfate', 'hydrocortisone']);
    expect(now.view.fluids.map((fluid) => fluid.id)).toEqual(['sodium_bicarbonate', 'lipid_emulsion']);
    expect(now.view.counted!.map((one) => one.id)).toEqual(['dantrolene', 'magnesium_sulfate', 'hydrocortisone']);
    /** A run of the case as it was then, giving these, one press of each stepper as it then stood. */
    const made = (...gives: { type: string; item: string; amount: number; unit: string }[]) => {
      const live = new RulesRun(before.pack, 'RU1E', 'automatic', 'faculty', before.view);
      live.send([{ type: 'start' }]);
      for (let sec = 0; sec < 10; sec++) live.advance(1);
      live.post(gives, 'station-a');
      for (let sec = 10; sec < 30; sec++) live.advance(1);
      return live.end(ENDED);
    };
    const atropine = { type: 'give', item: 'atropine', amount: 0.1, unit: 'mg' };
    const bicarbonate = { type: 'give', item: 'sodium_bicarbonate', amount: 50, unit: 'mL' };
    // A record that gave none of the three replays the same against the tray as it is now.
    const untouched = made(atropine, bicarbonate);
    expect(checkReplayOf(untouched, before.pack)).toEqual({ state: 'same' });
    expect(checkReplayOf(untouched, now.pack)).toEqual({ state: 'same' });
    // One that gave any of them in millilitres does not: the give is now refused, so its line is not in the log.
    for (const [item, amount, line] of [
      ['dantrolene', 60, 'Dantrolene 60 mL IV'],
      ['magnesium_sulfate', 50, 'Magnesium sulfate 50 mL IV'],
      ['hydrocortisone', 2, 'Hydrocortisone 2 mL IV'],
    ] as const) {
      const saved = made(atropine, { type: 'give', item, amount, unit: 'mL' });
      expect(saved.snapshot.log.map((entry) => entry.label), item).toContain(line);
      expect(checkReplayOf(saved, before.pack), item).toEqual({ state: 'same' });
      // The case has no rule, so no mark and no score moves: the snapshot, which holds the log, is all that differs.
      expect(checkReplayOf(saved, now.pack), item).toEqual({ state: 'differs', parts: ['snapshot'] });
    }
  });

  it('says which part has changed since: marks amended at the debrief, or something else', () => {
    const saved = run();
    const amended: ArchivedSession = {
      ...saved,
      snapshot: {
        ...saved.snapshot,
        actions: saved.snapshot.actions.map((a) => (a.actionId === 'consider-causes' ? { ...a, status: 'done' as const } : a)),
      },
    };
    expect(checkReplay(amended, scenario)).toEqual({ state: 'differs', parts: ['marks'] });
    const altered: ArchivedSession = { ...saved, snapshot: { ...saved.snapshot, vitals: { ...saved.snapshot.vitals, hr: 1 } } };
    expect(checkReplay(altered, scenario)).toEqual({ state: 'differs', parts: ['snapshot'] });
    const dropped: ArchivedSession = { ...saved, replay: { ...saved.replay!, inputLog: saved.replay!.inputLog.slice(0, 3) } };
    expect(checkReplay(dropped, scenario)).toMatchObject({ state: 'differs' });
  });

  it('says why it cannot be run again, where it cannot', () => {
    const saved = run();
    const { replay: _replay, ...facultyRun } = saved;
    expect(checkReplay(facultyRun, scenario)).toMatchObject({ state: 'cannot', why: expect.stringContaining('did not run by a case’s rules') });
    expect(checkReplay({ ...saved, replay: { ...saved.replay!, protocol: 3 } }, scenario)).toMatchObject({
      state: 'cannot',
      why: expect.stringContaining('version 3'),
    });
    expect(checkReplay({ ...saved, replay: { ...saved.replay!, caseVersion: '0.9.0' } }, scenario)).toMatchObject({
      state: 'cannot',
      why: expect.stringContaining('0.9.0'),
    });
    const other = BUILT_IN_SCENARIOS.find((s) => caseFor(s) === null)!;
    expect(checkReplay(saved, other)).toMatchObject({ state: 'cannot', why: 'this app has no case for its scenario' });
    expect(checkReplay(saved, undefined)).toMatchObject({ state: 'cannot' });
  });

  it('refuses a file whose inputs are not inputs', () => {
    const saved = JSON.parse(JSON.stringify(run()));
    for (const replay of [
      { ...saved.replay, steps: -1 },
      { ...saved.replay, inputLog: [{ action: { type: 'call_help' } }] },
      { ...saved.replay, inputLog: 'none' },
      { ...saved.replay, extra: true },
      { caseId: 'x' },
    ]) {
      expect(validateArchivedSession({ ...saved, replay }).ok, JSON.stringify(replay).slice(0, 60)).toBe(false);
    }
  });
});
