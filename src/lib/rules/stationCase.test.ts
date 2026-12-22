import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SimulationEngine, type Scenario } from '../engine';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import { RulesRun } from '../store/rulesRun';
import { caseFor, hostedCaseFor, STATION_TRAY_VERSION, stationCaseFor } from './builtin';
import { checkReplay } from './replayArchive';

/**
 * A learner station on a case with no rules: the standard tray, recorded
 * and nothing more. The instructor runs the case as on any run by hand.
 */
const byHand = BUILT_IN_SCENARIOS.filter((s) => caseFor(s) === null);
const ENDED = '2026-01-01T00:10:00.000Z';

/** One press of everything the tray can give, set or call for. */
function everything(scenario: Scenario): { type: string; [key: string]: unknown }[] {
  const { pack } = stationCaseFor(scenario)!;
  return [
    ...Object.entries(pack.formulary ?? {}).map(([item, it]) => ({ type: 'give', item, amount: 1, unit: it.unit, ...(it.route ? { route: it.route } : {}) })),
    ...Object.keys(pack.controls ?? {}).map((target) => ({ type: 'set', target, value: 1 })),
    { type: 'call_help' },
  ];
}

function runOf(scenario: Scenario) {
  const { pack, view } = stationCaseFor(scenario)!;
  return new RulesRun(pack, 'RU1E', 'manual', 'faculty', view);
}

