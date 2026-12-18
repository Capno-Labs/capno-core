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

describe('a session saved with its inputs', () => {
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
