'use client';

import { create } from 'zustand';
import { isValidSessionCode, MANUAL_VITALS, SimulationEngine, typedResult, type ManualVital } from '../engine/engine';
import type { EventStanding } from '../engine/flow';
import { adhocEventId } from '../engine/flow';
import { VENT_KEYS } from '../engine/types';
import { eventSchema } from '../engine/schema';
import { scoreSession } from '../engine/scoring';
import type {
  ActionStatus,
  ArchivedSession,
  AlarmProfile,
  AlarmParam,
  AlarmSide,
  AnestheticAgent,
  CapnoShape,
  NumericVitals,
  EcgMorphology,
  LogEntry,
  LogSource,
  NeuromuscularBlock,
  PvcFrequency,
  ResultPanel,
  Rhythm,
  Scenario,
  ScenarioEvent,
  SessionProgram,
  SimSnapshot,
  Ventilation,
} from '../engine/types';
import { formatClock } from '../format';
import { useAuthStore } from '../cloud/authStore';
import { cloudEligible, drain, enqueue, pinnedVersionId, uploadsAs } from '../cloud/outbox';
import { openRun, programNow } from '../cloud/programs';
import { pushSaved } from '../cloud/saveUnsaved';
import '../cloud/sessionCloud'; // registers the session push handler
import { getVersionHistory } from '../scenarios/customStore';
import { createSyncChannels, type SyncChannel, type TransportHealth } from '../sync';
import { applyMonitorRequest, createRequestGate } from '../sync/monitorRequest';
import { attemptTag, forDisplays } from '../sync/resultNotice';
import type { LearnerView } from '../rules/case/view';
import type { Facts } from '../rules/director';
import {
  learnerActionSchema,
  type BrainOut,
  type FacultyAction,
  type InputSource,
  type InstructorCommand,
  type RulesLevel,
  type SessionMode,
  type Suggestion,
} from '../rules/protocol';
import { listed, type Pack, type SpokenLine } from '../rules/session';
import { sourceName } from '../station/feed';
import { hostEnd, SECRET_LENGTH, stationSecret as newStationSecret, type LineEnd } from '../station/line';
import { entryOf, HOLD_MS } from '../station/tablet';
import { forStation, turnedAway, type HostMessage, type StationMessage, type StationOut } from '../station/wire';
import { clearKeptRun, keptRunIsBehind, placeOf, scenarioPrint, writeKeptRun, type KeptRun } from './keptRun';
import { GAP_NOTE } from '../debrief/recordGap';
import { discardAssessment, takeAssessment } from './assessmentStore';
import { RulesRun, type HeldVital, type RunInput, type RunState } from './rulesRun';
import { freeSessionId, newSessionId } from './newSessionId';
import { setupLost, type SetupStand } from './setupKept';
import { archiveSession } from './sessionArchive';
import { noteTry } from './trySession';
import { holdInTab } from './unsavedSessions';
import { toast } from './toastStore';

/**
 * Faculty controller store — owns the authoritative SimulationEngine,
 * ticks it on a wall-clock interval, and after every tick and every faculty
 * command broadcasts the monitor's view of the snapshot to student displays.
 * The full snapshot (notes, log, rubric marks) is not sent on that channel.
 */

const TICK_MS = 500;

/**
 * A run can have a case's rules on (`loadScenario` given a pack). Then the
 * store drives a session of the rules runtime instead of a bare engine:
 * `engine` is that session's, for reading only, and every control below is
 * sent to the session as an instructor's input, which the session carries
 * out, writes in the log as the instructor's and keeps for replay. With no
 * pack, nothing here differs from before.
 */

/** A run with rules steps in tenths of a second, so a control shows at once. */
const RULES_TICK_MS = 100;

/** A case to host on the rules runtime, and how. */
export interface HostedRules {
  pack: Pack;
  level: RulesLevel;
  view?: LearnerView;
  resume?: KeptRun;
  mode?: SessionMode;
  stationsHere?: boolean;
  displaysHere?: boolean;
}

/** How the case's rules stand, for the controller's rules panel. */
export interface RulesView {
  level: RulesLevel;
  /** The case has no rules: the instructor runs it, with a learner station
   *  beside it. The session is what takes the station's actions. */
  byHand: boolean;
  /** What the rules are offering, while they only suggest. */
  suggestions: Suggestion[];
  /** Whose each event is to start as the run stands (`eventHand`): asked of
   *  the running case every time this is told, never worked out once. */
  events: EventStanding;
  /** What the case gave its cast to say so far, in order (`SayNow`). */
  spoken: readonly SpokenLine[];
  /** Set once the case's rules have ended it. */
  endedBy: string | null;
}

/**
 * What the patient of a run with rules reports of itself, for an
 * instructor's screen: the facts its rules read, and the numbers being
 * held. It stays on the controller: a display and a learner station are
 * never sent it. The app's own cases run a scripted patient, whose numbers
 * are the instructor's on the sliders, and no screen here draws this; a
 * host whose cases run a patient of its own kind draws that patient's
 * panel from it.
 */
export interface PatientView {
  facts: Facts;
  held: HeldVital[];
}

/** A run with rules is kept for a reload when it has a new input, and at
 *  least this often while its clock runs. */
const KEEP_EVERY_MS = 2000;

/** Written in the record when a run is brought back after a reload. */
export const RESUMED_NOTE = 'This session was resumed after the page hosting it was reloaded or left. Its clock did not run while the page was away.';

/** What is not there while the rules are on, as the controller says it.
 *  The run screen does not draw the last two on such a run; they are said
 *  to whatever calls the store all the same. */
const WITH_RULES = {
  reset: 'Reset is not available while the rules are on. End this session and start a new one.',
  skip: 'Skipping ahead is not available while the rules are on: the rules run on the clock.',
  learnerAlarms: 'Letting learners operate the alarm setup from a display is not available while the rules are on.',
};
/** The same, on a run that has no rules but takes a learner station. */
const WITH_STATION: typeof WITH_RULES = {
  reset: 'Reset is not available on a run with a learner station. End this session and start a new one.',
  skip: 'Skipping ahead is not available on a run with a learner station.',
  learnerAlarms: 'Letting learners operate the alarm setup from a display is not available on a run with a learner station.',
};

/** Said when a mark is cleared on an action the rules have judged: they do
 *  not judge it twice, so from here on it is the instructor's to mark.
 *  True at every level, including while the rules only suggest. */
const leftToInstructor = (label: string) =>
  `The rules leave “${label}” to you for the rest of this run. Mark it yourself, here or at the debrief.`;

interface ControllerState {
  engine: SimulationEngine | null;
  snapshot: SimSnapshot | null;
  sessionId: string;
  /**
   * What students type to join — the sync channel name. Equals sessionId for
   * a fresh session; stays the same across "Run next student" turnovers while
   * each run keeps its own sessionId (the archive key, which must be unique —
   * archives are replaced on same-id save).
   */
  sessionCode: string;
  /** When the run ended, as in the record kept of it: with `sessionId` this
   *  tells that record from another run's with the same short id. Null until
   *  it is kept. */
  archivedEndIso: string | null;
  /** Set when the session archive could not be persisted (storage full). */
  archiveWarning: string | null;
  /** The institution account the run is for: the one that started it. Null
   *  when that is not known, undefined until it has started. */
  startedBy: string | null | undefined;
  /** The program it was started for, where the institution has programs and
   *  one was settled by then: its record is uploaded to that one or to none. */
  startedFor: SessionProgram | undefined;
  /** Per-transport sync state for the health indicator. */
  syncHealth: TransportHealth[];
  /** The case's rules, when this run is on them; null when faculty run the
   *  case by hand. */
  rules: RulesView | null;
  /** What the case's patient reports of itself, on a run with rules. */
  patient: PatientView | null;
  /** How much the run coaches, on a run with rules. Fixed for the run. */
  coaching: SessionMode | null;
  /**
   * The secret a learner station joins this run by, in its link; null when
   * the run takes no station (no rules, or a case with nothing to lay out).
   * A station is not joined by the session code: what it sends changes the
   * session.
   */
  stationSecret: string | null;
  /** The run's learner stations are kept to this machine: one on another
   *  device cannot join, whatever is configured. */
  stationsHere: boolean;
  /**
   * Where the instructor enters what the learners did, on a run that takes
   * stations: a station's end of a line that never leaves this page (null
   * on any other run). What is sent on it goes into the session as the
   * learners' own actions, judged like a station's, and is written in the
   * record as entered by the instructor (`voice`: heard or seen, and
   * entered). It is told what a station is told. Nothing of it goes over
   * the stations' line, so no station can send as the instructor.
   */
  learnerPad: () => LineEnd<StationMessage, HostMessage> | null;
  /**
   * The session's whole log, with who each thing the learners did came from
   * (`LogEntry.from`): what the learners' feed and the log on the run
   * screen are drawn from, and what the record keeps. For the instructor's
   * screen: neither a display nor a station is sent any of it.
   */
  sessionLog: () => LogEntry[];
  /** The run's monitor is told to this machine's displays only: a display
   *  on another device hears nothing, whatever is configured. */
  displaysHere: boolean;
  /** This run was brought back after the page that hosted it was reloaded. */
  resumed: boolean;
  /** The tab has no room for the run as it stands: since when, in session
   *  seconds, a reload would lose what is done. Null while it is kept. */
  notKeptSinceSec: number | null;
  /**
   * Whether "Return to start values" can be offered. True on a case run
   * by hand. On a run with rules it is the session's answer: true for a
   * patient that writes nothing to the monitor itself, false for one that
   * computes its own numbers, which has no start values to go back to.
   */
  returnsToStart: boolean;
  /**
   * The run is a try of a draft from the case editor (`tryRun.ts`): it
   * leaves no record. Ending it writes nothing to the archive and queues no
   * upload, it is not kept in the tab for a reload, its ratings are dropped,
   * and it is told to this machine only (its displays and its stations).
   * The host says so as it loads the case; nothing a display or a station
   * sends can set it.
   */
  tryRun: boolean;

