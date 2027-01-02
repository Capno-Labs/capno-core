import {
  adhocEventId,
  clampVital,
  NO_STANDING,
  roundVital,
  scoreSession,
  SimulationEngine,
  VITAL_META,
  type ArchivedSession,
  type DrivePatch,
  type EventStanding,
  type NumericVitals,
  type SimSnapshot,
} from '../../engine';
import { Director, firedEvents, type DirectorHost, type EndingsRule, type Facts, type ObservedAction, type OpenWindow } from '../director';
import {
  facultyActionSchema,
  inputFromSchema,
  learnerActionSchema,
  scopeLift,
  tubeAim,
  tubeDepthCm,
  type BrainOut,
  type FacultyAction,
  type InputFrom,
  type InputLogEntry,
  type InstructorCommand,
  type LearnerAction,
  type RulesLevel,
  type SessionMode,
  type Suggested,
  type Suggestion,
  type TraceSample,
} from '../protocol';
import { ownedVitalsSetBy, type Pack } from './pack';
import { deviceFact, listed, type DeviceState, type Patient, type PatientAction } from './patient';

/** The simulation advances in steps of exactly this long, whatever frame
 *  time the host reports — that is what makes a session reproducible. */
export const STEP_SEC = 0.1;
const STEPS_PER_SEC = Math.round(1 / STEP_SEC);
/** A host that stalls is not caught up beyond this many steps in one call:
 *  simulated time simply runs behind, and nothing is skipped. */
const MAX_STEPS_PER_CALL = 5;
/** A snapshot is handed to the host twice a second, as the controller broadcasts it. */
const SNAPSHOT_EVERY_STEPS = STEPS_PER_SEC / 2;
/** Squeezes this far apart are separate runs of mask ventilation in the log. */
const BAGGING_GAP_SEC = 10;
/**
 * How long the brain waits on speech that has begun before treating it as
 * over, if the client never says so. A bound on a recogniser's delay, so a
 * lost `close` cannot hold a window open for the rest of the case; not a
 * teaching decision.
 */
export const UTTERANCE_HOLD_SEC = 10;
/** The shortest interval the session will cycle the cuff at when a learner
 *  sets one: a floor so a mis-heard number cannot fill the log, not a
 *  statement about cuffs. */
const MIN_CUFF_INTERVAL_SEC = 30;
/** How a statement reads in the session log, by what kind it is. */
const STATED: Record<Extract<LearnerAction, { type: 'state' }>['kind'], string> = {
  recognise: 'Recognised',
  differential: 'Considered',
  plan: 'Plan',
  reassess: 'Reassessed',
};

/** What an instructor overrules through the queue, in order with what the
 *  learner does. Holding the clock is not queued: see `override`. */
type QueuedOverride = Exclude<FacultyAction, { type: 'pause' | 'resume' }>;
/** A number on its way somewhere: from where, since when, over how long. */
interface Move {
  from: number;
  atSec: number;
  overSec: number;
}
/** What a station with no rules behind it can enter. */
const TRAY_ACTIONS: readonly LearnerAction['type'][] = ['give', 'set', 'call_help'];
/** What an instructor does that needs no step to be taken: carried out at
 *  once while the clock is not running. */
const AT_ONCE = ['command', 'set_rules', 'accept_suggestion', 'dismiss_suggestion', 'clear_mark'] as const;
type CommandOverride = Extract<FacultyAction, { type: (typeof AT_ONCE)[number] }>;
const atOnce = (override: QueuedOverride): override is CommandOverride => (AT_ONCE as readonly string[]).includes(override.type);

/** What tells two suggestions of the same thing apart from two of different things. */
const keyOf = (what: Suggested): string =>
  what.kind === 'mark'
    ? `mark:${what.actionId}:${what.status}`
    : what.kind === 'event'
      ? `event:${what.eventId}`
      : what.kind === 'phase'
        ? `phase:${what.phaseId}`
        : what.kind === 'signal'
          ? `signal:${what.name}:${what.value ?? ''}`
          : what.at === undefined
            ? `end:${what.outcome}`
            : `end#${what.at}`;

/** The keys of one part of what the patient last wrote that held a number. */
function written(part: object | undefined): string[] {
  return Object.entries(part ?? {})
    .filter(([, value]) => typeof value === 'number' && Number.isFinite(value))
    .map(([key]) => key);
}

/** Whether what a patient wrote on a step holds anything at all: a number,
 *  a machine reading, a rhythm, a shape. */
function holdsAnything(projection: object): boolean {
  return Object.values(projection).some(
    (part) => part !== undefined && (typeof part !== 'object' || part === null || Object.values(part).some((value) => value !== undefined)),
  );
}

/** An input waiting for the next step. */
type Queued = ({ action: LearnerAction } & InputFrom) | { override: QueuedOverride; by?: string };

/** Where an input came from, as far as the host said and it parses. A key
 *  the host left out is left out, so a log without them reads as before. */
function sender(from: unknown): InputFrom {
  const parsed = inputFromSchema.safeParse(from ?? {});
  if (!parsed.success) return {};
  const { via, by } = parsed.data;
  return { ...(via === undefined ? {} : { via }), ...(by === undefined ? {} : { by }) };
}

/** A line the case gave one of its cast to say. */
export interface SpokenLine {
  /** Its place in what was said, from 1. */
  n: number;
  atSec: number;
  /** The case's own name for who says it. */
  speaker: string;
  say: string;
}

export interface BrainOptions {
  sessionId: string;
  mode: SessionMode;
  /** Seconds to wait on an utterance the client never closes (absent:
   *  `UTTERANCE_HOLD_SEC`). */
  utteranceHoldSec?: number;
  /**
   * `held`: the rules stop the moment an ending's "when" holds, as they did
   * before an ending had to be carried out. Only for putting back a session
   * that ran so: its inputs give its record under that rule alone. Absent
   * for every new session.
   */
  endings?: 'held';
}

/**
 * One self-running case: the engine as the record (log, actions,
 * alarms, cuff, history, snapshot), the pack's patient answering the
 * learner's actions (a model writing the numbers, or a scripted patient
 * leaving them to the scenario's authored events), and the director marking
 * what the learner did. The one authority for its
 * session — a client only shows what it says and reports what the hands did.
 *
 * No clock, no randomness and no timers in here: time moves only in `step`,
 * and the host supplies the wall-clock end time for the archive.
 */
