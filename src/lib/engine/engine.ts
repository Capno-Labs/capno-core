import type {
  ActionRecord,
  ActionStatus,
  AlarmLimits,
  AlarmParam,
  AlarmProfile,
  AlarmSide,
  AlarmState,
  AnestheticAgent,
  CapnoShape,
  EcgLead,
  EcgMorphology,
  FacultyNote,
  LogEntry,
  NeuromuscularBlock,
  NibpReading,
  NmbKey,
  NumericVitals,
  Patient,
  PvcFrequency,
  ReleasedResult,
  ResultPanel,
  Rhythm,
  Scenario,
  ScenarioEvent,
  SimSnapshot,
  SimStatus,
  TofReading,
  VentKey,
  Ventilation,
  VitalEffect,
  Vitals,
  VitalsHistorySample,
} from './types';
import {
  AGENT_LABELS,
  ALARM_PARAMS,
  ALARM_PROFILE_LABELS,
  CAPNO_SHAPE_LABELS,
  FRESH_GAS_KEYS,
  FICO2_MAX,
  formatStMm,
  hasPulse,
  MAX_RELEASED_RESULTS,
  NMB_KEYS,
  NMB_META,
  NORMAL_ECG,
  NUMERIC_VITAL_KEYS,
  PVC_FREQUENCY_LABELS,
  QRS_WIDTH_LABELS,
  QT_INTERVAL_LABELS,
  RHYTHM_LABELS,
  ST_FIELD,
  ST_MM_MAX,
  ST_MM_MIN,
  T_WAVE_LABELS,
  UNBLOCKED,
  VENT_KEYS,
  VENT_META,
} from './types';
import { optionalEventIds } from './flow';
import {
  ALARM_PARAM_META,
  ALARM_SET_KEYS,
  clampNmb,
  clampVent,
  clampVital,
  defaultVentilation,
  DEFAULT_FRESH_GAS_L_MIN,
  flowsForFio2,
  freshGasO2Pct,
  washInTimeConstantSec,
  evaluateAlarms,
  macMultiple,
  maxDbpFor,
  measuredEtco2,
  resolveAlarmLimits,
  steppedAlarmLimit,
  withAlarmLimit,
  roundVital,
  TOF_INTERVAL_SEC,
  tofReading,
  VITAL_META,
} from './vitals';

/**
 * A scenario's starting machine readings: the patient's defaults, with
 * whatever the baseline states laid over them — and whether inspired oxygen
 * starts out held at a stated value instead of following the fresh gas.
 *  - Only an FiO2 stated (every scenario written before the flowmeters):
 *    the flows are the ones that give it, and it follows them from then on.
 *  - Only flows stated: the FiO2 is what they deliver.
 *  - An FiO2 the flows do not deliver — stated with flows that give
 *    something else, or under 21%, which no mixture of air and oxygen gives
 *    — is held: a supply fault from the start.
 */
function baselineVentilation(
  patient: Patient,
  stated: Partial<Ventilation> | undefined,
): { vent: Ventilation; fio2Held: boolean } {
  const vent = defaultVentilation(patient);
  for (const key of VENT_KEYS) {
    const value = stated?.[key];
    if (value !== undefined) vent[key] = clampVent(key, value);
  }
  const flowsStated = FRESH_GAS_KEYS.some((key) => stated?.[key] !== undefined);
  if (!flowsStated) Object.assign(vent, flowsForFio2(vent.fio2, DEFAULT_FRESH_GAS_L_MIN));
  const mix = freshGasO2Pct(vent.o2Flow, vent.airFlow);
  if (stated?.fio2 === undefined) {
    if (mix !== null) vent.fio2 = mix;
    return { vent, fio2Held: false };
  }
  return { vent, fio2Held: mix === null || Math.abs(mix - vent.fio2) > 0.5 };
}

/** A scenario's starting inspired CO2: none unless the baseline states it. */
const fico2Start = (stated: number | undefined): number => clampFico2(stated ?? 0);

/**
 * Fewer than four twitches means there is no fourth to compare, so the ratio
 * is 0 unless stated — and a later recovery climbs from there, not from the
 * 100% of an unblocked patient.
 */
function withRatioFollowingCount(patch: Partial<NeuromuscularBlock>): Partial<NeuromuscularBlock> {
  return patch.tofCount !== undefined && patch.tofCount < 4 && patch.tofRatio === undefined
    ? { ...patch, tofRatio: 0 }
    : patch;
}

/** A scenario's starting neuromuscular block: none, with whatever the
 *  baseline states laid over it. */
function baselineNmb(stated: Partial<NeuromuscularBlock> | undefined): NeuromuscularBlock {
  const nmb = { ...UNBLOCKED };
  const asked = withRatioFollowingCount(stated ?? {});
  for (const key of NMB_KEYS) {
    const value = asked[key];
    if (value !== undefined) nmb[key] = clampNmb(key, value);
  }
  return nmb;
}

/** Presses on the same alarm limit this close together are one adjustment in the log. */
const ALARM_LIMIT_LOG_MERGE_SEC = 5;

/** Who operated the alarm setup: the faculty controller (the default) or a
 *  learner's display. A learner's change says so in the log. */
export type AlarmSetupSource = 'faculty' | 'display';
const LEARNER_DETAIL = 'on a student display';

/** What `SimulationEngine.drive` can write: any subset of the numeric vitals,
 *  the machine readings, the neuromuscular block and the inspired CO2. */
export interface DrivePatch {
  vitals?: Partial<NumericVitals>;
  vent?: Partial<Ventilation>;
  nmb?: Partial<NeuromuscularBlock>;
  /** Inspired CO2, mmHg. */
  fico2?: number;
}

function clampFico2(value: number): number {
  return Math.min(FICO2_MAX, Math.max(0, value));
}

const ECG_LEADS: readonly EcgLead[] = ['II', 'V5'];
type StField = (typeof ST_FIELD)[EcgLead];
const ST_FIELDS: readonly StField[] = ['stMm', 'stV5Mm'];

/** Rate an escape rhythm is brought to when selected above its range. */
const ESCAPE_RATES: Partial<Record<Rhythm, { above: number; hr: number }>> = {
  junctional: { above: 60, hr: 50 },
  av_block_3: { above: 60, hr: 45 },
  idioventricular: { above: 40, hr: 35 },
};

/**
 * SimulationEngine — a deterministic, tick-driven state machine for one
 * scenario session.
 *
 * The engine is authoritative on exactly one client (the faculty controller).
 * It has no timers of its own: the host calls `tick(dtSec)` on whatever
 * cadence it likes (the UI uses 500 ms). All time inside the engine is
 * elapsed *scenario* seconds, so pausing simply means not ticking.
 *
 * Numeric vitals ramp linearly toward per-vital targets, which makes
 * faculty-driven changes look like real physiology on the student monitor
 * instead of stepping instantly.
 */
const HISTORY_SAMPLE_SEC = 10;
/** ~8 h at one sample per 10 s — a generous ceiling, not a real limit. */
const MAX_HISTORY_SAMPLES = 2880;
/** A snapshot is rebuilt twice a second, so it carries only the newest log
 *  entries — an uncapped log would grow every one with session length.
 *  The full log stays in the engine (`getFullLog()`) for the archive. */
const SNAPSHOT_LOG_TAIL = 100;

/** The numbers an instructor can take over from the case, each by itself but
 *  for the two pressures, which go together (`takeVitals`). */
export const MANUAL_VITALS = ['hr', 'sbp', 'dbp', 'spo2', 'etco2', 'rr', 'temp'] as const satisfies readonly (keyof NumericVitals)[];
export type ManualVital = (typeof MANUAL_VITALS)[number];

/** Where a number is going, and who has it. */
export interface VitalCourse {
  value: number;
  target: number;
  /** Seconds until it is there; 0 at rest. */
  leftSec: number;
  /** An instructor has it: what the case does with it goes on unseen. */
  manual: boolean;
  /** What the case has made of it meanwhile, while it is manual. */
  plan?: { value: number; target: number; leftSec: number };
}

/** A change of numbers that is still to come, from an event that was fired
 *  or from one on the automatic schedule. */
export interface PlannedChange {
  atSec: number;
  label: string;
  vitals: Partial<Record<ManualVital, number>>;
}

interface Ramp {
  target: number;
  ratePerSec: number;
}

/** A manual number's entries in the log, told from other changes of a number. */
const MANUAL_WORD = 'manual';
export const isManualEntry = (entry: LogEntry): boolean =>
  entry.kind === 'vital_change' && (entry.detail ?? '').split(/[ ,]/).includes(MANUAL_WORD);

const secondsLeft = (value: number, ramp: Ramp | null | undefined): number =>
  ramp ? Math.abs(ramp.target - value) / ramp.ratePerSec : 0;

/** One step of a number along its ramp. */
const along = (value: number, ramp: Ramp, dtSec: number): number => {
  const step = ramp.ratePerSec * dtSec;
  return value < ramp.target ? Math.min(ramp.target, value + step) : Math.max(ramp.target, value - step);
};

/** "HR → 48 bpm", "BP → 72/40 mmHg": the two pressures are one. */
function targetWords(values: Partial<Record<ManualVital, number>>): string[] {
  const { sbp, dbp } = values;
  const one = (key: ManualVital, value: number) => `${VITAL_META[key].label} → ${roundVital(key, value)} ${VITAL_META[key].unit}`;
  return MANUAL_VITALS.flatMap((key) => {
    const value = values[key];
    if (value === undefined) return [];
    if (sbp === undefined || dbp === undefined || (key !== 'sbp' && key !== 'dbp')) return [one(key, value)];
    return key === 'sbp' ? [`BP → ${roundVital('sbp', sbp)}/${roundVital('dbp', dbp)} ${VITAL_META.sbp.unit}`] : [];
  });
}

/** One firing of an event. */
export interface EventFiring {
  readonly eventId: string;
  readonly atSec: number;
}

