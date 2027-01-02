/**
 * The contract between the sim brain and whatever hosts it (a browser
 * page, a Node test, another runtime with a JS engine in it). Everything
 * crossing the boundary is plain JSON, so the brain can be hosted anywhere.
 *
 * A learner action is untrusted input: the brain parses it here, clamps it,
 * and drops anything that does not fit. The client reports only what the
 * learner did or said — outcomes (vitals, what a detector concludes) are the
 * brain's.
 *
 * Two kinds of action share the one list. The hand-level ones (`mask`,
 * `bag_squeeze`, `laryngoscopy`, …) are what a body-tracked client reports.
 * The spoken ones (`give`, `set`, `state`, `ask`) are what a learner says
 * they are doing, as a listening client understood it; the things they name
 * (a drug, a control, a topic, a question) are ids from the pack's own lists,
 * and the brain refuses one the pack does not have. `perform` is the same idea
 * for a client with buttons: one step of the case the learner reports having
 * done, named by an id from the pack's list of procedures.
 *
 * A session with an instructor in it takes a second, separate kind of input:
 * a `FacultyAction`, which overrules the rules (see below). One of them,
 * `command`, carries a control from an instructor's run screen.
 */
import { z } from 'zod';
import {
  ALARM_PARAMS,
  NUMERIC_VITAL_KEYS,
  eventSchema,
  resultPanelSchema,
  vitalEffectSchema,
  type ActionStatus,
  type ArchivedSession,
  type ResultPanel,
  type ScenarioEvent,
  type SimSnapshot,
  type VitalEffect,
} from '../../engine';

export const PROTOCOL_VERSION = 8;

/** Drugs a learner can give. What happens then is the pack's patient's to say:
 *  a model refuses a drug it has no numbers for, a scripted patient one the
 *  pack's formulary does not list. */
export const DRUG_IDS = ['propofol', 'phenylephrine', 'ephedrine'] as const;
export type DrugId = (typeof DRUG_IDS)[number];

const unit = z.number().finite().min(0).max(1);
/** An id from one of a pack's lists. */
const id = z.string().min(1).max(64);

/** The units a spoken dose or volume can be given in. */
export const GIVE_UNITS = ['mcg', 'mg', 'g', 'mL', 'L', 'units'] as const;
export type GiveUnit = (typeof GIVE_UNITS)[number];
export const ROUTES = ['iv', 'im', 'sc', 'inhaled', 'other'] as const;
export type Route = (typeof ROUTES)[number];

/**
 * A spoken action may say which utterance it came from. The brain then
 * counts it from the moment the learner began to speak (see `utterance`),
 * not from the moment a recogniser finished working out what was said.
 */
const spoken = { utteranceId: id.optional(), text: z.string().max(500).optional() };