  /** `rules` turns a case's rules on for the run: its pack, how much the
   *  rules do by themselves to begin with, what a learner station is sent
   *  to draw itself (with it, the run takes stations), how much the run
   *  coaches (`practice` when it is not said), and whether its stations
   *  are kept to this machine (`stationsHere`; any device that can reach
   *  the run when it is not said), and whether its monitor is told to
   *  this machine's displays only (`displaysHere`; with both, the run
   *  sends nothing over the network). A run brought back coaches as it
   *  did and keeps its stations and its displays where they were. */
  loadScenario: (
    scenario: Scenario,
    code?: string,
    rules?: HostedRules,
    /** The attempt this carries on, before its start (`changeSession`); a new one otherwise. */
    attempt?: { sessionId: string; displayTag: string; stationSecret: string | null },
    /** True for a try of a draft (`tryRun`). */
    asTry?: boolean,
  ) => void;
  /**
   * Before the start, load the same case on another kind of session (with a
   * learner station or without, with its rules or without) and keep what
   * was set up: the session's id and code, and so the learners' names, the
   * ratings and what is half written on the screen; and every control used
   * so far, given again to the new session. Returns what that session would
   * not take, as the instructor would call it, and does nothing if there is
   * any that has not been `agreed` to: what was said last time, handed back.
   */
  changeSession: (scenario: Scenario, rules: HostedRules | undefined, agreed?: readonly string[]) => string[];
  start: () => void;
  pause: () => void;
  reset: () => void;
  endAndArchive: () => string | null;
  /**
   * End the session as an instructor does. Where a learner has begun an
   * entry the run does not have yet (it is inside its Undo, or on its way),
   * the clock stops now and the record is made when that entry has come or
   * has been taken back; otherwise at once. `then` is given the record's id.
   */
  endSession: (then?: (id: string) => void) => void;
  /** Let a session that is waiting for an entry go on as if End had not been pressed. */
  keepRunning: () => void;
  /** Set while the session is being ended and an entry is still to come. */
  ending: Ending | null;

  setVital: (key: keyof NumericVitals, value: number, overSec?: number) => void;
  /**
   * Take vital signs over from the case, each by itself: they stay the
   * instructor's, whatever the case does with them, until `returnVitals`.
   * `label` opens the log's line. On a run with rules a number its patient
   * computes is held, and any other is set: there the case can still
   * change it.
   */
  takeVitals: (values: Partial<Record<ManualVital, number>>, overSec: number, label: string) => void;
  /** Give them back to the case: to where it has them going by now. */
  returnVitals: (keys: readonly ManualVital[], overSec: number) => void;
  setRhythm: (rhythm: Rhythm) => void;
  setCapnoShape: (shape: CapnoShape) => void;
  setPvcFrequency: (freq: PvcFrequency) => void;
  /** Set anesthesia-machine readings; each ramps over `overSec`. */
  setVent: (patch: Partial<Ventilation>, overSec?: number) => void;
  /** Hold inspired oxygen where it is (a supply fault), or let it follow
   *  the fresh gas flows again. */
  setFio2Held: (held: boolean) => void;
  /** Show or hide the machine tiles on the monitor. */
  setVentShown: (on: boolean) => void;
  setAgent: (agent: AnestheticAgent) => void;
  /** Set the neuromuscular block; each field ramps over `overSec`. */
  setNmb: (patch: Partial<NeuromuscularBlock>, overSec?: number) => void;
  /** Switch the monitor's patient category and its alarm limits. */
  setAlarmProfile: (profile: AlarmProfile) => void;
  /** One press of − or + on a vital's low or high alarm limit. */
  stepAlarmLimit: (vital: AlarmParam, side: AlarmSide, direction: -1 | 1) => void;
  /** Switch one vital's limit alarms off or back on. */
  setAlarmOff: (vital: AlarmParam, off: boolean) => void;
  /** Let learners operate the alarm setup from their display, or not. */
  setLearnerAlarmSetup: (on: boolean) => void;
  /** Attach or remove the twitch monitor. */
  setTofAttached: (on: boolean) => void;
  /** Have the twitch monitor stimulate now. */
  measureTof: () => void;
  /** Set the inspired CO2 (rebreathing), ramping over `overSec`. */
  setFico2: (target: number, overSec?: number) => void;
  /** Take the pulse away (PEA, pulseless VT) or give it back. */
  setPulseless: (on: boolean) => void;
  /** Change ECG morphology; the ST level ramps over `overSec`. */
  setEcg: (patch: EcgMorphology, overSec?: number) => void;
  /**
   * Take the patient back to the scenario's starting state, the numbers
   * ramping over `overSec` (the engine's `returnToStart`). On a run with
   * rules it is sent to the session as a control like any other, and the
   * session refuses it for a patient that writes to the monitor itself:
   * see `returnsToStart`.
   */
  returnToStart: (overSec?: number) => void;
  triggerEvent: (eventId: string) => void;
  /**
   * Add an instructor-improvised event to the running session. Ad-hoc events
   * are fire-when-ready only — the Omit keeps autoAtSec and rubric links out
   * at the type level. Returns the generated event id, or null if no session
   * is loaded.
   */
  addAdhocEvent: (event: Omit<ScenarioEvent, 'id' | 'autoAtSec' | 'actionIds'>) => string | null;
  /** Pin which event "next up" and the N hotkey point at (null clears). */
  pinNextEvent: (eventId: string | null) => void;
  setPhase: (phaseId: string) => void;
  /**
   * Mark an expected action, or with `pending` take its mark back.
   *
   * On a run with rules a mark stands: the rules do not mark the action
   * again while it does. Taking a mark back there hands the action back to
   * the rules when the mark was the instructor's own and the rules had not
   * judged the action: they kept judging while it stood, so a verdict they
   * reached meanwhile is applied now. When the mark was the rules', or the
   * rules had judged the action before the instructor marked it, the
   * action is left unmarked for the rest of the run, and the instructor is
   * told so. A mark starts a waiting case and lets a held clock run;
   * taking one back on a run with rules does neither. Taken back while the
   * clock runs, the mark goes at the session's next step, and a second tap
   * before then (a double click) is not sent again.
   */
  markAction: (actionId: string, status: ActionStatus) => void;
  addNote: (text: string) => void;
  /** Send a prepared result (scenario `results`) to the displays' Extras screen. */
  releaseResult: (resultId: string) => void;
  /** Send a result typed during the session. */
  addAdhocResult: (panel: Omit<ResultPanel, 'id'>) => void;
  /** Take a released result off the displays. */
  retractResult: (releaseId: string) => void;
  setAlarmsSilenced: (silenced: boolean) => void;
  /** The monitor's Silence key: acknowledge the alarms active now. */
  acknowledgeAlarms: () => void;
  setAutoEvents: (on: boolean) => void;
  /** Show or hide the patient pre-brief on student displays before the start. */
  setPreBrief: (on: boolean) => void;
  skipAhead: (sec: number) => void;
  cycleNibp: () => void;
  setArtLine: (on: boolean) => void;
  /** Add or remove the V5 lead on the monitor. */
  setV5Lead: (on: boolean) => void;
  /** Set how much the case's rules do by themselves. Only on a run with rules. */
  setRulesLevel: (level: RulesLevel) => void;
  /** Do what the rules suggested, or pass it over. Only on a run with rules. */
  answerSuggestion: (id: string, accept: boolean) => void;
  /**
   * Tell the case's patient that something has happened to it, by one of
   * the names that patient takes (the names a rule's `signal` uses). An
   * instructor's input like any other: it is written in the record and
   * runs again when the record does. Only on a run with rules; a patient
   * that takes no such signal refuses it.
   */
  signalPatient: (name: string, value?: number) => void;
  /**
   * Let go a number the instructor is holding: it goes back to the
   * patient's own over `overSec`. Only on a run with rules, and only a
   * number its patient computes can be held; with nothing held the
   * session refuses it.
   */
  releaseVital: (key: keyof NumericVitals, overSec?: number) => void;