/** A typed result as it is sent: trimmed, without the rows left empty; nothing if nothing is left. */
export function typedResult(panel: Omit<ResultPanel, 'id'>): Omit<ResultPanel, 'id'> | undefined {
  const items = panel.items
    .map((item) => ({ ...item, name: item.name.trim(), value: item.value.trim(), unit: item.unit?.trim() || undefined }))
    .filter((item) => item.name && item.value);
  const label = panel.label.trim();
  if (!label || items.length === 0) return undefined;
  const note = panel.note?.trim();
  return { label, items, ...(note ? { note } : {}) };
}

export class SimulationEngine {
  readonly scenario: Scenario;
  readonly sessionId: string;

  /**
   * The session's working event list: the authored events plus any added
   * live by the instructor (addEvent). The scenario object itself is never
   * mutated — ad-hoc events exist only for this engine's lifetime and reach
   * the archive via getEffectiveScenario().
   */
  private events: ScenarioEvent[];
  /**
   * Instructor override for what "next up" means (see flow.ts
   * nextUnfiredEvent). A fired or unknown pin is simply ignored there, so no
   * clear-on-fire bookkeeping is needed; reset() clears it.
   */
  private pinnedNextEventId: string | null = null;
  private readonly ruleFired: ReadonlySet<string>;
  private readonly optionalIds: ReadonlySet<string>;

  private status: SimStatus = 'idle';
  private elapsedSec = 0;
  private phaseId: string;
  /** Elapsed time at the last phase change, for the stepper's phase timer. */
  private phaseChangedAtSec = 0;
  private rhythm: Rhythm;
  private capnoShape: CapnoShape;
  /** Elapsed time when the capnogram shape last changed (esophageal decay). */
  private capnoShapeSetAtSec = 0;
  /** Inspired CO2, mmHg; ramps like a numeric vital. */
  private fico2 = 0;
  private fico2Ramp: { target: number; ratePerSec: number } | null = null;
  private pvcFrequency: PvcFrequency;
  /** No pulse despite an organized rhythm (PEA, pulseless VT). */
  private pulseless = false;
  /** Anesthesia-machine readings; each ramps like a numeric vital. */
  private vent: Ventilation;
  private ventRamps: Partial<Record<VentKey, { target: number; ratePerSec: number }>> = {};
  /** The monitor shows the machine tiles. Faculty can toggle at runtime. */
  private ventShown: boolean;
  /** Inspired oxygen is held at a stated value rather than following the
   *  fresh gas flows (a supply fault, or an instructor's override). */
  private fio2Held: boolean;
  private agent: AnestheticAgent;
  /** Neuromuscular block; each field ramps like a numeric vital. */
  private nmb: NeuromuscularBlock;
  private nmbRamps: Partial<Record<NmbKey, { target: number; ratePerSec: number }>> = {};
  /** The twitch monitor's last measurement; null = no twitch monitor attached. */
  private lastTof: TofReading | null = null;
  /** ECG complex morphology. The ST level ramps like a numeric vital. */
  private ecg: Required<EcgMorphology>;
  private stRamps: Partial<Record<StField, { target: number; ratePerSec: number }>> = {};
  /** The monitor shows a V5 lead under lead II. Faculty can toggle at runtime. */
  private v5Lead: boolean;

  /** Current interpolated values. */
  private current: NumericVitals;
  /** Per-vital ramp: target value + rate (units/sec). Absent = at rest. */
  private ramps = new Map<keyof NumericVitals, Ramp>();
  /**
   * The numbers an instructor has taken over, each with what the case makes
   * of it meanwhile: `current` and `ramps` are the instructor's, and what an
   * event does to such a number goes here. Not in the snapshot.
   */
  private plans = new Map<ManualVital, { value: number; ramp: Ramp | null }>();
  /** Effects scheduled for a future elapsed time (from afterSec / autoAtSec). */
  private pendingEffects: {
    atSec: number;
    effect: VitalEffect;
    /** Display label for the log; never used as identity. */
    sourceLabel: string;
    /** Owning event id — cancellation and attribution key. Absent for
     *  ad-hoc named effects (applyNamedEffect). */
    eventId?: string;
    /** Queued by the autoAtSec schedule (vs. a manual trigger's afterSec delay). */
    fromAuto?: boolean;
  }[] = [];

  private log: LogEntry[] = [];
  private notes: FacultyNote[] = [];
  private actions: ActionRecord[];
  private firedEventIds = new Set<string>();
  /** Every firing, oldest first, by event id: the log names an event by its
   *  label, which two events may share. Kept here, not in the snapshot. */
  private firings: EventFiring[] = [];
  /** Results sent to the displays this run, oldest first. */
  private releasedResults: ReleasedResult[] = [];
  private releaseCount = 0;
  /** releaseId → the prepared result it came from (faculty-side only). */
  private releaseSources = new Map<string, string>();
  private alarmsSilenced = false;
  /** Alarms silenced with the monitor's Silence key (see alarmKey). */
  private acknowledged = new Set<string>();
  /** The monitor's patient category and the alarm limits in force. */
  private alarmProfile: AlarmProfile;
  private alarmLimits: AlarmLimits;
  /** Vitals and machine readings whose limit alarms are switched off. */
  private alarmsOff: Set<AlarmParam>;

  /** Arterial line in place: continuous BP, no cuff. Faculty can toggle at runtime. */
  private artLine: boolean;
  /** Last cuff reading (null while an arterial line is in place). */
  private lastNibp: NibpReading | null = null;
  /** Low-frequency vitals record the debrief derives its turning points from (archive-only). */
  private history: VitalsHistorySample[] = [];
  private lastHistorySec = Number.NEGATIVE_INFINITY;

  /**
   * When false, autoAtSec events are never queued — every event waits for a
   * manual trigger. Defaults to true so the core keeps its authored-timeline
   * semantics; UIs that want the instructor as pacemaker pass false.
   */
  private autoEventsEnabled: boolean;

  /**
   * When true, snapshots taken before the scenario starts carry the patient's
   * pre-operative details for the student display. Off unless the instructor
   * turns it on: a scenario's patient block may hold notes written for
   * faculty, and nothing should reach learners that nobody chose to show
   * them. An instructor preference, like autoEventsEnabled.
   */
  private preBriefEnabled: boolean;
  /** Learners may operate the monitor's alarm setup from their display. */
  private learnerAlarmSetup: boolean;

  constructor(
    scenario: Scenario,
    sessionId: string,
    options?: {
      autoEvents?: boolean;
      preBrief?: boolean;
      learnerAlarmSetup?: boolean;
      /** The events a case's rules can fire on this run. */
      ruleFired?: readonly string[];
    },
  ) {
    this.scenario = scenario;
    this.sessionId = sessionId;
    this.events = [...scenario.events];
    this.ruleFired = new Set(options?.ruleFired);
    this.optionalIds = optionalEventIds(scenario, this.ruleFired);
    this.autoEventsEnabled = options?.autoEvents ?? true;
    this.preBriefEnabled = options?.preBrief ?? false;
    this.learnerAlarmSetup = options?.learnerAlarmSetup ?? true;
    this.phaseId = scenario.phases[0]?.id ?? 'main';
    const { rhythm, capnoShape, pvcFrequency, ecg, pulseless, fico2, vent, agent, nmb, ...numeric } =
      scenario.baselineVitals;
    this.rhythm = rhythm;
    this.capnoShape = capnoShape ?? 'normal';
    this.fico2 = fico2Start(fico2);
    ({ vent: this.vent, fio2Held: this.fio2Held } = baselineVentilation(scenario.patient, vent));
    this.ventShown = vent !== undefined;
    this.agent = agent ?? 'sevoflurane';
    this.nmb = baselineNmb(nmb);
    this.lastTof = nmb !== undefined ? tofReading(this.nmb, 0) : null;
    this.pvcFrequency = pvcFrequency ?? 'occasional';
    this.ecg = { ...NORMAL_ECG, ...ecg };
    this.pulseless = pulseless ?? false;
    this.current = { ...numeric };
    // Baselines are authored content: guarantee the pulse-pressure floor here
    // too (this value seeds the first NIBP reading before any tick can pin it).
    this.current.dbp = Math.min(this.current.dbp, maxDbpFor(this.current.sbp));
    this.actions = scenario.expectedActions.map((a) => ({ actionId: a.id, status: 'pending' }));
    this.artLine = scenario.monitoring?.artLine ?? false;
    this.v5Lead = scenario.monitoring?.v5 ?? false;
    this.alarmProfile = scenario.monitoring?.alarmProfile ?? 'adult';
    this.alarmLimits = resolveAlarmLimits(scenario.monitoring);
    this.alarmsOff = new Set(scenario.monitoring?.alarmsOff);
    if (this.usesCuff()) {
      this.lastNibp = { sbp: this.current.sbp, dbp: this.current.dbp, atSec: 0 };
    }
  }

  private usesCuff(): boolean {
    return !this.artLine;
  }

  private nibpIntervalSec(): number {
    return this.scenario.monitoring?.nibpIntervalSec ?? 180;
  }

  // ── Session control ────────────────────────────────────────────────────────

  start(): void {
    if (this.status === 'running') return;
    if (this.status === 'idle') {
      this.addLog('session', 'Scenario started');
      // Queue scenario-defined automatic events (skip any already fired
      // manually while idle — e.g. fired from the events panel during setup).
      if (this.autoEventsEnabled) this.queueAutoEvents();
    } else {
      this.addLog('session', 'Scenario resumed');
    }
    this.status = 'running';
    if (this.history.length === 0) this.recordHistorySample();
  }

  pause(): void {
    if (this.status !== 'running') return;
    this.status = 'paused';
    this.addLog('session', 'Scenario paused');
  }

  /** End the session; pending actions become 'missed'. */
  end(): void {
    if (this.status === 'ended') return;
    this.status = 'ended';
    for (const rec of this.actions) {
      if (rec.status === 'pending') rec.status = 'missed';
    }
    // Close the trend record at the final moment.
    if (this.history.length > 0 && this.elapsedSec > this.lastHistorySec) {
      this.recordHistorySample();
    }
    this.addLog('session', 'Scenario ended');
  }