export const learnerActionSchema = z.discriminatedUnion('type', [
  /** Face mask on the patient. `seal` 0 (off the face) to 1 (no leak). */
  z.object({ type: z.literal('mask'), seal: unit }),
  /** Fresh-gas oxygen setting on the circuit feeding the mask. */
  z.object({
    type: z.literal('o2'),
    fio2: z.number().finite().min(0.21).max(1),
    flowLpm: z.number().finite().min(0).max(15),
  }),
  /** An IV bolus. */
  z.object({ type: z.literal('drug'), agent: z.enum(DRUG_IDS), doseMg: z.number().finite().positive().max(2000) }),
  /** One squeeze of the reservoir bag: the volume the hand delivered. */
  z.object({ type: z.literal('bag_squeeze'), vtMl: z.number().finite().min(0).max(1500) }),
  /**
   * The laryngoscope. `start` as the blade enters the mouth, `lift` whenever
   * the lift the hand applies changes (0 none, 1 full), `end` as it leaves.
   * What that lift lets the learner see is the brain's to say.
   */
  z.object({ type: z.literal('laryngoscopy'), state: z.enum(['start', 'lift', 'end']), lift: unit.optional() }),
  /**
   * The tracheal tube. `placed` reports where the hand aimed its tip and how
   * far it was advanced, measured at the teeth; `removed` that it came out.
   */
  z.object({
    type: z.literal('tube'),
    state: z.enum(['placed', 'removed']),
    aimed: z.enum(['glottis', 'esophagus']).optional(),
    depthCm: z.number().finite().min(0).max(40).optional(),
  }),
  /** A deliberate check of a piece of equipment. */
  z.object({ type: z.literal('check'), what: z.enum(['iv', 'suction', 'nibp_cycle']), ...spoken }),
  z.object({ type: z.literal('call_help'), ...spoken }),

  // ── Spoken ────────────────────────────────────────────────────────────────
  /** Giving a drug or a fluid: an item from the pack's formulary, an amount
   *  and its unit. The route is what the learner said, when they said one. */
  z.object({
    type: z.literal('give'),
    item: id,
    amount: z.number().finite().positive().max(100000),
    unit: z.enum(GIVE_UNITS),
    route: z.enum(ROUTES).optional(),
    ...spoken,
  }),
  /** Changing a control from the pack's list: to a value, or just a
   *  direction ("turn the sevoflurane down"). One of the two is needed. */
  z.object({
    type: z.literal('set'),
    target: id,
    value: z.number().finite().optional(),
    change: z.enum(['up', 'down', 'on', 'off']).optional(),
    ...spoken,
  }),
  /** Saying something that is itself what the case looks for: naming the
   *  problem, a cause considered, a plan, a reassessment. The topic is an id
   *  from the pack's list. */
  z.object({
    type: z.literal('state'),
    kind: z.enum(['recognise', 'differential', 'plan', 'reassess']),
    topic: id,
    ...spoken,
  }),
  /** Asking for something the monitor does not show (breath sounds, a blood
   *  gas): a question from the pack's list. The answer is the pack's. */
  z.object({ type: z.literal('ask'), what: id, ...spoken }),
  /**
   * Reporting one step of the case as done (monitors on, the airway placed):
   * a procedure from the pack's list. For a client that has a button for the
   * step and no hands to track. It says only that the learner did it — what
   * follows is the pack's rules', and nothing about how well it was done is
   * taken from the client.
   */
  z.object({ type: z.literal('perform'), what: id, ...spoken }),
  /**
   * Putting one of the case's devices on the patient, or taking it off (a
   * face mask, an oral airway, a tracheal tube): a device from the pack's
   * list and the state asked for. Never "the other state": two presses, two
   * screens or a message sent twice ask for the same thing, and the brain
   * changes the device once. `seen` is the device's revision as the sender
   * last knew it: the brain counts every change it makes to a device, and
   * turns away a request made from an older picture, so a late copy of
   * "put it in" cannot undo a removal made since. What follows from a
   * device being on is the pack's rules': nothing about ventilation,
   * position or credit is taken from the client.
   */
  z.object({
    type: z.literal('device'),
    device: id,
    to: z.enum(['on', 'off']),
    seen: z.number().int().min(0).max(1_000_000),
    ...spoken,
  }),
  /**
   * The learner began to speak (`open`), or the client has finished with
   * what was said (`close`). Actions carrying this id count from the moment
   * it opened; while it is open the brain will not conclude that something
   * was left undone. Not an action in itself: nothing is logged or marked.
   */
  z.object({ type: z.literal('utterance'), id, state: z.enum(['open', 'close']) }),
]);
export type LearnerAction = z.infer<typeof learnerActionSchema>;
export type LearnerActionType = LearnerAction['type'];

type TubeAction = Extract<LearnerAction, { type: 'tube' }>;
type LaryngoscopyAction = Extract<LearnerAction, { type: 'laryngoscopy' }>;

/** Where a placed tube was aimed. A report that does not say is taken as the
 *  esophagus: the trachea is never assumed. */
export function tubeAim(action: TubeAction): 'glottis' | 'esophagus' {
  return action.aimed ?? 'esophagus';
}

/** How far a placed tube was advanced, cm at the teeth (0 when not reported). */
export function tubeDepthCm(action: TubeAction): number {
  return action.depthCm ?? 0;
}

