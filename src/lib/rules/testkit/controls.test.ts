import { describe, expect, it } from 'vitest';
import { clampVital, SimulationEngine, type LogEntry, type SimSnapshot } from '../../engine';
import { validateArchivedSession } from '../../store/sessionExport';
import { BrainSession, parsePack, STEP_SEC, type Pack, type Patient, type PatientKind } from '../session';
import {
  PROTOCOL_VERSION,
  facultyActionSchema,
  instructorCommandSchema,
  learnerActionSchema,
  type BrainOut,
  type InputLogEntry,
} from '../protocol';
import type { useControllerStore } from '../../store/controllerStore';
import { replaySession, SCRIPTED_FIXTURE_PACK, TEST_ENDED_AT } from './index';

/**
 * The controls of an instructor's run screen, sent to a session as
 * `command`s. The pack is the scripted fixture with nothing on its own
 * timeline and no rules that fire, so what the monitor shows is the
 * scenario's baseline and whatever the instructor does. A test fixture, not
 * teaching content: every value set here is made up for the test and chosen
 * only to lie inside the engine's ranges.
 */
/** A prepared result for the test: not a real panel, and no real value. */
const PREPARED = { id: 'test-result', label: 'Test result', items: [{ name: 'Test value', value: '1' }] };
const TYPED = { label: 'Typed result', items: [{ name: 'Typed value', value: '2', unit: 'units' }] };

const RAW = {
  ...SCRIPTED_FIXTURE_PACK,
  scenario: { ...SCRIPTED_FIXTURE_PACK.scenario, results: [PREPARED] },
  id: 'test-controls',
  autoEvents: false,
  director: { end: [{ outcome: 'time', when: { fact: 'elapsedSec', gte: 480 } }] },
};

function load(raw: unknown = RAW, kinds: PatientKind[] = []): Pack {
  const parsed = parsePack(raw, kinds);
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.pack;
}
const pack = load();
const command = (c: object) => ({ type: 'command', command: c });

/** `atSec` below zero is before the session is started. */
type Move = [atSec: number, 'instructor' | 'learner', input: unknown, by?: string];

function play(script: Move[], untilSec = 20, using: Pack = pack) {
  const session = new BrainSession(using, { sessionId: 'TEST', mode: 'exam' });
  const outs: BrainOut[] = [];
  const send = ([, who, input, by]: Move) =>
    who === 'learner' ? session.post([input]) : session.override([input], by);
  const accepted = script.filter(([at]) => at < 0).map(send);
  const beforeStart = session.drain();
  outs.push(...beforeStart);
  session.start();
  const calls = Math.round(untilSec / STEP_SEC);
  for (let i = 0; i < calls; i++) {
    const t = i * STEP_SEC;
    for (const move of script) if (Math.abs(move[0] - t) < 1e-9) accepted.push(send(move));
    session.step(STEP_SEC);
    outs.push(...session.drain());
  }
  const steps = session.stepCount;
  const engine = session.engine;
  const archive = session.end(TEST_ENDED_AT);
  outs.push(...session.drain());
  const ended = outs.find((o) => o.type === 'ended');
  return {
    session,
    engine,
    archive,
    outs,
    beforeStart,
    accepted,
    steps,
    log: archive.snapshot.log,
    labels: archive.snapshot.log.map((l) => l.label),
    refused: outs.filter((o) => o.type === 'override_refused'),
    inputLog: (ended && ended.type === 'ended' ? ended.inputLog : []) as InputLogEntry[],
  };
}

type Call = (engine: SimulationEngine) => void;

/** The engine on its own, as the faculty controller drives one. */
function bare(script: [atSec: number, call: Call][], untilSec = 20) {
  const engine = new SimulationEngine(pack.scenario, 'TEST', { autoEvents: false });
  engine.setVentShown(true);
  engine.start();
  const calls = Math.round(untilSec / STEP_SEC);
  for (let i = 0; i < calls; i++) {
    for (const [atSec, call] of script) if (Math.abs(i * STEP_SEC - atSec) < 1e-9) call(engine);
    engine.tick(STEP_SEC);
  }
  engine.end();
  return { snapshot: engine.snapshot(), log: engine.getFullLog() };
}

const MARK = 'Instructor override';
const withoutLog = (snapshot: SimSnapshot) => ({ ...snapshot, log: [] });
const withoutMarks = (log: LogEntry[]) => log.filter((l) => l.label !== MARK);

const ADDED = { label: 'Test event', category: 'other', effects: [{ vitals: { spo2: 90 }, overSec: 10 }] };

/** A saturation low enough to sound an alarm, set first where a control
 *  needs one sounding. */
const ALARMING: [Record<string, unknown>, Call] = [
  { name: 'set_vital', key: 'spo2', value: 80 },
  (e) => e.setVital('spo2', 80),
];

/** Each control, the engine call the faculty controller makes for it,
 *  whether the engine writes a log line for it, and a control it needs
 *  carried out first. */