  /**
   * Turn the autoAtSec schedule on or off, mid-session if needed. Turning off
   * cancels queued auto effects; turning on schedules only autos still in the
   * future (past-due unfired events stay manual — no surprise retro-fire).
   * The flag survives reset(): it is an instructor preference, not scenario
   * state.
   */
  setAutoEvents(on: boolean): void {
    if (on === this.autoEventsEnabled) return;
    this.autoEventsEnabled = on;
    if (this.status === 'running' || this.status === 'paused') {
      if (on) {
        this.queueAutoEvents(this.elapsedSec);
      } else {
        // Cancel only autos that have NOT fired yet: an already-fired event's
        // later-staged (afterSec) effects are part of a logged development
        // and must complete regardless of the schedule toggle.
        this.pendingEffects = this.pendingEffects.filter(
          (p) => !p.fromAuto || (p.eventId !== undefined && this.firedEventIds.has(p.eventId)),
        );
      }
    }
    if (this.status !== 'idle') {
      this.addLog('session', `Auto events ${on ? 'on' : 'off'}`);
    }
  }

  getAutoEventsEnabled(): boolean {
    return this.autoEventsEnabled;
  }

  /** Show or hide the patient pre-brief on student displays before the
   *  scenario starts. Survives reset(), like setAutoEvents. Not logged: it
   *  only matters while idle, before the log begins. */
  setPreBrief(on: boolean): void {
    this.preBriefEnabled = on;
  }

  getPreBriefEnabled(): boolean {
    return this.preBriefEnabled;
  }

  /** Queue effects for unfired autoAtSec events strictly after `afterSec`
   *  (default: all of them — used at start). */
  private queueAutoEvents(afterSec = Number.NEGATIVE_INFINITY): void {
    for (const ev of this.events) {
      if (ev.autoAtSec === undefined || ev.autoAtSec <= afterSec) continue;
      if (this.firedEventIds.has(ev.id)) continue;
      for (const effect of ev.effects) {
        this.pendingEffects.push({
          atSec: ev.autoAtSec + (effect.afterSec ?? 0),
          effect,
          sourceLabel: ev.label,
          eventId: ev.id,
          fromAuto: true,
        });
      }
    }
  }

  /** Reset to baseline (fresh log, fresh actions, elapsed 0). Deliberately
   *  keeps autoEventsEnabled, preBriefEnabled and learnerAlarmSetup — instructor preferences,
   *  not scenario state. */
  reset(): void {
    this.status = 'idle';
    this.elapsedSec = 0;
    this.phaseId = this.scenario.phases[0]?.id ?? 'main';
    this.phaseChangedAtSec = 0;
    const { rhythm, capnoShape, pvcFrequency, ecg, pulseless, fico2, vent, agent, nmb, ...numeric } =
      this.scenario.baselineVitals;
    this.rhythm = rhythm;
    this.capnoShape = capnoShape ?? 'normal';
    this.capnoShapeSetAtSec = 0;
    this.fico2 = clampFico2(fico2 ?? 0);
    this.fico2Ramp = null;
    ({ vent: this.vent, fio2Held: this.fio2Held } = baselineVentilation(this.scenario.patient, vent));
    this.ventRamps = {};
    this.ventShown = vent !== undefined;
    this.agent = agent ?? 'sevoflurane';
    this.nmb = baselineNmb(nmb);
    this.nmbRamps = {};
    this.lastTof = nmb !== undefined ? tofReading(this.nmb, 0) : null;
    this.pvcFrequency = pvcFrequency ?? 'occasional';
    this.ecg = { ...NORMAL_ECG, ...ecg };
    this.stRamps = {};
    this.pulseless = pulseless ?? false;
    this.current = { ...numeric };
    this.current.dbp = Math.min(this.current.dbp, maxDbpFor(this.current.sbp));
    this.ramps.clear();
    this.plans.clear();
    this.pendingEffects = [];
    this.log = [];
    this.notes = [];
    this.firedEventIds.clear();
    this.firings = [];
    this.releasedResults = [];
    this.releaseCount = 0;
    this.releaseSources.clear();
    // A fresh run follows author order again; live-added events are kept —
    // they are part of this session's working set until the next load.
    this.pinnedNextEventId = null;
    this.alarmsSilenced = false;
    this.acknowledged.clear();
    this.actions = this.scenario.expectedActions.map((a) => ({ actionId: a.id, status: 'pending' }));
    this.artLine = this.scenario.monitoring?.artLine ?? false;
    this.v5Lead = this.scenario.monitoring?.v5 ?? false;
    this.alarmProfile = this.scenario.monitoring?.alarmProfile ?? 'adult';
    this.alarmLimits = resolveAlarmLimits(this.scenario.monitoring);
    this.alarmsOff = new Set(this.scenario.monitoring?.alarmsOff);
    this.lastNibp = this.usesCuff()
      ? { sbp: this.current.sbp, dbp: this.current.dbp, atSec: 0 }
      : null;
    this.history = [];
    this.lastHistorySec = Number.NEGATIVE_INFINITY;
  }

  // ── Time ───────────────────────────────────────────────────────────────────

  /** Advance the simulation by `dtSec` scenario-seconds. No-op unless running. */
  tick(dtSec: number): void {
    if (this.status !== 'running' || dtSec <= 0) return;
    this.advance(dtSec);
  }

  /**
   * Skip scenario time forward (e.g. through an uneventful maintenance
   * stretch). Works while running or paused; due auto events fire and vital
   * ramps progress. Advances in small chunks so effects that start mid-skip
   * (delayed effects, auto events) still ramp within the skipped window.
   */
  skipAhead(sec: number): void {
    if (sec <= 0 || this.status === 'idle' || this.status === 'ended') return;
    let remaining = sec;
    while (remaining > 0) {
      const step = Math.min(5, remaining);
      this.advance(step);
      remaining -= step;
    }
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    this.addLog('session', `Skipped ahead +${m}:${String(s).padStart(2, '0')}`);
  }

  private advance(dtSec: number): void {
    this.elapsedSec += dtSec;

    // Fire any effects whose time has come (auto events / delayed effects).
    const due = this.pendingEffects.filter((p) => p.atSec <= this.elapsedSec);
    this.pendingEffects = this.pendingEffects.filter((p) => p.atSec > this.elapsedSec);
    for (const p of due) {
      // Auto events log once, via their owning event id, on first effect
      // application (labels are display-only and may not be unique).
      if (p.fromAuto && p.eventId !== undefined && !this.firedEventIds.has(p.eventId)) {
        const autoEvent = this.events.find((e) => e.id === p.eventId);
        if (autoEvent) {
          this.recordFiring(autoEvent, 'automatic');
        }
      }
      this.applyEffectNow(p.effect);
    }

    // Ramp numeric vitals toward targets. dbp keeps its ramp until below —
    // the systolic pin can pull it back under a target it already reached.
    for (const [key, ramp] of this.ramps) {
      const next = along(this.current[key], ramp, dtSec);
      this.current[key] = next;
      if (next === ramp.target && key !== 'dbp') this.ramps.delete(key);
    }
    // Independent per-key ramps can transiently cross even when both
    // endpoints are valid (a fast dbp rise under a slow sbp rise): pin
    // diastolic to the pulse-pressure floor below systolic. A pinned dbp ramp
    // stays alive so diastolic resumes toward its target as systolic climbs.
    const dbpCeil = maxDbpFor(this.current.sbp);
    if (this.current.dbp > dbpCeil) this.current.dbp = dbpCeil;
    const dbpRamp = this.ramps.get('dbp');
    if (dbpRamp && this.current.dbp === dbpRamp.target) this.ramps.delete('dbp');

    // What the case makes of the numbers an instructor has, by the same rules.
    for (const [key, plan] of this.plans) {
      if (!plan.ramp) continue;
      plan.value = along(plan.value, plan.ramp, dtSec);
      if (plan.value === plan.ramp.target && key !== 'dbp') plan.ramp = null;
    }
    const [sbpPlan, dbpPlan] = [this.plans.get('sbp'), this.plans.get('dbp')];
    if (sbpPlan && dbpPlan) {
      dbpPlan.value = Math.min(dbpPlan.value, maxDbpFor(sbpPlan.value));
      if (dbpPlan.value === dbpPlan.ramp?.target) dbpPlan.ramp = null;
    }

    // The ST level ramps the same way.
    for (const key of VENT_KEYS) {
      const ramp = this.ventRamps[key];
      if (!ramp) continue;
      const step = ramp.ratePerSec * dtSec;
      const cur = this.vent[key];
      const next = cur < ramp.target ? Math.min(ramp.target, cur + step) : Math.max(ramp.target, cur - step);
      this.vent[key] = next;
      if (next === ramp.target) delete this.ventRamps[key];
    }
    // Inspired oxygen washes towards what the flowmeters deliver, at the
    // breathing system's pace. With no fresh gas at all it stays put.
    if (!this.fio2Held) {
      const mix = freshGasO2Pct(this.vent.o2Flow, this.vent.airFlow);
      const tau = washInTimeConstantSec(this.vent.o2Flow, this.vent.airFlow);
      if (mix !== null && tau !== null) {
        const next = mix + (this.vent.fio2 - mix) * Math.exp(-dtSec / tau);
        this.vent.fio2 = Math.abs(next - mix) < 0.05 ? mix : next;
      }
    }
    for (const key of NMB_KEYS) {
      const ramp = this.nmbRamps[key];
      if (!ramp) continue;
      const step = ramp.ratePerSec * dtSec;
      const cur = this.nmb[key];
      const next = cur < ramp.target ? Math.min(ramp.target, cur + step) : Math.max(ramp.target, cur - step);
      this.nmb[key] = next;
      if (next === ramp.target) delete this.nmbRamps[key];
    }
    if (this.fico2Ramp) {
      const { target, ratePerSec } = this.fico2Ramp;
      const step = ratePerSec * dtSec;
      this.fico2 = this.fico2 < target ? Math.min(target, this.fico2 + step) : Math.max(target, this.fico2 - step);
      if (this.fico2 === target) this.fico2Ramp = null;
    }
    for (const field of ST_FIELDS) {
      const ramp = this.stRamps[field];
      if (!ramp) continue;
      const step = ramp.ratePerSec * dtSec;
      const cur = this.ecg[field];
      const next = cur < ramp.target ? Math.min(ramp.target, cur + step) : Math.max(ramp.target, cur - step);
      this.ecg[field] = next;
      if (next === ramp.target) delete this.stRamps[field];
    }

    // Automatic NIBP cuff cycle.
    if (this.lastNibp && this.elapsedSec - this.lastNibp.atSec >= this.nibpIntervalSec()) {
      this.cycleNibp();
    }

    // Automatic twitch-monitor measurement.
    if (this.lastTof && this.elapsedSec - this.lastTof.atSec >= TOF_INTERVAL_SEC) {
      this.measureTof();
    }

    // Vitals history sample every 10 s (archive-only; not broadcast).
    if (this.elapsedSec - this.lastHistorySec >= HISTORY_SAMPLE_SEC) {
      this.recordHistorySample();
    }
  }