/** The lift on the laryngoscope, 0–1: only a `lift` report carries any. */
export function scopeLift(action: LaryngoscopyAction): number {
  return action.state === 'lift' ? (action.lift ?? 0) : 0;
}

/**
 * How an input reached the session: tracked hands, said aloud (heard by a
 * recogniser, or by an instructor who entered it for the learners), a touch
 * screen, or instrumented equipment. Kept in the input log beside the
 * action; it changes nothing about how the action is judged.
 */
export const INPUT_SOURCES = ['body', 'voice', 'touch', 'hardware'] as const;
export type InputSource = (typeof INPUT_SOURCES)[number];

/** Where an input came from: how it was made, and which device or seat sent
 *  it (a name the host gives, opaque to the brain). */
export const inputFromSchema = z.object({ via: z.enum(INPUT_SOURCES).optional(), by: id.optional() });
export type InputFrom = z.infer<typeof inputFromSchema>;

/** The marks an instructor can give an expected action. */
const MARKS = ['done', 'delayed', 'missed', 'incorrect'] as const;

/** The fields of an engine effect an instructor's control can set. */
type EffectPart = 'rhythm' | 'capnoShape' | 'fico2' | 'pvcFrequency' | 'ecg' | 'vent' | 'agent' | 'nmb';

/**
 * One field of an engine effect, as an instructor's control sends it.
 * Checked by the engine's own validator and by nothing written here, so the
 * names and ranges are the engine's, and move with it. Only its verdict is used: the schema is never built into one of
 * these, since a host may resolve the engine's copy of zod apart from this
 * one. A patch that sets nothing does not fit.
 */
function effectPart<K extends EffectPart>(key: K) {
  return z.unknown().transform((raw, ctx): NonNullable<VitalEffect[K]> => {
    const parsed = raw === undefined || raw === null ? undefined : vitalEffectSchema.safeParse({ [key]: raw });
    const value = parsed?.success ? (parsed.data as VitalEffect)[key] : undefined;
    if (value === undefined || (typeof value === 'object' && Object.keys(value).length === 0)) {
      ctx.addIssue({ code: 'custom', message: `not a ${key} the engine accepts` });
      return z.NEVER;
    }
    return value as NonNullable<VitalEffect[K]>;
  });
}

/** An event an instructor adds while the case runs: fired when they choose
 *  (no time of its own) and tied to no expected action. The brain gives it
 *  its id. */
export type AdhocEvent = Omit<ScenarioEvent, 'id' | 'autoAtSec' | 'actionIds'>;

/** An event as the engine's own validator accepts one, less the three
 *  fields an added event may not carry. */
const adhocEvent = z.unknown().transform((raw, ctx): AdhocEvent => {
  const parsed =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? eventSchema.safeParse({ ...raw, id: 'adhoc' })
      : undefined;
  if (!parsed?.success) {
    ctx.addIssue({ code: 'custom', message: 'not an event the engine accepts' });
    return z.NEVER;
  }
  const event: Partial<ScenarioEvent> = { ...(parsed.data as ScenarioEvent) };
  delete event.id;
  delete event.autoAtSec;
  delete event.actionIds;
  return event as AdhocEvent;
});

/** A result (a blood gas, a lab panel) an instructor types while the case
 *  runs, as the engine's own validator accepts one. The engine gives it its
 *  place among the released results; it has no id of its own. */
export type AdhocResult = Omit<ResultPanel, 'id'>;

const adhocResult = z.unknown().transform((raw, ctx): AdhocResult => {
  const parsed =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? resultPanelSchema.safeParse({ ...raw, id: 'adhoc' })
      : undefined;
  if (!parsed?.success) {
    ctx.addIssue({ code: 'custom', message: 'not a result the engine accepts' });
    return z.NEVER;
  }
  const panel: Partial<ResultPanel> = { ...(parsed.data as ResultPanel) };
  delete panel.id;
  return panel as AdhocResult;
});

/** Seconds a change takes to arrive. Absent is at once. */
const overSec = z.number().finite().min(0).optional();
const onOff = z.boolean();