export class BrainSession {
  readonly engine: SimulationEngine;
  private readonly patient: Patient;
  private readonly director: Director;
  private readonly out: BrainOut[] = [];
  private readonly queue: Queued[] = [];
  private readonly inputLog: InputLogEntry[] = [];
  private readonly spokenLines: SpokenLine[] = [];
  /** The line of the engine's log each of the learners' inputs wrote. */
  private readonly lines: { input: number; line: number }[] = [];
  private readonly trace: TraceSample[] = [];
  private hostSec = 0;
  private steps = 0;
  private maskOn = false;
  /** The case's devices as they stand: whether each is on, and how many
   *  times this session has changed it. Only `interpret` writes here, so
   *  the record's line, the rules' fact and what a station is shown are
   *  one change, made once. */
  private readonly deviceStates = new Map<string, { on: boolean; rev: number }>();
  private lastSqueezeSec = Number.NEGATIVE_INFINITY;
  /** Speech that has begun and is not yet finished with: when each began. */
  private readonly speaking = new Map<string, number>();
  /** What a learner has begun and not finished, however long ago: `speaking`
   *  lets one go that the marks have waited for long enough. */
  private readonly begun = new Set<string>();
  /** The cuff interval the learner set, and when the session last cycled it. */
  private cuffEverySec: number | null = null;
  private lastCuffSec = 0;
  private outcome: string | null = null;
  private archived = false;
  /** What the patient wrote into the session on the last step: an
   *  instructor's change to any of it would be gone on the next. */
  private driven: DrivePatch = {};
  /** The patient has written something to the monitor itself, on this step
   *  or an earlier one: see `returnsToStart`. */
  private patientWrote = false;
  /**
   * Numbers the patient computes that an instructor is holding: the value
   * the monitor is taken to and kept at, from where it stood, starting
   * when, over how long. The patient goes on computing underneath.
   */
  private readonly holds = new Map<keyof NumericVitals, Move & { value: number }>();
  /** Holds let go: the monitor on its way back from where it stood to the
   *  patient's own number. */
  private readonly letGo = new Map<keyof NumericVitals, Move>();
  /** How much the rules do by themselves. */
  private rules: RulesLevel;
  /** What the rules would have done and an instructor has yet to decide. */
  private readonly pending: Suggestion[] = [];
  /** Suggestions passed over that the rules would make again every step
   *  (a phase, the end): made once. */
  private readonly passedOver = new Set<string>();
  private suggested = 0;
  /** When the rules stop for an ending (`EndingsRule`). */
  private readonly endings: EndingsRule;
  /** The director is the only thing that moves the phase, so it is tracked
   *  here instead of read back out of a full snapshot every step. */
  private phase: string;

  constructor(
    readonly pack: Pack,
    readonly options: BrainOptions,
  ) {
    // The director paces the case; nothing fires on the authored timeline
    // unless the pack asks for it.
    this.engine = new SimulationEngine(pack.scenario, options.sessionId, {
      autoEvents: pack.autoEvents ?? false,
      ruleFired: firedEvents(pack.director),
    });
    this.endings = options.endings ?? 'carried';
    if (!pack.byHand) this.engine.setVentShown(true);
    this.rules = pack.byHand ? 'manual' : 'automatic';
    this.patient = pack.kind.create({
      scenario: pack.scenario,
      spec: pack.physiology,
      formulary: pack.formulary ?? {},
      controls: pack.controls ?? {},
      vitals: () => this.engine.getVitals(),
    });
    this.phase = this.engine.snapshot().phaseId;
    for (const [id, device] of Object.entries(pack.devices ?? {})) {
      this.deviceStates.set(id, { on: device.start === 'on', rev: 0 });
    }
    // What decides the case goes through `decide`: done, offered to the
    // instructor, or left alone, by how much the rules do by themselves.
    // What only informs (a log line, a cue, an answer) is never withheld.
    const host: DirectorHost = {
      phaseId: () => this.phase,
      setPhase: (phaseId) => this.decide({ kind: 'phase', phaseId }),
      markAction: (actionId, status, countedAtSec) =>
        this.decide({ kind: 'mark', actionId, status, ...(countedAtSec === undefined ? {} : { countedAtSec }) }),
      fireEvent: (eventId) => this.decide({ kind: 'event', eventId }),
      fired: (eventId) => this.engine.hasFired(eventId),
      log: (label) => this.engine.applyNamedEffect(label, {}),
      cue: (cue) => this.out.push({ type: 'cue', atSec: this.engine.getElapsedSec(), ...cue }),
      tell: (say, speaker) => {
        // The lint has made sure a speaker a rule names is in the cast.
        const who = speaker === undefined ? undefined : listed(pack.cast ?? {}, speaker);
        this.engine.applyNamedEffect(who ? `${who.label}: ${say}` : `Told: ${say}`, {});
        this.out.push({ type: 'told', atSec: this.engine.getElapsedSec(), say, ...(who ? { speaker } : {}) });
        if (who) this.spokenLines.push({ n: this.spokenLines.length + 1, atSec: this.engine.getElapsedSec(), speaker: who.label, say });
      },
      signal: (name, value) => this.decide({ kind: 'signal', name, ...(value === undefined ? {} : { value }) }),
      end: (outcome, at) => this.decide(this.endings === 'held' ? { kind: 'end', outcome } : { kind: 'end', outcome, at }),
    };
    this.director = new Director(pack.director, options.mode, host, this.endings);
    this.show();
  }

  /** Write what the patient computes into the session, and the rhythm, the
   *  capnogram's shape and the ECG's shape it shows when it has changed
   *  them. */
  private show(): void {
    const projection = this.patient.project();
    if (!this.patientWrote && holdsAnything(projection)) this.patientWrote = true;
    const { rhythm, capnoShape, ecg, ecgOverSec, ...patch } = projection;
    this.driven = patch;
    this.engine.drive(this.held(patch));
    if (rhythm !== undefined && rhythm !== this.engine.getVitals().rhythm) this.engine.setRhythm(rhythm, false);
    if (capnoShape !== undefined && capnoShape !== (this.engine.getVitals().capnoShape ?? 'normal')) this.engine.setCapnoShape(capnoShape);
    // The engine changes, and logs, only the fields that differ from what
    // the monitor has or is already moving to.
    if (ecg !== undefined) this.engine.setEcg(ecg, ecgOverSec ?? 0);
  }