  /** Take an NIBP reading now (automatic interval or faculty "cycle cuff"). */
  cycleNibp(): void {
    if (!this.usesCuff()) return;
    // An oscillometric cuff measures the pulse it feels: with none, the cycle
    // fails whatever pressure the scenario holds. Recorded as 0/0, which the
    // monitor shows as a failed reading.
    if (!hasPulse({ rhythm: this.rhythm, pulseless: this.pulseless })) {
      this.lastNibp = { sbp: 0, dbp: 0, atSec: this.elapsedSec };
      this.addLog('vital_change', 'NIBP — no reading', 'cuff cycle, no pulse');
      return;
    }
    this.lastNibp = {
      sbp: Math.round(this.current.sbp),
      dbp: Math.round(this.current.dbp),
      atSec: this.elapsedSec,
    };
    this.addLog('vital_change', `NIBP ${this.lastNibp.sbp}/${this.lastNibp.dbp}`, 'cuff cycle');
  }

  /** Place or remove an arterial line at runtime (faculty toggle). */
  setArtLine(on: boolean): void {
    if (on === this.artLine) return;
    this.artLine = on;
    if (on) {
      this.lastNibp = null;
      this.addLog('vital_change', 'Arterial line placed', 'continuous BP');
    } else {
      this.addLog('vital_change', 'Arterial line removed', 'NIBP cuff mode');
      this.cycleNibp(); // immediate reading so the BP display is never blank
    }
  }

  private recordHistorySample(): void {
    this.lastHistorySec = this.elapsedSec;
    this.history.push({
      t: Math.floor(this.elapsedSec),
      hr: Math.round(this.current.hr),
      sbp: Math.round(this.current.sbp),
      dbp: Math.round(this.current.dbp),
      spo2: Math.round(this.current.spo2),
      etco2: Math.round(this.current.etco2),
      rr: Math.round(this.current.rr),
      temp: Math.round(this.current.temp * 10) / 10,
    });
    if (this.history.length > MAX_HISTORY_SAMPLES) this.history.shift();
  }

  // ── Faculty commands ───────────────────────────────────────────────────────

  /** Set a single numeric vital target, ramping over `overSec` seconds. */
  setVital(key: keyof NumericVitals, target: number, overSec = 0): void {
    let clamped = clampVital(key, target);
    // Diastolic must stay a full pulse pressure below systolic: a dbp target
    // is capped at sbp − MIN_PULSE_PRESSURE; lowering sbp drags dbp down with
    // it (the instructor's intent is hypotension, not a block).
    if (key === 'dbp') {
      clamped = Math.min(clamped, maxDbpFor(this.effectiveTarget('sbp')));
    }
    this.startRamp(key, clamped, overSec);
    const meta = VITAL_META[key];
    this.addLog(
      'vital_change',
      `${meta.label} → ${roundVital(key, clamped)}${meta.unit ? ' ' + meta.unit : ''}`,
      overSec > 0 ? `over ${overSec}s` : undefined,
    );
    if (key === 'sbp' && this.effectiveTarget('dbp') > maxDbpFor(clamped)) {
      const dbpTarget = maxDbpFor(clamped);
      this.startRamp('dbp', dbpTarget, overSec);
      this.addLog(
        'vital_change',
        `${VITAL_META.dbp.label} → ${roundVital('dbp', dbpTarget)} ${VITAL_META.dbp.unit}`,
        'pulse pressure kept ≥ 20',
      );
    }
    // The instructor dials end-tidal agent directly (there is no Fi control):
    // inspired agent leads the target — Fi jumps to it while Et ramps, so the
    // monitor shows Fi > Et during wash-in and Fi < Et during wash-out.
    if (key === 'agentEt') {
      this.startRamp('agentFi', clamped, 0);
    }
  }

  /**
   * Take numbers over from the case: each goes to the value given over
   * `overSec` and stays the instructor's until `returnVitals`. Nothing else
   * of the patient is touched, the rhythm and the changes under way among
   * it. What the case does with a number taken over meanwhile, a change
   * already under way or an event that fires later, goes on unseen, and the
   * log says so of each that is not shown. The two pressures are taken
   * together: one given alone brings the other where it was going.
   *
   * On a number that is manual already it is the instructor's next change.
   * One log entry, opening with `label`.
   */
  takeVitals(values: Partial<Record<ManualVital, number>>, overSec = 0, label = 'Manual'): void {
    const asked: Partial<Record<ManualVital, number>> = {};
    for (const key of MANUAL_VITALS) {
      const value = values[key];
      if (value !== undefined && Number.isFinite(value)) asked[key] = clampVital(key, value);
    }
    if (asked.sbp !== undefined || asked.dbp !== undefined) {
      asked.sbp ??= this.effectiveTarget('sbp');
      asked.dbp = Math.min(asked.dbp ?? this.effectiveTarget('dbp'), maxDbpFor(asked.sbp));
    }
    const keys = MANUAL_VITALS.filter((key) => asked[key] !== undefined);
    if (keys.length === 0) return;
    for (const key of keys) {
      if (!this.plans.has(key)) this.plans.set(key, { value: this.current[key], ramp: this.ramps.get(key) ?? null });
      this.startRamp(key, asked[key]!, overSec);
    }
    this.addLog('vital_change', `${label}: ${targetWords(asked).join(', ')}`, overSec > 0 ? `${MANUAL_WORD}, over ${overSec}s` : MANUAL_WORD);
  }

  /**
   * Give numbers back to the case: each goes to where the case has it going
   * by now, over `overSec` or the time the case's own change still needs,
   * whichever is longer. One that was not taken over is left alone.
   */
  returnVitals(keys: readonly ManualVital[], overSec = 0): void {
    const pressures = keys.includes('sbp') || keys.includes('dbp');
    const back = MANUAL_VITALS.filter(
      (key) => this.plans.has(key) && (keys.includes(key) || (pressures && (key === 'sbp' || key === 'dbp'))),
    );
    if (back.length === 0) return;
    const targets: Partial<Record<ManualVital, number>> = {};
    let longest = 0;
    for (const key of back) {
      const plan = this.plans.get(key)!;
      const target = plan.ramp?.target ?? plan.value;
      const over = Math.max(0, overSec, secondsLeft(plan.value, plan.ramp));
      this.plans.delete(key);
      this.startRamp(key, target, over);
      targets[key] = target;
      longest = Math.max(longest, over);
    }
    this.addLog(
      'vital_change',
      `Back to the case plan: ${targetWords(targets).join(', ')}`,
      longest > 0 ? `no longer ${MANUAL_WORD}, over ${Math.round(longest)}s` : `no longer ${MANUAL_WORD}`,
    );
  }

  /** Where a number is going, and who has it. For an instructor's screen, never a learner's. */
  getVitalCourse(key: ManualVital): VitalCourse {
    const [value, plan] = [this.current[key], this.plans.get(key)];
    return {
      value,
      target: this.effectiveTarget(key),
      leftSec: secondsLeft(value, this.ramps.get(key)),
      manual: plan !== undefined,
      ...(plan
        ? { plan: { value: plan.value, target: plan.ramp?.target ?? plan.value, leftSec: secondsLeft(plan.value, plan.ramp) } }
        : {}),
    };
  }

  /** The changes of numbers still to come, soonest first. For an instructor's screen. */
  getPlannedChanges(): PlannedChange[] {
    return this.pendingEffects
      .map(({ atSec, sourceLabel, effect }) => ({
        atSec,
        label: sourceLabel,
        vitals: Object.fromEntries(
          MANUAL_VITALS.flatMap((key) => (effect.vitals?.[key] === undefined ? [] : [[key, effect.vitals[key]]])),
        ) as PlannedChange['vitals'],
      }))
      .filter((change) => Object.keys(change.vitals).length > 0)
      .sort((a, b) => a.atSec - b.atSec);
  }

  /** `impliedHr: false` skips the brady/tach rate coupling — used when the
   *  caller supplies its own HR target in the same step (authored effects). */
  setRhythm(rhythm: Rhythm, impliedHr = true): void {
    if (rhythm === this.rhythm) return;
    this.rhythm = rhythm;
    this.addLog('vital_change', `Rhythm → ${RHYTHM_LABELS[rhythm]}`);
    // Sinus brady/tach imply a rate range (<60 / >100). Bring HR into range
    // once on selection; the instructor stays free to re-dial HR afterwards.
    if (!impliedHr) return;
    const imply = (hr: number, why: string) => {
      this.toPlan('hr', hr, 5);
      if (this.plans.has('hr')) this.logSkipped({ hr });
      else this.addLog('vital_change', `HR → ${hr} bpm`, why);
    };
    if (rhythm === 'sinus_brady' && this.planTarget('hr') >= 60) {
      imply(50, 'sinus bradycardia');
    } else if (rhythm === 'sinus_tach' && this.planTarget('hr') <= 100) {
      imply(110, 'sinus tachycardia');
    } else {
      // Escape rhythms are slow by definition: bring a faster rate into the
      // published range once, on selection (junctional escape 40–60/min,
      // complete block with a junctional escape likewise, idioventricular
      // under 40/min — StatPearls NBK507715, NBK545199, NBK554520).
      const escape = ESCAPE_RATES[rhythm];
      if (escape && this.planTarget('hr') > escape.above) imply(escape.hr, RHYTHM_LABELS[rhythm].toLowerCase());
    }
  }

