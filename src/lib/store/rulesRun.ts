import { NO_STANDING, type ArchivedSession, type EventStanding, type LogEntry, type ReplayInput, type SessionReplay, type SimSnapshot, type SimulationEngine } from '../engine';
import type { LogSource } from '../engine/types';
import type { LearnerView } from '../rules/case/view';
import type { Facts } from '../rules/director';
import {
  learnerActionSchema,
  PROTOCOL_VERSION,
  type BrainOut,
  type FacultyAction,
  type InputLogEntry,
  type InputSource,
  type RulesLevel,
  type SessionMode,
  type Suggestion,
} from '../rules/protocol';
import { BrainSession, STEP_SEC, type DeviceState, type Pack, type SpokenLine } from '../rules/session';

/**
 * A run of the faculty controller with a case's rules on: the session the
 * controller store drives instead of a bare engine. Nothing here knows
 * about the store, the page or the sync channel.
 *
 * The rules runtime is the one authority for such a run (`src/lib/rules`):
 * every control is handed to the session as an instructor's input, which
 * the session carries out, writes in the log as the instructor's and keeps
 * in its input log. The engine is given out for reading only, so a caller
 * that tries to change it finds out at once instead of leaving the record
 * and the session apart.
 */

/** Time the page did not give the session (a tab asleep) is not made up
 *  beyond this: a case does not jump minutes ahead on waking. */
const MAX_GAP_SEC = 2;

/** The most messages a run takes from its learner stations: a session's
 *  worth of presses many times over, and a bound on what a stuck or
 *  hostile device can put in the input log. */
export const MAX_STATION_MESSAGES = 5000;

/**
 * The rule for endings a new run begins under. `held` for now: a record
 * with `endings` in it is refused by an app built before that word was
 * known (its reader is strict), so every app that reads records learns the
 * word first, and new runs are given the new rule after.
 */
const NEW_RUNS: 'carried' | 'held' = 'held';

/**
 * Where a run stood, for bringing it back after the page that hosted it
 * was reloaded: whether it had been started, how many steps it had taken,
 * and every input it had accepted. Replaying the inputs into a fresh
 * session to that step gives the same session, exactly.
 */
export interface RunPlace {
  started: boolean;
  steps: number;
  /** What it had carried out, then what was still waiting for a step. */
  inputLog: InputLogEntry[];
  /** How many of them, the last ones, were still waiting. Absent for none. */
  waiting?: number;
  /** How many messages it had taken from its learner stations. */
  stationMessages: number;
  /**
   * `carried`: its rules go on until an ending is carried out
   * (`SessionReplay.endings`). Absent in a run kept before that was so: it
   * is put back, and goes on to its end, under the rule it began with.
   */
  endings?: 'carried';
}

/** What is sent besides a faculty action: the start is the host's. */
export type RunInput = FacultyAction | { type: 'start' };

/** Something a learner has begun to enter and the run has not been given:
 *  still inside its Undo, or on its way. */
export interface OpenEntry {
  id: string;
  by?: string;
  via?: InputSource;
  /** When it was begun, seconds of session time. */
  atSec: number;
}

export type RunState = 'waiting' | 'running' | 'paused' | 'ended';

/** A number an instructor is holding, with the patient's own underneath. */
export type HeldVital = ReturnType<BrainSession['heldVitals']>[number];

/**
 * The session's engine, for reading only: its getters, its scenario, its
 * snapshot. Anything that would change the session throws.
 */
function forReading(engine: SimulationEngine): SimulationEngine {
  return new Proxy(engine, {
    get(target, name) {
      const value: unknown = Reflect.get(target, name, target);
      if (typeof value !== 'function') return value;
      if (typeof name === 'string' && (name.startsWith('get') || name === 'snapshot')) {
        return (value as (...args: unknown[]) => unknown).bind(target);
      }
      return () => {
        throw new Error(`engine.${String(name)} is not called on a run with rules: send the session a command`);
      };
    },
  });
}

