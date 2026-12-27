import type { ManualVital, PlannedChange, SimulationEngine, VitalCourse } from '@/lib/engine';
import { maxDbpFor, roundVital, VITAL_META } from '@/lib/engine/vitals';
import type { IconName } from '@/components/ui/Icon';
import { formatClock } from '@/lib/format';

/** A vital sign as the instructor changes it: the two pressures are one. */
export type VitalId = 'hr' | 'bp' | 'spo2' | 'etco2' | 'rr' | 'temp';
export interface LiveVital {
  id: VitalId;
  keys: readonly ManualVital[];
  name: string;
  short: string;
  unit: string;
  icon: IconName;
}
export const LIVE_VITALS: readonly LiveVital[] = [
  { id: 'hr', keys: ['hr'], name: 'Heart rate', short: 'HR', unit: VITAL_META.hr.unit, icon: 'pulse' },
  { id: 'bp', keys: ['sbp', 'dbp'], name: 'Blood pressure', short: 'BP', unit: VITAL_META.sbp.unit, icon: 'arrow-down' },
  { id: 'spo2', keys: ['spo2'], name: 'Oxygen saturation', short: 'SpO₂', unit: VITAL_META.spo2.unit, icon: 'monitor' },
  { id: 'etco2', keys: ['etco2'], name: 'End-tidal CO₂', short: 'EtCO₂', unit: VITAL_META.etco2.unit, icon: 'airflow' },
  { id: 'rr', keys: ['rr'], name: 'Respiratory rate', short: 'RR', unit: VITAL_META.rr.unit, icon: 'airflow' },
  { id: 'temp', keys: ['temp'], name: 'Temperature', short: 'Temp', unit: VITAL_META.temp.unit, icon: 'sun' },
];
export const vitalOf = (id: VitalId): LiveVital => LIVE_VITALS.find((v) => v.id === id)!;

export interface Shortcut {
  id: string;
  label: string;
  vital: VitalId;
  target: readonly number[];
  overSec: number;
  icon: IconName;
}
/**
 * One vital sign at a time, to start from and change. The targets are ones
 * the bundled cases use (`src/scenarios/`, sourced in `docs/curriculum.md`),
 * each without what else that event does; how fast is the instructor's.
 */
export const SHORTCUTS: readonly Shortcut[] = [
  // bradycardia-asystole › desufflation-response
  { id: 'bradycardia', label: 'Bradycardia', vital: 'hr', target: [48], overSec: 15, icon: 'arrow-down' },
  // anaphylaxis › full-anaphylaxis
  { id: 'tachycardia', label: 'Tachycardia', vital: 'hr', target: [135], overSec: 15, icon: 'arrow-up' },
  // induction-hypotension › post-induction-hypotension
  { id: 'pressure-drop', label: 'Pressure drop', vital: 'bp', target: [72, 40], overSec: 30, icon: 'arrow-down' },
  // anaphylaxis › full-anaphylaxis
  { id: 'desaturation', label: 'Desaturation', vital: 'spo2', target: [88], overSec: 30, icon: 'arrow-down' },
  // malignant-hyperthermia › rising-etco2
  { id: 'co2-rise', label: 'CO₂ rise', vital: 'etco2', target: [55], overSec: 30, icon: 'arrow-up' },
  // last-nerve-block › seizure-onset
  { id: 'slow-breathing', label: 'Slow breathing', vital: 'rr', target: [6], overSec: 15, icon: 'airflow' },
];

export const TIMES = [0, 5, 15, 30, 60, 90] as const;
/** How long a recovery takes unless the instructor says otherwise. */
export const RECOVERY_SEC = 30;
export const timeWords = (sec: number) => (sec <= 0 ? 'at once' : `${Math.round(sec)} s`);

/** "48", "72/40", "36.5". */
export const valueWords = (vital: LiveVital, values: readonly number[]) =>
  vital.keys.map((key, i) => roundVital(key, values[i]).toFixed(VITAL_META[key].decimals)).join('/');

/** What was typed as a target, or why it cannot be one. */
export function readTarget(vital: LiveVital, typed: readonly string[]): { values: number[] } | { problem: string } {
  const values: number[] = [];
  for (const [i, key] of vital.keys.entries()) {
    const { min, max, label } = VITAL_META[key];
    const text = typed[i]?.trim() ?? '';
    const value = Number(text);
    if (text === '' || !Number.isFinite(value) || value < min || value > max) return { problem: `${label} is a number from ${min} to ${max}.` };
    values.push(roundVital(key, value));
  }
  if (vital.id === 'bp' && values[1] > maxDbpFor(values[0])) {
    return { problem: `With a systolic of ${values[0]} the diastolic is ${maxDbpFor(values[0])} at most.` };
  }
  return { values };
}

export const valuesFor = (vital: LiveVital, values: readonly number[]): Partial<Record<ManualVital, number>> =>
  Object.fromEntries(vital.keys.map((key, i) => [key, values[i]]));

/** A vital sign now: where it stands, where it is going, and who has it. */
export interface LiveCourse {
  values: number[];
  target: number[];
  leftSec: number;
  manual: boolean;
}
export function courseOf(engine: SimulationEngine, vital: LiveVital, held: readonly string[] = []): LiveCourse {
  const each: VitalCourse[] = vital.keys.map((key) => engine.getVitalCourse(key));
  return {
    values: each.map((c) => c.value),
    target: each.map((c) => c.target),
    leftSec: Math.max(...each.map((c) => c.leftSec)),
    manual: each.some((c) => c.manual) || vital.keys.some((key) => held.includes(key)),
  };
}

/** "→ 118 · 45 s", "Holding", or nothing for a number at rest that the case has. */
export function courseWords(vital: LiveVital, course: LiveCourse): string {
  if (course.leftSec > 0) return `→ ${valueWords(vital, course.target)} · ${timeWords(Math.ceil(course.leftSec))}`;
  return course.manual ? 'Holding' : '';
}

/**
 * The changes still to come, one line each: what each does to every vital
 * sign, and which of it is not shown because the instructor has that
 * number. `taking` is one about to be taken over.
 */
export function plannedLines(planned: readonly PlannedChange[], manual: (id: VitalId) => boolean, taking?: VitalId): string[] {
  return planned.map(({ atSec, label, vitals }) => {
    const parts = LIVE_VITALS.flatMap((vital) => {
      const values = vital.keys.map((key) => vitals[key]);
      const given = vital.keys.filter((_, i) => values[i] !== undefined);
      if (given.length === 0) return [];
      const name = given.length === vital.keys.length ? vital.short : VITAL_META[given[0]].label;
      const to = given.map((key) => roundVital(key, vitals[key]!)).join('/');
      return [manual(vital.id) || vital.id === taking ? `${name} stays manual, ${to} skipped` : `${name} → ${to}`];
    });
    return `${formatClock(atSec)} · ${label || 'Untitled change'}: ${parts.join(' · ')}`;
  });
}
