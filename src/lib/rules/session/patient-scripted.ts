import { map, NUMERIC_VITAL_KEYS, hasPulse } from '../../engine';
import type { Scalar } from '../director';
import { tubeAim, tubeDepthCm, type GiveUnit, type Route } from '../protocol';
import {
  formatAmount,
  listed,
  measures,
  toBase,
  type Applied,
  type Controls,
  type Formulary,
  type Patient,
  type PatientAction,
  type PatientContext,
  type PatientKind,
} from './patient';

/** `total` is in the item's base unit: mg, mL or units. */
interface Given {
  total: number;
  doses: number;
  lastAtSec: number;
}

interface WasSet {
  value: number | undefined;
  change: string | undefined;
  changes: number;
  lastAtSec: number;
}

/** The vitals a rule can test, by the engine's own names, plus the mean
 *  pressure as the engine computes it. */
const VITAL_FACTS = [...NUMERIC_VITAL_KEYS, 'map', 'rhythm', 'hasPulse'] as const;

/** What the learner has set or placed: reported, never computed. */
const HAND_FACTS = [
  'mask.seal',
  'o2.fio2Pct',
  'o2.flowLpm',
  'laryngoscopy.active',
  'tube.position',
  'tube.depthCm',
] as const;

/** What the ledger keeps for each item in the formulary, by what its amounts
 *  measure. `totalMg`, `totalMgPerKg` and `secSinceLast` are the model
 *  patient's names for the same things, so a rule written for one reads on
 *  the other. */
const GIVEN_FACTS = {
  mass: ['totalMg', 'totalMgPerKg', 'secSinceLast', 'doses'],
  volume: ['totalMl', 'totalMlPerKg', 'secSinceLast', 'doses'],
  units: ['totalUnits', 'secSinceLast', 'doses'],
} as const;

/** What it keeps for each control, under `set.<id>.`: the last value and
 *  direction, how many times it was changed, and how long ago. */
const SET_FACTS = ['value', 'change', 'changes', 'secSinceLast'] as const;

/**
 * A patient with no model. It computes no vital: the numbers on the monitor
 * are the scenario's baseline and whatever its authored events ramp them to,
 * exactly as when a faculty member runs the case by hand. What it does keep
 * is a ledger of what the learner did — which drugs and fluids, how much, how
 * long ago, and what they set the controls to — so the director's rules can
 * fire the authored responses and mark the expected actions.
 *
 * A consequence to keep in view: an authored response does not depend on the
 * dose. A wrong dose is something a rule marks, not something the vitals show.
 */
class ScriptedPatient implements Patient {
  private readonly given = new Map<string, Given>();
  private readonly wasSet = new Map<string, WasSet>();
  private readonly weightKg: number;
  private tSec = 0;
  private maskSeal = 0;
  private fio2Pct: number | undefined;
  private flowLpm: number | undefined;
  private laryngoscopeIn = false;
  private tube: { position: 'trachea' | 'esophagus'; depthCm: number } | null = null;

  constructor(private readonly ctx: PatientContext) {
    this.weightKg = ctx.scenario.patient.weightKg;
  }

  apply(action: PatientAction): Applied | string {
    switch (action.type) {
      case 'drug':
        // By hand: an IV bolus, in milligrams.
        return this.give(action.agent, action.doseMg, 'mg', 'iv');
      case 'give':
        return this.give(action.item, action.amount, action.unit, action.route);
      case 'set': {
        if (!listed(this.ctx.controls, action.target)) return `this case has no control "${action.target}"`;
        if (action.value === undefined && action.change === undefined) return 'a control needs a value or a direction';
        const was = this.wasSet.get(action.target);
        this.wasSet.set(action.target, {
          value: action.value ?? was?.value,
          change: action.change,
          changes: (was?.changes ?? 0) + 1,
          lastAtSec: this.tSec,
        });
        return {};
      }
      case 'mask':
        this.maskSeal = action.seal;
        return {};
      case 'o2':
        this.fio2Pct = action.fio2 * 100;
        this.flowLpm = action.flowLpm;
        return {};
      case 'laryngoscopy':
        this.laryngoscopeIn = action.state !== 'end';
        return {};
      case 'tube':
        if (action.state === 'removed') {
          this.tube = null;
          return {};
        }
        // Where the hand aimed it is where it went: no airway to miss in.
        this.tube = { position: tubeAim(action) === 'glottis' ? 'trachea' : 'esophagus', depthCm: tubeDepthCm(action) };
        return { fields: { position: this.tube.position } };
      case 'bag_squeeze':
      case 'check':
      case 'call_help':
        return {};
    }
  }