export class RulesRun {
  /** The session's engine, for the controller's components to read. */
  readonly engine: SimulationEngine;
  private readonly session: BrainSession;
  private started = false;
  private owedSec = 0;
  private archive: ArchivedSession | null = null;
  private stationMessages = 0;
  /** When its rules stop for an ending: fixed as the run begins. */
  readonly endings: 'carried' | 'held';
  /** The run is being ended: its clock stands, and it takes nothing from
   *  the learners but what they had begun. */
  private closing = false;
  /** What was set up before the start, on a run brought back that has not
   *  started: every input it carried out or still has waiting, and none that
   *  it refused. */
  readonly setup: InputLogEntry[] = [];

  constructor(
    readonly pack: Pack,
    sessionId: string,
    level: RulesLevel,
    /** Who is at the controller, for the input log. */
    private readonly by: string,
    /** What a learner station is sent to draw itself, when the case has
     *  one: names, units and ranges, the strength of a bag or of
     *  something counted one at a time, a syringe's marking, the tray's
     *  shelves, and the case's opening for learners. */
    readonly view: LearnerView | null = null,
    /** Bring back a run that stood here, in place of starting one. */
    resume?: RunPlace,
    /**
     * How much the run coaches: which of the case's hints a learner
     * station is shown (all of them when `guided`, only the last resort in
     * `practice`, none in `exam`), and which of its rules are for that
     * level. It is fixed for the run: the inputs replay only under it.
     */
    readonly mode: SessionMode = 'practice',
  ) {
    // A run brought back is under the rule it began with, which its place
    // says. One that had not started has taken no step under either, and
    // begins as a new run does.
    this.endings = resume?.endings === 'carried' ? 'carried' : resume?.started ? 'held' : NEW_RUNS;
    this.session = new BrainSession(pack, { sessionId, mode, ...(this.endings === 'held' ? { endings: 'held' as const } : {}) });
    this.engine = forReading(this.session.engine);
    if (resume) this.replay(resume);
    else if (level !== this.session.rulesLevel) this.session.override([{ type: 'set_rules', level }], this.by);
    this.session.drain();
  }

  /**
   * Put a kept run back: its inputs, each before the step it took effect
   * on, up to the step it had reached. What the session says while it is
   * replayed is dropped: it was said the first time.
   */
  private replay(place: RunPlace): void {
    const carriedOut = place.inputLog.length - (place.waiting ?? 0);
    const log = place.inputLog.slice(0, carriedOut);
    // What was waiting waits again, in its order. Handed in as new, on a
    // clock that is held, some of it would go ahead of the rest.
    const waitAgain = () => {
      for (const entry of place.inputLog.slice(carriedOut)) this.session.wait(entry);
    };
    let next = 0;
    // What an instructor set up before the start goes back in before it.
    for (; next < log.length; next++) {
      const entry = log[next];
      if (!('override' in entry) || entry.beforeStart !== true) break;
      this.session.replay(entry);
      if (!this.session.drain().some((out) => out.type === 'override_refused')) this.setup.push(entry);
    }
    this.stationMessages = place.stationMessages;
    if (!place.started) {
      // A phase chosen for the start waits for it again.
      for (; next < log.length; next++) {
        this.session.replay(log[next]);
        this.setup.push(log[next]);
      }
      waitAgain();
      this.setup.push(...place.inputLog.slice(carriedOut));
      return;
    }
    this.started = true;
    this.session.start();
    const putBack = () => {
      while (next < log.length && log[next].step <= this.session.stepCount) {
        this.session.replay(log[next]);
        next++;
      }
    };
    while (this.session.stepCount < place.steps && this.session.endOutcome === null) {
      putBack();
      // Held where the log holds it: nothing more can be stepped to.
      if (!this.session.stepOne()) break;
    }
    // What was done on the last step it reached, a hold of the clock included.
    putBack();
    waitAgain();
  }

  /** How many inputs the session has accepted, those waiting for a step
   *  among them: it changes when there is something new to keep. */
  get inputCount(): number {
    return this.session.inputCount + this.session.waiting().length;
  }

  /** Where the run stands, to be kept for a reload. Null once it has ended:
   *  a finished run is in the archive, not waiting to be resumed. */
  place(): RunPlace | null {
    if (this.archive) return null;
    const waiting = this.session.waiting();
    return {
      started: this.started,
      steps: this.session.stepCount,
      inputLog: [...this.session.inputs(), ...waiting],
      ...(waiting.length > 0 ? { waiting: waiting.length } : {}),
      stationMessages: this.stationMessages,
      ...(this.endings === 'carried' ? { endings: 'carried' as const } : {}),
    };
  }