  setCapnoShape(shape: CapnoShape): void {
    if (shape === this.capnoShape) return;
    this.capnoShape = shape;
    this.capnoShapeSetAtSec = this.elapsedSec;
    this.addLog('vital_change', `CO₂ waveform → ${CAPNO_SHAPE_LABELS[shape]}`);
  }

  /** Set the inspired CO2 (rebreathing), ramping over `overSec` seconds. */
  setFico2(target: number, overSec = 0): void {
    const clamped = clampFico2(target);
    if (clamped === this.getFico2Target()) return;
    const distance = Math.abs(clamped - this.fico2);
    if (overSec <= 0 || distance === 0) {
      this.fico2Ramp = null;
      this.fico2 = clamped;
    } else {
      this.fico2Ramp = { target: clamped, ratePerSec: distance / overSec };
    }
    this.addLog(
      'vital_change',
      `FiCO₂ → ${clamped} mmHg`,
      overSec > 0 ? `over ${overSec}s` : undefined,
    );
  }

  /**
   * Set anesthesia-machine readings. Only the fields in `patch` change; each
   * ramps to its target over `overSec` seconds (0 = instant). Stating an
   * FiO2 holds it there, whatever the flowmeters deliver, until
   * `setFio2Held(false)`; changing a flow leaves a held FiO2 alone.
   */
  setVent(patch: Partial<Ventilation>, overSec = 0): void {
    for (const key of VENT_KEYS) {
      const asked = patch[key];
      if (asked === undefined) continue;
      const target = clampVent(key, asked);
      if (key === 'fio2' && !this.fio2Held) {
        this.fio2Held = true;
      } else if (target === this.getVentTarget(key)) continue;
      const distance = Math.abs(target - this.vent[key]);
      if (overSec <= 0 || distance === 0) {
        delete this.ventRamps[key];
        this.vent[key] = target;
      } else {
        this.ventRamps[key] = { target, ratePerSec: distance / overSec };
      }
      const meta = VENT_META[key];
      this.addLog(
        'vital_change',
        `${meta.label} → ${target} ${meta.unit}`,
        overSec > 0 ? `over ${overSec}s` : undefined,
      );
    }
  }

  /** Where a machine reading is headed: its ramp target if ramping, else its
   *  value now — or, for an inspired oxygen that follows the fresh gas, what
   *  the flowmeters are set to deliver. */
  getVentTarget(key: VentKey): number {
    if (key === 'fio2' && !this.fio2Held) {
      const mix = freshGasO2Pct(this.getVentTarget('o2Flow'), this.getVentTarget('airFlow'));
      if (mix !== null) return Math.round(mix);
    }
    return this.ventRamps[key]?.target ?? this.vent[key];
  }

  /**
   * Hold inspired oxygen at its present value (a supply fault: the analyzer
   * no longer reads what the flowmeters deliver), or let it follow the
   * fresh gas again.
   */
  setFio2Held(held: boolean): void {
    if (held === this.fio2Held) return;
    this.fio2Held = held;
    if (held) this.vent.fio2 = Math.round(this.vent.fio2);
    else delete this.ventRamps.fio2;
    this.addLog('vital_change', held ? `FiO₂ held at ${this.vent.fio2} %` : 'FiO₂ follows the fresh gas flows');
  }

  getFio2Held(): boolean {
    return this.fio2Held;
  }

  /** Show or hide the anesthesia-machine tiles on the monitor (faculty toggle). */
  setVentShown(on: boolean): void {
    if (on === this.ventShown) return;
    this.ventShown = on;
    this.addLog('vital_change', on ? 'Machine readings shown' : 'Machine readings hidden');
  }

  getVentShown(): boolean {
    return this.ventShown;
  }

  /** Switch the volatile agent. The concentrations stay as they are. */
  setAgent(agent: AnestheticAgent): void {
    if (agent === this.agent) return;
    this.agent = agent;
    this.addLog('vital_change', `Agent → ${AGENT_LABELS[agent]}`);
  }

  /**
   * Set the neuromuscular block. Only the fields in `patch` change; each ramps
   * to its target over `overSec` seconds (0 = instant). The monitor shows the
   * change at its next measurement, not at once. Taking the count below four
   * takes the ratio to 0 with it — there is no fourth twitch to compare —
   * unless the patch says otherwise.
   */
  setNmb(patch: Partial<NeuromuscularBlock>, overSec = 0): void {
    const asked = withRatioFollowingCount(patch);
    for (const key of NMB_KEYS) {
      const value = asked[key];
      if (value === undefined) continue;
      const target = clampNmb(key, value);
      if (target === this.getNmbTarget(key)) continue;
      const distance = Math.abs(target - this.nmb[key]);
      if (overSec <= 0 || distance === 0) {
        delete this.nmbRamps[key];
        this.nmb[key] = target;
      } else {
        this.nmbRamps[key] = { target, ratePerSec: distance / overSec };
      }
      // The ratio following the count down is not a separate decision.
      if (patch[key] === undefined) continue;
      const meta = NMB_META[key];
      this.addLog(
        'vital_change',
        `${meta.label} → ${target}${key === 'tofRatio' ? '%' : ''}`,
        overSec > 0 ? `over ${overSec}s` : undefined,
      );
    }
  }

  /** Where a block field is headed: its ramp target if ramping, else its value now. */
  getNmbTarget(key: NmbKey): number {
    return this.nmbRamps[key]?.target ?? this.nmb[key];
  }

  /** Attach or remove the twitch monitor (faculty toggle). Attaching measures at once. */
  setTofAttached(on: boolean): void {
    if (on === (this.lastTof !== null)) return;
    if (on) {
      this.addLog('vital_change', 'Twitch monitor attached');
      this.measureTof();
    } else {
      this.lastTof = null;
      this.addLog('vital_change', 'Twitch monitor removed');
    }
  }

  getTofAttached(): boolean {
    return this.lastTof !== null;
  }

  /** Stimulate now (automatic interval or faculty "stimulate"). Logged only
   *  when the reading differs from the last one — the monitor repeats every
   *  few seconds. */
  measureTof(): void {
    const prev = this.lastTof;
    const next = tofReading(this.nmb, this.elapsedSec);
    this.lastTof = next;
    if (prev && prev.count === next.count && prev.ratio === next.ratio && prev.ptc === next.ptc) return;
    const text =
      next.ratio !== null
        ? `TOF ${next.ratio}%`
        : next.ptc !== null
          ? `TOF count 0, PTC ${next.ptc}`
          : `TOF count ${next.count}`;
    this.addLog('vital_change', text, 'twitch monitor');
  }

  /** Where the inspired CO2 is headed: its ramp target if ramping, else its value now. */
  getFico2Target(): number {
    return this.fico2Ramp?.target ?? this.fico2;
  }

  setPvcFrequency(freq: PvcFrequency): void {
    if (freq === this.pvcFrequency) return;
    this.pvcFrequency = freq;
    this.addLog('vital_change', `PVC frequency → ${PVC_FREQUENCY_LABELS[freq]}`);
  }

  /**
   * Take the pulse away or give it back, whatever the rhythm: PEA is an
   * organized rhythm with no pulse, and VT may or may not have one. Not tied
   * to the rhythm buttons — changing rhythm leaves it as set. (VF, torsades,
   * asystole and the legacy `pea` rhythm never have a pulse regardless.)
   */
  setPulseless(on: boolean): void {
    if (on === this.pulseless) return;
    this.pulseless = on;
    this.addLog('vital_change', `Pulse → ${on ? 'absent' : 'present'}`);
  }

  /** Where a lead's ST level is headed: its ramp target if ramping, else its value now. */
  getStTarget(lead: EcgLead = 'II'): number {
    const field = ST_FIELD[lead];
    return this.stRamps[field]?.target ?? this.ecg[field];
  }

  /**
   * Switch the monitor's patient category (faculty). The scenario's own
   * profile comes back with the scenario's changes to it; any other profile
   * is taken as it stands, since changes written for one category need not
   * make sense on another.
   */
  setAlarmProfile(profile: AlarmProfile): void {
    if (profile === this.alarmProfile) return;
    const authored = this.scenario.monitoring?.alarmProfile ?? 'adult';
    this.alarmProfile = profile;
    this.alarmLimits = resolveAlarmLimits(
      profile === authored ? this.scenario.monitoring : { alarmProfile: profile },
    );
    this.addLog('vital_change', `Alarm limits → ${ALARM_PROFILE_LABELS[profile]}`);
  }

  getAlarmProfile(): AlarmProfile {
    return this.alarmProfile;
  }

  /**
   * Set the low or high alarm limit of one vital or machine reading, as on
   * the monitor's alarm setup: `null`, or the end of its range, switches
   * that limit off; a vital's critical limit moves with a limit that passes
   * it. A reading with no limit on that side (inspired oxygen, high) is
   * left alone.
   */
  setAlarmLimit(vital: AlarmParam, side: AlarmSide, value: number | null, by?: AlarmSetupSource): void {
    const key = ALARM_SET_KEYS[vital][side];
    if (!key) return;
    const before = this.alarmLimits[vital][key];
    this.alarmLimits = withAlarmLimit(this.alarmLimits, vital, side, value);
    const after = this.alarmLimits[vital][key];
    if (after === before) return;
    // One limit is usually reached with several presses: keep the log to
    // where it ended up, not every step on the way.
    const prefix = `${ALARM_PARAM_META[vital].label} ${side} alarm limit → `;
    const last = this.log.at(-1);
    const t = Math.floor(this.elapsedSec);
    const detail = by === 'display' ? LEARNER_DETAIL : undefined;
    if (
      last &&
      last.kind === 'vital_change' &&
      last.label.startsWith(prefix) &&
      last.detail === detail &&
      t - last.t <= ALARM_LIMIT_LOG_MERGE_SEC
    ) {
      this.log[this.log.length - 1] = { ...last, t, label: `${prefix}${after ?? 'off'}` };
      return;
    }
    this.addLog('vital_change', `${prefix}${after ?? 'off'}`, detail);
  }