const CONTROLS: [
  control: Record<string, unknown>,
  call: Call,
  logged: boolean,
  first?: [Record<string, unknown>, Call],
][] = [
  [{ name: 'set_vital', key: 'spo2', value: 91, overSec: 3 }, (e) => e.setVital('spo2', 91, 3), true],
  [{ name: 'set_vital', key: 'sbp', value: 70 }, (e) => e.setVital('sbp', 70), true],
  [{ name: 'set_rhythm', rhythm: 'sinus_brady' }, (e) => e.setRhythm('sinus_brady'), true],
  [{ name: 'set_capno_shape', shape: 'bronchospasm' }, (e) => e.setCapnoShape('bronchospasm'), true],
  [{ name: 'set_pvc_frequency', frequency: 'bigeminy' }, (e) => e.setPvcFrequency('bigeminy'), true],
  [{ name: 'set_ecg', patch: { stMm: -2 }, overSec: 5 }, (e) => e.setEcg({ stMm: -2 }, 5), true],
  [{ name: 'set_pulseless', on: true }, (e) => e.setPulseless(true), true],
  [{ name: 'set_fico2', value: 3, overSec: 5 }, (e) => e.setFico2(3, 5), true],
  // With a number moved first, so that there is somewhere to come back from.
  [{ name: 'return_to_start', overSec: 3 }, (e) => e.returnToStart(3), true, ALARMING],
  [{ name: 'set_vent', patch: { peep: 8 }, overSec: 2 }, (e) => e.setVent({ peep: 8 }, 2), true],
  [{ name: 'set_fio2_held', held: true }, (e) => e.setFio2Held(true), true],
  [{ name: 'set_vent_shown', on: false }, (e) => e.setVentShown(false), true],
  [{ name: 'set_agent', agent: 'desflurane' }, (e) => e.setAgent('desflurane'), true],
  [{ name: 'set_nmb', patch: { tofCount: 2 } }, (e) => e.setNmb({ tofCount: 2 }), true],
  [{ name: 'set_tof_attached', on: true }, (e) => e.setTofAttached(true), true],
  [{ name: 'measure_tof' }, (e) => e.measureTof(), true],
  [{ name: 'cycle_nibp' }, (e) => e.cycleNibp(), true],
  [{ name: 'set_art_line', on: true }, (e) => e.setArtLine(true), true],
  [{ name: 'set_v5_lead', on: true }, (e) => e.setV5Lead(true), true],
  [{ name: 'set_alarm_profile', profile: 'pediatric' }, (e) => e.setAlarmProfile('pediatric'), true],
  [
    { name: 'step_alarm_limit', vital: 'hr', side: 'low', direction: 1 },
    (e) => e.stepAlarmLimit('hr', 'low', 1),
    true,
  ],
  [{ name: 'set_alarm_off', vital: 'spo2', off: true }, (e) => e.setAlarmOff('spo2', true), true],
  [{ name: 'set_alarms_silenced', on: true }, (e) => e.setAlarmsSilenced(true), false],
  [{ name: 'acknowledge_alarms' }, (e) => e.acknowledgeAlarms(), true, ALARMING],
  [{ name: 'set_learner_alarm_setup', on: false }, (e) => e.setLearnerAlarmSetup(false), true],
  [{ name: 'add_event', event: ADDED }, (e) => void e.addEvent({ ...ADDED, id: 'adhoc-1' } as never), true],
  [{ name: 'pin_next_event', eventId: 'phenylephrine-effect' }, (e) => e.pinNextEvent('phenylephrine-effect'), false],
  [{ name: 'add_note', text: 'Test note' }, (e) => e.addNote('Test note'), false],
  [{ name: 'set_auto_events', on: true }, (e) => e.setAutoEvents(true), true],
  [{ name: 'set_pre_brief', on: true }, (e) => e.setPreBrief(true), false],
  [{ name: 'release_result', resultId: 'test-result' }, (e) => void e.releaseResult('test-result'), true],
  [{ name: 'add_result', panel: TYPED }, (e) => void e.addAdhocResult(TYPED), true],
  [
    { name: 'retract_result', releaseId: 'r1' },
    (e) => void e.retractResult('r1'),
    true,
    [{ name: 'release_result', resultId: 'test-result' }, (e) => void e.releaseResult('test-result')],
  ],
];

describe('the protocol', () => {
  it('is version 8', () => {
    expect(PROTOCOL_VERSION).toBe(8);
  });
});

type Store = ReturnType<typeof useControllerStore.getState>;
type StoreMethod = { [K in keyof Store]: Store[K] extends (...args: never[]) => unknown ? K : never }[keyof Store];

/**
 * Every method of the faculty controller's store, and how a session the
 * rules run takes it: the `command` of that name, another faculty action,
 * or the reason it is the host's own. A method the store gains fails the
 * type check here until it is given one of the three.
 */
const STORE: Record<StoreMethod, { command: string } | { action: string } | { host: string }> = {
  loadScenario: { host: 'a host builds the session from its pack' },
  changeSession: { host: 'a host builds another session, and gives it the same inputs again' },
  start: { host: 'a host starts the session; a held clock is let go by `resume`' },
  pause: { action: 'pause' },
  reset: { host: 'a session is not wound back: a host ends it and builds another' },
  endAndArchive: { host: 'a host ends the session and keeps the archive it is given' },
  endSession: { host: 'a host ends the session, once what a learner had begun to enter has come' },
  keepRunning: { host: 'a host that was ending the session lets it go on' },
  teardown: { host: 'a host lets go of the session' },
  skipAhead: { host: 'not a control: it would move the clock without the patient and the rules' },
  // Refused for a patient that writes to the monitor itself, where a held
  // number is let go by `release_vital`.
  returnToStart: { command: 'return_to_start' },
  triggerEvent: { action: 'fire_event' },
  setPhase: { action: 'set_phase' },
  // One of the four marks. Clearing one (the store's `markAction` with
  // "pending") is `clear_mark`.
  markAction: { action: 'mark_action' },
  setVital: { command: 'set_vital' },
  takeVitals: { host: 'sent as `set_vital`, or `hold_vital` for a number the patient computes: one for each' },
  returnVitals: { host: 'sent as `release_vital`, one for each number that is held' },
  setRhythm: { command: 'set_rhythm' },
  setCapnoShape: { command: 'set_capno_shape' },
  setPvcFrequency: { command: 'set_pvc_frequency' },
  setEcg: { command: 'set_ecg' },
  setPulseless: { command: 'set_pulseless' },
  setFico2: { command: 'set_fico2' },
  setVent: { command: 'set_vent' },
  setFio2Held: { command: 'set_fio2_held' },
  setVentShown: { command: 'set_vent_shown' },
  setAgent: { command: 'set_agent' },
  setNmb: { command: 'set_nmb' },
  setTofAttached: { command: 'set_tof_attached' },
  measureTof: { command: 'measure_tof' },
  cycleNibp: { command: 'cycle_nibp' },
  setArtLine: { command: 'set_art_line' },
  setV5Lead: { command: 'set_v5_lead' },
  setAlarmProfile: { command: 'set_alarm_profile' },
  stepAlarmLimit: { command: 'step_alarm_limit' },
  setAlarmOff: { command: 'set_alarm_off' },
  setAlarmsSilenced: { command: 'set_alarms_silenced' },
  acknowledgeAlarms: { command: 'acknowledge_alarms' },
  setLearnerAlarmSetup: { command: 'set_learner_alarm_setup' },
  addAdhocEvent: { command: 'add_event' },
  pinNextEvent: { command: 'pin_next_event' },
  addNote: { command: 'add_note' },
  setAutoEvents: { command: 'set_auto_events' },
  setPreBrief: { command: 'set_pre_brief' },
  releaseResult: { command: 'release_result' },
  addAdhocResult: { command: 'add_result' },
  retractResult: { command: 'retract_result' },
  setRulesLevel: { action: 'set_rules' },
  // Passing one over is `dismiss_suggestion`.
  answerSuggestion: { action: 'accept_suggestion' },
  signalPatient: { action: 'signal' },
  releaseVital: { command: 'release_vital' },
  learnerPad: { host: 'what an instructor enters for the learners is posted as learner actions, `via: voice`, not given as a faculty action' },
  sessionLog: { host: 'reading the log changes nothing' },
};