  /** Something the rules have decided: done, offered, or left alone. */
  private decide(what: Suggested): boolean {
    const key = keyOf(what);
    if (this.rules === 'automatic') {
      // An ending the instructor passed over is theirs to have refused: it
      // does not end the case later, once the rules decide by themselves.
      if (what.kind === 'end' && this.endings === 'carried' && this.passedOver.has(key)) return false;
      this.carry(what);
      return true;
    }
    if (this.rules === 'manual') return false;
    // One of a kind at a time; and a phase or an end that was passed over
    // is not offered again (the rules ask for those on every step).
    if (this.pending.some((s) => keyOf(s.what) === key) || this.passedOver.has(key)) return false;
    if (what.kind === 'phase' && what.phaseId === this.phase) return false;
    const { scenario } = this.pack;
    const label =
      what.kind === 'mark'
        ? (scenario.expectedActions.find((a) => a.id === what.actionId)?.label ?? what.actionId)
        : what.kind === 'event'
          ? (this.engine.getEvents().find((e) => e.id === what.eventId)?.label ?? what.eventId)
          : what.kind === 'phase'
            ? (scenario.phases.find((p) => p.id === what.phaseId)?.label ?? what.phaseId)
            : what.kind === 'signal'
              ? what.name
              : this.endingName(what);
    const suggestion: Suggestion = { id: `s${++this.suggested}`, atSec: this.engine.getElapsedSec(), label, what };
    this.pending.push(suggestion);
    this.out.push({ type: 'suggested', suggestion });
    return false;
  }

  /** An ending's word; and, where the case has others under the same word,
   *  which of them it is, so that two offers do not read alike. */
  private endingName(what: Extract<Suggested, { kind: 'end' }>): string {
    const { end } = this.pack.director;
    if (what.at === undefined || end.filter((e) => e.outcome === what.outcome).length < 2) return what.outcome;
    const nth = end.slice(0, what.at + 1).filter((e) => e.outcome === what.outcome).length;
    return `${what.outcome}, ending ${nth}`;
  }

  /** Do what the rules decided, as it has always been done. `judgedAtSec`:
   *  for a mark accepted later, the moment the rules judged it. */
  private carry(what: Suggested, judgedAtSec?: number): void {
    switch (what.kind) {
      case 'phase':
        this.engine.setPhase(what.phaseId);
        this.phase = this.engine.snapshot().phaseId;
        return;
      case 'mark': {
        this.engine.markAction(what.actionId, what.status);
        const countedAtSec = what.countedAtSec ?? judgedAtSec;
        this.out.push({
          type: 'action_marked',
          actionId: what.actionId,
          status: what.status,
          atSec: this.engine.getElapsedSec(),
          ...(countedAtSec === undefined ? {} : { countedAtSec }),
        });
        return;
      }
      case 'event':
        return void this.engine.triggerEvent(what.eventId);
      case 'signal':
        return void this.patient.signal?.(what.name, what.value, this.engine.getElapsedSec());
      case 'end':
        this.outcome = what.outcome;
        if (this.endings === 'held') return;
        // The case is over. What the learners had done before this and no
        // step has looked at yet is judged, as it is when a session is
        // ended by hand; then the rules do nothing more, and no other
        // ending is left on offer.
        this.director.judgeLast(this.facts(), this.engine.getElapsedSec(), true);
        this.director.stop();
        for (let i = this.pending.length - 1; i >= 0; i--) {
          if (this.pending[i]!.what.kind === 'end') this.pending.splice(i, 1);
        }
        return;
    }
  }

  /** How much the rules do by themselves now. */
  get rulesLevel(): RulesLevel {
    return this.rules;
  }

  /**
   * How the scenario's events stand for the instructor as the run is now
   * (`EventStanding`): which the patient will not take, and which a rule
   * of the case may still fire or offer at the level the rules are at. For
   * an instructor's screen, never a learner's, and no part of the record:
   * it is read off the session and changes nothing in it.
   */
  eventStanding(): EventStanding {
    if (this.pack.byHand) return NO_STANDING;
    const { kind } = this.pack;
    // The engine's list, which has the events an instructor added.
    const refused = this.engine.getEvents().flatMap((e) => (ownedVitalsSetBy(e, kind).length > 0 ? [e.id] : []));
    const does = this.rules === 'automatic' ? 'fires' : this.rules === 'suggest' ? 'offers' : 'nothing';
    const byCase = does === 'nothing' ? [] : this.director.mayFire().filter((id) => !refused.includes(id));
    // An offer made while the rules suggested stands until it is answered,
    // whatever the level is by then.
    const offered = this.pending.flatMap((s) => (s.what.kind === 'event' ? [s.what.eventId] : []));
    return { refused, does, byCase, offered, computed: [...kind.ownedVitals], copies: this.pack.copies ?? {} };
  }

  /** What the rules would have done and an instructor has yet to decide,
   *  oldest first: for an instructor's screen. Never a learner's. */
  suggestions(): Suggestion[] {
    return this.pending.map((s) => ({ ...s, what: { ...s.what } }));
  }

  /**
   * What the patient computes with the instructor's holds laid over it. A
   * held number moves from where the monitor stood to the held value and
   * stays; one let go moves from where it stood back to the patient's own,
   * wherever that has got to by then.
   */
  private held(patch: DrivePatch): DrivePatch {
    if (this.holds.size === 0 && this.letGo.size === 0) return patch;
    const now = this.engine.getElapsedSec();
    const share = (move: Move) => (move.overSec <= 0 ? 1 : Math.min(1, Math.max(0, (now - move.atSec) / move.overSec)));
    const vitals = { ...patch.vitals };
    for (const [key, hold] of this.holds) vitals[key] = hold.from + (hold.value - hold.from) * share(hold);
    for (const [key, move] of this.letGo) {
      const own = patch.vitals?.[key];
      const k = share(move);
      // Back with the patient, or the patient no longer computes it: done.
      if (k >= 1 || own === undefined) this.letGo.delete(key);
      else vitals[key] = move.from + (own - move.from) * k;
    }
    return { ...patch, vitals };
  }

  /**
   * The numbers an instructor is holding, each with the patient's own
   * number underneath: for an instructor's screen. Never a learner's.
   */
  heldVitals(): { key: keyof NumericVitals; value: number; own: number | undefined }[] {
    return [...this.holds].map(([key, hold]) => ({ key, value: hold.value, own: this.driven.vitals?.[key] }));
  }

  start(): void {
    this.engine.start();
  }

  pause(): void {
    this.engine.pause();
  }

  /** Steps taken so far; an action posted now takes effect on the next one. */
  get stepCount(): number {
    return this.steps;
  }

  /**
   * Every input accepted so far, in order: what `replay` puts back into a
   * fresh session to bring it to the same step (a host that keeps a
   * session across a reload). A copy.
   */
  inputs(): InputLogEntry[] {
    return [...this.inputLog];
  }

