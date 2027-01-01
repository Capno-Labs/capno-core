import { z } from 'zod';
import { scenarioSchema, type Scenario, type ScenarioEvent } from '../../engine';
import {
  directorSchema,
  firedEvents,
  lintDirector,
  namedActions,
  namedFacts, sentSignals,
  namedSpeakers,
  type DirectorSpec,
} from '../director';
import {
  controlsSchema,
  deviceFact,
  devicesSchema,
  formularySchema,
  labelsSchema,
  listed,
  MAX_DEVICES,
  type Controls,
  type Devices,
  type Formulary,
  type Labels,
  type PatientKind,
} from './patient';
import { SCRIPTED_PATIENT } from './patient-scripted';

/**
 * A case that runs on its own: a plain scenario (the patient, the
 * expected actions, the debrief), the kind of patient that answers the
 * learner, and the director's rules. The scenario is never extended in
 * place — the scenario parser drops keys it does not know.
 */
export interface Pack {
  id: string;
  version: string;
  scenario: Scenario;
  /** Which kind of patient runs the case: `scripted`, or one the host adds
   *  (a physiology model). */
  patient: string;
  /** That patient's own settings, as its kind validated them. */
  physiology?: unknown;
  /** The drugs and fluids a learner can give, for a patient with no drug
   *  files of its own. */
  formulary?: Formulary;
  /** What a learner can turn or set. */
  controls?: Controls;
  /** What a learner can say that the case looks for: problems to recognise,
   *  causes to consider, plans. */
  topics?: Labels;
  /** What a learner can ask for beyond the monitor. The answers are the
   *  director's (`tell`), so they can depend on how the case stands. */
  questions?: Labels;
  /** The steps of the case a learner can report as done with one press
   *  (monitors on, the airway placed). Naming only: what a step leads to is
   *  the director's rules'. */
  procedures?: Labels;
  /** What a learner can put on the patient and take off again, each with
   *  the state it starts in. The session holds the state of each. */
  devices?: Devices;
  /** Who else is in the room, for the lines the director gives them (the
   *  surgeon, the circulating nurse). */
  cast?: Labels;
  /** Fire the scenario's own timed events (`autoAtSec`). Off unless the pack
   *  says so: the director paces the case. */
  autoEvents?: boolean;
  /** There are no rules: the instructor runs the case, and the session is
   *  there to take what learners enter. The monitor then starts as it does
   *  on a run by hand, the machine's tiles only where the scenario has
   *  them. A host sets it; a case file cannot. */
  byHand?: true;
  /**
   * The case's own versions of the scenario's events, each with the event
   * it is a version of (`copies` in a case file: the id of the copy to the
   * id of the original). For an instructor's screen, which draws the two as
   * one row where the patient will not take the original. Read by no rule
   * and written in no record. Absent in a case compiled before it was
   * kept: the two are then drawn as two rows.
   */
  copies?: Record<string, string>;
  director: DirectorSpec;
  /** The implementation `patient` names, resolved when the pack was parsed. */
  kind: PatientKind;
}

const packSchema = z
  .object({
    id: z.string().min(1),
    version: z.string().min(1),
    scenario: scenarioSchema,
    patient: z.string().min(1),
    physiology: z.unknown().optional(),
    formulary: formularySchema.optional(),
    controls: controlsSchema.optional(),
    topics: labelsSchema.optional(),
    questions: labelsSchema.optional(),
    procedures: labelsSchema.optional(),
    devices: devicesSchema.optional(),
    cast: labelsSchema.optional(),
    autoEvents: z.boolean().optional(),
    copies: z.record(z.string().min(1), z.string().min(1)).optional(),
    director: directorSchema,
  })
  .strict();

/**
 * Parse an authored pack. `patients` are the kinds this host can run besides
 * the scripted one, which is always available.
 */
export function parsePack(
  raw: unknown,
  patients: readonly PatientKind[] = [],
): { ok: true; pack: Pack } | { ok: false; errors: string[] } {
  const result = packSchema.safeParse(raw);
  if (!result.success) {
    return {
      ok: false,
      errors: result.error.issues.slice(0, 10).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    };
  }
  const kinds = [...patients, SCRIPTED_PATIENT];
  const kind = kinds.find((k) => k.id === result.data.patient);
  if (!kind) {
    return {
      ok: false,
      errors: [`patient: "${result.data.patient}" is not a patient this host runs (${kinds.map((k) => k.id).join(', ')})`],
    };
  }
  const spec = kind.parseSpec(result.data.physiology);
  if (!spec.ok) return { ok: false, errors: spec.errors };
  const pack: Pack = { ...(result.data as unknown as Omit<Pack, 'kind'>), physiology: spec.spec, kind };
  if (pack.physiology === undefined) delete pack.physiology;
  const problems = lintPack(pack).problems;
  return problems.length > 0 ? { ok: false, errors: problems } : { ok: true, pack };
}