describe('a control of the instructor’s run screen', () => {
  it('is there for every control of the faculty controller’s store, and for nothing else', () => {
    const listed = instructorCommandSchema.options.map((o) => o.shape.name.value);
    const taken = Object.values(STORE).flatMap((how) => ('command' in how ? [how.command] : []));
    // Holding a number a patient computes has no method of its own: the
    // store's `setVital` holds one where it would set another.
    expect([...taken, 'hold_vital'].sort()).toEqual([...listed].sort());
    const actions = facultyActionSchema.options.map((o) => o.shape.type.value);
    for (const how of Object.values(STORE)) {
      if ('action' in how) expect(actions).toContain(how.action);
    }
  });

  it('has one name for each control tested here, and no other', () => {
    const tested = new Set(CONTROLS.map(([c]) => c.name));
    // The two that are only for a patient that computes its numbers, which
    // the faculty controller has no control for, are tested further down.
    const holds = ['hold_vital', 'release_vital'];
    const listed = instructorCommandSchema.options.map((o) => o.shape.name.value);
    expect([...tested, ...holds].sort()).toEqual([...listed].sort());
  });

  it.each(CONTROLS)('%j parses as a faculty action', (control) => {
    expect(facultyActionSchema.safeParse(command(control)).success).toBe(true);
  });

  it('is dropped when it does not fit', () => {
    const malformed = [
      { name: 'no_such_control' },
      { name: 'set_vital', key: 'nonsense', value: 1 },
      { name: 'set_vital', key: 'spo2', value: Number.NaN },
      { name: 'set_vital', key: 'spo2', value: 90, overSec: -1 },
      { name: 'set_pulseless' },
      { name: 'step_alarm_limit', vital: 'hr', side: 'low', direction: 2 },
      { name: 'add_note', text: '   ' },
      { name: 'skip_ahead', sec: 60 },
    ];
    for (const control of malformed) {
      expect(facultyActionSchema.safeParse(command(control)).success, JSON.stringify(control)).toBe(false);
    }
    const { accepted, labels } = play(malformed.map((c): Move => [5, 'instructor', command(c)]));
    expect(accepted).toEqual(malformed.map(() => 0));
    expect(labels).not.toContain(MARK);
  });

  it('is dropped when the engine’s own validator would not take the value', () => {
    const unfit = [
      { name: 'set_rhythm', rhythm: 'nonsense' },
      { name: 'set_rhythm' },
      { name: 'set_capno_shape', shape: null },
      { name: 'set_vent', patch: { peep: 9999 } },
      { name: 'set_vent', patch: { nonsense: 1 } },
      { name: 'set_vent', patch: {} },
      { name: 'set_nmb', patch: { tofCount: 1.5 } },
      { name: 'set_ecg', patch: { tWave: 'nonsense' } },
      { name: 'set_agent', agent: 'nonsense' },
      { name: 'add_event', event: { label: 'No effects' } },
      { name: 'add_event', event: 'nonsense' },
    ];
    for (const control of unfit) {
      expect(facultyActionSchema.safeParse(command(control)).success, JSON.stringify(control)).toBe(false);
    }
  });

  it('keeps only what the engine’s validator keeps of an added event', () => {
    const parsed = facultyActionSchema.parse(
      command({
        name: 'add_event',
        event: { ...ADDED, id: 'mine', autoAtSec: 30, actionIds: ['administer-vasopressor'], stray: true },
      }),
    );
    expect(parsed).toEqual(command({ name: 'add_event', event: ADDED }));
  });

  it('is never accepted where a learner’s action is', () => {
    expect(learnerActionSchema.safeParse(command({ name: 'cycle_nibp' })).success).toBe(false);
    const { accepted, labels } = play([[5, 'learner', command({ name: 'set_vital', key: 'spo2', value: 80 })]]);
    expect(accepted).toEqual([0]);
    expect(labels).not.toContain(MARK);
  });
});

describe('carrying a control out', () => {
  it.each(CONTROLS)('%j does what the faculty controller does, and the log says who', (control, call, logged, first) => {
    const run = play([
      ...(first ? [[2, 'instructor', command(first[0])] as Move] : []),
      [5, 'instructor', command(control)],
    ]);
    const plain = bare([...(first ? [[2, first[1]] as [number, Call]] : []), [5, call]]);
    expect(run.refused).toEqual([]);
    expect(withoutLog(run.archive.snapshot)).toEqual(withoutLog(plain.snapshot));
    expect(withoutMarks(run.log)).toEqual(plain.log);
    expect(run.log.filter((l) => l.label === MARK)).toHaveLength((logged ? 1 : 0) + (first ? 1 : 0));
    if (logged) {
      // The line saying so comes first, then the engine's own, at once.
      const at = run.labels.lastIndexOf(MARK);
      const [said, did] = [run.log[at], run.log[at + 1]];
      expect(did.label).not.toBe('Scenario ended');
      expect(did.t).toBe(said.t);
      expect(said.t).toBeLessThanOrEqual(5);
    }
  });

  it('refuses a result the case does not have, one with nothing in it, and one that is not showing', () => {
    const refusals: [Record<string, unknown>, string][] = [
      [{ name: 'release_result', resultId: 'no-such-result' }, 'this case has no result "no-such-result"'],
      [
        { name: 'add_result', panel: { label: ' ', items: [{ name: 'Test value', value: '1' }] } },
        'a result needs a label and at least one named value',
      ],
      [{ name: 'retract_result', releaseId: 'r9' }, 'no result "r9" is on the displays'],
    ];
    for (const [control, reason] of refusals) {
      const run = play([[5, 'instructor', command(control)]]);
      expect(run.refused, JSON.stringify(control)).toEqual([expect.objectContaining({ reason })]);
      expect(run.labels).not.toContain(MARK);
      expect(run.archive.snapshot.results).toBeUndefined();
    }
  });

  it('refuses to let go of an inspired oxygen that is not held, and writes nothing', () => {
    const run = play([[5, 'instructor', command({ name: 'set_fio2_held', held: false })]]);
    expect(run.refused).toEqual([expect.objectContaining({ reason: 'inspired oxygen is not being held' })]);
    expect(run.labels).not.toContain(MARK);
  });

  it('sets a number at once unless it is given a time, which a host that wants the controller’s three seconds sends', () => {
    const atOnce = play([[5, 'instructor', command({ name: 'set_vital', key: 'hr', value: 100 })]], 6);
    const ramped = play([[5, 'instructor', command({ name: 'set_vital', key: 'hr', value: 100, overSec: 3 })]], 6);
    const plain = bare([[5, (e) => e.setVital('hr', 100, 3)]], 6);
    expect(atOnce.archive.snapshot.vitals.hr).toBe(100);
    expect(ramped.archive.snapshot.vitals.hr).toBe(plain.snapshot.vitals.hr);
    expect(ramped.archive.snapshot.vitals.hr).not.toBe(100);
  });

  it('refuses the Silence key when nothing is sounding, and writes nothing', () => {
    const run = play([[5, 'instructor', command({ name: 'acknowledge_alarms' })]]);
    expect(run.refused).toEqual([expect.objectContaining({ reason: 'no alarm is waiting to be silenced' })]);
    expect(run.labels).not.toContain(MARK);
  });

  it('takes a number where it is told to go, over the time it is given', () => {
    const run = play([[5, 'instructor', command({ name: 'set_vital', key: 'spo2', value: 91, overSec: 3 })]]);
    expect(run.archive.snapshot.vitals.spo2).toBe(91);
    const at = run.labels.indexOf(MARK);
    expect(run.log[at + 1]).toMatchObject({ kind: 'vital_change', detail: 'over 3s' });
  });

  it('keeps the next-event pointer on the event named', () => {
    const run = play([[5, 'instructor', command({ name: 'pin_next_event', eventId: 'phenylephrine-effect' })]]);
    expect(run.engine.getPinnedNextEventId()).toBe('phenylephrine-effect');
    const cleared = play([
      [5, 'instructor', command({ name: 'pin_next_event', eventId: 'phenylephrine-effect' })],
      [6, 'instructor', command({ name: 'pin_next_event', eventId: null })],
    ]);
    expect(cleared.engine.getPinnedNextEventId()).toBeNull();
  });

  it('is refused for an event the case does not have', () => {
    const run = play([[5, 'instructor', command({ name: 'pin_next_event', eventId: 'no-such-event' })]]);
    expect(run.refused).toEqual([
      expect.objectContaining({ reason: 'this case has no event "no-such-event"' }),
    ]);
  });

  it('happens in the order given, with what the learner does', () => {
    const run = play([
      [5, 'instructor', command({ name: 'add_note', text: 'First' })],
      [5, 'learner', { type: 'drug', agent: 'phenylephrine', doseMg: 0.1 }],
      [5, 'instructor', command({ name: 'add_note', text: 'Second' })],
    ]);
    const first = run.labels.indexOf('First');
    const second = run.labels.indexOf('Second');
    expect(first).toBeGreaterThan(-1);
    expect(second).toBeGreaterThan(first + 1);
  });
});