/**
 * The controls of an instructor's run screen, one for each thing the faculty
 * controller can change on a running session (its store's write methods, by
 * the same names in snake case; a test holds the two lists together). Each
 * is carried out by the brain on its own engine with the same engine call,
 * so the couplings and the log lines are the engine's. Where the
 * controller's store has a default of its own (a vital arrives over three
 * seconds), a host sends it: here an absent time is at once.
 *
 * Not here, because each is the host's or the session's own: starting,
 * ending and resetting a session; `pause` and `resume`, firing an event,
 * changing phase, marking an action and clearing a mark, which are faculty
 * actions already; and skipping ahead, which would move the engine's clock
 * without the patient and the rules.
 */
export const instructorCommandSchema = z.discriminatedUnion('name', [
  // The patient's numbers and what the monitor draws from.
  z.object({ name: z.literal('set_vital'), key: z.enum(NUMERIC_VITAL_KEYS), value: z.number().finite(), overSec }),
  /**
   * Hold a number the patient computes at a value: the monitor reads it
   * until it is released, while the patient goes on underneath. For a
   * number the patient does not compute, `set_vital` is the control.
   */
  z.object({ name: z.literal('hold_vital'), key: z.enum(NUMERIC_VITAL_KEYS), value: z.number().finite(), overSec }),
  /** Let a held number go: the monitor returns to the patient's own. */
  z.object({ name: z.literal('release_vital'), key: z.enum(NUMERIC_VITAL_KEYS), overSec }),
  z.object({ name: z.literal('set_rhythm'), rhythm: effectPart('rhythm') }),
  z.object({ name: z.literal('set_capno_shape'), shape: effectPart('capnoShape') }),
  z.object({ name: z.literal('set_pvc_frequency'), frequency: effectPart('pvcFrequency') }),
  z.object({ name: z.literal('set_ecg'), patch: effectPart('ecg'), overSec }),
  z.object({ name: z.literal('set_pulseless'), on: onOff }),
  z.object({ name: z.literal('set_fico2'), value: effectPart('fico2'), overSec }),
  /** Take the patient back to where the scenario started, the numbers over
   *  `overSec`. Only for a patient that writes nothing to the monitor itself:
   *  one that does has no start values to go back to, and is refused. */
  z.object({ name: z.literal('return_to_start'), overSec }),
  // The anesthesia machine and the block.
  z.object({ name: z.literal('set_vent'), patch: effectPart('vent'), overSec }),
  /** Hold inspired oxygen where it reads (a supply fault), or let it follow
   *  the fresh gas flows again. */
  z.object({ name: z.literal('set_fio2_held'), held: onOff }),
  z.object({ name: z.literal('set_vent_shown'), on: onOff }),
  z.object({ name: z.literal('set_agent'), agent: effectPart('agent') }),
  z.object({ name: z.literal('set_nmb'), patch: effectPart('nmb'), overSec }),
  z.object({ name: z.literal('set_tof_attached'), on: onOff }),
  z.object({ name: z.literal('measure_tof') }),
  // What is attached to the patient.
  z.object({ name: z.literal('cycle_nibp') }),
  z.object({ name: z.literal('set_art_line'), on: onOff }),
  z.object({ name: z.literal('set_v5_lead'), on: onOff }),
  // The monitor's alarms.
  z.object({ name: z.literal('set_alarm_profile'), profile: z.enum(['adult', 'pediatric', 'neonatal']) }),
  z.object({
    name: z.literal('step_alarm_limit'),
    vital: z.enum(ALARM_PARAMS),
    side: z.enum(['low', 'high']),
    direction: z.union([z.literal(-1), z.literal(1)]),
  }),
  z.object({ name: z.literal('set_alarm_off'), vital: z.enum(ALARM_PARAMS), off: onOff }),
  z.object({ name: z.literal('set_alarms_silenced'), on: onOff }),
  z.object({ name: z.literal('acknowledge_alarms') }),
  z.object({ name: z.literal('set_learner_alarm_setup'), on: onOff }),
  // The run of the case.
  z.object({ name: z.literal('add_event'), event: adhocEvent }),
  /** Which event the instructor's screen points at next; null clears it. */
  z.object({ name: z.literal('pin_next_event'), eventId: id.nullable() }),
  z.object({ name: z.literal('add_note'), text: z.string().trim().min(1).max(2000) }),
  z.object({ name: z.literal('set_auto_events'), on: onOff }),
  z.object({ name: z.literal('set_pre_brief'), on: onOff }),
  // Results (blood gases, labs) on the displays.
  /** Send one of the scenario's prepared results. Sent twice, it is a
   *  repeat draw. */
  z.object({ name: z.literal('release_result'), resultId: id }),
  /** Send a result typed while the case runs. */
  z.object({ name: z.literal('add_result'), panel: adhocResult }),
  /** Take a result off the displays; `releaseId` is the one the snapshot
   *  gives each released result. */
  z.object({ name: z.literal('retract_result'), releaseId: id }),
]);
export type InstructorCommand = z.infer<typeof instructorCommandSchema>;

