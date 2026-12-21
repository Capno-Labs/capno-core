import { describe, expect, it } from 'vitest';
import { RHYTHM_LABELS, type Rhythm, type Scenario } from '@/lib/engine/types';
import { BUILT_IN_SCENARIOS } from '@/lib/scenarios/registry';
import { caseRhythms, rhythmsInOrder } from './caseRhythms';

const byId = (id: string) => BUILT_IN_SCENARIOS.find((s) => s.id === id)!;

describe('the rhythms a case names', () => {
  it('starts with the rhythm the case starts in', () => {
    for (const scenario of BUILT_IN_SCENARIOS) {
      expect(caseRhythms(scenario)[0], scenario.id).toBe(scenario.baselineVitals.rhythm);
    }
  });

  it('then gives each rhythm the case changes to, in its order, once each', () => {
    const scenario = {
      baselineVitals: { ...byId('anaphylaxis').baselineVitals, rhythm: 'sinus' },
      events: [
        { id: 'a', effect: { rhythm: 'sinus_tach' } },
        { id: 'b', effect: { rhythm: 'vfib' } },
        { id: 'c', effect: { rhythm: 'sinus_tach' } },
      ],
    } as unknown as Scenario;
    expect(caseRhythms(scenario)).toEqual(['sinus', 'sinus_tach', 'vfib']);
  });

  it('finds a rhythm wherever the case names one, and passes over what is not a rhythm', () => {
    const scenario = {
      baselineVitals: { rhythm: 'sinus' },
      events: [],
      phases: [{ id: 'p', rules: [{ then: { rhythm: 'asystole' } }] }],
      notes: { rhythm: 'a narrow complex tachycardia' },
      other: { rhythm: 'toString' },
    } as unknown as Scenario;
    expect(caseRhythms(scenario)).toEqual(['sinus', 'asystole']);
  });

  it('finds more than one rhythm in a case that changes rhythm', () => {
    const own = caseRhythms(byId('bradycardia-asystole'));
    expect(own.length).toBeGreaterThan(1);
    expect(own).toContain('asystole');
  });

  it('names only rhythms the monitor can draw', () => {
    for (const scenario of BUILT_IN_SCENARIOS) {
      for (const r of caseRhythms(scenario)) expect(Object.hasOwn(RHYTHM_LABELS, r), `${scenario.id}: ${r}`).toBe(true);
    }
  });
});

describe('every rhythm, the case’s first', () => {
  it('puts the case’s own first and leaves every other one after them, once each', () => {
    const own: Rhythm[] = ['vfib', 'sinus'];
    const { own: first, others } = rhythmsInOrder(own);
    expect(first).toEqual(['vfib', 'sinus']);
    expect([...first, ...others].sort()).toEqual(Object.keys(RHYTHM_LABELS).sort());
    expect(others[0]).toBe('sinus_brady');
  });
});
