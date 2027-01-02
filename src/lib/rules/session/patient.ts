/**
 * The patient a session runs: whatever turns the learner's actions into the
 * numbers on the monitor. The session knows only this interface, so a case
 * can run on a physiology model (which computes the vitals every step) or on
 * a scripted patient (which computes nothing: the scenario's own authored
 * events move the vitals, fired by the director's rules).
 */
import { z } from 'zod';
import type { CapnoShape, DrivePatch, EcgMorphology, NumericVitals, Rhythm, Scenario, Vitals } from '../../engine';
import type { Scalar } from '../director';
import { GIVE_UNITS, ROUTES, type GiveUnit, type LearnerAction, type Route } from '../protocol';

/**
 * The drugs a learner can give in a pack whose patient has no drug files of
 * its own: how each is named in the log, the class rules match on, and the
 * unit its doses are written in. Naming only — nothing here says what a drug
 * does; in a scripted pack that is the scenario's authored events.
 */
export const formularySchema = z.record(
  z.string(),
  z
    .object({
      label: z.string().min(1),
      class: z.string().min(1),
      /** The unit its amounts are written in, which also says what kind of
       *  amount it takes: a mass, a volume, or units. */
      unit: z.enum(GIVE_UNITS),
      /** The route it is logged with when the learner names none. */
      route: z.enum(ROUTES).optional(),
      /** It is counted one container at a time (a tablet, a vial, a unit
       *  of blood). Read for one thing: the log writes one of something
       *  counted in units as "1 unit". Left out for everything else, whose
       *  log lines are as they were. */
      counted: z.literal(true).optional(),
    })
    .strict(),
);
export type Formulary = z.infer<typeof formularySchema>;

/** What an amount measures, and how many of its base unit (mg, mL, units)
 *  one of each written unit is. Arithmetic, not pharmacology. */
const UNITS: Record<GiveUnit, { measures: 'mass' | 'volume' | 'units'; inBase: number }> = {
  mcg: { measures: 'mass', inBase: 0.001 },
  mg: { measures: 'mass', inBase: 1 },
  g: { measures: 'mass', inBase: 1000 },
  mL: { measures: 'volume', inBase: 1 },
  L: { measures: 'volume', inBase: 1000 },
  units: { measures: 'units', inBase: 1 },
};
export const measures = (unit: GiveUnit) => UNITS[unit].measures;
/** An amount in its measure's base unit: mg, mL or units. */
export const toBase = (amount: number, unit: GiveUnit) => amount * UNITS[unit].inBase;

/** An amount as the log writes it: in the item's own unit, with the route
 *  when there is one. `base` is in mg, mL or units. One of something
 *  `counted` in units is written "1 unit"; anything else is written as it
 *  always was ("1 units" included), so that a record made before a
 *  medication could be counted replays to the same line. */
export function formatAmount(label: string, unit: GiveUnit, base: number, route?: Route, counted?: boolean): string {
  const shown = Math.round((base / UNITS[unit].inBase) * 100) / 100;
  const by = route && route !== 'other' ? ` ${route === 'inhaled' ? 'inhaled' : route.toUpperCase()}` : '';
  const written = counted && unit === 'units' && shown === 1 ? 'unit' : unit;
  return `${label} ${shown} ${written}${by}`;
}

/** A hand-given IV bolus as the log writes it. */
export function formatDose(label: string, unit: 'mg' | 'mcg', doseMg: number): string {
  return formatAmount(label, unit, doseMg, 'iv');
}

/**
 * What a learner can turn or set, by id. `unit` is how a value is written.
 * Setting a control is recorded for the rules to test and changes nothing
 * else, except one the session carries out itself: `nibp_interval` makes the
 * cuff cycle every `value` seconds.
 */
export const controlsSchema = z.record(
  z.string(),
  z
    .object({
      label: z.string().min(1),
      unit: z.string().min(1).optional(),
      effect: z.enum(['nibp_interval']).optional(),
    })
    .strict(),
);
export type Controls = z.infer<typeof controlsSchema>;

/** Things a learner can say or ask about, by id: how each reads in the log. */
export const labelsSchema = z.record(z.string(), z.object({ label: z.string().min(1) }).strict());
export type Labels = z.infer<typeof labelsSchema>;

/** Whether a pack's list has this id. The id is the learner's (untrusted):
 *  a plain lookup would find `constructor` on any object. */
export function listed<T>(list: Record<string, T>, id: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(list, id) ? list[id] : undefined;
}

/** The actions that reach the patient. What a learner says or asks, and the
 *  bookkeeping of utterances, are the session's own. */
export type PatientAction = Exclude<LearnerAction, { type: 'state' | 'ask' | 'perform' | 'device' | 'utterance' }>;

/**
 * What a learner can put on the patient and take off again, where the case
 * has any (a face mask, an oral airway, a tracheal tube). Names and words
 * only: `off` and `on` are how each state reads ("Out", "In place"),
 * `putOn` and `takeOff` what the two requests are called ("Place tube",
 * "Remove tube"). `start` is the state the case begins in; absent is off.
 * What a device being on leads to is the director's rules'.
 */