describe('taking the patient back to its start values', () => {
  const back = (overSec?: number) => command({ name: 'return_to_start', ...(overSec === undefined ? {} : { overSec }) });
  const RETURNED = 'Returned to start values';
  /** An event with a change that comes later. Made up for the test, like `ADDED`. */
  const STAGED = { label: 'Test staged event', category: 'other', effects: [{ vitals: { spo2: 93 } }, { vitals: { spo2: 88 }, afterSec: 20 }] };
  const start = pack.scenario.baselineVitals;

  it('parses with a time or without one', () => {
    expect(instructorCommandSchema.safeParse({ name: 'return_to_start' }).success).toBe(true);
    expect(instructorCommandSchema.safeParse({ name: 'return_to_start', overSec: 10 }).success).toBe(true);
    expect(instructorCommandSchema.safeParse({ name: 'return_to_start', overSec: -1 }).success).toBe(false);
    expect(learnerActionSchema.safeParse(back()).success).toBe(false);
  });

  it('puts the numbers and the rhythm back, and leaves the clock, the phase, the marks and what has fired', () => {
    const run = play(
      [
        [2, 'instructor', command({ name: 'set_vital', key: 'sbp', value: 70 })],
        [3, 'instructor', command({ name: 'set_rhythm', rhythm: 'sinus_brady' })],
        [4, 'instructor', { type: 'fire_event', eventId: 'phenylephrine-effect' }],
        [5, 'instructor', { type: 'set_phase', phaseId: 'maintenance' }],
        [6, 'instructor', { type: 'mark_action', actionId: 'administer-vasopressor', status: 'done' }],
        [8, 'learner', { type: 'drug', agent: 'phenylephrine', doseMg: 0.1 }],
        [10, 'instructor', back(5), 'dr-test'],
      ],
      20,
    );
    expect(run.refused).toEqual([]);
    const { vitals } = run.archive.snapshot;
    for (const key of ['hr', 'sbp', 'dbp', 'spo2', 'etco2', 'rr'] as const) expect(vitals[key], key).toBeCloseTo(start[key], 5);
    expect(vitals.rhythm).toBe(start.rhythm);
    expect(run.archive.snapshot.elapsedSec).toBe(20);
    expect(run.archive.snapshot.phaseId).toBe('maintenance');
    expect(run.archive.snapshot.firedEventIds).toContain('phenylephrine-effect');
    expect(run.archive.snapshot.actions.find((a) => a.actionId === 'administer-vasopressor')?.status).toBe('done');
    // One line of its own, after the line that says an instructor did it.
    expect(run.labels.filter((l) => l === RETURNED)).toHaveLength(1);
    const at = run.labels.indexOf(RETURNED);
    expect(run.labels[at - 1]).toBe(MARK);
    expect(run.log[at]).toMatchObject({ kind: 'vital_change', detail: 'over 5s' });
    expect(run.inputLog.at(-1)).toEqual({ step: 100, override: back(5), by: 'dr-test' });
  });

  it('drops a change still on its way from an event fired by hand', () => {
    const fired: Move[] = [
      [5, 'instructor', command({ name: 'add_event', event: STAGED })],
      [6, 'instructor', { type: 'fire_event', eventId: 'adhoc-1' }],
    ];
    const left = play(fired, 40);
    expect(left.archive.snapshot.vitals.spo2).toBe(88);
    const returned = play([...fired, [10, 'instructor', back()]], 40);
    expect(returned.archive.snapshot.vitals.spo2).toBe(start.spo2);
    // The event has still fired: it does not come again by itself.
    expect(returned.archive.snapshot.firedEventIds).toContain('adhoc-1');
  });

  it('leaves the scenario’s timed events to come at their times when Auto events are on', () => {
    const timed = pack.scenario.events.find((e) => e.autoAtSec !== undefined)!;
    const run = play(
      [
        [-1, 'instructor', command({ name: 'set_auto_events', on: true })],
        [timed.autoAtSec! - 10, 'instructor', back()],
      ],
      timed.autoAtSec! + 5,
    );
    expect(run.refused).toEqual([]);
    expect(run.archive.snapshot.firedEventIds).toContain(timed.id);
    expect(run.labels.indexOf(timed.label)).toBeGreaterThan(run.labels.indexOf(RETURNED));
  });

  it('leaves the later change of a timed event the timeline has already fired, when Auto events are on', () => {
    // The staged event above, on the scenario's own timeline.
    const TIMED = { ...STAGED, id: 'test-timed', label: 'Test timed event', autoAtSec: 5 };
    const timeline = load({ ...RAW, scenario: { ...RAW.scenario, events: [...RAW.scenario.events, TIMED] } });
    const auto: Move = [-1, 'instructor', command({ name: 'set_auto_events', on: true })];
    const left = play([auto], 40, timeline);
    expect(left.archive.snapshot.vitals.spo2).toBe(88);
    const returned = play([auto, [10, 'instructor', back()]], 40, timeline);
    expect(returned.refused).toEqual([]);
    expect(returned.labels.indexOf(RETURNED)).toBeGreaterThan(returned.labels.indexOf(TIMED.label));
    // Fired by the timeline, its change still on its way is not dropped.
    expect(returned.archive.snapshot.vitals.spo2).toBe(88);
  });

  it('is carried out at once before the start and while the clock is held, like any control', () => {
    const before = play([[-1, 'instructor', back()]]);
    expect(before.labels.indexOf(RETURNED)).toBeLessThan(before.labels.indexOf('Scenario started'));
    expect(before.inputLog).toEqual([{ step: 0, override: back(), beforeStart: true }]);

    const session = new BrainSession(pack, { sessionId: 'TEST', mode: 'exam' });
    session.start();
    session.override([command({ name: 'set_vital', key: 'spo2', value: 80 })]);
    for (let i = 0; i < 50; i++) session.step(STEP_SEC);
    session.override([{ type: 'pause' }]);
    session.drain();
    session.override([back(10)]);
    expect(session.drain()).toEqual([expect.objectContaining({ type: 'snapshot' })]);
    expect(session.snapshot().status).toBe('paused');
    expect(session.snapshot().log.filter((l) => l.label === RETURNED).map((l) => l.detail)).toEqual(['over 10s']);
    // Over the time asked, from when the clock runs again: held, the
    // numbers wait where they were.
    for (let i = 0; i < 20; i++) session.step(STEP_SEC);
    expect(session.snapshot().vitals.spo2).toBe(80);
    session.override([{ type: 'resume' }]);
    for (let i = 0; i < 50; i++) session.step(STEP_SEC);
    const partWay = session.snapshot().vitals.spo2;
    expect(partWay).toBeGreaterThan(80);
    expect(partWay).toBeLessThan(start.spo2);
    for (let i = 0; i < 60; i++) session.step(STEP_SEC);
    expect(session.snapshot().vitals.spo2).toBe(start.spo2);
  });

  /** Stand-ins for a patient with numbers of its own (not physiology). */
  const kind = (id: string, ownedVitals: PatientKind['ownedVitals'], project: (sec: number) => ReturnType<Patient['project']>): PatientKind => ({
    id,
    ownedVitals,
    usesFormulary: false,
    parseSpec: (raw) => ({ ok: true, spec: raw }),
    create: (): Patient => {
      let sec = 0;
      return {
        apply: () => ({}),
        step: (dt) => void (sec += dt),
        project: () => project(sec),
        facts: () => ({}),
        traceSample: () => ({}),
        glotticExposure: () => 0,
      };
    },
  });
  const { formulary: _none, ...rest } = RAW;

  it('is offered for the scripted patient, which writes nothing to the monitor', () => {
    const session = new BrainSession(pack, { sessionId: 'TEST', mode: 'exam' });
    expect(session.returnsToStart).toBe(true);
    session.start();
    for (let i = 0; i < 50; i++) session.step(STEP_SEC);
    expect(session.returnsToStart).toBe(true);
  });

  it('is refused, with nothing written, for a patient that computes a number', () => {
    const owning = kind('owning', ['sbp'], () => ({ vitals: { sbp: 120 } }));
    const model = load({ ...rest, patient: 'owning' }, [owning]);
    expect(new BrainSession(model, { sessionId: 'TEST', mode: 'exam' }).returnsToStart).toBe(false);
    const run = play([[-1, 'instructor', back()], [5, 'instructor', back(3)]], 20, model);
    expect(run.refused.map((o) => o.type === 'override_refused' && o.reason)).toEqual([
      'the owning patient runs its own numbers, so it has no start values to go back to',
      'the owning patient runs its own numbers, so it has no start values to go back to',
    ]);
    expect(run.labels).not.toContain(MARK);
    expect(run.labels).not.toContain(RETURNED);

    // Declaring a number is enough: refused before that patient has written anything.
    const slow = kind('slow', ['sbp'], (sec) => (sec < 10 ? {} : { vitals: { sbp: 120 } }));
    const later = load({ ...rest, patient: 'slow' }, [slow]);
    expect(new BrainSession(later, { sessionId: 'TEST', mode: 'exam' }).returnsToStart).toBe(false);
    const early = play([[2, 'instructor', back()]], 5, later);
    expect(early.refused).toEqual([expect.objectContaining({ reason: expect.stringMatching(/^the slow patient runs its own numbers/) })]);
    expect(early.labels).not.toContain(RETURNED);
  });

  it('is refused for a patient that declares no number and writes one all the same', () => {
    const undeclared = kind('undeclared', [], () => ({ vent: { pip: 20 } }));
    const model = load({ ...rest, patient: 'undeclared' }, [undeclared]);
    expect(new BrainSession(model, { sessionId: 'TEST', mode: 'exam' }).returnsToStart).toBe(false);
    const run = play([[5, 'instructor', back()]], 20, model);
    expect(run.refused).toEqual([expect.objectContaining({ reason: expect.stringMatching(/^the undeclared patient runs its own numbers/) })]);
    expect(run.labels).not.toContain(MARK);
  });

  it('is refused from the first step on which a patient writes anything, and for the rest of the session', () => {
    // Nothing for ten seconds, then one shape on one step, then nothing again.
    const once = kind('once', [], (sec) => (Math.round(sec / STEP_SEC) === 100 ? { capnoShape: 'normal' } : {}));
    const model = load({ ...rest, patient: 'once' }, [once]);
    const session = new BrainSession(model, { sessionId: 'TEST', mode: 'exam' });
    const refused: string[] = [];
    const until = (sec: number) => {
      while (session.stepCount < Math.round(sec / STEP_SEC)) session.step(STEP_SEC);
      for (const out of session.drain()) if (out.type === 'override_refused') refused.push(out.reason);
    };
    session.start();
    until(5);
    expect(session.returnsToStart).toBe(true);
    session.override([back()]);
    until(9);
    expect(refused).toEqual([]);
    expect(session.snapshot().log.filter((l) => l.label === RETURNED)).toHaveLength(1);
    until(12);
    expect(session.returnsToStart).toBe(false);
    session.override([back()]);
    until(30);
    expect(session.returnsToStart).toBe(false);
    session.override([back()]);
    until(31);
    expect(refused).toEqual(Array(2).fill('the once patient runs its own numbers, so it has no start values to go back to'));
    expect(session.snapshot().log.filter((l) => l.label === RETURNED)).toHaveLength(1);
  });

  it('a session with returns to the start values in it runs again exactly from its inputs', () => {
    const script: Move[] = [
      [-1, 'instructor', command({ name: 'set_auto_events', on: true })],
      [3, 'instructor', command({ name: 'add_event', event: STAGED })],
      [4, 'instructor', { type: 'fire_event', eventId: 'adhoc-1' }],
      [5, 'instructor', { type: 'fire_event', eventId: 'phenylephrine-effect' }],
      // While a ramp is running, over a time of its own.
      [12, 'instructor', back(10), 'dr-test'],
      [16, 'instructor', command({ name: 'set_vital', key: 'hr', value: 100, overSec: 3 })],
      [20, 'instructor', { type: 'pause' }],
      [22, 'instructor', back()],
      [25, 'instructor', { type: 'resume' }],
      [30, 'learner', { type: 'drug', agent: 'phenylephrine', doseMg: 0.1 }],
    ];
    const run = play(script, 45);
    expect(run.labels.filter((l) => l === RETURNED)).toHaveLength(2);
    expect(run.archive.snapshot.vitals.hr).toBe(start.hr);
    const again = replaySession({ pack, inputLog: run.inputLog, totalSteps: run.steps });
    expect(JSON.stringify(again.archive)).toBe(JSON.stringify(run.archive));
    expect(again.inputLog).toEqual(run.inputLog);
    const uneven = replaySession({
      pack,
      inputLog: run.inputLog,
      totalSteps: run.steps,
      hostDt: (call) => (call % 3 === 0 ? STEP_SEC : STEP_SEC / 2),
    });
    expect(JSON.stringify(uneven.archive)).toBe(JSON.stringify(run.archive));
    const valid = validateArchivedSession(JSON.parse(JSON.stringify(run.archive)));
    expect(valid.ok, valid.ok ? '' : valid.errors.join('; ')).toBe(true);
  });
});