  /** Record an amount of a formulary item, in whatever unit it was said in. */
  private give(item: string, amount: number, unit: GiveUnit, route: Route | undefined): Applied | string {
    const entry = listed(this.ctx.formulary, item);
    if (!entry) return `this case has no "${item}" to give`;
    const kind = measures(entry.unit);
    if (measures(unit) !== kind) return `${entry.label} is given in ${entry.unit}, not ${unit}`;
    const base = toBase(amount, unit);
    const was = this.given.get(item);
    this.given.set(item, { total: (was?.total ?? 0) + base, doses: (was?.doses ?? 0) + 1, lastAtSec: this.tSec });
    const by = route ?? entry.route;
    const log = formatAmount(entry.label, entry.unit, base, by, entry.counted);
    if (kind === 'volume') {
      return { as: 'fluid', fields: { item, class: entry.class, volumeMl: base, volumeMlPerKg: base / this.weightKg, route: by }, log };
    }
    const amountField = kind === 'mass' ? { doseMg: base, doseMgPerKg: base / this.weightKg } : { doseUnits: base };
    return { as: 'drug', fields: { agent: item, class: entry.class, ...amountField, route: by }, log };
  }

  step(dtSec: number): void {
    this.tSec += dtSec;
  }

  project(): Record<string, never> {
    return {};
  }

  facts(): Record<string, Scalar | undefined> {
    const vitals = this.ctx.vitals();
    const out: Record<string, Scalar | undefined> = {
      map: map(vitals),
      rhythm: vitals.rhythm,
      hasPulse: hasPulse(vitals),
      'mask.seal': this.maskSeal,
      'o2.fio2Pct': this.fio2Pct,
      'o2.flowLpm': this.flowLpm,
      'laryngoscopy.active': this.laryngoscopeIn,
      'tube.position': this.tube?.position ?? 'none',
      'tube.depthCm': this.tube?.depthCm,
    };
    for (const key of NUMERIC_VITAL_KEYS) out[key] = vitals[key];
    for (const [id, entry] of Object.entries(this.ctx.formulary)) {
      const g = this.given.get(id);
      const total = g?.total ?? 0;
      const kind = measures(entry.unit);
      if (kind === 'mass') {
        out[`${id}.totalMg`] = total;
        out[`${id}.totalMgPerKg`] = total / this.weightKg;
      } else if (kind === 'volume') {
        out[`${id}.totalMl`] = total;
        out[`${id}.totalMlPerKg`] = total / this.weightKg;
      } else {
        out[`${id}.totalUnits`] = total;
      }
      out[`${id}.doses`] = g?.doses ?? 0;
      out[`${id}.secSinceLast`] = g ? this.tSec - g.lastAtSec : undefined;
    }
    for (const id of Object.keys(this.ctx.controls)) {
      const w = this.wasSet.get(id);
      out[`set.${id}.value`] = w?.value;
      out[`set.${id}.change`] = w?.change;
      out[`set.${id}.changes`] = w?.changes ?? 0;
      out[`set.${id}.secSinceLast`] = w ? this.tSec - w.lastAtSec : undefined;
    }
    return out;
  }

  /** The vitals once a second: the engine's own history keeps one sample in ten. */
  traceSample(): Record<string, number> {
    const v = this.ctx.vitals();
    return { hr: v.hr, sbp: v.sbp, dbp: v.dbp, map: map(v), spo2: v.spo2, etco2: v.etco2, rr: v.rr };
  }

  /** There is no airway to look into. */
  glotticExposure(): number {
    return 0;
  }
}

export const SCRIPTED_PATIENT: PatientKind = {
  id: 'scripted',
  ownedVitals: [],
  usesFormulary: true,
  parseSpec(raw) {
    return raw === undefined
      ? { ok: true, spec: undefined }
      : { ok: false, errors: ['physiology: a scripted patient has no physiology to configure'] };
  },
  factNames({ formulary, controls }: { formulary: Formulary; controls: Controls }) {
    return [
      ...VITAL_FACTS,
      ...HAND_FACTS,
      ...Object.entries(formulary).flatMap(([id, entry]) => GIVEN_FACTS[measures(entry.unit)].map((f) => `${id}.${f}`)),
      ...Object.keys(controls).flatMap((id) => SET_FACTS.map((f) => `set.${id}.${f}`)),
    ];
  },
  create: (ctx) => new ScriptedPatient(ctx),
};