  /**
   * Every input still waiting for the next step, in order: a phase chosen
   * before the start, or what came in while the clock was held. None of it
   * is among `inputs` yet, so a host that keeps a session keeps these too.
   */
  waiting(): InputLogEntry[] {
    return this.queue.map((queued) => ({ step: this.steps, ...queued }));
  }

  /** How many inputs have been accepted so far. */
  get inputCount(): number {
    return this.inputLog.length;
  }

  /**
   * The lines of the session log that are what the learners did, by their
   * place in it, each with where its input came from. It is read off the
   * inputs, so a session put back from them gives it again; the log itself
   * is the same whoever sent them.
   */
  learnerLines(): ({ line: number } & InputFrom)[] {
    return this.lines.map(({ input, line }) => ({ line, ...sender(this.inputLog[input]) }));
  }

  /** The director has ended the case (the host should now call `end`). */
  get endOutcome(): string | null {
    return this.outcome;
  }

  /**
   * Hand the brain what the learner did. Untrusted: each action is parsed,
   * and one that does not fit is dropped. Returns how many were accepted.
   * `from` says how the actions were made and which device sent them; it is
   * kept in the input log and decides nothing.
   */
  post(actions: readonly unknown[], from?: InputFrom): number {
    const origin = sender(from);
    let accepted = 0;
    for (const raw of actions) {
      const parsed = learnerActionSchema.safeParse(raw);
      if (!parsed.success) continue;
      this.queue.push({ action: parsed.data, ...origin });
      accepted++;
    }
    return accepted;
  }

  /**
   * Hand the brain what an instructor overrules. Parsed like a learner's
   * action, and one that does not fit is dropped; returns how many were
   * accepted. Whether the sender may overrule is the host's to know: the
   * brain cannot tell, which is why this is not `post`.
   *
   * An event, a phase or a mark waits for the next step, in order with what
   * the learner did. Holding the clock cannot wait for a step that a held
   * clock never takes, so `pause` and `resume` are carried out here. So is a
   * `command` given while the clock is not running: an instructor sets the
   * monitor up before the start, and changes it while paused, and sees it
   * happen. A mark taken back is carried out the same way then; while the
   * clock runs it waits its turn with the marks.
   */
  override(inputs: readonly unknown[], by?: string): number {
    const origin = sender({ by });
    let accepted = 0;
    for (const raw of inputs) {
      const parsed = facultyActionSchema.safeParse(raw);
      if (!parsed.success) continue;
      accepted++;
      const override = parsed.data;
      if (override.type === 'pause' || override.type === 'resume') this.hold(override, origin);
      else if (this.noStepNeeded(override) && this.engine.getStatus() !== 'running') this.atOnce(override, origin);
      else this.queue.push({ override, ...origin });
    }
    return accepted;
  }

  /** Carried out at once while the clock is not running. With no rules the
   *  phase is one of these: nothing reads it but the screen. */
  private noStepNeeded(override: QueuedOverride): override is CommandOverride {
    return atOnce(override) || (this.pack.byHand === true && override.type === 'set_phase');
  }

  /** Put one entry of a recorded input log back in. Entries go in the order
   *  they were logged, each before the step it names is taken. */
  replay(entry: InputLogEntry): void {
    if ('override' in entry) this.override([entry.override], entry.by);
    else this.post([entry.action], entry);
  }

  /** Put one entry back that was still `waiting`: it waits for the next
   *  step again, whatever the clock is doing. */
  wait(entry: InputLogEntry): void {
    if ('override' in entry) {
      const parsed = facultyActionSchema.safeParse(entry.override);
      if (!parsed.success || parsed.data.type === 'pause' || parsed.data.type === 'resume') return;
      this.queue.push({ override: parsed.data, ...sender({ by: entry.by }) });
    } else this.post([entry.action], entry);
  }

  /** Advance by the host's frame time. Runs zero or more whole steps. */
  step(hostDtSec: number): void {
    if (this.engine.getStatus() !== 'running' || !(hostDtSec > 0)) return;
    this.hostSec += hostDtSec;
    const due = Math.floor(this.hostSec * STEPS_PER_SEC + 1e-9);
    const until = Math.min(due, this.steps + MAX_STEPS_PER_CALL);
    // A stalled host does not bank the time it lost.
    if (due > until) this.hostSec = until * STEP_SEC;
    while (this.steps < until && this.outcome === null) this.stepOnce();
  }

  /**
   * Take exactly one step, and say whether it was taken: it is not while
   * the clock is not running (before the start, while held, once ended) or
   * after the rules have ended the case.
   *
   * For a caller that counts steps itself: putting a recorded session back
   * a step at a time, or a host that turns the time it owes into steps.
   * `step` works out how many steps are due from the time it has been
   * given, and time given a tenth of a second at a go does not add up
   * exactly: over a long run a call comes up a hair short and takes no
   * step (the first is the 13,147th). A caller that read that as a held
   * clock would stop there. This asks the clock itself.
   */
  stepOne(): boolean {
    if (this.engine.getStatus() !== 'running' || this.outcome !== null) return false;
    this.stepOnce();
    // The host's time follows the count, so `step` goes on from here.
    this.hostSec = this.steps * STEP_SEC;
    return true;
  }

  /** Everything produced since the last call, oldest first. */
  drain(): BrainOut[] {
    return this.out.splice(0, this.out.length);
  }

  /**
   * The expected actions the rules are waiting for now, and since when.
   * What an instructor's screen shows beside the marks; a learner's never.
   */
  openWindows(): OpenWindow[] {
    return this.director.openWindows();
  }

  /**
   * Whether the patient can be taken back to the scenario's start values
   * (`return_to_start`). Only a patient that writes nothing to the monitor
   * itself can: its numbers are the scenario's baseline and what events and
   * the instructor made of them, so the baseline is somewhere to go back
   * to. False for a kind that declares numbers of its own, and for any
   * patient from the first step on which it writes anything (a number, a
   * machine reading, a rhythm, a shape): what it writes is its own state,
   * which the session cannot put back.
   */
  get returnsToStart(): boolean {
    return this.pack.kind.ownedVitals.length === 0 && !this.patientWrote;
  }

  /**
   * Whether the rules have handed over a verdict for an expected action (a
   * mark, or under `suggest` or `manual` what would have been one). A mark
   * taken back on such an action leaves it to the instructor for the rest
   * of the session: the rules do not judge it twice.
   */
  judged(actionId: string): boolean {
    return this.director.judged(actionId);
  }

  /**
   * What the case gave its cast to say so far, in order, each with the name
   * the case has for who says it. For an instructor's screen, who may be
   * the one to say it. A replay gives the same list.
   */
  spoken(): readonly SpokenLine[] {
    return this.spokenLines;
  }