  /** One press of − or + on a limit in the alarm setup. */
  stepAlarmLimit(vital: AlarmParam, side: AlarmSide, direction: -1 | 1, by?: AlarmSetupSource): void {
    this.setAlarmLimit(vital, side, steppedAlarmLimit(this.alarmLimits, vital, side, direction), by);
  }

  /** Switch the limit alarms of one vital or machine reading off or back on. */
  setAlarmOff(vital: AlarmParam, off: boolean, by?: AlarmSetupSource): void {
    if (off === this.alarmsOff.has(vital)) return;
    if (off) this.alarmsOff.add(vital);
    else this.alarmsOff.delete(vital);
    this.addLog(
      'vital_change',
      `${ALARM_PARAM_META[vital].label} alarms ${off ? 'off' : 'on'}`,
      by === 'display' ? LEARNER_DETAIL : undefined,
    );
  }

  /** Let learners operate the alarm setup from their display, or not. */
  setLearnerAlarmSetup(on: boolean): void {
    if (on === this.learnerAlarmSetup) return;
    this.learnerAlarmSetup = on;
    if (this.status !== 'idle') {
      this.addLog('session', `Learner alarm setup ${on ? 'on' : 'off'}`);
    }
  }

  getLearnerAlarmSetup(): boolean {
    return this.learnerAlarmSetup;
  }

  /** Add or remove the V5 lead on the monitor at runtime (faculty toggle). */
  setV5Lead(on: boolean): void {
    if (on === this.v5Lead) return;
    this.v5Lead = on;
    this.addLog('vital_change', on ? 'V5 lead added' : 'V5 lead removed');
  }

  /**
   * Change the ECG morphology. Only the fields present in `patch` change.
   * The ST level ramps to its target over `overSec` seconds (0 = instant);
   * T wave, QRS width and QT switch immediately, like a rhythm.
   */
  setEcg(patch: EcgMorphology, overSec = 0): void {
    for (const lead of ECG_LEADS) {
      const field = ST_FIELD[lead];
      const asked = patch[field];
      if (asked === undefined) continue;
      const target = Math.min(ST_MM_MAX, Math.max(ST_MM_MIN, asked));
      if (target === this.getStTarget(lead)) continue;
      const distance = Math.abs(target - this.ecg[field]);
      if (overSec <= 0 || distance === 0) {
        delete this.stRamps[field];
        this.ecg[field] = target;
      } else {
        this.stRamps[field] = { target, ratePerSec: distance / overSec };
      }
      this.addLog(
        'vital_change',
        `ST ${lead} → ${formatStMm(target)} mm`,
        overSec > 0 ? `over ${overSec}s` : undefined,
      );
    }
    if (patch.tWave !== undefined && patch.tWave !== this.ecg.tWave) {
      this.ecg.tWave = patch.tWave;
      this.addLog('vital_change', `T wave → ${T_WAVE_LABELS[patch.tWave]}`);
    }
    if (patch.qrs !== undefined && patch.qrs !== this.ecg.qrs) {
      this.ecg.qrs = patch.qrs;
      this.addLog('vital_change', `QRS → ${QRS_WIDTH_LABELS[patch.qrs]}`);
    }
    if (patch.qt !== undefined && patch.qt !== this.ecg.qt) {
      this.ecg.qt = patch.qt;
      this.addLog('vital_change', `QT → ${QT_INTERVAL_LABELS[patch.qt]}`);
    }
  }

  private recordFiring(event: ScenarioEvent, detail?: string): void {
    this.firedEventIds.add(event.id);
    this.firings.push({ eventId: event.id, atSec: Math.floor(this.elapsedSec) });
    this.addLog('event', event.label, detail);
  }

  /** Every firing so far, oldest first; an event fired again is there again. */
  getFirings(): readonly EventFiring[] {
    return [...this.firings];
  }

  /** Fire a scenario-defined or live-added event by id (faculty trigger). */
  triggerEvent(eventId: string): ScenarioEvent | undefined {
    const ev = this.events.find((e) => e.id === eventId);
    if (!ev) return undefined;
    // Firing an event cancels its own scheduled/staged copies (by id — labels
    // may not be unique) — otherwise queued effects would re-apply at
    // autoAtSec and stomp later adjustments.
    this.pendingEffects = this.pendingEffects.filter((p) => p.eventId !== ev.id);
    this.recordFiring(ev, ev.description);
    for (const effect of ev.effects) {
      const delay = effect.afterSec ?? 0;
      if (delay > 0) {
        this.pendingEffects.push({
          atSec: this.elapsedSec + delay,
          effect,
          sourceLabel: ev.label,
          eventId: ev.id,
        });
      } else {
        this.applyEffectNow(effect);
      }
    }
    for (const resultId of ev.releasesResults ?? []) this.releaseResult(resultId);
    return ev;
  }

  // ── Results (the student display's Extras screen) ─────────────────────────

  /** The results the scenario has prepared, released or not. */
  getPreparedResults(): readonly ResultPanel[] {
    return this.scenario.results ?? [];
  }

  /** Results sent to the displays this run, oldest first. */
  getReleasedResults(): readonly ReleasedResult[] {
    return this.releasedResults;
  }

  /** Prepared results (by id) that are on the displays now. */
  getSentResultIds(): Set<string> {
    const ids = new Set<string>();
    for (const r of this.releasedResults) {
      const source = this.releaseSources.get(r.releaseId);
      if (source) ids.add(source);
    }
    return ids;
  }

  /** Send a prepared result to the displays. A second release is a repeat
   *  draw: it appears again, timed now. */
  releaseResult(resultId: string): ReleasedResult | undefined {
    const panel = this.scenario.results?.find((r) => r.id === resultId);
    if (!panel) return undefined;
    const released = this.pushResult(panel);
    this.releaseSources.set(released.releaseId, panel.id);
    return released;
  }

  /** Send a result typed during the session (not in the scenario). */
  addAdhocResult(panel: Omit<ResultPanel, 'id'>): ReleasedResult | undefined {
    const sent = typedResult(panel);
    return sent && this.pushResult(sent);
  }

  /** Take a released result off the displays (sent by mistake). */
  retractResult(releaseId: string): boolean {
    const found = this.releasedResults.find((r) => r.releaseId === releaseId);
    if (!found) return false;
    this.releasedResults = this.releasedResults.filter((r) => r !== found);
    this.addLog('result', found.label, 'withdrawn');
    return true;
  }

  private pushResult(panel: Omit<ResultPanel, 'id'>): ReleasedResult {
    this.releaseCount += 1;
    const released: ReleasedResult = {
      label: panel.label,
      items: panel.items.map((item) => ({ ...item })),
      ...(panel.note ? { note: panel.note } : {}),
      releaseId: `r${this.releaseCount}`,
      atSec: Math.floor(this.elapsedSec),
    };
    this.releasedResults = [...this.releasedResults, released].slice(-MAX_RELEASED_RESULTS);
    this.addLog(
      'result',
      panel.label,
      panel.items.map((i) => `${i.name} ${i.value}${i.unit ? ` ${i.unit}` : ''}`).join(', '),
    );
    return released;
  }

  /** The working event list: authored events plus any added live. */
  getEvents(): readonly ScenarioEvent[] {
    return this.events;
  }

  /**
   * Add an event mid-session (faculty improvisation). The event behaves like
   * any authored event from here on — it renders in the flow, fires via
   * triggerEvent, and lands in the debrief log — but the source scenario is
   * never mutated. Callers must not pass autoAtSec (ad-hoc events are
   * fire-when-ready only); rejects duplicate ids.
   */
  addEvent(event: ScenarioEvent): boolean {
    if (this.events.some((e) => e.id === event.id)) return false;
    // Runtime enforcement of the fire-when-ready contract: the store
    // action's compile-time Omit doesn't bind non-literal callers, and a
    // stray autoAtSec would become schedulable via queueAutoEvents (stray
    // actionIds could break the archived scenario's action references).
    const { autoAtSec: _auto, actionIds: _links, ...clean } = event;
    // Copy-on-write so reference-equality consumers see the change.
    this.events = [...this.events, clean];
    this.addLog('session', `Event added: ${event.label}`);
    return true;
  }

  /**
   * Pin which event "next up" (and the next-event hotkey) points at. Pass
   * null to clear. An unknown id is ignored; a pin on a fired event is left
   * in place but has no effect (nextUnfiredEvent falls back to author order).
   */
  pinNextEvent(eventId: string | null): void {
    if (eventId !== null && !this.events.some((e) => e.id === eventId)) return;
    this.pinnedNextEventId = eventId;
  }

  getPinnedNextEventId(): string | null {
    return this.pinnedNextEventId;
  }

  /** The events fired only when chosen (`optionalEventIds`), the same for every screen of the run. */
  getOptionalEventIds(): ReadonlySet<string> {
    return this.optionalIds;
  }

  /** Whether an event has fired in this session, however it was fired. */
  hasFired(eventId: string): boolean {
    return this.firedEventIds.has(eventId);
  }

  /** The events this run's rules can fire. */
  getRuleFiredEventIds(): ReadonlySet<string> {
    return this.ruleFired;
  }

  /**
   * The scenario as actually run: the authored scenario with the working
   * event list (including live-added events). Used by the archive so the
   * debrief's record is self-consistent with firedEventIds.
   */
  getEffectiveScenario(): Scenario {
    return { ...this.scenario, events: [...this.events] };
  }

  /** Something the learners entered at a station: a line in the log, and
   *  nothing else comes of it. */
  noteLearner(label: string): void {
    this.addLog('learner', label);
  }