  teardown: () => void;
}

/** A session being ended that waits for what a learner had begun to enter. */
export interface Ending {
  /** Who it is waiting for, and when each began, seconds of session time. */
  open: { from: string; atSec: number }[];
  /** It should have been here by now. */
  overdue: boolean;
  /** The case's own rules ended it: there is no going back to it. */
  byRules: boolean;
}

/** An entry comes at the end of its two seconds of Undo. Past this, on the
 *  wall clock, the instructor is told that it has not. */
export const ENTRY_DUE_MS = HOLD_MS + 1500;
/** How long an ended run goes on answering its stations once its page has
 *  gone on to the debrief: an answer that was lost is asked for again. */
export const ANSWER_MS = 10_000;

let tickHandle: ReturnType<typeof setInterval> | null = null;
let channel: SyncChannel | null = null;
/** The session, on a run with rules. */
let run: RulesRun | null = null;
/** The line to the run's learner stations, when it takes any. */
let stationLine: LineEnd<HostMessage, StationMessage> | null = null;
/** Stops this run hearing its line: what comes on it later is not for the next. */
let stopHearing: (() => void) | null = null;
/** The last message taken from each station, by its own count. */
const stationSeen = new Map<string, number>();
/** What listens at the instructor's pad (see `learnerPad`). */
const padHandlers = new Set<(message: HostMessage) => void>();
/** The last message taken from the pad, by its own count. */
let padSeen = 0;
/** The institution account that started this run, whichever control did it:
 *  the record is that one's. Null when nobody was signed in then, or it is
 *  not known; undefined until it has started. */
let startedBy: string | null | undefined;
/** The program that account started it for, as it stood at that moment. */
let startedFor: SessionProgram | undefined;
/**
 * Tell the instructor's pad something. It hears it after the call that
 * caused it has returned, as a station hears its line: a station's sender
 * is not written to be answered in the middle of sending.
 */
function toPad(message: HostMessage): void {
  if (padHandlers.size === 0) return;
  queueMicrotask(() => {
    for (const handler of padHandlers) handler(message);
  });
}
/** The pad's name as a sender: the prefix of what it numbers. A
 *  station's refusals are matched by that prefix, so a station's own name
 *  is never this. */
export const PAD_DEVICE = 'instructor';
/**
 * Marks taken back while the clock runs and not carried out yet, by
 * action: the session time each was sent at. Such a clearing waits for
 * the session's next step, or for the clock to be held; until then the
 * row still shows the mark.
 */
const clearing = new Map<string, number>();
/** What stations were last told of the clock: the second, and the state. */
let lastStationTick = '';
/** What stations were last told of the case's devices. */
let lastStationDevices = '';
/** What of the run was last kept for a reload: how many inputs, and when. */
let keptInputs = -1;
let keptAtMs = 0;
/** The session second of the last copy that was kept. */
let keptAtSec = 0;
/** Keeps the run now; set by the store. */
let keepNow: () => void = () => {};
/** A copy is on its way to the browser's spare room. Until it is there, no
 *  sender is told that what it sent is in. */
let keeping: Promise<void> | null = null;
const dropKept = () => {
  keeping = null;
  clearKeptRun();
};
const onceKept = (then: () => void): void => {
  if (keeping) void keeping.then(then);
  else then();
};

/**
 * Keep the run as it stands at this moment. The page calls this as it is
 * left (`pagehide`), so that a reload brings the run back at the step it
 * had reached; without it a run comes back where it was last kept, which
 * is at most a couple of seconds earlier.
 */
export function keepRunForReload(): void {
  keepNow();
}
/** Whether learners could operate the alarm setup on the last run that could offer it. */
let alarmSetupLiked = true;
let lastAdvanceMs = 0;
let lastPublishMs = 0;
/** What was last told on a run with rules: the half second, and the status. */
let lastTold = '';
/** A control has been sent that the session carries out on its next step. */
let dirty = false;

/** The version of the case this run was loaded with: when it was saved here, and what it says;
 *  undefined for a case that is not in this device's library, or not as it
 *  was loaded. */
let loadedVersion: { savedAtIso: string; print: string } | undefined;

/** The attempt's word for its results on the displays (`forDisplays`):
 *  new with each attempt, the same for a run brought back after a reload. */
let displayTag = '';

/** What the instructor has done to a run that has not started, to do again
 *  on another kind of session (`changeSession`). */
let setup: (() => unknown)[] = [];
/** How the run stood before any of it. */
let atFirst: SetupStand | null = null;
/** Something was done before a reload that cannot be done again: `setup` does not have it. */
let setupBefore = false;
/** The key this attempt's stations join by, kept while the station is off:
 *  one that has joined is still joined when it is turned on again. */
let attemptSecret: string | null = null;
/** The session is being ended: since when, on the wall clock, and what is
 *  to be done with its record. */
let closing: { sinceMs: number; byRules: boolean; then?: (id: string) => void } | null = null;
/** Set while a session takes another's place before the start: the displays
 *  and the screen are told once, when it stands as the old one did. */
let changing = false;
/** Set while a setup is tried on a session nobody sees: nothing is told to
 *  a screen, a display or a station, and refusals are counted. */
let trying: { engine: SimulationEngine; refused: number } | null = null;
/** The run is a try (`tryRun` in the store): it is not kept and leaves no record. */
let aTry = false;
/** How many controls the session has refused: one that was is not part of
 *  the setup, and is not to be done after all on another kind of session. */
let refusals = 0;

/** What an instructor may still do to a session that is being ended: mark
 *  and note what has happened, and nothing that would make more happen. */
const whileEnding = (input: RunInput): boolean =>
  input.type === 'mark_action' || input.type === 'clear_mark' || (input.type === 'command' && input.command.name === 'add_note');

/** An entry's author in a sentence. */
const author = (from: string, by: LogSource) => (by.via === 'voice' ? 'the instructor' : from);
const lateEntry = (from: string) => `An entry from ${from} came after the session had ended. It is not in the record.`;
const notReceived = (from: string, atSec: number) =>
  `${from[0].toUpperCase()}${from.slice(1)} began an entry at ${formatClock(atSec)} that was not received before the session was ended. It is not in the record.`;

const tooLate = (from: string) => `An entry from ${from} came as the session was being ended. It is not in the record.`;

/** What each station was told came to nothing, of the last message it sent.
 *  An answer can be lost, and an acknowledgement alone reads as "it is in":
 *  the message sent again is answered as it was at first, also after a
 *  reload of this page. */
const turned = new Map<string, StationOut[]>();
/** The entries whose loss the instructor has been told of. */
const toldLost = new Set<string>();
/** Who had an entry missing from the record as it was made, in the order of their numbers. */
let missing: LogSource[] = [];

/**
 * Answer one message of a station. It is handed on once, by the station's
 * own count, and acknowledged whether or not it counts, so that the station
 * stops sending it. What did not count is said first: a station takes the
 * acknowledgement for its entry being in.
 */
function answer(
  line: LineEnd<HostMessage, StationMessage>,
  seen: Map<string, number>,
  away: Map<string, StationOut[]>,
  message: Extract<StationMessage, { t: 'input' }>,
  take: () => StationOut[],
): void {
  const { device, seq } = message;
  if (seq > (seen.get(device) ?? 0)) {
    seen.set(device, seq);
    // First: taking one keeps the run, and what is kept is of this message.
    away.delete(device);
    const outs = take();
    if (outs.length > 0) away.set(device, outs);
  }
  const outs = seq === seen.get(device) ? away.get(device) : undefined;
  if (outs) line.send({ t: 'out', outs });
  onceKept(() => line.send({ t: 'ack', device, seq }));
}

/** Of what was turned away, the entries nobody has been told of yet. */
const newlyLost = (outs: readonly StationOut[], told: Set<string>): number => {
  const refs = new Set(outs.flatMap((out) => (out.type === 'refused' && out.ref !== undefined ? [entryOf(out.ref)] : [])));
  const fresh = [...refs].filter((ref) => !told.has(ref));
  for (const ref of fresh) told.add(ref);
  return fresh.length;
};

/**
 * The page has gone on from an ended run. Its line is kept a moment more,
 * to say again what a station did not hear: that its last message is in,
 * or that one came too late. Nothing is added to the record.
 */
function answerOn(line: LineEnd<HostMessage, StationMessage>, ended: RulesRun): void {
  const seen = new Map(stationSeen);
  const away = new Map(turned);
  const told = new Set(toldLost);
  const coming = missing;
  const reason = ended.shut ?? 'the case had ended';
  line.onMessage((message) => {
    if (message.t === 'hello') return line.send({ t: 'tick', elapsedSec: ended.elapsedSec, state: 'ended' });
    answer(line, seen, away, message, () => {
      const outs = turnedAway(message.actions, ended.elapsedSec, reason);
      if (newlyLost(outs, told) > 0) toast(lateEntry(sourceName(ended.log(), { via: 'touch', by: message.device }, coming)), 'error');
      return outs;
    });
  });
  setTimeout(() => line.close(), ANSWER_MS);
}