  facts(): Facts {
    const devices: Record<string, number> = {};
    for (const [id, state] of this.deviceStates) devices[deviceFact(id)] = state.on ? 1 : 0;
    return { ...this.patient.facts(), ...devices, elapsedSec: this.engine.getElapsedSec() };
  }

  /** The case's devices as the session has them, in the pack's order: what
   *  a station draws, and the revision it sends its next request with. No
   *  rule, mark or vital is in it. */
  devices(): DeviceState[] {
    return [...this.deviceStates].map(([id, state]) => ({ id, on: state.on, rev: state.rev }));
  }

  /** What the learner can perceive right now beyond the monitor, for a
   *  client to show. Only what the senses would give — never the truth of
   *  where a tube lies. */
  percept(): { glotticExposure: number } {
    return { glotticExposure: this.patient.glotticExposure() };
  }

  snapshot(): SimSnapshot {
    return this.engine.snapshot();
  }

  /**
   * End the session and build its record in the app's archive shape, so
   * the existing debrief and analytics read it unchanged. `endedAtIso` comes
   * from the host: the brain has no clock of its own.
   */
  end(endedAtIso: string): ArchivedSession {
    if (this.archived) throw new Error('session already ended');
    this.archived = true;
    // What no step has taken yet: the screens said it was done, so it is in
    // the record, in its order, and is marked as a step would have marked
    // it. The case is over, so the rules do nothing else about it.
    // An entry a learner was in the middle of as the rules ended the case
    // was begun in time, and is judged too.
    const begun = this.engine.getStatus() !== 'idle' && this.takeWaiting();
    this.director.judgeLast(this.facts(), this.engine.getElapsedSec(), begun);
    this.director.finalize();
    this.engine.end();
    const snapshot = this.engine.snapshot();
    const archive: ArchivedSession = {
      sessionId: snapshot.sessionId,
      scenario: this.engine.getEffectiveScenario(),
      snapshot: { ...snapshot, log: this.engine.getFullLog() },
      endedAtIso,
      // Scored by the engine's own function from the engine's records.
      score: scoreSession(this.engine.scenario, snapshot.actions),
      history: this.engine.getHistory(),
    };
    this.out.push({
      type: 'ended',
      outcome: this.outcome ?? 'ended',
      archive,
      inputLog: [...this.inputLog],
      trace: [...this.trace],
    });
    return archive;
  }

  /**
   * Take what was accepted since the last step, in its order. A step begins
   * with this. So does a pause: what was done before it is done, and
   * nothing given on the held clock goes ahead of it. True when something a
   * learner had begun was finished by it.
   */
  private takeWaiting(): boolean {
    let finished = false;
    const nowSec = this.engine.getElapsedSec();
    for (const queued of this.queue.splice(0, this.queue.length)) {
      this.inputLog.push({ step: this.steps, ...queued });
      if ('override' in queued) {
        this.overrule(queued.override, nowSec);
        continue;
      }
      const { action } = queued;
      if (action.type === 'utterance') {
        if (action.state === 'close') {
          this.speaking.delete(action.id);
          finished = this.begun.delete(action.id) || finished;
        } else if (!this.speaking.has(action.id)) {
          this.speaking.set(action.id, nowSec);
          this.begun.add(action.id);
        }
        continue;
      }
      const seen = this.interpret(action, nowSec, this.inputLog.length - 1);
      if (!seen) continue;
      // Something said counts from when the learner began to say it.
      const saidAt = 'utteranceId' in action && action.utteranceId !== undefined ? this.speaking.get(action.utteranceId) : undefined;
      if (saidAt !== undefined) seen.saidAtSec = saidAt;
      this.director.observe(seen);
    }
    return finished;
  }

  private stepOnce(): void {
    const nowSec = this.engine.getElapsedSec();
    this.takeWaiting();
    const holdSec = this.options.utteranceHoldSec ?? UTTERANCE_HOLD_SEC;
    let pendingSince: number | undefined;
    for (const [id, beganSec] of this.speaking) {
      if (nowSec - beganSec > holdSec) this.speaking.delete(id);
      else pendingSince = Math.min(pendingSince ?? beganSec, beganSec);
    }
    this.patient.step(STEP_SEC);
    this.show();
    this.engine.tick(STEP_SEC);
    this.steps++;
    if (this.cuffEverySec !== null && this.engine.getElapsedSec() - this.lastCuffSec >= this.cuffEverySec) {
      this.engine.cycleNibp();
      this.lastCuffSec = this.engine.getElapsedSec();
    }
    this.director.evaluate(this.facts(), this.engine.getElapsedSec(), pendingSince);
    if (this.steps % STEPS_PER_SEC === 0) {
      this.trace.push({ t: this.steps / STEPS_PER_SEC, ...this.patient.traceSample() });
    }
    if (this.steps % SNAPSHOT_EVERY_STEPS === 0) {
      this.out.push({ type: 'snapshot', snapshot: this.engine.snapshot() });
    }
  }

  /**
   * Hold the clock, or let it run again. Logged at the step the session
   * stands on; a replay puts it back before taking that step.
   */
  private hold(override: Extract<FacultyAction, { type: 'pause' | 'resume' }>, origin: InputFrom): void {
    const status = this.engine.getStatus();
    const pausing = override.type === 'pause';
    if (status !== (pausing ? 'running' : 'paused')) {
      this.out.push({
        type: 'override_refused',
        atSec: this.engine.getElapsedSec(),
        override,
        reason: pausing ? 'the session is not running' : 'the session is not paused',
      });
      return;
    }
    if (pausing) this.takeWaiting();
    this.inputLog.push({ step: this.steps, override, ...(origin.by === undefined ? {} : { by: origin.by }) });
    if (pausing) this.engine.pause();
    else this.engine.start();
    // No step is taken while the clock is held, so the monitor is told now.
    this.out.push({ type: 'snapshot', snapshot: this.engine.snapshot() });
  }

  /**
   * Carry out an instructor's control while the clock is not running. Logged
   * at the step the session stands on, like a held clock; one given before
   * the session was started says so, because a replay has to put it back
   * before it starts the session.
   */
  private atOnce(override: CommandOverride, origin: InputFrom): void {
    const status = this.engine.getStatus();
    const atSec = this.engine.getElapsedSec();
    if (status === 'ended') {
      this.out.push({ type: 'override_refused', atSec, override, reason: 'the session has ended' });
      return;
    }
    this.inputLog.push({
      step: this.steps,
      override,
      ...(origin.by === undefined ? {} : { by: origin.by }),
      ...(status === 'idle' ? { beforeStart: true as const } : {}),
    });
    this.overrule(override, atSec);
    // No step is taken while the clock is held, so the monitor is told now.
    this.out.push({ type: 'snapshot', snapshot: this.engine.snapshot() });
  }