describe('an event an instructor adds', () => {
  const script: Move[] = [
    [5, 'instructor', command({ name: 'add_event', event: ADDED })],
    [8, 'instructor', { type: 'fire_event', eventId: 'adhoc-1' }],
  ];

  it('is given the next free id, and fires like one of the scenario’s own', () => {
    const run = play(script, 30);
    expect(run.refused).toEqual([]);
    expect(run.labels).toContain('Event added: Test event');
    expect(run.labels).toContain('Test event');
    expect(run.archive.snapshot.firedEventIds).toContain('adhoc-1');
    expect(run.archive.snapshot.vitals.spo2).toBe(90);
  });

  it('is in the record’s scenario, which the app’s own archive code accepts', () => {
    const run = play(script, 30);
    expect(run.archive.scenario.events.at(-1)).toEqual({ ...ADDED, id: 'adhoc-1' });
    const valid = validateArchivedSession(JSON.parse(JSON.stringify(run.archive)));
    expect(valid.ok, valid.ok ? '' : valid.errors.join('; ')).toBe(true);
  });
});

describe('a control while the clock is not running', () => {
  it('is carried out at once before the start, and the monitor is told', () => {
    const run = play([[-1, 'instructor', command({ name: 'set_art_line', on: true }), 'dr-test']]);
    expect(run.accepted).toEqual([1]);
    const told = run.beforeStart.filter((o) => o.type === 'snapshot');
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ snapshot: { status: 'idle' } });
    // Before the session's own first line.
    expect(run.labels.indexOf('Arterial line placed')).toBeLessThan(run.labels.indexOf('Scenario started'));
    expect(run.inputLog).toEqual([
      { step: 0, override: command({ name: 'set_art_line', on: true }), by: 'dr-test', beforeStart: true },
    ]);
  });

  it('is carried out at once while it is held, and logged at the step it stands on', () => {
    const session = new BrainSession(pack, { sessionId: 'TEST', mode: 'exam' });
    session.start();
    for (let i = 0; i < 50; i++) session.step(STEP_SEC);
    session.override([{ type: 'pause' }]);
    session.drain();
    session.override([command({ name: 'set_vital', key: 'spo2', value: 91 })]);
    const outs = session.drain();
    expect(outs).toEqual([expect.objectContaining({ type: 'snapshot' })]);
    expect(session.snapshot().vitals.spo2).toBe(91);
    session.override([{ type: 'resume' }]);
    session.step(STEP_SEC);
    const archive = session.end(TEST_ENDED_AT);
    const ended = session.drain().find((o) => o.type === 'ended');
    expect(ended && ended.type === 'ended' ? ended.inputLog : []).toEqual([
      { step: 50, override: { type: 'pause' } },
      { step: 50, override: command({ name: 'set_vital', key: 'spo2', value: 91 }) },
      { step: 50, override: { type: 'resume' } },
    ]);
    expect(archive.snapshot.vitals.spo2).toBe(91);
  });

  it('is refused once the session has ended', () => {
    const session = new BrainSession(pack, { sessionId: 'TEST', mode: 'exam' });
    session.start();
    session.step(STEP_SEC);
    session.end(TEST_ENDED_AT);
    session.drain();
    session.override([command({ name: 'cycle_nibp' })]);
    expect(session.drain()).toEqual([
      expect.objectContaining({ type: 'override_refused', reason: 'the session has ended' }),
    ]);
  });
});