const standOf = (engine: SimulationEngine): SetupStand => ({
  snapshot: engine.snapshot(),
  events: engine.getEvents(),
  nextEventId: engine.getPinnedNextEventId(),
  machine: { shown: engine.getVentShown(), ...Object.fromEntries(VENT_KEYS.map((key) => [key, engine.getVentTarget(key)])) },
});

/** The half second of session time a snapshot stands in, and its status. */
const moment = (snapshot: SimSnapshot) => `${snapshot.status}:${Math.floor(snapshot.elapsedSec / (TICK_MS / 1000))}`;

export const useControllerStore = create<ControllerState>((set, get) => {
  /** Whose run it is, once: that of the account that has it as it starts.
   *  What is set up before belongs to nobody yet. */
  const noteStart = () => {
    if (startedBy !== undefined || !get().engine || waiting()) return;
    startedBy = uploadsAs();
    startedFor = programNow(startedBy);
    set({ startedBy, startedFor });
  };

  const publish = () => {
    if (changing) return;
    noteStart();
    if (run) {
      const snapshot = run.snapshot();
      set({
        snapshot,
        rules: { level: run.level, byHand: run.pack.byHand === true, suggestions: run.suggestions(), events: run.eventStanding(), spoken: [...run.spoken()], endedBy: run.endedBy },
        patient: { facts: run.facts(), held: run.heldVitals() },
        returnsToStart: run.returnsToStart,
      });
      // A display is not offered the alarm setup on a run with rules: what
      // it asked for would have to be recorded as the learner's.
      channel?.send({ type: 'snapshot', snapshot: forDisplays({ ...snapshot, learnerAlarmSetup: false }, displayTag) });
      lastPublishMs = Date.now();
      lastTold = moment(snapshot);
      dirty = false;
      return;
    }
    const { engine } = get();
    if (!engine) return;
    const snapshot = engine.snapshot();
    set({ snapshot });
    // The channel sends displays the monitor fields only, whatever is passed
    // here — see createSyncChannels and sync/displaySnapshot.ts.
    channel?.send({ type: 'snapshot', snapshot: forDisplays(snapshot, displayTag) });
  };

  const withEngine = (fn: (engine: SimulationEngine) => void) => {
    if (trying) return fn(trying.engine);
    const { engine } = get();
    if (!engine) return;
    fn(engine);
    publish();
  };

  /** What the session said back: a control it would not carry out is told
   *  to the instructor, and what is a learner's to see goes to the
   *  stations. Marks, vitals and the rest stay here. */
  const heard = (outs: BrainOut[]) => {
    for (const out of outs) if (out.type === 'override_refused') toast(`Not done: ${out.reason}.`, 'error');
    if (!stationLine || !run) return;
    const cast = run.pack.cast ?? {};
    const shown = forStation(outs, (speaker) => listed(cast, speaker)?.label);
    if (shown.length > 0) toStations({ t: 'out', outs: shown });
  };

  /** Tell the stations, and the instructor's pad, the same thing. */
  const toStations = (message: HostMessage) => {
    stationLine?.send(message);
    toPad(message);
  };

  /** Keep where the run stands, in this tab, for a reload of the page. */
  const keepRun = () => {
    // A try is not kept for a reload: the draft it runs is the editor's.
    if (!run || aTry) return;
    const place = run.place();
    if (!place) return dropKept();
    const { sessionId, sessionCode, stationSecret, stationsHere, displaysHere } = get();
    const written = writeKeptRun({
      scenarioId: run.pack.scenario.id,
      packId: run.pack.id,
      packVersion: run.pack.version,
      scenarioPrint: scenarioPrint(run.pack.scenario),
      sessionId,
      sessionCode,
      stationSecret,
      ...(run.mode === 'practice' ? {} : { mode: run.mode }),
      ...(stationsHere ? { stationsHere: true as const } : {}),
      ...(displaysHere ? { displaysHere: true as const } : {}),
      ...place,
      ...(closing && !closing.byRules ? { ending: true as const } : {}),
      stationSeen: Object.fromEntries(stationSeen),
      ...(turned.size > 0 ? { turned: Object.fromEntries(turned) } : {}),
      ...(padSeen > 0 ? { padSeen } : {}),
      ...(alarmSetupLiked ? {} : { learnerAlarmsOff: true as const }),
      displayTag,
      ...(startedBy ? { startedBy } : {}),
      ...(startedFor ? { program: startedFor } : {}),
    });
    keptInputs = place.inputLog.length;
    keptAtMs = Date.now();
    const at = run.elapsedSec;
    const told = (kept: boolean) => {
      if (kept) keptAtSec = at;
      const since = kept ? null : keptAtSec;
      if (get().notKeptSinceSec !== since) set({ notKeptSinceSec: since });
    };
    keeping = null;
    if (typeof written === 'boolean') return told(written);
    const mine: Promise<void> = written.then((kept) => {
      // Another copy, or another run, has come since: that one's to tell.
      if (keeping !== mine) return;
      keeping = null;
      told(kept);
    });
    keeping = mine;
  };
  keepNow = keepRun;

  /**
   * The session took something: kept at once. What a learner did is kept
   * with its number before the sender is told, because once told it does not
   * send it again: a page that died in between would have lost it. Where it
   * cannot be kept at all the sender is told all the same: it sends one
   * message at a time, and would be held up from then on. The instructor is
   * told instead (`notKeptSinceSec`).
   */
  const taken = () => {
    dirty = true;
    keepRun();
  };

  /** A run being ended is over for the learners: they begin nothing new. */
  const toldState = (): RunState => (closing ? 'ended' : (run?.state ?? 'ended'));

  /** Tell the stations how the case's devices stand, where it has any:
   *  whole, when one has changed, and again whenever the clock is said
   *  again (a station has joined, the run has come back). */
  const tellDevices = (force: boolean) => {
    if (!stationLine || !run) return;
    const devices = run.devices();
    if (devices.length === 0) return;
    const now = JSON.stringify(devices);
    if (!force && now === lastStationDevices) return;
    lastStationDevices = now;
    toStations({ t: 'devices', devices });
  };

  /** Tell the stations the clock: each second of session time, and when
   *  the session starts, holds or ends. */
  const tickStations = (force = false) => {
    if (!stationLine || !run) return;
    tellDevices(force);
    const now = `${toldState()}:${Math.floor(run.elapsedSec)}`;
    if (!force && now === lastStationTick) return;
    lastStationTick = now;
    toStations({ t: 'tick', elapsedSec: run.elapsedSec, state: toldState() });
    // With the clock, each second: a station that missed a change has the
    // devices as they stand a second later, and is not left waiting.
    if (!force) tellDevices(true);
  };

  /**
   * Hand the session one message, and say what of it came to nothing: an
   * acknowledgement only says that it arrived.
   */
  const hand = (message: Extract<StationMessage, { t: 'input' }>, by: string, via: InputSource): StationOut[] => {
    if (!run) return [];
    const { shut } = run;
    const took = run.post(message.actions, by, via);
    if (took > 0) taken();
    if (took === message.actions.length) return [];
    const not = took === 0 ? message.actions : message.actions.filter((action) => !learnerActionSchema.safeParse(action).success);
    const outs = turnedAway(not, run.elapsedSec, shut ?? 'it could not be read');
    // Something entered that the record does not have: the instructor is
    // told, and so is the record while there is still one to be made.
    if (closing || run.state === 'ended') {
      // Its number is its own only once it is in the list: gone back to, the
      // case can give the next one to another station.
      const from = author(run.state === 'ended' || run.log().some((l) => l.from?.by === by) ? nameOf({ via, by }) : 'a learner station', { via, by });
      if (newlyLost(outs, toldLost) > 0) {
        const text = closing ? tooLate(from) : lateEntry(from);
        if (closing) run.send([{ type: 'command', command: { name: 'add_note', text } }]);
        toast(text, 'error');
      }
    }
    return outs;
  };

  /** What the instructor calls a sender: the number it has, or will have, in the record's list. */
  const nameOf = (from: LogSource): string =>
    run ? sourceName(run.log(), from, [...run.waitingSources(), ...run.openEntries(), ...missing]) : '';

  /** What is still to come before the record can be made; once nothing is,
   *  makes it. */
  const settle = () => {
    if (!run || !closing) return;
    const open = run.openEntries();
    if (open.length === 0) {
      const { then } = closing;
      const id = get().endAndArchive();
      if (id) then?.(id);
      return;
    }
    const overdue = Date.now() - closing.sinceMs >= ENTRY_DUE_MS;
    const was = get().ending;
    if (was && was.open.length === open.length && was.overdue === overdue) return;
    set({
      ending: {
        open: open.map((entry) => ({ from: nameOf(entry), atSec: entry.atSec })),
        overdue,
        byRules: closing.byRules,
      },
    });
  };

  /** Stop the clock and wait for what the learners had begun. */
  const close = (byRules: boolean, then?: (id: string) => void) => {
    if (!run || closing) return;
    closing = { sinceMs: Date.now(), byRules, then };
    run.close(true);
    settle();
    // Kept as ending: a reload does not take the end back.
    keepRun();
    tickStations(true);
  };

  /**
   * One message from a learner station (`answer`).
   */
  const fromStation = (message: StationMessage) => {
    if (!stationLine || !run) return;
    if (message.t === 'hello') {
      if (run.view) stationLine.send({ t: 'view', view: run.view });
      tickStations(true);
      return;
    }
    answer(stationLine, stationSeen, turned, message, () => hand(message, message.device, 'touch'));
    settle();
  };

  /**
   * One message from the instructor's pad: as from a station, except that
   * what it hears back stays at the pad, and its actions are the
   * instructor's entry of what the learners did.
   */
  const fromPad = (message: StationMessage) => {
    if (!stationLine || !run) return;
    if (message.t === 'hello') {
      if (run.view) toPad({ t: 'view', view: run.view });
      toPad({ t: 'tick', elapsedSec: run.elapsedSec, state: toldState() });
      if (run.devices().length > 0) toPad({ t: 'devices', devices: run.devices() });
      return;
    }
    if (message.seq > padSeen) {
      padSeen = message.seq;
      const outs = hand(message, run.instructor, 'voice');
      if (outs.length > 0) toPad({ t: 'out', outs });
    }
    onceKept(() => toPad({ t: 'ack', device: message.device, seq: message.seq }));
    settle();
  };

  /** Send the session what the instructor did. */
  const sendRun = (...inputs: RunInput[]) => {
    if (!run || run.state === 'ended') return;
    if (closing && !inputs.every(whileEnding)) {
      toast('The session is ending.', 'error');
      return;
    }
    if (trying) {
      trying.refused += run.send(inputs).filter((out) => out.type === 'override_refused').length;
      return;
    }
    const outs = run.send(inputs);
    refusals += outs.filter((out) => out.type === 'override_refused').length;
    heard(outs);
    publish();
    tickStations();
    // While the clock runs the session carries a control out on its next
    // step: the tick after this one tells the screen and the displays. It
    // is kept now, so that a page that dies before then does not lose it.
    taken();
  };
  const command = (c: InstructorCommand) => sendRun({ type: 'command', command: c });

  /** Firing an event or marking an action is live-session work on a run
   *  with rules too: it starts a case that has not started and lets a held
   *  clock run. */
  /** What such a run does not offer, in its own words. */
  const notHere = () => (run?.pack.byHand ? WITH_STATION : WITH_RULES);

  const live = (action: FacultyAction) => {
    if (!run) return;
    // Being ended, its clock stays where it is.
    if (closing) sendRun(action);
    else if (run.state === 'waiting') sendRun({ type: 'start' }, action);
    else if (run.state === 'paused') sendRun({ type: 'resume' }, action);
    else sendRun(action);
  };

  /** One control: on the engine when faculty run the case by hand, sent to
   *  the session when the rules are on. */
  const control = (direct: (engine: SimulationEngine) => void, withRules: () => void) => {
    const again = () => (run ? withRules() : withEngine(direct));
    const before = refusals;
    again();
    if (refusals === before) remember(again);
  };

  /** What a run without rules has nothing for: counted while a setup is
   *  tried, so that it is said before it is lost. */
  const notByHand = () => {
    if (trying) trying.refused += 1;
  };

  /** Told to the instructor, but not again as a setup is done again. */
  const say = (what: string) => {
    if (!trying) toast(what, 'error');
  };

  const waiting = () => (run ? run.state === 'waiting' : get().engine?.getStatus() === 'idle');
  /** Before the start, what is done is kept to be done again. */
  const remember = (again: () => unknown) => {
    if (!trying && waiting()) setup.push(again);
  };

  /** What the instructor did before a reload, as the run's own record has
   *  it, to do again: by the same controls, so it comes to the same and what
   *  was undone stays undone. Null for what no control here does. */
  const againFrom = (done: FacultyAction): (() => unknown) | null => {
    const to = get();
    if (done.type === 'set_phase') return () => to.setPhase(done.phaseId);
    if (done.type === 'signal') return () => to.signalPatient(done.name, done.value);
    if (done.type !== 'command') return null;
    const c = done.command;
    switch (c.name) {
      case 'set_vital':
      case 'hold_vital':
        return () => to.setVital(c.key, c.value, c.overSec ?? 0);
      case 'release_vital':
        return () => to.releaseVital(c.key, c.overSec ?? 0);
      case 'set_rhythm':
        return () => to.setRhythm(c.rhythm);
      case 'set_capno_shape':
        return () => to.setCapnoShape(c.shape);
      case 'set_pvc_frequency':
        return () => to.setPvcFrequency(c.frequency);
      case 'set_ecg':
        return () => to.setEcg(c.patch, c.overSec ?? 0);
      case 'set_pulseless':
        return () => to.setPulseless(c.on);
      case 'set_fico2':
        return () => to.setFico2(c.value, c.overSec ?? 0);
      case 'return_to_start':
        return () => to.returnToStart(c.overSec ?? 0);
      case 'set_vent':
        return () => to.setVent(c.patch, c.overSec ?? 0);
      case 'set_fio2_held':
        return () => to.setFio2Held(c.held);
      case 'set_vent_shown':
        return () => to.setVentShown(c.on);
      case 'set_agent':
        return () => to.setAgent(c.agent);
      case 'set_nmb':
        return () => to.setNmb(c.patch, c.overSec ?? 0);
      case 'set_tof_attached':
        return () => to.setTofAttached(c.on);
      case 'measure_tof':
        return () => to.measureTof();
      case 'cycle_nibp':
        return () => to.cycleNibp();
      case 'set_art_line':
        return () => to.setArtLine(c.on);
      case 'set_v5_lead':
        return () => to.setV5Lead(c.on);
      case 'set_alarm_profile':
        return () => to.setAlarmProfile(c.profile);
      case 'step_alarm_limit':
        return () => to.stepAlarmLimit(c.vital, c.side, c.direction);
      case 'set_alarm_off':
        return () => to.setAlarmOff(c.vital, c.off);
      case 'set_alarms_silenced':
        return () => to.setAlarmsSilenced(c.on);
      case 'acknowledge_alarms':
        return () => to.acknowledgeAlarms();
      case 'set_learner_alarm_setup':
        return () => to.setLearnerAlarmSetup(c.on);
      case 'add_event':
        return () => to.addAdhocEvent(c.event);
      case 'pin_next_event':
        return () => to.pinNextEvent(c.eventId);
      case 'add_note':
        return () => to.addNote(c.text);
      case 'set_auto_events':
        return () => to.setAutoEvents(c.on);
      case 'set_pre_brief':
        return () => to.setPreBrief(c.on);
      case 'release_result':
        return () => to.releaseResult(c.resultId);
      case 'add_result':
        return () => to.addAdhocResult(c.panel);
      case 'retract_result':
        return () => to.retractResult(c.releaseId);
    }
  };

  /** Does the setup again on a session, telling nobody; returns how much of it was refused. */
  const setUp = (engine: SimulationEngine, on: RulesRun | null): number => {
    const was = run;
    run = on;
    trying = { engine, refused: 0 };
    try {
      for (const again of setup) again();
      return trying.refused;
    } finally {
      trying = null;
      run = was;
    }
  };

  /** Keep a finished session, once: on this device, and in the institution
   *  archive when there is one. `sessionId` is then what it is kept under. */
  const keep = (archive: ArchivedSession): string => {
    // The one door a finished run's record goes through. A try makes none:
    // nothing in the archive, nothing queued for upload, its ratings
    // dropped, and whatever this tab has kept of another run left alone.
    if (aTry) {
      discardAssessment(archive.sessionId);
      return archive.sessionId;
    }
    // Pin the archive to the cloud version row of the case as it was loaded,
    // while that is the version last pushed. One saved since, by an edit or
    // from the cloud, is not the case that ran: then nothing is pinned
    // (nor for bundled scenarios and unsynced edits).
    const versionId = cloudEligible() ? pinnedVersionId(archive.scenario.id, loadedVersion) : null;
    // The ratings made during the run go into its record; the scale they
    // are on is in the archived scenario.
    const assessment = archive.scenario.assessment ? takeAssessment(archive.sessionId) : undefined;
    const sessionId = freeSessionId(archive.sessionId);
    // Whoever has the device by now, it is for the account that started it,
    // unless that one turned out not to be faculty's. Where that is not
    // known, it is uploaded only when somebody says it is theirs.
    const facultyId = startedBy === useAuthStore.getState().user?.id ? uploadsAs() : startedBy;
    const result = archiveSession({
      ...archive,
      ...(sessionId === archive.sessionId ? {} : { sessionId, snapshot: { ...archive.snapshot, sessionId } }),
      sessionCode: get().sessionCode,
      ...(facultyId ? { facultyId } : {}),
      ...(facultyId && startedFor ? { program: startedFor } : {}),
      ...(versionId !== null ? { scenarioVersionId: versionId } : {}),
      ...(assessment ? { assessment } : {}),
    });
    set({
      sessionId,
      archivedEndIso: archive.endedAtIso,
      archiveWarning: result.ok
        ? null
        : 'Not saved: this device could not store it. Open the debrief to export it or save it again.',
    });
    // Cloud is additive and non-blocking: the debrief navigation must not wait.
    if (facultyId) {
      enqueue('session', sessionId);
      void drain();
    }
    pushSaved(result.alsoSaved ?? []);
    // A finished run is in the archive: there is nothing left to resume.
    dropKept();
    // It gave up its room in the tab, which the record may need.
    if (!result.ok) holdInTab();
    return sessionId;
  };

  return {
    engine: null,
    snapshot: null,
    sessionId: '',
    sessionCode: '',
    archivedEndIso: null,
    archiveWarning: null,
    startedBy: undefined,
    startedFor: undefined,
    ending: null,
    syncHealth: [],
    rules: null,
    patient: null,
    coaching: null,
    stationSecret: null,
    stationsHere: false,
    displaysHere: false,
    resumed: false,
    notKeptSinceSec: null,
    returnsToStart: true,
    tryRun: false,

    sessionLog: () => run?.log() ?? get().engine?.getFullLog() ?? [],

    learnerPad: () => {
      if (!stationLine || !run) return null;
      const mine = new Set<(message: HostMessage) => void>();
      return {
        send: (message) => fromPad(message),
        onMessage: (handler) => {
          mine.add(handler);
          padHandlers.add(handler);
          return () => {
            mine.delete(handler);
            padHandlers.delete(handler);
          };
        },
        close: () => {
          for (const handler of mine) padHandlers.delete(handler);
          mine.clear();
        },
      };
    },

    loadScenario: (scenario, code, rules, attempt, asTry = false) => {
      // The instructor's settings carry over from the run this replaces (a
      // Reset, a scenario switch): read before teardown, which drops it.
      // Auto-fire defaults off in the controller (the instructor is the
      // pacemaker on a timed lab day); the pre-brief defaults to not shown;
      // learners may operate the alarm setup by default.
      const was = get().engine;
      const carried = {
        autoEvents: was?.getAutoEventsEnabled() ?? false,
        preBrief: was?.getPreBriefEnabled() ?? false,
        // A run that takes a station cannot offer it, and has no word on it.
        learnerAlarmSetup: run ? alarmSetupLiked : (was?.getLearnerAlarmSetup() ?? true),
      };
      alarmSetupLiked = rules?.resume ? rules.resume.learnerAlarmsOff !== true : carried.learnerAlarmSetup;
      // On the same attempt what the instructor did is done again, these
      // among it; what a case's own timeline had set is the case's.
      if (attempt) carried.autoEvents = carried.preBrief = false;
      get().teardown();
      aTry = asTry;
      set({ tryRun: asTry });
      attemptSecret = attempt?.stationSecret ?? null;
      const head = getVersionHistory(scenario.id)[0];
      const print = scenarioPrint(scenario);
      loadedVersion = head && scenarioPrint(head.scenario) === print ? { savedAtIso: head.savedAtIso, print } : undefined;
      if (!rules || (rules.pack.byHand && !rules.resume)) {
        if (carried.autoEvents) setup.push(() => get().setAutoEvents(true));
        if (carried.preBrief) setup.push(() => get().setPreBrief(true));
      }
      // The sessionId (archive key) is always fresh; a passed code reuses the
      // sync channel so student displays from the previous run reconnect on
      // the next snapshot without re-joining ("Run next student").
      const freshSessionId = attempt?.sessionId ?? newSessionId();
      // What the tab keeps beside a run (ratings, ticks) keeps nothing of a try.
      noteTry(asTry ? freshSessionId : null);
      const trimmed = code?.trim().toUpperCase() ?? '';
      const freshSessionCode = isValidSessionCode(trimmed) ? trimmed : freshSessionId;
      // A run that is not being brought back replaces whatever was kept.
      // A try replaces nothing: a run this tab has kept is still there after it.
      if (!rules?.resume && !asTry) dropKept();
      startedBy = rules?.resume?.started ? (rules.resume.startedBy ?? null) : undefined;
      startedFor = startedBy ? rules?.resume?.program : undefined;
      set({ startedBy, startedFor });
      if (!asTry) openRun({ caseId: scenario.id, code: rules?.resume?.sessionCode ?? freshSessionCode });
      if (rules) {
        // The pack's scenario, the pack's own timeline: the case decides
        // whether its authored events fire on the clock.
        // A run brought back after a reload is the same session: its id (the
        // archive's key), its code and its stations' key are the ones it had.
        const kept = rules.resume;
        const behind = kept !== undefined && keptRunIsBehind();
        const sessionId = kept?.sessionId ?? freshSessionId;
        const sessionCode = kept?.sessionCode ?? freshSessionCode;
        displayTag = kept?.displayTag ?? attempt?.displayTag ?? attemptTag();
        const session = new RulesRun(
          rules.pack,
          sessionId,
          rules.level,
          useAuthStore.getState().user?.id ?? 'faculty',
          rules.view ?? null,
          kept ? placeOf(kept) : undefined,
          // A run brought back coaches as it did: its inputs were taken
          // under that level.
          kept ? (kept.mode ?? 'practice') : (rules.mode ?? 'practice'),
        );
        run = session;
        // How it stood at first, and, brought back before its start, what
        // was done to it, to be done again elsewhere.
        atFirst = standOf(kept ? new RulesRun(rules.pack, sessionId, rules.level, 'faculty').engine : session.engine);
        for (const entry of kept && !kept.started ? session.setup : []) {
          if (!('override' in entry) || entry.override.type === 'set_rules') continue;
          const again = againFrom(entry.override);
          if (again) setup.push(again);
          else setupBefore = true;
        }
        if (kept) for (const [device, seq] of Object.entries(kept.stationSeen)) stationSeen.set(device, seq);
        for (const [device, outs] of Object.entries(kept?.turned ?? {})) turned.set(device, outs);
        padSeen = kept?.padSeen ?? 0;
        // A run brought back tells its monitor where it did: a reload does
        // not open a run to other devices, or close it to them.
        // A try is told to this machine only: a draft opens no line to another device.
        const displaysHere = asTry || (kept ? kept.displaysHere === true : rules.displaysHere === true);
        channel = createSyncChannels(sessionCode, { here: displaysHere });
        // A display that joins late asks for the monitor at once. What a
        // display asks of the alarms is not taken on a run with rules.
        channel.onMessage((m) => {
          if (m.type === 'hello') publish();
        });
        channel.onStatus(() => set({ syncHealth: channel ? channel.getHealth() : [] }));
        // A case with something to lay out takes learner stations, joined
        // by a secret made for this run.
        // A run brought back keeps its stations where they were: a reload
        // does not open a run to other devices, or close it to them.
        const here = asTry || (kept ? kept.stationsHere === true : rules.stationsHere === true);
        let secret: string | null = null;
        if (session.view) {
          secret =
            kept?.stationSecret ?? attemptSecret ?? newStationSecret(crypto.getRandomValues(new Uint8Array(SECRET_LENGTH)));
          attemptSecret = secret;
          stationLine = hostEnd(sessionCode, secret, here);
          stopHearing = stationLine.onMessage(fromStation);
        }
        set({
          engine: session.engine,
          sessionId,
          sessionCode,
          syncHealth: channel.getHealth(),
          stationSecret: secret,
          stationsHere: here,
          displaysHere,
          coaching: session.mode,
          resumed: Boolean(kept),
        });
        // Taking a station does not change how the instructor likes to run
        // a case by hand. They are inputs too, so the record replays.
        if (!kept && rules.pack.byHand) {
          if (carried.autoEvents) heard(session.send([{ type: 'command', command: { name: 'set_auto_events', on: true } }]));
          if (carried.preBrief) heard(session.send([{ type: 'command', command: { name: 'set_pre_brief', on: true } }]));
        }
        // Said in the record, as an input like any other, so that the
        // record still replays.
        if (kept) {
          heard(session.send([{ type: 'command', command: { name: 'add_note', text: RESUMED_NOTE } }]));
          if (behind) heard(session.send([{ type: 'command', command: { name: 'add_note', text: GAP_NOTE } }]));
          if (!kept.started) setup.push(() => get().addNote(RESUMED_NOTE));
        }
        keepRun();
        if (typeof window !== 'undefined') window.addEventListener('pagehide', keepRunForReload);
        lastAdvanceMs = Date.now();
        tickHandle = setInterval(() => {
          const now = Date.now();
          heard(session.advance((now - lastAdvanceMs) / 1000));
          lastAdvanceMs = now;
          // The case's rules have ended it: keep the record, as End does.
          // At once, unless a learner is in the middle of an entry.
          if (session.endedBy !== null && session.state !== 'ended') close(true);
          settle();
          // Told at once after a control, each half second of session time,
          // and at least twice a second whatever the clock does.
          if (dirty || moment(session.snapshot()) !== lastTold || now - lastPublishMs >= TICK_MS) publish();
          tickStations();
          if (session.inputCount !== keptInputs || now - keptAtMs >= KEEP_EVERY_MS) keepRun();
        }, RULES_TICK_MS);
        publish();
        tickStations(true);
        if (kept?.ending) close(false);
        return;
      }
      const sessionId = freshSessionId;
      const sessionCode = freshSessionCode;
      displayTag = attempt?.displayTag ?? attemptTag();
      const engine = new SimulationEngine(scenario, sessionId, carried);
      atFirst = standOf(engine);
      channel = createSyncChannels(sessionCode, { here: asTry });
      const freshRequest = createRequestGate();
      // Late-joining student displays send 'hello' to get an immediate snapshot.
      channel.onMessage((m) => {
        if (m.type === 'hello') publish();
        // A learner operating the monitor's alarm setup on a display: the
        // only thing a display can change, checked and applied here so this
        // engine stays the single authority.
        if (m.type === 'monitor' && freshRequest(m.id) && applyMonitorRequest(engine, m.request)) publish();
      });
      channel.onStatus(() => set({ syncHealth: channel ? channel.getHealth() : [] }));
      set({ engine, sessionId, sessionCode, syncHealth: channel.getHealth(), displaysHere: asTry, stationsHere: asTry });
      tickHandle = setInterval(() => {
        engine.tick(TICK_MS / 1000);
        publish();
      }, TICK_MS);
      publish();
    },

    changeSession: (scenario, next, agreed = []) => {
      const { engine, sessionId, sessionCode, stationsHere, displaysHere } = get();
      if (!engine || !atFirst || !waiting()) return [];
      // A run kept to this machine stays kept to it, from rules to rules.
      const rules = next && run ? { ...next, stationsHere, displaysHere } : next;
      const session = rules ? new RulesRun(rules.pack, sessionId, rules.level, 'faculty', rules.view ?? null) : null;
      const on = session?.engine ?? new SimulationEngine(scenario, sessionId, { autoEvents: false });
      const fresh = standOf(on);
      const refused = setUp(on, session);
      const now = standOf(engine);
      const then = standOf(on);
      // A case's rules take a phase chosen before the start as it starts.
      if (session && now.snapshot.phaseId !== atFirst.snapshot.phaseId) {
        session.send([{ type: 'start' }]);
        session.advance(RULES_TICK_MS / 1000);
        then.snapshot = { ...then.snapshot, phaseId: on.snapshot().phaseId };
      }
      // And a phase one of them is still holding for its start is not lost:
      // the next session has been given it too.
      if (run && !run.pack.byHand) now.snapshot = { ...now.snapshot, phaseId: then.snapshot.phaseId };
      const lost = setupLost(atFirst, now, fresh, then);
      if (setupBefore) lost.push('what you set before the page was reloaded');
      if (refused > 0) lost.push('a change this kind of run does not take');
      if (lost.some((part) => !agreed.includes(part))) return lost;

      const done = setup;
      const attempt = { sessionId, displayTag, stationSecret: attemptSecret };
      changing = true;
      try {
        get().loadScenario(scenario, sessionCode, rules, attempt, aTry);
        setup = done;
        const { engine: built } = get();
        if (built) setUp(built, run);
      } finally {
        changing = false;
      }
      publish();
      keepRun();
      return [];
    },

    start: () => {
      control(
        (e) => e.start(),
        () => {
          if (run?.state === 'waiting') sendRun({ type: 'start' });
          else if (run?.state === 'paused') sendRun({ type: 'resume' });
        },
      );
    },
    pause: () =>
      control(
        (e) => e.pause(),
        () => {
          sendRun({ type: 'pause' });
          // The session takes what was waiting before it holds the clock.
          clearing.clear();
        },
      ),
    // Reset on a hand-run case discards the attempt and restarts the case:
    // a new session (a new archive id, so nothing of the attempt reaches a
    // record, and everything kept by session id starts empty: the ratings,
    // the ticked script lines, the drafts on the screen) on the same code,
    // so the displays carry on as at "Run next student"; and the
    // instructor's settings carry over the same way (Auto events, the
    // pre-brief, learners' alarm setup). Ending the session is how an
    // attempt is kept. A run with rules offers no Reset (3.3B, separate).
    reset: () => {
      if (run) {
        toast(notHere().reset, 'error');
        return;
      }
      const { engine, sessionId, sessionCode } = get();
      if (!engine) return;
      discardAssessment(sessionId);
      get().loadScenario(engine.scenario, sessionCode, undefined, undefined, aTry);
    },

    endAndArchive: () => {
      if (run) {
        // Ended already by its rules: the record is kept, and this is its id.
        if (run.state === 'ended') return get().sessionId;
        // One begun and not here is not waited for any longer. The record
        // says so: what it was is not known.
        const lost = run.openEntries();
        const notes = lost.map((entry) => notReceived(author(nameOf(entry), entry), entry.atSec));
        missing = [...run.waitingSources(), ...lost];
        for (const text of notes) run.send([{ type: 'command', command: { name: 'add_note', text } }]);
        closing = null;
        const archive = run.end(new Date().toISOString());
        // The last entry may be one that the case does not take.
        heard(run.lastWords.filter((out) => out.type === 'refused'));
        set({ ending: null });
        publish();
        tickStations(true);
        return keep(archive);
      }
      const { engine } = get();
      if (!engine) return null;
      // Ended and kept already.
      if (engine.getStatus() === 'ended') return get().sessionId;
      engine.end();
      publish();
      const snapshot = engine.snapshot();
      return keep({
        sessionId: snapshot.sessionId,
        // The effective scenario (authored + live-added events) keeps the
        // archive self-consistent with firedEventIds and the debrief log.
        scenario: engine.getEffectiveScenario(),
        // A live snapshot carries only a log tail; the archive gets the
        // full record so the debrief is complete.
        snapshot: { ...snapshot, log: engine.getFullLog() },
        endedAtIso: new Date().toISOString(),
        score: scoreSession(engine.scenario, snapshot.actions),
        history: engine.getHistory(),
      });
    },

    endSession: (then) => {
      if (run && run.state !== 'ended') return close(false, then);
      const id = get().endAndArchive();
      if (id) then?.(id);
    },

    keepRunning: () => {
      if (!run || !closing || closing.byRules) return;
      closing = null;
      run.close(false);
      lastAdvanceMs = Date.now();
      set({ ending: null });
      keepRun();
      tickStations(true);
    },

    // A number the case's patient computes is held, not set: the monitor
    // reads it until it is released, and the patient goes on underneath.
    setVital: (key, value, overSec = 3) =>
      control(
        (e) => e.setVital(key, value, overSec),
        () =>
          command({ name: run?.pack.kind.ownedVitals.includes(key) ? 'hold_vital' : 'set_vital', key, value, overSec }),
      ),
    takeVitals: (values, overSec, label) =>
      control(
        (e) => e.takeVitals(values, overSec, label),
        () => {
          // The systolic first: the diastolic is judged against it.
          for (const key of MANUAL_VITALS) if (values[key] !== undefined) get().setVital(key, values[key], overSec);
        },
      ),
    returnVitals: (keys, overSec) =>
      control(
        (e) => e.returnVitals(keys, overSec),
        () => {
          const held = run?.heldVitals().map((h) => h.key) ?? [];
          for (const key of keys) if (held.includes(key)) command({ name: 'release_vital', key, overSec });
        },
      ),
    setRhythm: (rhythm) => control((e) => e.setRhythm(rhythm), () => command({ name: 'set_rhythm', rhythm })),
    setCapnoShape: (shape) => control((e) => e.setCapnoShape(shape), () => command({ name: 'set_capno_shape', shape })),
    setPvcFrequency: (freq) =>
      control((e) => e.setPvcFrequency(freq), () => command({ name: 'set_pvc_frequency', frequency: freq })),
    setEcg: (patch, overSec = 0) =>
      control((e) => e.setEcg(patch, overSec), () => command({ name: 'set_ecg', patch, overSec })),
    setPulseless: (on) => control((e) => e.setPulseless(on), () => command({ name: 'set_pulseless', on })),
    setFico2: (target, overSec = 0) =>
      control((e) => e.setFico2(target, overSec), () => command({ name: 'set_fico2', value: target, overSec })),
    setVent: (patch, overSec = 0) =>
      control((e) => e.setVent(patch, overSec), () => command({ name: 'set_vent', patch, overSec })),
    setFio2Held: (held) => control((e) => e.setFio2Held(held), () => command({ name: 'set_fio2_held', held })),
    setVentShown: (on) => control((e) => e.setVentShown(on), () => command({ name: 'set_vent_shown', on })),
    setAgent: (agent) => control((e) => e.setAgent(agent), () => command({ name: 'set_agent', agent })),
    setNmb: (patch, overSec = 0) =>
      control((e) => e.setNmb(patch, overSec), () => command({ name: 'set_nmb', patch, overSec })),
    setAlarmProfile: (profile) =>
      control((e) => e.setAlarmProfile(profile), () => command({ name: 'set_alarm_profile', profile })),
    stepAlarmLimit: (vital, side, direction) =>
      control(
        (e) => e.stepAlarmLimit(vital, side, direction),
        () => command({ name: 'step_alarm_limit', vital, side, direction }),
      ),
    setLearnerAlarmSetup: (on) =>
      control((e) => e.setLearnerAlarmSetup(on), () => say(notHere().learnerAlarms)),
    setAlarmOff: (vital, off) =>
      control((e) => e.setAlarmOff(vital, off), () => command({ name: 'set_alarm_off', vital, off })),
    setTofAttached: (on) => control((e) => e.setTofAttached(on), () => command({ name: 'set_tof_attached', on })),
    measureTof: () => control((e) => e.measureTof(), () => command({ name: 'measure_tof' })),
    // Firing an event or marking an action is live-session work: if the
    // session hasn't started (or is paused), the tap also starts/resumes it —
    // faculty shouldn't need a separate Start press to react to the room.
    // Ended sessions are never restarted.
    triggerEvent: (eventId) =>
      control(
        (e) => {
          const status = e.getStatus();
          if (status === 'idle' || status === 'paused') e.start();
          e.triggerEvent(eventId);
        },
        () => live({ type: 'fire_event', eventId }),
      ),
    addAdhocEvent: (event) => {
      const engine = trying?.engine ?? get().engine;
      if (!engine) return null;
      const id = adhocEventId(engine.getEvents());
      const candidate = { ...event, id };
      // Zod at the boundary: the form pre-validates for friendly messages,
      // but the store is the choke point every caller goes through — an
      // invalid event would poison the archive (getEffectiveScenario must
      // stay scenarioSchema-valid for export/import and cloud pull).
      if (!eventSchema.safeParse(candidate).success) return null;
      if (run) {
        if (run.state === 'ended') return null;
        // The id the session will give it: the next free one, by the same
        // rule, which is the rule the session uses.
        const before = refusals;
        command({ name: 'add_event', event });
        if (refusals === before) remember(() => get().addAdhocEvent(event));
        return id;
      }
      if (!engine.addEvent(candidate)) return null;
      if (!trying) publish();
      remember(() => get().addAdhocEvent(event));
      return id;
    },
    pinNextEvent: (eventId) =>
      control((e) => e.pinNextEvent(eventId), () => command({ name: 'pin_next_event', eventId })),
    setPhase: (phaseId) => control((e) => e.setPhase(phaseId), () => sendRun({ type: 'set_phase', phaseId })),
    markAction: (actionId, status) =>
      control(
        (e) => {
          const simStatus = e.getStatus();
          if (simStatus === 'idle' || simStatus === 'paused') e.start();
          e.markAction(actionId, status);
        },
        () => {
          // An instructor's mark is one of the four. "pending" takes a mark
          // back, and is not live-session work: it is sent as it is, so it
          // does not start a waiting case or let a held clock run.
          if (status !== 'pending') {
            // A clearing after this is of this mark, not the last one again.
            clearing.delete(actionId);
            return live({ type: 'mark_action', actionId, status });
          }
          if (!run || run.state === 'ended') return;
          // A clearing sent while the clock ran and not carried out yet: the
          // row still shows the mark, so a second tap (a double click) is
          // the same tap again. Sent too, it would clear whatever the first
          // brings back, with nothing said.
          if (clearing.get(actionId) === run.elapsedSec) return;
          const marked = run.snapshot().actions.some((a) => a.actionId === actionId && a.status !== 'pending');
          if (marked && run.judged(actionId)) {
            const label = run.pack.scenario.expectedActions.find((a) => a.id === actionId)?.label ?? actionId;
            toast(leftToInstructor(label));
          }
          // While the clock is not running it is carried out at once, and
          // the screen shows it before the next tap.
          if (run.state === 'running') clearing.set(actionId, run.elapsedSec);
          sendRun({ type: 'clear_mark', actionId });
        },
      ),
    addNote: (text) =>
      control(
        (e) => e.addNote(text),
        () => {
          const trimmed = text.trim();
          if (trimmed) command({ name: 'add_note', text: trimmed });
        },
      ),
    releaseResult: (resultId) =>
      control((e) => e.releaseResult(resultId), () => command({ name: 'release_result', resultId })),
    addAdhocResult: (panel) => control((e) => e.addAdhocResult(panel), () => {
        // Without the rows left empty, as the engine sends it.
        const sent = typedResult(panel);
        if (sent) command({ name: 'add_result', panel: sent });
      }),
    retractResult: (releaseId) =>
      control((e) => e.retractResult(releaseId), () => command({ name: 'retract_result', releaseId })),
    setAlarmsSilenced: (silenced) =>
      control((e) => e.setAlarmsSilenced(silenced), () => command({ name: 'set_alarms_silenced', on: silenced })),
    acknowledgeAlarms: () => control((e) => e.acknowledgeAlarms(), () => command({ name: 'acknowledge_alarms' })),
    setAutoEvents: (on) => control((e) => e.setAutoEvents(on), () => command({ name: 'set_auto_events', on })),
    setPreBrief: (on) => control((e) => e.setPreBrief(on), () => command({ name: 'set_pre_brief', on })),
    skipAhead: (sec) => control((e) => e.skipAhead(sec), () => say(notHere().skip)),
    returnToStart: (overSec = 0) =>
      control((e) => e.returnToStart(overSec), () => command({ name: 'return_to_start', overSec })),
    cycleNibp: () => control((e) => e.cycleNibp(), () => command({ name: 'cycle_nibp' })),
    setArtLine: (on) => control((e) => e.setArtLine(on), () => command({ name: 'set_art_line', on })),
    setV5Lead: (on) => control((e) => e.setV5Lead(on), () => command({ name: 'set_v5_lead', on })),

    setRulesLevel: (level) => sendRun({ type: 'set_rules', level }),
    answerSuggestion: (id, accept) => sendRun({ type: accept ? 'accept_suggestion' : 'dismiss_suggestion', id }),
    signalPatient: (name, value) =>
      control(notByHand, () => sendRun({ type: 'signal', name, ...(value === undefined ? {} : { value }) })),
    // Nothing is held on a run without rules: its numbers are set. Done
    // again there, after the hold it lets go, it sets the number back.
    releaseVital: (key, overSec = 3) =>
      control((e) => trying && e.setVital(key, e.scenario.baselineVitals[key], overSec), () => command({ name: 'release_vital', key, overSec })),

    teardown: () => {
      // A try that is left unfinished leaves nothing either: its ratings go
      // with it. (Not while the same attempt is being loaded again.)
      if (aTry && !changing) discardAssessment(get().sessionId);
      if (!changing) {
        aTry = false;
        noteTry(null);
      }
      if (tickHandle) {
        clearInterval(tickHandle);
        tickHandle = null;
      }
      if (channel) {
        if (!changing) channel.send({ type: 'bye' });
        channel.close();
        channel = null;
      }
      const ended = run?.state === 'ended' ? run : null;
      run = null;
      closing = null;
      setup = [];
      atFirst = null;
      setupBefore = false;
      attemptSecret = null;
      dirty = false;
      lastTold = '';
      stopHearing?.();
      stopHearing = null;
      if (stationLine) {
        if (ended) answerOn(stationLine, ended);
        else stationLine.close();
        stationLine = null;
      }
      stationSeen.clear();
      turned.clear();
      toldLost.clear();
      missing = [];
      padSeen = 0;
      keptAtSec = 0;
      clearing.clear();
      lastStationTick = '';
      lastStationDevices = '';
      keptInputs = -1;
      if (typeof window !== 'undefined') window.removeEventListener('pagehide', keepRunForReload);
      // What was kept for a reload stays: leaving the page is not ending
      // the run, and coming back to it brings the run back.
      set({
        rules: null,
        patient: null,
        coaching: null,
        stationSecret: null,
        stationsHere: false,
        displaysHere: false,
        resumed: false,
        notKeptSinceSec: null,
        returnsToStart: true,
        tryRun: false,
        engine: null,
        snapshot: null,
        sessionId: '',
        sessionCode: '',
        archivedEndIso: null,
        archiveWarning: null,
        ending: null,
        syncHealth: [],
      });
    },
  };
});