/** The vitals an authored event writes that this kind of patient computes
 *  itself: firing it would be overwritten on the next step. */
export function ownedVitalsSetBy(event: ScenarioEvent, kind: PatientKind): string[] {
  const owned = new Set<string>();
  for (const effect of event.effects) {
    for (const key of Object.keys(effect.vitals ?? {})) {
      if ((kind.ownedVitals as readonly string[]).includes(key)) owned.add(key);
    }
  }
  return [...owned];
}

/**
 * Beyond shape: the rules must name things the scenario and the patient
 * have, and nothing may write a value the patient computes — it would be
 * overwritten on the next step and the log would lie.
 */
export function lintPack(pack: Pack): { problems: string[]; unobserved: string[] } {
  const { problems, unobserved } = lintDirector(pack.director, pack.scenario);
  const { kind } = pack;

  const eventIds = new Set(pack.scenario.events.map((e) => e.id));
  for (const [copy, of] of Object.entries(pack.copies ?? {})) {
    if (!eventIds.has(copy)) problems.push(`copies: there is no event "${copy}"`);
    if (!eventIds.has(of)) problems.push(`copies: there is no event "${of}" for "${copy}" to be a version of`);
    if (copy === of) problems.push(`copies: "${copy}" is given as a version of itself`);
  }

  const fired = new Set(firedEvents(pack.director));
  // An event a phase fires when it starts is fired whoever moves the case.
  for (const phase of pack.scenario.phases) if (phase.onEnter !== undefined) fired.add(phase.onEnter);
  for (const event of pack.scenario.events) {
    const timed = pack.autoEvents === true && event.autoAtSec !== undefined;
    if (!fired.has(event.id) && !timed) continue;
    const owned = ownedVitalsSetBy(event, kind);
    if (owned.length > 0) {
      problems.push(`event "${event.id}" sets ${owned.join(', ')}, which the ${kind.id} patient computes`);
    }
  }

  if (pack.formulary && !kind.usesFormulary) {
    problems.push(`formulary: the ${kind.id} patient runs its own drugs and would ignore it`);
  }

  // A rule naming something the pack's lists do not have would never match,
  // and say nothing about it.
  const lists: [action: string, field: string, list: Record<string, unknown> | undefined, name: string][] = [
    ['state', 'topic', pack.topics ?? {}, 'topics'],
    ['ask', 'what', pack.questions ?? {}, 'questions'],
    ['set', 'target', pack.controls ?? {}, 'controls'],
    ['perform', 'what', pack.procedures ?? {}, 'procedures'],
    ['device', 'device', pack.devices ?? {}, 'devices'],
    // A patient with its own drug files has its own names for them.
    ['drug', 'agent', kind.usesFormulary ? (pack.formulary ?? {}) : undefined, 'formulary'],
    ['fluid', 'item', kind.usesFormulary ? (pack.formulary ?? {}) : undefined, 'formulary'],
  ];
  for (const { action, where } of namedActions(pack.director)) {
    for (const [type, field, list, name] of lists) {
      const value = where?.[field];
      if (action !== type || list === undefined || typeof value !== 'string') continue;
      if (listed(list, value) === undefined) problems.push(`a rule looks for ${type} "${value}", which is not in the pack's ${name}`);
    }
  }

  for (const speaker of namedSpeakers(pack.director)) {
    if (listed(pack.cast ?? {}, speaker) === undefined) {
      problems.push(`a rule gives a line to "${speaker}", who is not in the pack's cast`);
    }
  }

  const known = kind.factNames?.({ formulary: pack.formulary ?? {}, controls: pack.controls ?? {} });
  if (known) {
    // `elapsedSec` is the session's, whatever the patient.
    const names = new Set([...known, 'elapsedSec', ...Object.keys(pack.devices ?? {}).map(deviceFact)]);
    for (const fact of namedFacts(pack.director)) {
      if (!names.has(fact)) problems.push(`a rule tests "${fact}", which a ${kind.id} patient cannot supply`);
    }
  }

  if (Object.keys(pack.devices ?? {}).length > MAX_DEVICES) problems.push(`devices: a case has at most ${MAX_DEVICES}`);
  // A device's fact is the session's: a patient that named one of its own
  // so would be read in its place.
  for (const id of Object.keys(pack.devices ?? {})) {
    if (known?.includes(deviceFact(id))) problems.push(`devices: "${deviceFact(id)}" is a fact the ${kind.id} patient supplies already`);
  }

  const taken = kind.signalNames?.(pack.physiology);
  for (const name of sentSignals(pack.director)) {
    if (!taken) problems.push(`a rule signals "${name}", and a ${kind.id} patient takes no signals`);
    else if (!taken.includes(name)) problems.push(`a rule signals "${name}", which this pack's ${kind.id} patient does not take`);
  }
  return { problems, unobserved };
}