  /**
   * Carry out what an instructor overruled. The session log says an
   * instructor did it, then says what, in the engine's own words. Something
   * the scenario does not have is refused, and so is an event that writes a
   * vital the patient computes: it would be gone on the next step.
   */
  private overrule(override: QueuedOverride, atSec: number): void {
    const refuse = (reason: string) => void this.out.push({ type: 'override_refused', atSec, override, reason });
    // With no rules everything is the instructor's: no line has to say so.
    const byInstructor = () => {
      if (!this.pack.byHand) this.engine.applyNamedEffect('Instructor override', {});
    };
    const { scenario, kind } = this.pack;
    switch (override.type) {
      case 'fire_event': {
        // The engine's list, which has the events an instructor added.
        const event = this.engine.getEvents().find((e) => e.id === override.eventId);
        if (!event) return refuse(`this case has no event "${override.eventId}"`);
        const owned = ownedVitalsSetBy(event, kind);
        if (owned.length > 0) {
          return refuse(`"${event.label}" sets ${owned.join(', ')}, which the ${kind.id} patient computes`);
        }
        byInstructor();
        this.engine.triggerEvent(event.id);
        return;
      }
      case 'set_phase': {
        const phase = scenario.phases.find((p) => p.id === override.phaseId);
        if (!phase) return refuse(`this case has no phase "${override.phaseId}"`);
        if (phase.id === this.phase) return refuse(`the case is already in "${phase.label}"`);
        byInstructor();
        this.engine.setPhase(phase.id);
        this.phase = this.engine.snapshot().phaseId;
        return;
      }
      case 'mark_action': {
        const expected = scenario.expectedActions.find((a) => a.id === override.actionId);
        if (!expected) return refuse(`this case has no expected action "${override.actionId}"`);
        byInstructor();
        this.director.overrule(expected.id, override.status);
        this.engine.markAction(expected.id, override.status);
        this.out.push({ type: 'action_marked', actionId: expected.id, status: override.status, atSec });
        // The instructor has marked it: what the rules suggested for it is moot.
        for (let i = this.pending.length - 1; i >= 0; i--) {
          const { what } = this.pending[i]!;
          if (what.kind === 'mark' && what.actionId === expected.id) this.pending.splice(i, 1);
        }
        return;
      }
      case 'clear_mark': {
        const expected = scenario.expectedActions.find((a) => a.id === override.actionId);
        if (!expected) return refuse(`this case has no expected action "${override.actionId}"`);
        const marked = this.engine.snapshot().actions.some((a) => a.actionId === expected.id && a.status !== 'pending');
        if (!marked) return refuse(`"${expected.label}" is not marked`);
        byInstructor();
        this.engine.clearActionMark(expected.id);
        this.out.push({ type: 'action_marked', actionId: expected.id, status: 'pending', atSec });
        // Last, so that a verdict the rules hand over now is written after
        // the line that says the mark was cleared. If the mark was the
        // rules' own, or they had judged the action before the instructor
        // marked it, they hand nothing over: it is the instructor's now.
        this.director.handBack(expected.id);
        return;
      }
      case 'set_rules': {
        if (override.level === this.rules) return refuse(`the rules are already ${this.rules}`);
        byInstructor();
        this.engine.applyNamedEffect(`Rules: ${override.level}`, {});
        this.rules = override.level;
        return;
      }
      case 'accept_suggestion': {
        const at = this.pending.findIndex((s) => s.id === override.id);
        if (at < 0) return refuse(`there is no suggestion "${override.id}" to accept`);
        const [suggestion] = this.pending.splice(at, 1);
        // The instructor's, but the rules' idea: the log says which.
        this.engine.applyNamedEffect('Accepted from the rules', {});
        this.carry(suggestion!.what, suggestion!.atSec);
        return;
      }
      case 'dismiss_suggestion': {
        const at = this.pending.findIndex((s) => s.id === override.id);
        if (at < 0) return refuse(`there is no suggestion "${override.id}" to pass over`);
        const [suggestion] = this.pending.splice(at, 1);
        // A phase or an end the rules would ask for again on every step is
        // not offered twice. Anything else comes again only if it happens
        // again (the next dose's response).
        const { kind } = suggestion!.what;
        if (kind === 'phase' || kind === 'end') this.passedOver.add(keyOf(suggestion!.what));
        return;
      }
      case 'signal': {
        const taken = kind.signalNames?.(this.pack.physiology);
        if (!taken || !this.patient.signal) return refuse(`a ${kind.id} patient takes no signals`);
        if (!taken.includes(override.name)) return refuse(`this case's ${kind.id} patient does not take "${override.name}"`);
        byInstructor();
        this.engine.applyNamedEffect(`Patient: ${override.name}`, {});
        this.patient.signal(override.name, override.value, atSec);
        return;
      }
      case 'command':
        return this.carryOut(override.command, refuse, byInstructor);
    }
  }