/**
 * What an instructor sitting in on a session can do: overrule the rules.
 * Fire one of the scenario's authored events, move the case to a phase, mark
 * an expected action or take a mark back, tell the patient something has
 * happened, or hold the clock. Each is carried out by the brain and kept in
 * the input log, so a session an instructor steered replays exactly.
 *
 * Not a learner action, and never accepted where one is: the host hands these
 * to the session separately, and it is the host's to know that whoever sent
 * one may. The ids are the scenario's own; an unknown one is refused.
 */
/**
 * How much the rules do by themselves.
 *
 * - `automatic`: they mark, fire, move the phase and end the case. An
 *   instructor can still overrule any of it.
 * - `suggest`: each of those is offered to the instructor instead, who
 *   accepts it or passes it over.
 * - `manual`: none of it happens and none is offered. What the learners do
 *   is still taken, logged and given to the patient.
 */
export const RULES_LEVELS = ['manual', 'suggest', 'automatic'] as const;
export type RulesLevel = (typeof RULES_LEVELS)[number];

export const facultyActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('fire_event'), eventId: id }),
  z.object({ type: z.literal('set_phase'), phaseId: id }),
  /** The instructor's mark stands: the rules do not mark the action again. */
  z.object({ type: z.literal('mark_action'), actionId: id, status: z.enum(MARKS) }),
  /** Take back the mark on an expected action. If it was the instructor's own,
   *  the rules carry on with the action: they kept judging while it stood. If it
   *  was the rules', or the rules had judged the action before the instructor
   *  marked it, the action is the instructor's from then on. Given while the
   *  clock is not running, it is carried out at once. */
  z.object({ type: z.literal('clear_mark'), actionId: id }),
  /**
   * Tell the patient something has happened, by one of the names its kind
   * takes (the same names a rule's `signal` uses): the reaction worsens,
   * the patient arrests, circulation returns. What it does is the
   * patient's. A name the pack's patient does not take is refused, and so
   * is any signal to a patient that takes none.
   */
  z.object({ type: z.literal('signal'), name: id, value: z.number().finite().optional() }),
  /**
   * One control of the instructor's run screen (`instructorCommandSchema`):
   * a number with its ramp, the rhythm, the machine, the alarms, an event
   * added on the spot, a note. A change to a number the pack's patient
   * computes is refused, since it would be gone on the next step. Given
   * while the clock is not running, it is carried out at once.
   */
  z.object({ type: z.literal('command'), command: instructorCommandSchema }),
  /**
   * How much the rules do by themselves (`RULES_LEVELS`). The patient, the
   * log and what a learner is told are not the rules' to withhold: only
   * what decides the case (a mark, an event, a phase, a signal to the
   * patient, the end) is suggested or left to the instructor.
   */
  z.object({ type: z.literal('set_rules'), level: z.enum(RULES_LEVELS) }),
  /** Do what the rules suggested, as the rules would have. */
  z.object({ type: z.literal('accept_suggestion'), id }),
  /** Pass a suggestion over: it is gone, and nothing is done. */
  z.object({ type: z.literal('dismiss_suggestion'), id }),
  z.object({ type: z.literal('pause') }),
  z.object({ type: z.literal('resume') }),
]);
export type FacultyAction = z.infer<typeof facultyActionSchema>;