describe('a session an instructor ran from the controls', () => {
  const script: Move[] = [
    [-1, 'instructor', command({ name: 'set_pre_brief', on: true }), 'dr-test'],
    [-1, 'instructor', command({ name: 'set_art_line', on: true }), 'dr-test'],
    [-1, 'instructor', command({ name: 'set_vital', key: 'hr', value: 88 })],
    [3, 'instructor', command({ name: 'set_vital', key: 'sbp', value: 82, overSec: 10 }), 'dr-test'],
    [4, 'learner', { type: 'drug', agent: 'phenylephrine', doseMg: 0.1 }],
    [6, 'instructor', command({ name: 'set_rhythm', rhythm: 'sinus_tach' })],
    [7, 'instructor', command({ name: 'add_event', event: ADDED })],
    [9, 'instructor', { type: 'fire_event', eventId: 'adhoc-1' }],
    [10, 'instructor', { type: 'pause' }],
    [12, 'instructor', command({ name: 'set_vent', patch: { peep: 8 }, overSec: 2 })],
    [13, 'instructor', command({ name: 'add_note', text: 'Test note' })],
    [15, 'instructor', { type: 'resume' }],
    [16, 'instructor', command({ name: 'pin_next_event', eventId: 'no-such-event' })],
    [17, 'instructor', command({ name: 'set_alarm_off', vital: 'spo2', off: true })],
  ];

  it('is reproduced exactly from its input log, whatever the frame times', () => {
    const run = play(script, 40);
    expect(run.inputLog.filter((e) => 'override' in e && e.beforeStart)).toHaveLength(3);
    const again = replaySession({ pack, inputLog: run.inputLog, totalSteps: run.steps });
    expect(JSON.stringify(again.archive)).toBe(JSON.stringify(run.archive));
    expect(again.inputLog).toEqual(run.inputLog);
    const uneven = replaySession({
      pack,
      inputLog: run.inputLog,
      totalSteps: run.steps,
      hostDt: (call) => (call % 3 === 0 ? STEP_SEC : STEP_SEC / 2),
    });
    expect(JSON.stringify(uneven.archive)).toBe(JSON.stringify(run.archive));
  });

  it('produces a record the app’s own archive code accepts', () => {
    const run = play(script, 40);
    const valid = validateArchivedSession(JSON.parse(JSON.stringify(run.archive)));
    expect(valid.ok, valid.ok ? '' : valid.errors.join('; ')).toBe(true);
  });
});

