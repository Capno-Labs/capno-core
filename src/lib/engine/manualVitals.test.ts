import { describe, expect, it } from 'vitest';
import { isManualEntry, MANUAL_VITALS, SimulationEngine, type ManualVital } from './engine';
import { DEFAULT_VITALS } from './vitals';
import type { Scenario, ScenarioEvent } from './types';

/**
 * A number taken over by an instructor, over a case that goes on: a made-up
 * gradual loss with a second change of its own on the way, run beside the
 * same loss that nobody touched.
 */
const event = (id: string, effects: ScenarioEvent['effects'], more: Partial<ScenarioEvent> = {}): ScenarioEvent => ({
  id,
  label: id,
  category: 'physiology',
  effects,
  ...more,
});
const scenario: Scenario = {
  id: 'made-up',
  title: 'Made up',
  summary: '',
  difficulty: 'basic',
  topics: [],
  objectives: [],
  patient: { name: 'A', ageYears: 40, sex: 'F', weightKg: 70, asa: '1', procedure: '', history: '' },
  baselineVitals: { ...DEFAULT_VITALS, hr: 78, sbp: 118, dbp: 72 },
  phases: [{ id: 'main', label: 'Main' }],
  events: [
    event('loss', [
      { vitals: { sbp: 86, dbp: 52, hr: 118 }, overSec: 90 },
      { vitals: { sbp: 76, dbp: 44, hr: 126 }, overSec: 40, afterSec: 100 },
    ]),
    event('slow', [{ rhythm: 'sinus_brady', overSec: 5 }]),
    event('later', [{ vitals: { hr: 101 } }], { autoAtSec: 70 }),
  ],
  expectedActions: [],
  expectedProgression: [],
  rubric: [],
} as unknown as Scenario;

const KEYS = ['sbp', 'dbp', 'spo2', 'etco2', 'rr', 'temp'] as const;
const start = (autoEvents = false) => {
  const engine = new SimulationEngine(scenario, 'TEST', { autoEvents });
  engine.start();
  return engine;
};
const run = (engine: SimulationEngine, sec: number, beside?: (atSec: number) => void) => {
  for (let i = 0; i < sec * 2; i++) {
    engine.tick(0.5);
    beside?.(engine.getElapsedSec());
  }
};
const labels = (engine: SimulationEngine) => engine.getFullLog().map((l) => l.label);
const only = (engine: SimulationEngine) => Object.fromEntries(KEYS.map((key) => [key, engine.getVitals()[key]]));

describe('a heart rate taken over during a gradual loss', () => {
  it('leaves every other number where the untouched run has it, at every moment, the loss’s own later change included', () => {
    const [left, taken] = [start(), start()];
    for (const engine of [left, taken]) engine.triggerEvent('loss');
    run(left, 45);
    run(taken, 45);
    expect(taken.getVitals().hr).toBeCloseTo(98, 6);
    taken.takeVitals({ hr: 48 }, 15, 'Bradycardia');
    let recovered = false;
    for (let i = 0; i < 240; i++) {
      left.tick(0.5);
      taken.tick(0.5);
      expect(only(taken)).toEqual(only(left));
      expect(taken.snapshot().nibp).toEqual(left.snapshot().nibp);
      expect(taken.snapshot().vitals.rhythm).toBe(left.snapshot().vitals.rhythm);
      if (taken.getElapsedSec() === 60) expect(taken.getVitals().hr).toBe(48);
      if (taken.getElapsedSec() === 75 && !recovered) {
        recovered = true;
        taken.takeVitals({ hr: 88 }, 30, 'HR recovery');
      }
    }
    // The loss's second change has come and gone: its pressure is in, its rate is not.
    expect(taken.getVitals()).toMatchObject({ sbp: 76, dbp: 44, hr: 88 });
    expect(left.getVitals().hr).toBe(126);
    expect(labels(taken)).toEqual(
      expect.arrayContaining(['Bradycardia: HR → 48 bpm', 'HR recovery: HR → 88 bpm', 'HR → 126 bpm skipped']),
    );
    expect(labels(taken).filter((l) => l.includes('skipped'))).toHaveLength(1);
  });

  it('goes back to the case only when it is given back, and to where the case has it by then', () => {
    const engine = start();
    engine.triggerEvent('loss');
    run(engine, 45);
    engine.takeVitals({ hr: 48 }, 15);
    run(engine, 30);
    expect(engine.getVitalCourse('hr')).toMatchObject({ value: 48, target: 48, leftSec: 0, manual: true });
    expect(engine.getVitalCourse('hr').plan!.value).toBeCloseTo(78 + (40 * 75) / 90, 6);
    expect(engine.getVitalCourse('sbp')).toMatchObject({ manual: false, target: 86 });
    expect(engine.getVitalCourse('sbp').leftSec).toBeCloseTo(15, 6);
    // Sooner than the case's own change has left: with it.
    engine.returnVitals(['hr'], 5);
    expect(engine.getVitalCourse('hr')).toMatchObject({ manual: false, target: 118 });
    expect(engine.getVitalCourse('hr').leftSec).toBeCloseTo(15, 6);
    run(engine, 15);
    expect(engine.getVitals().hr).toBeCloseTo(118, 6);
    // What the case does next is seen again.
    run(engine, 60);
    expect(engine.getVitals().hr).toBe(126);
  });

  it('is held where it is, alone, and stands while the case is paused', () => {
    const engine = start();
    engine.triggerEvent('loss');
    run(engine, 30);
    engine.takeVitals({ hr: engine.getVitals().hr }, 0, 'HR held');
    const at = engine.getVitals().hr;
    engine.pause();
    const paused = engine.getVitals();
    run(engine, 20);
    expect(engine.getVitals()).toEqual(paused);
    engine.start();
    run(engine, 20);
    expect(engine.getVitals().hr).toBe(at);
    expect(engine.getVitals().sbp).toBeLessThan(paused.sbp);
  });

  it('is not brought along by a rhythm, nor by an event on the schedule', () => {
    const engine = start(true);
    engine.takeVitals({ hr: 90 });
    engine.triggerEvent('slow');
    run(engine, 80);
    expect(engine.getVitals()).toMatchObject({ hr: 90, rhythm: 'sinus_brady' });
    expect(engine.getVitalCourse('hr').plan!.value).toBe(101);
    expect(labels(engine)).toEqual(expect.arrayContaining(['HR → 50 bpm skipped', 'HR → 101 bpm skipped']));
  });
});