/** Something the rules would have done, left for an instructor to decide. */
export type Suggested =
  | { kind: 'mark'; actionId: string; status: (typeof MARKS)[number]; countedAtSec?: number }
  | { kind: 'event'; eventId: string }
  | { kind: 'phase'; phaseId: string }
  | { kind: 'signal'; name: string; value?: number }
  /** `at`: the ending's place in the case's list, which tells two endings
   *  under one word apart. Absent in a session that ran before endings
   *  were told apart so. */
  | { kind: 'end'; outcome: string; at?: number };

export interface Suggestion {
  /** Names it to `accept_suggestion` and `dismiss_suggestion`. */
  id: string;
  /** When the rules would have done it. */
  atSec: number;
  /** The scenario's own words for what it is about: the action's, the
   *  event's or the phase's label; a signal's name; an outcome. */
  label: string;
  what: Suggested;
}

/** How much the session coaches. A session option, never scenario content. */
export const SESSION_MODES = ['guided', 'practice', 'exam'] as const;
export type SessionMode = (typeof SESSION_MODES)[number];

/** A coaching prompt. Tier 1 is a nudge, 3 a rescue. Never part of the
 *  snapshot — the snapshot is what a monitor shows. */
export interface Cue {
  tier: 1 | 2 | 3;
  say?: string;
  highlight?: string;
  actionId?: string;
}

export type BrainOut =
  | { type: 'snapshot'; snapshot: SimSnapshot }
  | ({ type: 'cue'; atSec: number } & Cue)
  /** `atSec` is when the brain marked it; a `status` of `pending` is a mark
   *  taken back. `countedAtSec` is the moment it was judged from, given
   *  where that can be earlier: the start of the utterance when the action
   *  was spoken, or, for a mark given later than the rules reached it (a
   *  suggestion accepted, a verdict kept under an instructor's mark and
   *  handed over as the mark is taken back), the moment they reached it.
   *  Absent for an instructor's own mark or its taking back, and for a
   *  verdict the rules give as they reach it that was not for something
   *  said. */
  | { type: 'action_marked'; actionId: string; status: ActionStatus; atSec: number; countedAtSec?: number }
  /** Something the learner is told in answer to what they did or asked: a
   *  finding, a result. Part of the case, unlike a cue, and in the session log.
   *  `speaker` is who says it, when the pack gives the line to one of its
   *  cast: an id from the pack's list. */
  | { type: 'told'; atSec: number; say: string; speaker?: string }
  /** An action the brain could not carry out (an item the pack does not
   *  list, a unit that does not fit it). Nothing happened and nothing was
   *  logged; a client can say so to the learner. */
  | { type: 'refused'; atSec: number; action: LearnerAction; reason: string }
  /** Something an instructor asked for that the brain could not do (an event
   *  the scenario does not have, a pause while nothing is running). */
  | { type: 'override_refused'; atSec: number; override: FacultyAction; reason: string }
  /** Something the rules would have done, offered to the instructor instead
   *  (`suggest`). For an instructor's screen only: never a learner's. */
  | { type: 'suggested'; suggestion: Suggestion }
  | { type: 'ended'; outcome: string; archive: ArchivedSession; inputLog: InputLogEntry[]; trace: TraceSample[] };

/**
 * One accepted input and the simulation step it took effect on: something
 * the learner did (with where it came from, when the host said), or
 * something an instructor overruled. Replaying the log into a fresh session,
 * in order, reproduces the session exactly.
 */
export type InputLogEntry =
  | ({ step: number; action: LearnerAction } & InputFrom)
  /** `beforeStart` marks an instructor's control carried out before the
   *  session was started: a replay puts it back before it starts the
   *  session, so the record reads in the same order. */
  | { step: number; override: FacultyAction; by?: string; beforeStart?: true };

/** Once-a-second record of model values the monitor does not show, kept
 *  beside the archive (never in the snapshot) for review and for tests. */
export interface TraceSample {
  t: number;
  [fact: string]: number;
}