  get state(): RunState {
    if (this.archive) return 'ended';
    if (!this.started) return 'waiting';
    return this.session.snapshot().status === 'paused' ? 'paused' : 'running';
  }

  get level(): RulesLevel {
    return this.session.rulesLevel;
  }

  /** What the rules are offering, while they only suggest. */
  suggestions(): Suggestion[] {
    return this.archive ? [] : this.session.suggestions();
  }

  /** How the scenario's events stand for the instructor as the run is now.
   *  Once it has ended nothing is anyone's to start; what the patient would
   *  not take is still so, for a screen that is then read. */
  eventStanding(): EventStanding {
    const standing = this.session.eventStanding();
    return this.archive ? { ...NO_STANDING, refused: standing.refused, computed: standing.computed, copies: standing.copies } : standing;
  }

  /** What the case gave its cast to say so far, in order. For an
   *  instructor's screen: a station is told each line as it is said. */
  spoken(): readonly SpokenLine[] {
    return this.session.spoken();
  }

  /**
   * What the case's patient reports of itself now: the same facts its
   * rules read. For an instructor's screen, never a learner's. A host
   * whose cases run a patient of its own kind draws that patient's panel
   * from them.
   */
  facts(): Facts {
    return this.session.facts();
  }

  /** The case's devices as the session has them: what a station is told. */
  devices(): DeviceState[] {
    return this.session.devices();
  }

  /** The numbers an instructor is holding, each with the patient's own
   *  number underneath. For an instructor's screen, never a learner's. */
  heldVitals(): HeldVital[] {
    return this.session.heldVitals();
  }

  /** The case's rules have ended it (the caller should now call `end`). */
  get endedBy(): string | null {
    return this.session.endOutcome;
  }

  /**
   * Whether the patient can be taken back to the scenario's start values:
   * only one that writes nothing to the monitor itself. For the controller
   * to offer the control or not; sent all the same, the session refuses it.
   */
  get returnsToStart(): boolean {
    return this.session.returnsToStart;
  }

  /**
   * Whether the rules have handed over a verdict for an expected action. A
   * mark cleared on such an action leaves it to the instructor for the rest
   * of the run; cleared on any other, the rules carry on with it.
   */
  judged(actionId: string): boolean {
    return this.session.judged(actionId);
  }

  snapshot(): SimSnapshot {
    return this.archive ? this.archive.snapshot : this.session.snapshot();
  }

  /**
   * The session's whole log, with who it came from on each line that is
   * what the learners did. The run screen and the record both read this
   * one, so they cannot say it differently.
   */
  log(): LogEntry[] {
    const log = this.session.engine.getFullLog();
    for (const { line, ...from } of this.session.learnerLines()) log[line] = { ...log[line], from };
    return log;
  }

  /** Session time, seconds: the steps taken, not the snapshot's whole seconds. */
  get elapsedSec(): number {
    return this.session.stepCount * STEP_SEC;
  }

  /**
   * What the learners have begun to enter and the run does not have yet.
   * It is read off the inputs, so a run brought back after a reload has it
   * too. However long ago one was begun it is among them: a control can be
   * moved for as long as someone likes, and a station out of reach still
   * has what was pressed on it.
   */
  openEntries(): OpenEntry[] {
    if (!this.started || this.archive) return [];
    const open = new Map<string, OpenEntry>();
    for (const input of [...this.session.inputs(), ...this.session.waiting()]) {
      if (!('action' in input) || input.action.type !== 'utterance') continue;
      const { id, state } = input.action;
      const key = `${input.by ?? ''}|${id}`;
      if (state === 'close') open.delete(key);
      else if (!open.has(key)) {
        const { by, via } = input;
        open.set(key, { id, ...(by === undefined ? {} : { by }), ...(via === undefined ? {} : { via }), atSec: input.step * STEP_SEC });
      }
    }
    return [...open.values()];
  }

  /** Who the entries came from that the log is to have next, in its order:
   *  taken, and waiting for a step. */
  waitingSources(): LogSource[] {
    return this.session.waiting().flatMap((input) =>
      'action' in input && input.action.type !== 'utterance' && input.via !== undefined ? [{ via: input.via, ...(input.by === undefined ? {} : { by: input.by }) }] : [],
    );
  }