  /**
   * One control of an instructor's run screen, carried out as the faculty
   * controller would: the same engine call, so the same
   * couplings and the same log line, after a line saying an instructor did
   * it. Where the engine logs nothing (the pre-brief, the alarm silence, the
   * next-event pointer) nothing is added, and a note is the instructor's own
   * words already. Refused: a change to a number the patient computes, which
   * would be gone on the next step, and for the same reason a return to the
   * start values for a patient that writes anything to the monitor itself.
   */
  private carryOut(command: InstructorCommand, refuse: (reason: string) => void, byInstructor: () => void): void {
    const engine = this.engine;
    const { kind } = this.pack;
    const computesVital = (key: keyof NumericVitals) =>
      kind.ownedVitals.includes(key) || written(this.driven.vitals).includes(key);
    const computed = (keys: string[]) => refuse(`the ${kind.id} patient computes ${keys.join(', ')}`);
    const named = (key: keyof NumericVitals, value?: number) => {
      const meta = VITAL_META[key];
      return value === undefined ? meta.label : `${meta.label} ${roundVital(key, value)}${meta.unit ? ` ${meta.unit}` : ''}`;
    };
    switch (command.name) {
      case 'set_vital':
        if (computesVital(command.key)) return computed([command.key]);
        byInstructor();
        return engine.setVital(command.key, command.value, command.overSec ?? 0);
      case 'hold_vital': {
        const { key } = command;
        // A number the patient does not compute stays where it is set:
        // there is nothing to hold it against.
        if (!computesVital(key)) return refuse(`the ${kind.id} patient does not compute ${key}: set it`);
        const value = clampVital(key, command.value);
        byInstructor();
        this.letGo.delete(key);
        this.holds.set(key, { value, from: engine.getVitals()[key], atSec: engine.getElapsedSec(), overSec: command.overSec ?? 0 });
        engine.applyNamedEffect(`Held: ${named(key, value)}`, {});
        return this.show();
      }
      case 'release_vital': {
        const { key } = command;
        if (!this.holds.has(key)) return refuse(`${key} is not being held`);
        byInstructor();
        this.holds.delete(key);
        this.letGo.set(key, { from: engine.getVitals()[key], atSec: engine.getElapsedSec(), overSec: command.overSec ?? 0 });
        engine.applyNamedEffect(`Released: ${named(key)}`, {});
        return this.show();
      }
      case 'return_to_start':
        // Refused before anything is written. What the engine puts back is
        // the scenario's baseline, and a patient that writes to the monitor
        // would write over it on its next step.
        if (!this.returnsToStart) return refuse(`the ${kind.id} patient runs its own numbers, so it has no start values to go back to`);
        byInstructor();
        return engine.returnToStart(command.overSec ?? 0);
      case 'set_rhythm':
        byInstructor();
        // A brady or tachy rhythm brings the rate with it, unless the rate
        // is the patient's to compute.
        return engine.setRhythm(command.rhythm, !computesVital('hr'));
      case 'set_capno_shape':
        byInstructor();
        return engine.setCapnoShape(command.shape);
      case 'set_pvc_frequency':
        byInstructor();
        return engine.setPvcFrequency(command.frequency);
      case 'set_ecg':
        byInstructor();
        return engine.setEcg(command.patch, command.overSec ?? 0);
      case 'set_pulseless':
        byInstructor();
        return engine.setPulseless(command.on);
      case 'set_fico2':
        if (typeof this.driven.fico2 === 'number') return computed(['fico2']);
        byInstructor();
        return engine.setFico2(command.value, command.overSec ?? 0);
      case 'set_vent': {
        const taken = written(this.driven.vent).filter((key) => key in command.patch);
        if (taken.length > 0) return computed(taken);
        byInstructor();
        return engine.setVent(command.patch, command.overSec ?? 0);
      }
      case 'set_fio2_held':
        if (written(this.driven.vent).includes('fio2')) return computed(['fio2']);
        if (command.held === engine.getFio2Held()) {
          return refuse(command.held ? 'inspired oxygen is already held' : 'inspired oxygen is not being held');
        }
        byInstructor();
        return engine.setFio2Held(command.held);
      case 'set_vent_shown':
        byInstructor();
        return engine.setVentShown(command.on);
      case 'set_agent':
        byInstructor();
        return engine.setAgent(command.agent);
      case 'set_nmb': {
        const taken = written(this.driven.nmb).filter((key) => key in command.patch);
        if (taken.length > 0) return computed(taken);
        byInstructor();
        return engine.setNmb(command.patch, command.overSec ?? 0);
      }
      case 'set_tof_attached':
        byInstructor();
        return engine.setTofAttached(command.on);
      case 'measure_tof':
        byInstructor();
        return engine.measureTof();
      case 'cycle_nibp':
        byInstructor();
        return engine.cycleNibp();
      case 'set_art_line':
        byInstructor();
        return engine.setArtLine(command.on);
      case 'set_v5_lead':
        byInstructor();
        return engine.setV5Lead(command.on);
      case 'set_alarm_profile':
        byInstructor();
        return engine.setAlarmProfile(command.profile);
      case 'step_alarm_limit':
        byInstructor();
        return engine.stepAlarmLimit(command.vital, command.side, command.direction);
      case 'set_alarm_off':
        byInstructor();
        return engine.setAlarmOff(command.vital, command.off);
      case 'set_alarms_silenced':
        return engine.setAlarmsSilenced(command.on);
      case 'acknowledge_alarms':
        // The Silence key with nothing sounding: the engine would do nothing.
        if (!engine.snapshot().alarms.some((alarm) => !alarm.acknowledged)) {
          return refuse('no alarm is waiting to be silenced');
        }
        byInstructor();
        return engine.acknowledgeAlarms();
      case 'set_learner_alarm_setup':
        byInstructor();
        return engine.setLearnerAlarmSetup(command.on);
      case 'add_event': {
        const event = { ...command.event, id: adhocEventId(engine.getEvents()) };
        const owned = ownedVitalsSetBy(event, kind);
        if (owned.length > 0) return computed(owned);
        byInstructor();
        engine.addEvent(event);
        return;
      }
      case 'pin_next_event':
        if (command.eventId !== null && !engine.getEvents().some((e) => e.id === command.eventId)) {
          return refuse(`this case has no event "${command.eventId}"`);
        }
        return engine.pinNextEvent(command.eventId);
      case 'add_note':
        return engine.addNote(command.text);
      case 'set_auto_events': {
        // Turned on, the scenario's own timeline fires: not if an event on
        // it writes a number the patient computes.
        const owned = command.on
          ? engine.getEvents().filter((e) => e.autoAtSec !== undefined && ownedVitalsSetBy(e, kind).length > 0)
          : [];
        if (owned.length > 0) {
          return refuse(
            `the timed events ${owned.map((e) => `"${e.label}"`).join(', ')} set numbers the ${kind.id} patient computes`,
          );
        }
        byInstructor();
        return engine.setAutoEvents(command.on);
      }
      case 'set_pre_brief':
        return engine.setPreBrief(command.on);
      case 'release_result':
        if (!engine.getPreparedResults().some((r) => r.id === command.resultId)) {
          return refuse(`this case has no result "${command.resultId}"`);
        }
        byInstructor();
        engine.releaseResult(command.resultId);
        return;
      case 'add_result': {
        // The engine keeps a result only if it has a label and one named
        // value once the blanks are trimmed: say so, where it would drop it.
        const { panel } = command;
        if (!panel.label.trim() || !panel.items.some((item) => item.name.trim() && item.value.trim())) {
          return refuse('a result needs a label and at least one named value');
        }
        byInstructor();
        engine.addAdhocResult(panel);
        return;
      }
      case 'retract_result':
        if (!engine.getReleasedResults().some((r) => r.releaseId === command.releaseId)) {
          return refuse(`no result "${command.releaseId}" is on the displays`);
        }
        byInstructor();
        engine.retractResult(command.releaseId);
        return;
    }
  }