describe('a control and a patient that computes its own numbers', () => {
  /** A stand-in for a model (not physiology): it declares the systolic
   *  pressure and the heart rate, and also writes two machine readings, the
   *  inspired CO2 and the twitch count without declaring them. */
  const computing: PatientKind = {
    id: 'computing',
    ownedVitals: ['sbp', 'hr'],
    usesFormulary: false,
    parseSpec: (raw) => ({ ok: true, spec: raw }),
    create: (): Patient => ({
      apply: () => ({}),
      step: () => undefined,
      project: () => ({ vitals: { sbp: 120, hr: 70 }, vent: { pip: 20, vt: 450 }, fico2: 0, nmb: { tofCount: 4 } }),
      facts: () => ({}),
      traceSample: () => ({}),
      glotticExposure: () => 0,
    }),
  };
  const { formulary: _none, ...rest } = RAW;
  const model = load({ ...rest, patient: 'computing' }, [computing]);
  const one = (control: object, untilSec = 20) => play([[5, 'instructor', command(control)]], untilSec, model);

  it('is refused for a number the patient computes: it would be gone on the next step', () => {
    const refusals: [object, RegExp][] = [
      [{ name: 'set_vital', key: 'sbp', value: 70 }, /the computing patient computes sbp$/],
      [{ name: 'set_vent', patch: { pip: 30, peep: 8 } }, /the computing patient computes pip$/],
      [{ name: 'set_fico2', value: 3 }, /the computing patient computes fico2$/],
      [{ name: 'set_nmb', patch: { tofCount: 2 } }, /the computing patient computes tofCount$/],
      [
        { name: 'add_event', event: { ...ADDED, effects: [{ vitals: { sbp: 60, spo2: 90 } }] } },
        /the computing patient computes sbp$/,
      ],
      [{ name: 'set_auto_events', on: true }, /the timed events .* set numbers the computing patient computes$/],
    ];
    for (const [control, reason] of refusals) {
      const run = one(control);
      expect(run.refused, JSON.stringify(control)).toEqual([
        expect.objectContaining({ reason: expect.stringMatching(reason) }),
      ]);
      expect(run.labels).not.toContain(MARK);
    }
  });

  it('is carried out for a number it leaves alone', () => {
    const spo2 = one({ name: 'set_vital', key: 'spo2', value: 91 });
    expect(spo2.refused).toEqual([]);
    expect(spo2.archive.snapshot.vitals.spo2).toBe(91);
    const peep = one({ name: 'set_vent', patch: { peep: 8 } });
    expect(peep.refused).toEqual([]);
    expect(peep.archive.snapshot.vitals.vent?.peep).toBe(8);
  });

  it('changes the rhythm without the rate that would come with it, when the rate is the patient’s', () => {
    const run = one({ name: 'set_rhythm', rhythm: 'sinus_brady' });
    expect(run.refused).toEqual([]);
    expect(run.archive.snapshot.vitals.rhythm).toBe('sinus_brady');
    expect(run.archive.snapshot.vitals.hr).toBe(70);
    expect(run.labels.some((l) => l.startsWith('HR →'))).toBe(false);
  });
});