  /**
   * Apply a named ad-hoc vitals bundle as one logged change. Unlike a series
   * of setVital calls, this writes a single log entry so the bundle reads as
   * one clinical development in the debrief timeline. The effect goes through
   * the same ramp/delay machinery as scenario events. General-purpose engine
   * surface — no production caller in core today; UIs and embedders can build
   * on it.
   */
  applyNamedEffect(label: string, effect: VitalEffect): void {
    this.addLog(
      'vital_change',
      label,
      effect.overSec && effect.overSec > 0 ? `over ${effect.overSec}s` : undefined,
    );
    const delay = effect.afterSec ?? 0;
    if (delay > 0) {
      this.pendingEffects.push({ atSec: this.elapsedSec + delay, effect, sourceLabel: label });
    } else {
      this.applyEffectNow(effect);
    }
  }

  /**
   * Take the patient back to where the scenario started: every vital, the
   * rhythm and its pulse, both waveforms' shapes, the machine readings, the
   * agent and the block, the numbers ramping over `overSec`. One log entry.
   * It is the patient that goes back, not the session: the clock, the phase,
   * marks, fired events, the monitor's setup and its alarm limits stay as
   * they are; a number taken over (`takeVitals`) is the case's again. A change that an event fired by hand still has waiting (an
   * effect with `afterSec`) is dropped, so a staged deterioration does not
   * resume once the patient has been settled; changes on the automatic
   * schedule are left to fire at their times.
   */
  returnToStart(overSec = 0): void {
    const { rhythm, capnoShape, pvcFrequency, ecg, pulseless, fico2, vent, agent, nmb, ...numeric } =
      this.scenario.baselineVitals;
    this.pendingEffects = this.pendingEffects.filter((p) => p.fromAuto);
    // The whole patient goes back, the numbers an instructor has among it.
    this.plans.clear();
    const start = baselineVentilation(this.scenario.patient, vent);
    // Unless the case starts with a supply fault, inspired oxygen is left to
    // follow the flows it started with.
    const { fio2, ...flowsAndPressures } = start.vent;
    this.applyNamedEffect('Returned to start values', {
      vitals: { ...numeric, dbp: Math.min(numeric.dbp, maxDbpFor(numeric.sbp)) },
      rhythm,
      capnoShape: capnoShape ?? 'normal',
      fico2: fico2Start(fico2),
      pvcFrequency: pvcFrequency ?? 'occasional',
      ecg: { ...NORMAL_ECG, ...ecg },
      pulseless: pulseless ?? false,
      vent: start.fio2Held ? { ...flowsAndPressures, fio2 } : flowsAndPressures,
      agent: agent ?? 'sevoflurane',
      nmb: baselineNmb(nmb),
      overSec,
    });
  }

  /**
   * Write values straight into the session, for an embedder whose own model
   * computes them every step (the faculty setters are for a person's
   * occasional, deliberate changes). Each value in the patch is clamped to its
   * range and takes effect at once; a ramp in progress on that value is
   * dropped; values not in the patch are left alone, ramps included. Nothing
   * is logged — a caller writing many times a second would bury the session
   * log, so it records what matters itself (applyNamedEffect, addNote).
   *
   * The couplings a person's change implies are not applied: driving `sbp`
   * does not retarget `dbp`, and driving `agentEt` does not move `agentFi` —
   * the model supplies both. What a session always guarantees still holds:
   * diastolic stays a full pulse pressure below systolic, and fewer than four
   * twitches means no ratio. Non-finite numbers are ignored.
   */
  drive(patch: DrivePatch): void {
    if (patch.vitals) {
      for (const key of NUMERIC_VITAL_KEYS) {
        const value = patch.vitals[key];
        if (value === undefined || !Number.isFinite(value)) continue;
        this.ramps.delete(key);
        this.plans.delete(key as ManualVital);
        this.current[key] = clampVital(key, value);
      }
      this.current.dbp = Math.min(this.current.dbp, maxDbpFor(this.current.sbp));
    }
    if (patch.vent) {
      for (const key of VENT_KEYS) {
        const value = patch.vent[key];
        if (value === undefined || !Number.isFinite(value)) continue;
        delete this.ventRamps[key];
        this.vent[key] = clampVent(key, value);
        if (key === 'fio2') this.fio2Held = true;
      }
    }
    if (patch.nmb) {
      const asked = withRatioFollowingCount(patch.nmb);
      for (const key of NMB_KEYS) {
        const value = asked[key];
        if (value === undefined || !Number.isFinite(value)) continue;
        delete this.nmbRamps[key];
        this.nmb[key] = clampNmb(key, value);
      }
    }
    if (patch.fico2 !== undefined && Number.isFinite(patch.fico2)) {
      this.fico2Ramp = null;
      this.fico2 = clampFico2(patch.fico2);
    }
  }

  /**
   * Move the case to a phase. Moving forward into a phase that names an
   * event (`onEnter`) fires it, after the phase's own log line: whoever
   * moved the case (faculty, or a case's rules) gets the patient that phase
   * starts with. Stepping back fires nothing.
   */
  setPhase(phaseId: string): void {
    const phases = this.scenario.phases;
    const to = phases.findIndex((p) => p.id === phaseId);
    if (to === -1 || phaseId === this.phaseId) return;
    const from = phases.findIndex((p) => p.id === this.phaseId);
    const phase = phases[to];
    this.phaseId = phaseId;
    this.phaseChangedAtSec = this.elapsedSec;
    this.addLog('phase', `Phase: ${phase.label}`);
    if (phase.onEnter !== undefined && to > from) this.triggerEvent(phase.onEnter);
  }

  markAction(actionId: string, status: ActionStatus): void {
    const rec = this.actions.find((a) => a.actionId === actionId);
    const def = this.scenario.expectedActions.find((a) => a.id === actionId);
    if (!rec || !def) return;
    rec.status = status;
    rec.markedAtSec = status === 'pending' ? undefined : this.elapsedSec;
    if (status !== 'pending') {
      this.addLog('action', def.label, status);
    }
  }

  /**
   * Take back the mark on an expected action and say so in the log, in a
   * line of the same kind as the mark's own: the action's label, and that
   * its mark was cleared with the mark it had. For a session that records
   * what an instructor does. The faculty controller's own clearing tap is
   * still `markAction(id, 'pending')`, which writes nothing, as it always
   * has. Nothing happens for an action the scenario does not have, or one
   * that is not marked.
   */
  clearActionMark(actionId: string): void {
    const rec = this.actions.find((a) => a.actionId === actionId);
    const def = this.scenario.expectedActions.find((a) => a.id === actionId);
    if (!rec || !def || rec.status === 'pending') return;
    this.addLog('action', def.label, `mark cleared (was ${rec.status})`);
    rec.status = 'pending';
    rec.markedAtSec = undefined;
  }

  addNote(text: string): void {
    const trimmed = text.trim();
    if (!trimmed) return;
    this.notes.push({ t: this.elapsedSec, text: trimmed });
    this.addLog('note', trimmed);
  }

  setAlarmsSilenced(silenced: boolean): void {
    this.alarmsSilenced = silenced;
  }

  // ── Introspection ──────────────────────────────────────────────────────────

  getStatus(): SimStatus {
    return this.status;
  }

  getElapsedSec(): number {
    return this.elapsedSec;
  }

  getVitals(): Vitals {
    const rounded = {} as NumericVitals;
    for (const key of NUMERIC_VITAL_KEYS) rounded[key] = roundVital(key, this.current[key]);
    return {
      ...rounded,
      rhythm: this.rhythm,
      capnoShape: this.capnoShape,
      fico2: Math.round(this.fico2 * 10) / 10,
      pvcFrequency: this.pvcFrequency,
      ...(this.ventShown ? { vent: this.shownVent() } : {}),
      ...(this.lastTof
        ? {
            nmb: {
              tofCount: Math.round(this.nmb.tofCount),
              tofRatio: Math.round(this.nmb.tofRatio),
              ptc: Math.round(this.nmb.ptc),
            },
          }
        : {}),
      agent: this.agent,
      ecg: {
        ...this.ecg,
        stMm: Math.round(this.ecg.stMm * 10) / 10,
        stV5Mm: Math.round(this.ecg.stV5Mm * 10) / 10,
      },
      pulseless: this.pulseless,
    };
  }

  /**
   * The machine readings as displayed: rounded, and kept in their physical
   * order — plateau pressure cannot exceed peak, nor PEEP the plateau — even
   * while independent ramps would briefly cross.
   */
  private shownVent(): Ventilation {
    const pip = Math.round(this.vent.pip);
    const pplat = Math.min(Math.round(this.vent.pplat), pip);
    const peep = Math.min(Math.round(this.vent.peep), pplat);
    return {
      fio2: Math.round(this.vent.fio2),
      pip,
      pplat,
      peep,
      vt: Math.round(this.vent.vt),
      o2Flow: Math.round(this.vent.o2Flow * 10) / 10,
      airFlow: Math.round(this.vent.airFlow * 10) / 10,
    };
  }

  /** Archive-only vitals record (not part of broadcast snapshots). */
  getHistory(): VitalsHistorySample[] {
    return [...this.history];
  }

  /** The complete session log. Live snapshots carry only the newest
   *  `SNAPSHOT_LOG_TAIL` entries; the archive substitutes this full record
   *  so the debrief loses nothing. */
  getFullLog(): LogEntry[] {
    return [...this.log];
  }

  /**
   * The vitals as the monitor measures them, and the ones alarms are judged
   * on (in cuff mode, the last cuff reading rather than the true pressure).
   */
  private measured(): { vitals: Vitals; alarmVitals: Vitals } {
    const vitals = this.getVitals();
    // The capnometer needs exhaled breath to sample: at apnea (RR 0) it reads
    // 0, so the numeric EtCO2 tile agrees with the already-flat capnograph.
    // Only the broadcast/alarm value is transformed here — this.current is
    // untouched, so the set value restores the instant the rate recovers, the
    // same measured-vs-true split the NIBP cuff uses for BP below.
    // Likewise a tube in the esophagus: what little CO2 it carries dies away
    // breath by breath from the moment that shape is set.
    const esophagealBreaths =
      this.capnoShape === 'esophageal'
        ? ((this.elapsedSec - this.capnoShapeSetAtSec) * vitals.rr) / 60
        : undefined;
    vitals.etco2 = roundVital('etco2', measuredEtco2(vitals.etco2, vitals.rr, esophagealBreaths));
    // In cuff mode, BP alarms judge the last *measured* reading — an alarm
    // must not reveal a pressure the monitor has not yet measured.
    const alarmVitals = this.lastNibp
      ? { ...vitals, sbp: this.lastNibp.sbp, dbp: this.lastNibp.dbp }
      : vitals;
    return { vitals, alarmVitals };
  }