  /** Say why an action came to nothing, for the client to pass on. */
  private refuse(action: LearnerAction, atSec: number, reason: string): null {
    this.out.push({ type: 'refused', atSec, action, reason });
    return null;
  }

  /**
   * Carry one action out, write the session-log line a reader of the debrief
   * needs, and describe it to the director. Null when it came to nothing (a
   * drug the patient has no numbers for, a topic the pack does not list):
   * nothing happened, so nothing is logged and the director is told nothing.
   */
  private interpret(action: Exclude<LearnerAction, { type: 'utterance' }>, atSec: number, input: number): ObservedAction | null {
    // With no rules, what the learners enter is all a station adds to the
    // record: lines of their own, and only what its tray and its call for
    // help send. Nothing else is taken, whoever sends it.
    const onTray =
      TRAY_ACTIONS.includes(action.type) &&
      (action.type !== 'set' || listed(this.pack.controls ?? {}, action.target) !== undefined);
    if (this.pack.byHand && !onTray) {
      return this.refuse(action, atSec, 'this run takes what is on the tray and a call for help');
    }
    const log = (label: string) => {
      if (this.pack.byHand) this.engine.noteLearner(label);
      else this.engine.applyNamedEffect(label, {});
      this.lines.push({ input, line: this.engine.getFullLog().length - 1 });
    };
    // What a learner says or asks is the session's: the patient is not involved.
    if (action.type === 'state') {
      const topic = listed(this.pack.topics ?? {}, action.topic);
      if (!topic) return this.refuse(action, atSec, `this case has no topic "${action.topic}"`);
      log(`${STATED[action.kind]}: ${topic.label}`);
      return { type: 'state', atSec, kind: action.kind, topic: action.topic };
    }
    if (action.type === 'ask') {
      const question = listed(this.pack.questions ?? {}, action.what);
      if (!question) return this.refuse(action, atSec, `this case has no answer for "${action.what}"`);
      log(`Asked: ${question.label}`);
      return { type: 'ask', atSec, what: action.what };
    }
    if (action.type === 'perform') {
      const procedure = listed(this.pack.procedures ?? {}, action.what);
      if (!procedure) return this.refuse(action, atSec, `this case has no step "${action.what}"`);
      log(procedure.label);
      return { type: 'perform', atSec, what: action.what };
    }
    if (action.type === 'device') {
      const device = listed(this.pack.devices ?? {}, action.device);
      const state = this.deviceStates.get(action.device);
      if (!device || !state) return this.refuse(action, atSec, `this case has no "${action.device}"`);
      // Asked from an older picture than the session's: something has
      // changed the device since, and this request did not know of it.
      if (action.seen !== state.rev) {
        return this.refuse(action, atSec, `${device.label} has changed since: it is ${(state.on ? device.on : device.off).toLowerCase()}`);
      }
      const on = action.to === 'on';
      if (on === state.on) return this.refuse(action, atSec, `${device.label} is already ${(on ? device.on : device.off).toLowerCase()}`);
      state.on = on;
      state.rev += 1;
      log(`${device.label}: ${on ? device.on : device.off}`);
      return { type: 'device', atSec, device: action.device, to: action.to };
    }
    return this.act(action, atSec, log);
  }

  /** The actions that reach the patient. */
  private act(action: PatientAction, atSec: number, log: (label: string) => void): ObservedAction | null {
    const applied = this.patient.apply(action, atSec);
    if (typeof applied === 'string') return this.refuse(action, atSec, applied);
    const seen = (fields: Omit<ObservedAction, 'type' | 'atSec'>): ObservedAction => ({
      type: applied.as ?? action.type,
      atSec,
      ...fields,
      ...applied.fields,
    });
    switch (action.type) {
      case 'mask': {
        const on = action.seal > 0;
        if (on !== this.maskOn) log(on ? 'Face mask applied' : 'Face mask removed');
        this.maskOn = on;
        return seen({ seal: action.seal });
      }
      case 'o2':
        log(`Oxygen ${Math.round(action.fio2 * 100)}% at ${action.flowLpm} L/min`);
        return seen({ fio2: action.fio2, flowLpm: action.flowLpm });
      case 'drug':
        if (applied.log) log(applied.log);
        return seen({ agent: action.agent, doseMg: action.doseMg });
      case 'give':
        if (applied.log) log(applied.log);
        return seen({ item: action.item, amount: action.amount, unit: action.unit, route: action.route });
      case 'set': {
        const control = listed(this.pack.controls ?? {}, action.target);
        const label = control?.label ?? action.target;
        log(
          action.value !== undefined
            ? `${label} set to ${action.value}${control?.unit ? ` ${control.unit}` : ''}`
            : `${label} turned ${action.change}`,
        );
        if (control?.effect === 'nibp_interval' && action.value !== undefined && action.value > 0) {
          this.cuffEverySec = Math.max(MIN_CUFF_INTERVAL_SEC, action.value);
          this.lastCuffSec = atSec;
        }
        return seen({ target: action.target, value: action.value, change: action.change });
      }
      case 'bag_squeeze':
        if (atSec - this.lastSqueezeSec > BAGGING_GAP_SEC) log('Mask ventilation started');
        this.lastSqueezeSec = atSec;
        return seen({ vtMl: action.vtMl });
      case 'laryngoscopy':
        // One line as the blade goes in and one as it leaves; the lift
        // changes many times a second and is not log material.
        if (action.state === 'start') log('Laryngoscope in');
        if (action.state === 'end') log('Laryngoscope out');
        return seen({ state: action.state, lift: scopeLift(action) });
      case 'tube': {
        if (action.state === 'removed') {
          this.engine.setCapnoShape('normal');
          log('Tracheal tube removed');
          return seen({ state: 'removed' });
        }
        const aimed = tubeAim(action);
        const depthCm = tubeDepthCm(action);
        // the engine's own esophageal capnogram: a little CO2 at first,
        // fading to nothing within a few breaths.
        this.engine.setCapnoShape(aimed === 'esophagus' ? 'esophageal' : 'normal');
        // The record states where the tube went; the learner has to find out.
        log(`Tube passed into the ${aimed === 'glottis' ? 'trachea' : 'esophagus'}, ${Math.round(depthCm)} cm at the teeth`);
        return seen({ state: 'placed', aimed, depthCm });
      }
      case 'check':
        if (action.what === 'nibp_cycle') this.engine.cycleNibp();
        else log(action.what === 'iv' ? 'IV checked' : 'Suction checked');
        return seen({ what: action.what });
      case 'call_help':
        log('Called for help');
        return seen({});
    }
  }
}