  /** Stop the clock where it is and take only what was begun, for a run
   *  that is being ended; or, with false, let it go on as it was. */
  close(closing: boolean): void {
    this.closing = closing;
    this.owedSec = 0;
  }

  /** Whether a message finishes something its sender had begun. */
  private finishes(actions: readonly unknown[], by: string): boolean {
    const open = this.openEntries().filter((entry) => entry.by === by);
    return actions.some((raw) => {
      const parsed = learnerActionSchema.safeParse(raw);
      return parsed.success && parsed.data.type === 'utterance' && parsed.data.state === 'close' && open.some(({ id }) => id === (parsed.data as { id: string }).id);
    });
  }

  /**
   * Hand the session what a learner did. Untrusted: the session parses each
   * action and drops one that does not fit. Nothing counts before the case
   * starts or after it ends, or past the run's bound. Returns how many
   * actions the session took.
   *
   * `by` is who sent it and `via` how: a learner station's press is
   * `touch`, by the station's name; what an instructor enters for the
   * learners, having heard or seen them do it, is `voice`, by the
   * instructor. Both are kept in the input log and decide nothing.
   */
  post(actions: readonly unknown[], by: string, via: InputSource = 'touch'): number {
    if (!this.started || this.archive || this.stationMessages >= MAX_STATION_MESSAGES) return 0;
    if (this.closing && !this.finishes(actions, by)) return 0;
    this.stationMessages += 1;
    return this.session.post(actions, { via, by });
  }

  /** Why the run takes nothing from a learner now, or null when it does. */
  get shut(): string | null {
    if (this.archive || this.closing) return 'the case had ended';
    if (!this.started) return 'the case had not started';
    return this.stationMessages >= MAX_STATION_MESSAGES ? 'the session takes no more entries' : null;
  }

  /** Who the instructor's inputs are written as. */
  get instructor(): string {
    return this.by;
  }

  /** Hand the session what the instructor did. Returns what it said back. */
  send(inputs: readonly RunInput[]): BrainOut[] {
    if (this.archive) return [];
    for (const input of inputs) {
      if (input.type === 'start') {
        if (!this.started) {
          this.started = true;
          this.session.start();
        }
      } else {
        this.session.override([input], this.by);
      }
    }
    return this.session.drain();
  }

  /** Give the session the time that has passed since the last call. */
  advance(dtSec: number): BrainOut[] {
    if (!this.started || this.archive || this.closing) return [];
    this.owedSec += Math.min(MAX_GAP_SEC, Math.max(0, dtSec));
    const outs: BrainOut[] = [];
    // The tolerance keeps a tenth owed from reading as a hair under a tenth.
    while (this.owedSec >= STEP_SEC - 1e-9 && this.session.endOutcome === null) {
      // Held: no step is taken, and the time is not kept for later.
      if (!this.session.stepOne()) {
        outs.push(...this.session.drain());
        this.owedSec = 0;
        break;
      }
      this.owedSec = Math.max(0, this.owedSec - STEP_SEC);
      outs.push(...this.session.drain());
    }
    return outs;
  }

  /** What the session said as it ended, of the last it was given. */
  lastWords: BrainOut[] = [];

  /** End the session and give its record, in the app's archive shape,
   *  with every input it accepted: what it takes to run it again. */
  end(endedAtIso: string): ArchivedSession {
    if (!this.archive) {
      // First: what waited for a step is among the inputs once it has ended.
      const ended = this.session.end(endedAtIso);
      const replay: SessionReplay = {
        caseId: this.pack.id,
        caseVersion: this.pack.version,
        protocol: PROTOCOL_VERSION,
        started: this.started,
        steps: this.session.stepCount,
        // Written only when it is not the usual level, so the record of a
        // `practice` run is what it was before the level could be chosen.
        ...(this.mode === 'practice' ? {} : { mode: this.mode }),
        // Written by every run that began under this rule, and by no other.
        ...(this.endings === 'carried' ? { endings: 'carried' as const } : {}),
        inputLog: this.session.inputs() as ReplayInput[],
      };
      this.archive = { ...ended, snapshot: { ...ended.snapshot, log: this.log() }, replay };
      this.lastWords = this.session.drain();
    }
    return this.archive;
  }
}