const deviceWords = z.string().min(1).max(40);
export const devicesSchema = z.record(
  z.string().min(1).max(64),
  z
    .object({
      label: deviceWords,
      off: deviceWords,
      on: deviceWords,
      putOn: deviceWords,
      takeOff: deviceWords,
      start: z.enum(['on', 'off']).optional(),
    })
    .strict(),
);
export type Devices = z.infer<typeof devicesSchema>;
/** The most devices one case has: a station draws every one beside its flows. */
export const MAX_DEVICES = 6;

/** A device as the session holds it: whether it is on, and how many times
 *  the session has changed it (0 while it is as the case began). */
export interface DeviceState {
  id: string;
  on: boolean;
  rev: number;
}

/** The fact a rule tests for a device: 1 while it is on, 0 while it is off. */
export const deviceFact = (id: string): string => `device.${id}`;

/** What carrying out one action produced. */
export interface Applied {
  /** What the director should see this as, when that is not the action's own
   *  type: a spoken `give` is a `drug` or a `fluid` to the rules, the same
   *  as one given by hand. */
  as?: string;
  /** Fields the director should see on the action beyond what the learner
   *  reported (a drug's class, where a tube ended up). */
  fields?: Record<string, Scalar | undefined>;
  /** The session-log line for it, where the wording is the patient's to give
   *  (a dose in the drug's own unit). */
  log?: string;
}

/**
 * What a patient writes into the session on a step: the values it
 * computes, and, on the step it changes any of them, the rhythm, the
 * capnogram's shape and the ECG's shape it shows.
 */
export interface Projection extends DrivePatch {
  /**
   * The rhythm on the monitor from this step on, for a patient that has
   * something to say about it (it has arrested; its circulation is back).
   * Given only on the step it changes: left out, the rhythm stays whatever
   * the scenario's events and the instructor last made it, so a patient
   * never fights either. Only the rhythm is set: no rate is implied.
   */
  rhythm?: Rhythm;
  /**
   * The shape of the capnogram from this step on, for a patient that has
   * something to say about it (its airway has narrowed; it has eased).
   * Given only on the step it changes, like the rhythm: left out, the
   * shape stays whatever the scenario's events, the instructor and the
   * session itself (a tube placed) last made it.
   */
  capnoShape?: CapnoShape;
  /**
   * The shape of the ECG's complexes from this step on, for a patient
   * that has something to say about it (its ST segment has moved; it has
   * come back). Given only on the step it changes, like the rhythm, and
   * only the fields given change: left out, each stays whatever the
   * scenario's events and the instructor last made it. Display only, as
   * everywhere: no number, rhythm or alarm moves with it.
   */
  ecg?: EcgMorphology;
  /**
   * With `ecg`: the seconds over which the ST level moves to what is
   * given. Left out, it is there at once. The other fields of the shape
   * switch at once either way.
   */
  ecgOverSec?: number;
}

export interface Patient {
  /**
   * Carry out one learner action. A string when the patient cannot — the
   * reason, for the client to pass on (a drug it has no entry for): nothing
   * happened, so the session logs nothing and the director is told nothing.
   */
  apply(action: PatientAction, atSec: number): Applied | string;
  step(dtSec: number): void;
  /** The values this patient writes into the session every step. Empty for a
   *  patient that owns none — `drive` drops the ramp on every key it is
   *  given, which would cancel the scenario's authored events. */
  project(): Projection;
  /** What the director's rules can test. */
  facts(): Record<string, Scalar | undefined>;
  /** The once-a-second record kept beside the archive. */
  traceSample(): Record<string, number>;
  /** How much of the glottic opening the learner can see, 0–1. */
  glotticExposure(): number;
  /**
   * Something a rule says has happened to this patient (the incision,
   * bleeding controlled), by one of the names its kind's `signalNames`
   * lists. Left out by a patient that takes none.
   */
  signal?(name: string, value: number | undefined, atSec: number): void;
}

export interface PatientContext {
  scenario: Scenario;
  /** The pack's `physiology`, as this kind's `parseSpec` returned it. */
  spec: unknown;
  formulary: Formulary;
  controls: Controls;
  /** The session's vitals as they stand now. */
  vitals(): Vitals;
}

/** One way of running a patient. A pack names the kind it needs (`patient`);
 *  a host offers the kinds it can run. */
export interface PatientKind {
  id: string;
  /** The vitals this kind computes. A scenario event that writes one of them
   *  would be overwritten on the next step, so a pack may not fire it. */
  ownedVitals: readonly (keyof NumericVitals)[];
  /** Whether this kind reads the pack's formulary (one that has its own drug
   *  files does not, and a pack may not give it one). */
  usesFormulary: boolean;
  /** Validate the pack's `physiology` for this kind. */
  parseSpec(raw: unknown): { ok: true; spec: unknown } | { ok: false; errors: string[] };
  /** Every fact name this kind can supply for the pack, when that is a closed
   *  list: a rule testing any other name is refused, since an unknown fact
   *  would silently never be true. */
  factNames?(pack: { formulary: Formulary; controls: Controls }): readonly string[];
  /** The signals a rule may send this kind's patient, for the pack's
   *  `physiology` as `parseSpec` returned it. Left out by a kind that takes
   *  none: a rule sending it one is refused, since it would do nothing and
   *  say nothing about it. */
  signalNames?(spec: unknown): readonly string[];
  create(ctx: PatientContext): Patient;
}