describe('a learner station on a case with no rules', () => {
  it('is there for every bundled scenario without rules, and not for one that has them', () => {
    expect(byHand).toHaveLength(11);
    for (const scenario of BUILT_IN_SCENARIOS) {
      const own = caseFor(scenario);
      expect(stationCaseFor(scenario) === null, scenario.id).toBe(own !== null);
      expect(hostedCaseFor(scenario), scenario.id).toBe(own ?? stationCaseFor(scenario));
    }
  });

  it('offers the five shelves and nothing else: no machine, no step, nothing to ask or say', () => {
    for (const scenario of byHand) {
      const { view, pack } = stationCaseFor(scenario)!;
      expect(view.shelves!.map((s) => s.label)).toEqual(['Standard', 'Emergency', 'Other', 'Fluids', 'Pumps']);
      const shelved = new Set(view.shelves!.flatMap((s) => s.items));
      // The pumps are dials, and each is on a shelf.
      expect(view.controls.filter((c) => !shelved.has(c.id))).toEqual([]);
      expect([view.steps, view.findings, view.statements, view.opening ?? []]).toEqual([[], [], [], []]);
      const { transitions, detectors, rules, reactions, end } = pack.director;
      expect([transitions, detectors, rules, reactions, end].map((list) => list?.length ?? 0)).toEqual([0, 0, 0, 0, 0]);
      // The scenario's own events and actions, none added.
      expect(pack.scenario.events).toEqual(scenario.events);
      expect(pack.scenario.expectedActions).toEqual(scenario.expectedActions);
    }
  });

  it('records each thing once, and leaves the monitor, the marks and the case where a run by hand has them', () => {
    for (const scenario of byHand) {
      const hand = new SimulationEngine(scenario, 'RU1E', { autoEvents: false });
      const run = runOf(scenario);
      // Before the start, as after it.
      expect(run.snapshot().vitals, scenario.id).toEqual(hand.snapshot().vitals);
      expect(run.snapshot().vitals.vent === undefined, scenario.id).toBe(hand.snapshot().vitals.vent === undefined);

      const event = scenario.events[0].id;
      hand.start();
      run.send([{ type: 'start' }]);
      const pass = (sec: number) => {
        for (let i = 0; i < sec * 10; i++) hand.tick(0.1);
        for (let i = 0; i < sec; i++) run.advance(1);
      };
      pass(5);
      hand.triggerEvent(event);
      run.send([{ type: 'fire_event', eventId: event }]);
      pass(5);
      const before = run.inputCount;
      const presses = everything(scenario);
      expect(run.post(presses, 'station-a'), scenario.id).toBe(presses.length);
      pass(40);
      expect(run.inputCount).toBe(before + presses.length);

      const theirs = run.snapshot();
      const mine = hand.snapshot();
      for (const key of Object.keys(mine.vitals) as (keyof typeof mine.vitals)[]) {
        const [a, b] = [theirs.vitals[key], mine.vitals[key]];
        if (typeof b === 'number') expect(a as number, `${scenario.id} ${key}`).toBeCloseTo(b, 0);
        else expect(a, `${scenario.id} ${key}`).toEqual(b);
      }
      expect(theirs.vitals.vent === undefined, scenario.id).toBe(mine.vitals.vent === undefined);
      expect(theirs.actions).toEqual(mine.actions);
      expect(theirs.phaseId).toBe(mine.phaseId);
      expect(theirs.firedEventIds).toEqual(mine.firedEventIds);
      expect(run.endedBy).toBeNull();
      expect(run.suggestions()).toEqual([]);

      const record = run.end(ENDED);
      const lines = record.snapshot.log.map((entry) => entry.label);
      expect(lines.filter((l) => l === 'Called for help')).toHaveLength(1);
      const { pack } = stationCaseFor(scenario)!;
      for (const item of Object.values(pack.formulary ?? {})) {
        // A name can begin another's (epinephrine, norepinephrine): whole names only.
        const own = lines.filter((l) => l.startsWith(`${item.label} `));
        expect(own.length, `${scenario.id} ${item.label}`).toBeGreaterThanOrEqual(1);
      }
      expect(lines).toHaveLength(new Set(record.snapshot.log.map((entry) => JSON.stringify(entry))).size);
      // And the record runs again from its inputs.
      expect(checkReplay(record, scenario), scenario.id).toEqual({ state: 'same' });
    }
  });

  it('puts a record back only onto the tray and the scenario it had', () => {
    const scenario = byHand[0];
    const record = runOf(scenario).end(ENDED);
    expect(record.replay!.caseVersion).toBe(`${scenario.version} tray ${STATION_TRAY_VERSION}`);
    expect(checkReplay(record, { ...scenario, version: '99.0.0' })).toMatchObject({ state: 'cannot' });
  });

  it('writes what the learners entered as theirs, and nothing the instructor did not do', () => {
    const run = runOf(byHand[0]);
    run.send([{ type: 'start' }]);
    run.post([{ type: 'give', item: 'propofol', amount: 100, unit: 'mg', route: 'iv' }, { type: 'call_help' }], 'tablet');
    run.send([{ type: 'fire_event', eventId: byHand[0].events[0].id }]);
    run.advance(1);
    const { log } = run.end(ENDED).snapshot;
    expect(log.filter((e) => e.kind === 'learner').map((e) => e.label)).toEqual(['Propofol 100 mg IV', 'Called for help']);
    expect(log.map((e) => e.label).filter((l) => /override|^Rules/i.test(l))).toEqual([]);
  });

  it('takes only what is on the tray and a call for help, whoever sends it', () => {
    const run = runOf(byHand[0]);
    run.send([{ type: 'start' }]);
    run.advance(1);
    const before = run.snapshot();
    run.post([
      { type: 'tube', state: 'placed', aimed: 'esophagus' },
      { type: 'check', what: 'nibp_cycle' },
      { type: 'set', target: 'not-on-the-tray', value: 3 },
    ], 'tablet');
    run.advance(1);
    const after = run.snapshot();
    expect(after.log).toEqual(before.log);
    expect([after.vitals.capnoShape, after.nibp]).toEqual([before.vitals.capnoShape, before.nibp]);
  });

  it('changes the phase while the clock is held, as a run by hand does, and the record runs again', () => {
    const scenario = byHand.find((s) => s.phases.length > 1)!;
    const run = runOf(scenario);
    run.send([{ type: 'start' }]);
    run.advance(3);
    run.send([{ type: 'pause' }]);
    run.send([{ type: 'set_phase', phaseId: scenario.phases[1].id }]);
    expect(run.snapshot().phaseId).toBe(scenario.phases[1].id);
    const record = run.end(ENDED);
    expect(record.snapshot.phaseId).toBe(scenario.phases[1].id);
    expect(checkReplay(record, scenario)).toEqual({ state: 'same' });
  });

  it('raises the tray’s version when what is on it changes', () => {
    // When this fails, the tray has changed: raise STATION_TRAY_VERSION, and
    // write the new hash here. Without it a record made on the old tray
    // would be run again on this one.
    const { pack, view } = stationCaseFor(byHand[0])!;
    const tray = JSON.stringify([pack.formulary, pack.controls, view.shelves]);
    expect([STATION_TRAY_VERSION, createHash('sha256').update(tray).digest('hex').slice(0, 16)]).toEqual([1, '75cfc8221391076a']);
  });
});