describe('holding a number the patient computes', () => {
  /** A stand-in for a model (not physiology): a systolic pressure that
   *  falls by one a second from 120, and a heart rate that stays at 70. */
  const falling: PatientKind = {
    id: 'falling',
    ownedVitals: ['sbp', 'hr'],
    usesFormulary: false,
    parseSpec: (raw) => ({ ok: true, spec: raw }),
    create: (): Patient => {
      let sec = 0;
      return {
        apply: () => ({}),
        step: (dt) => void (sec += dt),
        project: () => ({ vitals: { sbp: 120 - sec, hr: 70 } }),
        facts: () => ({}),
        traceSample: () => ({}),
        glotticExposure: () => 0,
      };
    },
  };
  const { formulary: _none, ...rest } = RAW;
  const model = load({ ...rest, patient: 'falling' }, [falling]);
  const hold = (value: number, overSec?: number) => command({ name: 'hold_vital', key: 'sbp', value, ...(overSec === undefined ? {} : { overSec }) });
  const release = (overSec?: number) => command({ name: 'release_vital', key: 'sbp', ...(overSec === undefined ? {} : { overSec }) });

  /** Run a session, doing each move at its second, and read the monitor's
   *  systolic pressure and what is held at each of `at`. */
  function watch(moves: [atSec: number, input: unknown][], at: number[], untilSec = 40) {
    const session = new BrainSession(model, { sessionId: 'TEST', mode: 'exam' });
    const seen = new Map<number, { sbp: number; held: ReturnType<BrainSession['heldVitals']> }>();
    const refused: string[] = [];
    session.start();
    for (let i = 0; i <= Math.round(untilSec / STEP_SEC); i++) {
      const t = Math.round(i * STEP_SEC * 10) / 10;
      for (const [when, input] of moves) if (when === t) session.override([input], 'dr-test');
      if (at.includes(t)) seen.set(t, { sbp: session.snapshot().vitals.sbp, held: session.heldVitals() });
      session.step(STEP_SEC);
      for (const out of session.drain()) if (out.type === 'override_refused') refused.push(out.reason);
    }
    const steps = session.stepCount;
    const archive = session.end(TEST_ENDED_AT);
    const ended = session.drain().find((o) => o.type === 'ended');
    return { seen, refused, steps, archive, labels: archive.snapshot.log.map((l) => l.label), inputLog: (ended && ended.type === 'ended' ? ended.inputLog : []) as InputLogEntry[] };
  }
  const sbp = (run: ReturnType<typeof watch>, t: number) => run.seen.get(t)!.sbp;

  it('the monitor reads the held value while the patient goes on underneath', () => {
    const run = watch([[5, hold(90)]], [4, 6, 20, 30]);
    expect(run.refused).toEqual([]);
    expect(sbp(run, 4)).toBeCloseTo(116, 6);
    expect(sbp(run, 6)).toBe(90);
    expect(sbp(run, 30)).toBe(90);
    // What the instructor's screen is given: the hold, and the patient's own number beside it.
    expect(run.seen.get(20)!.held).toEqual([{ key: 'sbp', value: 90, own: expect.closeTo(100, 5) }]);
    expect(run.seen.get(30)!.held[0]!.own).toBeCloseTo(90, 5);
    expect(run.seen.get(4)!.held).toEqual([]);
  });

  it('says so in the log as the instructor’s, in the engine’s own words for the number', () => {
    const run = watch([[5, hold(90)], [15, release()]], []);
    const at = run.labels.indexOf('Held: SBP 90 mmHg');
    expect(run.labels[at - 1]).toBe(MARK);
    const gone = run.labels.indexOf('Released: SBP');
    expect(run.labels[gone - 1]).toBe(MARK);
    expect(gone).toBeGreaterThan(at);
  });

  it('let go, the monitor goes back to the patient’s own number, wherever that has got to', () => {
    const run = watch([[5, hold(140)], [15, release()]], [14, 16, 25]);
    expect(sbp(run, 14)).toBe(140);
    expect(sbp(run, 16)).toBeCloseTo(104, 6);
    expect(sbp(run, 25)).toBeCloseTo(95, 6);
    expect(run.seen.get(16)!.held).toEqual([]);
  });

  it('gets there, and comes back, over the time it is given', () => {
    const run = watch([[5, hold(75, 10)], [20, release(10)]], [5, 10, 15, 19, 25, 30, 31]);
    // From the 115 the monitor read at 5 s to 75, over ten seconds.
    expect(sbp(run, 10)).toBeCloseTo(95, 6);
    expect(sbp(run, 15)).toBeCloseTo(75, 6);
    expect(sbp(run, 19)).toBe(75);
    // From 75 back to the patient's own, which is 95 at 25 s and 90 at 30 s: half way, then there.
    expect(sbp(run, 25)).toBeCloseTo(75 + (95 - 75) / 2, 6);
    expect(sbp(run, 30)).toBeCloseTo(90, 6);
    expect(sbp(run, 31)).toBeCloseTo(89, 6);
  });

  it('a second hold replaces the first, from where the monitor stands', () => {
    const run = watch([[5, hold(90)], [10, hold(60, 10)]], [15, 21]);
    expect(sbp(run, 15)).toBeCloseTo(75, 6);
    expect(sbp(run, 21)).toBe(60);
    expect(run.seen.get(21)!.held).toHaveLength(1);
  });

  it('keeps the value inside what the monitor can show', () => {
    const run = watch([[5, hold(100000)]], [6]);
    expect(sbp(run, 6)).toBe(clampVital('sbp', 100000));
    expect(sbp(run, 6)).toBeLessThan(1000);
  });

  it('is refused for a number the patient does not compute, and a release for one that is not held', () => {
    const run = watch(
      [
        [5, command({ name: 'hold_vital', key: 'spo2', value: 90 })],
        [6, release()],
        [7, command({ name: 'set_vital', key: 'sbp', value: 90 })],
      ],
      [8],
    );
    expect(run.refused).toEqual(['the falling patient does not compute spo2: set it', 'sbp is not being held', 'the falling patient computes sbp']);
    expect(run.labels).not.toContain(MARK);
    expect(sbp(run, 8)).toBeCloseTo(112, 6);
  });

  it('is not for a patient that computes nothing: there the number is set', () => {
    const scripted = play([[5, 'instructor', hold(90)]]);
    expect(scripted.refused).toEqual([expect.objectContaining({ reason: 'the scripted patient does not compute sbp: set it' })]);
  });

  it('can be put on before the session starts, and is on the monitor at once', () => {
    const session = new BrainSession(model, { sessionId: 'TEST', mode: 'exam' });
    session.override([hold(95)], 'dr-test');
    expect(session.snapshot().vitals.sbp).toBe(95);
    expect(session.heldVitals()).toEqual([{ key: 'sbp', value: 95, own: 120 }]);
  });

  it('a session with holds in it runs again exactly from its inputs', () => {
    const moves: [number, unknown][] = [[5, hold(75, 10)], [12, hold(60)], [20, release(10)], [33, hold(130, 3)]];
    const run = watch(moves, []);
    expect(run.inputLog).toHaveLength(4);
    const again = replaySession({ pack: model, inputLog: run.inputLog, totalSteps: run.steps });
    expect(JSON.stringify(again.archive)).toBe(JSON.stringify(run.archive));
    const valid = validateArchivedSession(JSON.parse(JSON.stringify(run.archive)));
    expect(valid.ok, valid.ok ? '' : valid.errors.join('; ')).toBe(true);
  });

  it('are commands the protocol lists, and nothing else is', () => {
    expect(instructorCommandSchema.safeParse({ name: 'hold_vital', key: 'sbp', value: 90, overSec: 3 }).success).toBe(true);
    expect(instructorCommandSchema.safeParse({ name: 'release_vital', key: 'sbp' }).success).toBe(true);
    expect(instructorCommandSchema.safeParse({ name: 'hold_vital', key: 'rhythm', value: 1 }).success).toBe(false);
    expect(instructorCommandSchema.safeParse({ name: 'hold_vital', key: 'sbp' }).success).toBe(false);
    expect(instructorCommandSchema.safeParse({ name: 'release_vital', key: 'sbp', value: 90 }).success).toBe(true);
  });
});