  /**
   * What makes two alarms "the same alarm" for Silence: the vital, the
   * priority and the kind of alarm, not the number in its message — so a
   * heart rate drifting from 128 to 131 stays silenced, while a warning that
   * becomes critical, or a different rhythm, is a new alarm. A cuff pressure
   * is an intermittent measurement: each reading alarms afresh.
   */
  private alarmKey(alarm: AlarmState): string {
    const key = `${alarm.vital}:${alarm.level}:${alarm.message.replace(/[\d.]+/g, '')}`;
    return alarm.vital === 'sbp' && this.lastNibp ? `${key}@${this.lastNibp.atSec}` : key;
  }

  /**
   * The alarms active now, each marked if it has been silenced. An
   * acknowledgement lasts only while its alarm does: once the cause clears
   * the alarm is reset, and its return sounds again.
   */
  private alarmsNow(alarmVitals: Vitals): AlarmState[] {
    const alarms = evaluateAlarms(alarmVitals, this.alarmLimits, [...this.alarmsOff]);
    const active = new Set(alarms.map((a) => this.alarmKey(a)));
    for (const key of this.acknowledged) {
      if (!active.has(key)) this.acknowledged.delete(key);
    }
    return alarms.map((a) => (this.acknowledged.has(this.alarmKey(a)) ? { ...a, acknowledged: true } : a));
  }

  /**
   * The monitor's Silence key: acknowledge every alarm active now. They stop
   * sounding and flashing but stay listed; a new alarm — another vital, a
   * higher priority, or the same one returning after it cleared — sounds as
   * usual. Nothing to silence is a no-op.
   */
  acknowledgeAlarms(by?: AlarmSetupSource): void {
    const pending = this.alarmsNow(this.measured().alarmVitals).filter((a) => !a.acknowledged);
    if (pending.length === 0) return;
    for (const alarm of pending) this.acknowledged.add(this.alarmKey(alarm));
    this.addLog(
      'vital_change',
      `Alarms silenced: ${pending.map((a) => a.message).join(', ')}`,
      by === 'display' ? LEARNER_DETAIL : undefined,
    );
  }

  snapshot(): SimSnapshot {
    const { vitals, alarmVitals } = this.measured();
    return {
      scenarioId: this.scenario.id,
      sessionId: this.sessionId,
      status: this.status,
      elapsedSec: Math.floor(this.elapsedSec),
      phaseId: this.phaseId,
      phaseChangedAtSec: Math.floor(this.phaseChangedAtSec),
      vitals,
      nibp: this.lastNibp ? { ...this.lastNibp, atSec: Math.floor(this.lastNibp.atSec) } : null,
      v5Lead: this.v5Lead,
      ...(this.lastTof ? { tof: { ...this.lastTof, atSec: Math.floor(this.lastTof.atSec) } } : {}),
      gas: {
        agent: this.agent,
        mac: Math.round(macMultiple(this.agent, vitals.agentEt, this.scenario.patient.age) * 100) / 100,
      },
      alarms: this.alarmsNow(alarmVitals),
      alarmsSilenced: this.alarmsSilenced,
      alarmLimits: this.alarmLimits,
      alarmProfile: this.alarmProfile,
      alarmsOff: ALARM_PARAMS.filter((v) => this.alarmsOff.has(v)),
      learnerAlarmSetup: this.learnerAlarmSetup,
      actions: this.actions.map((a) => ({ ...a })),
      log: this.log.slice(-SNAPSHOT_LOG_TAIL),
      notes: [...this.notes],
      firedEventIds: [...this.firedEventIds],
      // Pre-brief only before the start: once the scenario runs, the display
      // is the monitor and the broadcast carries nothing extra.
      ...(this.status === 'idle' && this.preBriefEnabled
        ? { preBrief: { patient: this.scenario.patient } }
        : {}),
      autoEventsEnabled: this.autoEventsEnabled,
      ...(this.releasedResults.length > 0 ? { results: this.releasedResults } : {}),
    };
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  private applyEffectNow(effect: VitalEffect): void {
    if (effect.rhythm) this.setRhythm(effect.rhythm, effect.vitals?.hr === undefined);
    if (effect.capnoShape) this.setCapnoShape(effect.capnoShape);
    if (effect.fico2 !== undefined) this.setFico2(effect.fico2, effect.overSec ?? 0);
    if (effect.pvcFrequency) this.setPvcFrequency(effect.pvcFrequency);
    if (effect.ecg) this.setEcg(effect.ecg, effect.overSec ?? 0);
    if (effect.pulseless !== undefined) this.setPulseless(effect.pulseless);
    if (effect.vent) {
      // An effect that moves a flowmeter without stating an FiO2 means the
      // oxygen reading follows the fresh gas (again).
      if (effect.vent.fio2 === undefined && FRESH_GAS_KEYS.some((key) => effect.vent?.[key] !== undefined)) {
        this.setFio2Held(false);
      }
      this.setVent(effect.vent, effect.overSec ?? 0);
    }
    if (effect.nmb) this.setNmb(effect.nmb, effect.overSec ?? 0);
    if (effect.agent) this.setAgent(effect.agent);
    if (effect.vitals) {
      for (const key of NUMERIC_VITAL_KEYS) {
        const target = effect.vitals[key];
        if (target !== undefined) this.toPlan(key, clampVital(key, target), effect.overSec ?? 0);
      }
      const skipped = MANUAL_VITALS.filter((key) => this.plans.has(key) && effect.vitals?.[key] !== undefined);
      if (skipped.length > 0) this.logSkipped(Object.fromEntries(skipped.map((key) => [key, effect.vitals![key]])));
      // Authored effects can't narrow the pulse pressure either: cap the dbp
      // ramp target a full pulse pressure below the effective systolic target.
      const dbpCeil = maxDbpFor(this.planTarget('sbp'));
      if (this.planTarget('dbp') > dbpCeil) {
        this.toPlan('dbp', dbpCeil, effect.overSec ?? 0);
      }
      // Same Fi-leads-Et coupling as setVital, but an authored agentFi wins.
      if (effect.vitals.agentEt !== undefined && effect.vitals.agentFi === undefined) {
        this.startRamp('agentFi', clampVital('agentFi', effect.vitals.agentEt), 0);
      }
    }
  }

  /** Where a vital is headed: its ramp target if ramping, else its value now. */
  private effectiveTarget(key: keyof NumericVitals): number {
    return this.ramps.get(key)?.target ?? this.current[key];
  }

  /** Where the case has a vital headed: the same, but for one an instructor has. */
  private planTarget(key: keyof NumericVitals): number {
    const plan = this.plans.get(key as ManualVital);
    return plan ? (plan.ramp?.target ?? plan.value) : this.effectiveTarget(key);
  }

  /** What the case does to a vital: on the monitor, or, of one an instructor has, unseen. */
  private toPlan(key: keyof NumericVitals, target: number, overSec: number): void {
    const plan = this.plans.get(key as ManualVital);
    if (!plan) return this.startRamp(key, target, overSec);
    const distance = Math.abs(target - plan.value);
    if (overSec <= 0 || distance === 0) Object.assign(plan, { value: target, ramp: null });
    else plan.ramp = { target, ratePerSec: distance / overSec };
  }

  private logSkipped(values: Partial<Record<ManualVital, number>>): void {
    for (const words of targetWords(values)) this.addLog('vital_change', `${words} skipped`, `${words.split(' ')[0]} is ${MANUAL_WORD}`);
  }

  private startRamp(key: keyof NumericVitals, target: number, overSec: number): void {
    if (overSec <= 0) {
      this.ramps.delete(key);
      this.current[key] = target;
      return;
    }
    const distance = Math.abs(target - this.current[key]);
    if (distance === 0) {
      this.ramps.delete(key);
      return;
    }
    this.ramps.set(key, { target, ratePerSec: distance / overSec });
  }

  private addLog(kind: LogEntry['kind'], label: string, detail?: string): void {
    this.log.push({ t: Math.floor(this.elapsedSec), kind, label, detail });
  }
}

/** Session-code format: exactly this many chars from this alphabet. */
export const SESSION_CODE_LENGTH = 4;
export const SESSION_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no easily-confused chars

/** Generate a short human-readable session code (e.g. "KX3Q"). */
export function generateSessionId(): string {
  let out = '';
  for (let i = 0; i < SESSION_CODE_LENGTH; i++) {
    out += SESSION_CODE_ALPHABET[randomIndex(SESSION_CODE_ALPHABET.length)];
  }
  return out;
}

// Session codes are the only thing gating who can join a session's sync
// channel, so they must come from a CSPRNG (web crypto exists in every
// supported browser and in Node >= 20 — the test environment).
// Rejection-sampled to keep the distribution uniform over a non-power-of-two
// alphabet. Math.random remains only as a last-resort fallback.
function randomIndex(bound: number): number {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj?.getRandomValues === undefined) {
    return Math.floor(Math.random() * bound);
  }
  const limit = 256 - (256 % bound);
  const buf = new Uint8Array(1);
  for (;;) {
    cryptoObj.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % bound;
  }
}

/**
 * True when `code` is something generateSessionId could have minted — the
 * one validation for codes arriving from outside (URL params), so it can
 * never drift from the generator or from what the student join input
 * accepts.
 */
export function isValidSessionCode(code: string): boolean {
  return (
    code.length === SESSION_CODE_LENGTH &&
    [...code].every((c) => SESSION_CODE_ALPHABET.includes(c))
  );
}