describe('taking numbers over', () => {
  it.each(MANUAL_VITALS.filter((key) => key !== 'sbp' && key !== 'dbp'))('takes %s and nothing else', (key: ManualVital) => {
    const engine = start();
    const before = engine.getVitals();
    engine.takeVitals({ [key]: before[key] - 3 }, 10);
    run(engine, 10);
    expect(engine.getVitals()).toEqual({ ...before, [key]: before[key] - 3 });
  });

  it('takes the two pressures together, never nearer than a pulse', () => {
    const engine = start();
    engine.takeVitals({ sbp: 80 }, 0);
    expect(engine.getVitals()).toMatchObject({ sbp: 80, dbp: 60 });
    expect(engine.getVitalCourse('dbp').manual).toBe(true);
    engine.takeVitals({ sbp: 72, dbp: 40 }, 0, 'Pressure drop');
    expect(engine.getVitals()).toMatchObject({ sbp: 72, dbp: 40 });
    expect(labels(engine)).toContain('Pressure drop: BP → 72/40 mmHg');
    engine.returnVitals(['dbp']);
    expect(engine.getVitals()).toMatchObject({ sbp: 118, dbp: 72 });
    expect(engine.getVitalCourse('sbp').manual).toBe(false);
  });

  it('takes a second one while the first stands', () => {
    const engine = start();
    engine.triggerEvent('loss');
    engine.takeVitals({ hr: 48 }, 15);
    run(engine, 20);
    engine.takeVitals({ spo2: 90 }, 10);
    run(engine, 20);
    expect(engine.getVitals()).toMatchObject({ hr: 48, spo2: 90 });
    engine.returnVitals(['hr']);
    expect(engine.getVitalCourse('spo2').manual).toBe(true);
  });

  it('keeps to the range, and drops what is no number', () => {
    const engine = start();
    engine.takeVitals({ hr: 999, rr: Number.NaN });
    expect(engine.getVitals()).toMatchObject({ hr: 220, rr: 14 });
    const lines = engine.getFullLog().length;
    engine.takeVitals({ rr: Number.NaN });
    engine.returnVitals(['temp']);
    expect(engine.getFullLog()).toHaveLength(lines);
  });

  it('is over with a Reset and with a return to the start values', () => {
    const engine = start();
    engine.takeVitals({ hr: 48 });
    engine.returnToStart();
    expect(engine.getVitals().hr).toBe(78);
    expect(engine.getVitalCourse('hr').manual).toBe(false);
    engine.takeVitals({ hr: 48 });
    engine.reset();
    expect(engine.getVitals().hr).toBe(78);
    expect(engine.getVitalCourse('hr').manual).toBe(false);
  });

  it('names what is still to come, and says nothing of any of it in the snapshot', () => {
    const engine = start(true);
    const fields = Object.keys(engine.snapshot()).sort();
    engine.triggerEvent('loss');
    engine.takeVitals({ hr: 48 });
    expect(engine.getPlannedChanges()).toEqual([
      { atSec: 70, label: 'later', vitals: { hr: 101 } },
      { atSec: 100, label: 'loss', vitals: { hr: 126, sbp: 76, dbp: 44 } },
    ]);
    expect(Object.keys(engine.snapshot()).sort()).toEqual(fields);
  });

  it('is told from other changes in the log', () => {
    const engine = start();
    engine.setVital('spo2', 95);
    engine.takeVitals({ hr: 48 }, 5);
    engine.returnVitals(['hr']);
    expect(engine.getFullLog().filter(isManualEntry).map((l) => l.label)).toEqual([
      'Manual: HR → 48 bpm',
      'Back to the case plan: HR → 78 bpm',
    ]);
  });
});
