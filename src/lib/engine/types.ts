/**
 * Capno scenario engine — core types.
 *
 * This module is framework-free (no React/Next imports) so the engine can be
 * reused in other runtimes (CLI regression tests, a future native app, or a
 * server-authoritative session host).
 */

// ── Roles ────────────────────────────────────────────────────────────────────

export type Role = 'student' | 'faculty' | 'admin';

// ── Vital signs ──────────────────────────────────────────────────────────────

export type Rhythm =
  | 'sinus'
  | 'sinus_brady'
  | 'sinus_tach'
  | 'pvc'
  | 'pac'
  | 'afib'
  | 'svt'
  | 'vtach'
  | 'vfib'
  | 'pea'
  | 'asystole'
  | 'av_block_1'
  | 'av_block_mobitz1'
  | 'av_block_mobitz2'
  | 'av_block_3'
  | 'junctional'
  | 'aflutter'
  | 'torsades'
  | 'paced'
  | 'idioventricular';

export const RHYTHM_LABELS: Record<Rhythm, string> = {
  sinus: 'Sinus Rhythm',
  sinus_brady: 'Sinus Bradycardia',
  sinus_tach: 'Sinus Tachycardia',
  pvc: 'Sinus with PVCs',
  pac: 'Sinus with PACs',
  afib: 'Atrial Fibrillation',
  svt: 'SVT',
  vtach: 'Ventricular Tachycardia',
  vfib: 'Ventricular Fibrillation',
  pea: 'PEA',
  asystole: 'Asystole',
  av_block_1: 'First-degree AV Block',
  av_block_mobitz1: 'AV Block — Mobitz I',
  av_block_mobitz2: 'AV Block — Mobitz II',
  av_block_3: 'Complete Heart Block',
  junctional: 'Junctional Rhythm',
  aflutter: 'Atrial Flutter',
  torsades: 'Torsades de Pointes',
  paced: 'Ventricular Paced',
  idioventricular: 'Idioventricular Rhythm',
};

/**
 * Rhythms with no ventricular ejection at all — the patient is pulseless
 * whatever the `pulseless` flag says. (`pea` is the legacy wide-complex PEA
 * rhythm; PEA with any other organized rhythm is that rhythm plus
 * `pulseless: true`.)
 */
const NON_PERFUSING_RHYTHMS: ReadonlySet<Rhythm> = new Set(['vfib', 'pea', 'asystole', 'torsades']);

/** Whether the rhythm can produce a pulse at all. */
export function rhythmPerfuses(rhythm: Rhythm): boolean {
  return !NON_PERFUSING_RHYTHMS.has(rhythm);
}

/**
 * Whether the patient has a pulse: the rhythm can perfuse, and the pulse has
 * not been taken away (PEA, pulseless VT). Everything pulse-dependent on the
 * monitor — pleth, arterial trace, SpO₂, the pulse tone, a cuff reading —
 * follows this, not the rhythm alone.
 */
export function hasPulse(vitals: Pick<Vitals, 'rhythm' | 'pulseless'>): boolean {
  return rhythmPerfuses(vitals.rhythm) && !vitals.pulseless;
}

/**
 * Capnograph trace morphology. `normal` is the square expiratory plateau;
 * `bronchospasm` is the slurred, upsloping "shark fin" of obstructed
 * expiration; `curare_cleft` is a normal plateau interrupted by a transient
 * notch — spontaneous respiratory effort during partial neuromuscular
 * blockade; `cardiogenic` adds heartbeat-synchronous ripples to the end of
 * expiration; `leak` is a plateau that sags early (cuff or circuit leak).
 * Those are display-only: the EtCO2 number is unaffected.
 *
 * `esophageal` is different: the tube is in the esophagus, so the measured
 * CO2 itself dies away over the first few breaths — the engine lowers the
 * EtCO2 number the monitor reports (see measuredEtco2), and the trace with it.
 *
 * Rebreathing is not a shape: it is an inspired CO2 above zero (`fico2`),
 * which raises the trace's baseline.
 */
export type CapnoShape =
  | 'normal'
  | 'bronchospasm'
  | 'curare_cleft'
  | 'cardiogenic'
  | 'leak'
  | 'esophageal';

export const CAPNO_SHAPE_LABELS: Record<CapnoShape, string> = {
  normal: 'Normal',
  bronchospasm: 'Bronchospasm (shark fin)',
  curare_cleft: 'Curare cleft',
  cardiogenic: 'Cardiogenic oscillations',
  leak: 'Cuff / circuit leak',
  esophageal: 'Esophageal intubation',
};

// ── Anesthesia machine ───────────────────────────────────────────────────────

/** The volatile agent in use. Absent on vitals = sevoflurane. */
export type AnestheticAgent = 'sevoflurane' | 'isoflurane' | 'desflurane';

export const AGENT_LABELS: Record<AnestheticAgent, string> = {
  sevoflurane: 'Sevoflurane',
  isoflurane: 'Isoflurane',
  desflurane: 'Desflurane',
};

/** Three-letter tags, as an agent analyzer prints them. */
export const AGENT_TAGS: Record<AnestheticAgent, string> = {
  sevoflurane: 'SEV',
  isoflurane: 'ISO',
  desflurane: 'DES',
};

/**
 * Ventilator and gas readings from the anesthesia machine. Like the vitals,
 * these are authored or instructor-set targets, not a lung model: a scenario
 * says what the machine reads (a peak pressure of 45 in bronchospasm, a tidal
 * volume of 0 after a disconnection) and the monitor shows it.
 *
 * Inspired oxygen is the one exception. It follows the fresh gas — the
 * oxygen and air flows — washing in at the breathing system's pace, unless
 * a scenario or the instructor states an FiO2, which then holds whatever
 * the flowmeters say (a supply fault: the flowmeter reads oxygen, the
 * analyzer does not).
 */
export interface Ventilation {
  /** Inspired oxygen, %. */
  fio2: number;
  /** Peak inspiratory pressure, cmH2O. */
  pip: number;
  /** Plateau (end-inspiratory pause) pressure, cmH2O. */
  pplat: number;
  /** Positive end-expiratory pressure, cmH2O. */
  peep: number;
  /** Exhaled tidal volume, mL. */
  vt: number;
  /** Fresh gas: oxygen flow, L/min. */
  o2Flow: number;
  /** Fresh gas: air flow, L/min. */
  airFlow: number;
}

export const VENT_KEYS = ['fio2', 'pip', 'pplat', 'peep', 'vt', 'o2Flow', 'airFlow'] as const satisfies readonly (keyof Ventilation)[];
export type VentKey = (typeof VENT_KEYS)[number];

export interface VentMeta {
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
}

export const VENT_META: Record<VentKey, VentMeta> = {
  // Down to 0, not 21: a pipeline crossover delivers a hypoxic mixture.
  fio2: { label: 'FiO₂', unit: '%', min: 0, max: 100, step: 5 },
  pip: { label: 'PIP', unit: 'cmH₂O', min: 0, max: 80, step: 1 },
  pplat: { label: 'Pplat', unit: 'cmH₂O', min: 0, max: 60, step: 1 },
  peep: { label: 'PEEP', unit: 'cmH₂O', min: 0, max: 25, step: 1 },
  vt: { label: 'VT', unit: 'mL', min: 0, max: 1500, step: 25 },
  // The flowmeter range is a choice (no manual was consulted for it).
  o2Flow: { label: 'O₂ flow', unit: 'L/min', min: 0, max: 15, step: 0.1 },
  airFlow: { label: 'Air flow', unit: 'L/min', min: 0, max: 15, step: 0.1 },
};

/** The fresh gas flowmeters. Inspired oxygen follows what they deliver. */
export const FRESH_GAS_KEYS = ['o2Flow', 'airFlow'] as const satisfies readonly VentKey[];

/** Minute ventilation, L/min, from exhaled tidal volume and respiratory rate. */
export function minuteVentilation(vtMl: number, rr: number): number {
  return (vtMl * rr) / 1000;
}

// ── Neuromuscular monitoring ─────────────────────────────────────────────────

/**
 * The patient's neuromuscular block, as a twitch monitor would find it. Like
 * the vitals, these are authored or instructor-set targets: a scenario says
 * what the monitor would count, not which drug was given.
 */
export interface NeuromuscularBlock {
  /** Train-of-four count: twitches present after four stimuli, 0–4. */
  tofCount: number;
  /** Train-of-four ratio: the fourth twitch as a percentage of the first,
   *  0–100. Read only while all four twitches are present. Capped at 100, as
   *  a normalised or electromyographic reading is; a raw acceleromyograph
   *  can read higher (Thilen et al., Anesthesiology 2023;138:13). */
  tofRatio: number;
  /** Post-tetanic count: twitches after a tetanic stimulus, 0–PTC_MAX. Read
   *  only while the train-of-four count is 0. */
  ptc: number;
}

export const NMB_KEYS = ['tofCount', 'tofRatio', 'ptc'] as const satisfies readonly (keyof NeuromuscularBlock)[];
export type NmbKey = (typeof NMB_KEYS)[number];

/** Highest post-tetanic count the sim will hold: 15, the most a Blink
 *  TwitchView or an Organon TOF-Watch SX counts (a Philips IntelliVue NMT
 *  counts to 20, an IDMED TOFscan to 10). */
export const PTC_MAX = 15;

export const NMB_META: Record<NmbKey, VentMeta> = {
  tofCount: { label: 'TOF count', unit: 'of 4', min: 0, max: 4, step: 1 },
  tofRatio: { label: 'TOF ratio', unit: '%', min: 0, max: 100, step: 5 },
  ptc: { label: 'PTC', unit: 'twitches', min: 0, max: PTC_MAX, step: 1 },
};

/** No neuromuscular blocker on board: four equal twitches. */
export const UNBLOCKED: NeuromuscularBlock = { tofCount: 4, tofRatio: 100, ptc: 0 };

/**
 * What the twitch monitor last measured. The ratio is null unless all four
 * twitches were present, and the post-tetanic count is null unless none was.
 */
export interface TofReading {
  count: number;
  ratio: number | null;
  ptc: number | null;
  /** Elapsed scenario seconds when the monitor stimulated. */
  atSec: number;
}

/** Highest inspired CO2 the sim will hold, mmHg. Reported cases of a stuck
 *  expiratory valve reach 30 (Lee et al., Korean J Anesthesiol 2013;65:337). */
export const FICO2_MAX = 30;

/**
 * How often an ectopic complex replaces a sinus beat when the rhythm is
 * `pvc`. Named after the classic coupling patterns; display-only (the HR
 * number is unaffected). Absent = 'occasional'.
 */
export type PvcFrequency = 'rare' | 'occasional' | 'trigeminy' | 'bigeminy';

export const PVC_FREQUENCY_LABELS: Record<PvcFrequency, string> = {
  rare: 'Rare (1:8)',
  occasional: 'Occasional (1:4)',
  trigeminy: 'Trigeminy (1:3)',
  bigeminy: 'Bigeminy (1:2)',
};

/** One PVC every N beats, per frequency level. */
export const PVC_FREQUENCY_EVERY_N: Record<PvcFrequency, number> = {
  rare: 8,
  occasional: 4,
  trigeminy: 3,
  bigeminy: 2,
};

/**
 * ECG morphology — how each complex is drawn, independent of the rhythm.
 * Applies to beats with a normal conduction pattern (the sinus rhythms, AF,
 * SVT, PACs and the normal beats between PVCs); wide ectopic complexes, VT,
 * VF, PEA and asystole are drawn as before.
 *
 * Display-only: none of it changes HR, pressures or alarms. Every field is
 * optional; absent = normal.
 */
export type TWave = 'normal' | 'peaked' | 'flat' | 'inverted';
export type QrsWidth = 'normal' | 'wide';
export type QtInterval = 'normal' | 'long';

export interface EcgMorphology {
  /**
   * ST-segment deviation in lead II, in millimetres at standard gain
   * (1 mm = 0.1 mV): negative = depression, positive = elevation. −5 to +5.
   * The one field that ramps — it follows the effect's `overSec`.
   */
  stMm?: number;
  /**
   * ST-segment deviation in lead V5, same units and range. Independent of
   * lead II: ischemia often shows in one lead and not the other. Drawn only
   * when the monitor has a V5 lead (see MonitoringConfig.v5).
   */
  stV5Mm?: number;
  tWave?: TWave;
  qrs?: QrsWidth;
  qt?: QtInterval;
}

export const ST_MM_MIN = -5;
export const ST_MM_MAX = 5;

export const T_WAVE_LABELS: Record<TWave, string> = {
  normal: 'Normal',
  peaked: 'Peaked',
  flat: 'Flattened',
  inverted: 'Inverted',
};

export const QRS_WIDTH_LABELS: Record<QrsWidth, string> = {
  normal: 'Narrow',
  wide: 'Wide',
};

export const QT_INTERVAL_LABELS: Record<QtInterval, string> = {
  normal: 'Normal',
  long: 'Prolonged',
};

const MORPHOLOGY_RHYTHMS: ReadonlySet<Rhythm> = new Set([
  'sinus',
  'sinus_brady',
  'sinus_tach',
  'pvc',
  'pac',
  'afib',
  'svt',
  'av_block_1',
  'av_block_mobitz1',
  'av_block_mobitz2',
  'av_block_3',
  'junctional',
]);

/**
 * Whether the rhythm has normal-pattern complexes that ECG morphology
 * reshapes and an ST level can be read from — not VT, VF, torsades, PEA,
 * asystole, flutter, or the wide paced and idioventricular complexes.
 */
export function ecgMorphologyApplies(rhythm: Rhythm): boolean {
  return MORPHOLOGY_RHYTHMS.has(rhythm);
}

/** The ECG leads the monitor can show, and the ST field each one reads. */
export type EcgLead = 'II' | 'V5';
export const ST_FIELD: Record<EcgLead, 'stMm' | 'stV5Mm'> = { II: 'stMm', V5: 'stV5Mm' };

/** Every field at its default — a normal complex. */
export const NORMAL_ECG: Required<EcgMorphology> = {
  stMm: 0,
  stV5Mm: 0,
  tWave: 'normal',
  qrs: 'normal',
  qt: 'normal',
};

/** "−2.0", "+1.5", "0.0" — signed, one decimal, as monitors print ST. */
export function formatStMm(stMm: number): string {
  const rounded = Math.round(stMm * 10) / 10;
  if (rounded === 0) return '0.0';
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded).toFixed(1)}`;
}

/** Numeric (continuously interpolated) vital signs. */
export interface NumericVitals {
  /** Heart rate, beats/min */
  hr: number;
  /** Systolic blood pressure, mmHg */
  sbp: number;
  /** Diastolic blood pressure, mmHg */
  dbp: number;
  /** Pulse oximetry, % */
  spo2: number;
  /** End-tidal CO2, mmHg */
  etco2: number;
  /** Respiratory rate, breaths/min */
  rr: number;
  /** Core temperature, °C */
  temp: number;
  /**
   * Anesthetic depth index, 0–100 (displayed like a processed-EEG index:
   * 40–60 = surgical anesthesia, >80 = awake).
   */
  depth: number;
  /** Expired volatile agent concentration, % (displayed as sevoflurane/SEV). */
  agentEt: number;
  /** Inspired volatile agent concentration, %. */
  agentFi: number;
}

export const NUMERIC_VITAL_KEYS = [
  'hr',
  'sbp',
  'dbp',
  'spo2',
  'etco2',
  'rr',
  'temp',
  'depth',
  'agentEt',
  'agentFi',
] as const satisfies readonly (keyof NumericVitals)[];

export interface Vitals extends NumericVitals {
  rhythm: Rhythm;
  /** Capnograph morphology. Absent = 'normal'. */
  capnoShape?: CapnoShape;
  /**
   * Inspired CO2, mmHg — the capnogram's baseline. Normally 0; above zero is
   * rebreathing (exhausted absorbent, a stuck valve). Absent = 0. 0–30.
   */
  fico2?: number;
  /** PVC coupling rate; only meaningful while rhythm is 'pvc'. Absent = 'occasional'. */
  pvcFrequency?: PvcFrequency;
  /** ECG complex morphology (ST, T wave, QRS width, QT). Absent = normal. */
  ecg?: EcgMorphology;
  /**
   * Anesthesia-machine readings. In a scenario's baseline, its presence (even
   * as `{}`) puts the machine tiles on the monitor from the start; fields
   * left out take the defaults for the patient. In a snapshot it is present,
   * with every field, while the tiles are shown.
   */
  vent?: Partial<Ventilation>;
  /** Volatile agent in use. Absent = sevoflurane. */
  agent?: AnestheticAgent;
  /**
   * Neuromuscular block. In a scenario's baseline, its presence (even as
   * `{}`) attaches a twitch monitor from the start; fields left out mean no
   * block (four twitches, ratio 100%). In a snapshot it is present, with every
   * field, while the twitch monitor is attached — the true state, where
   * `snapshot.tof` is what the monitor last measured.
   */
  nmb?: Partial<NeuromuscularBlock>;
  /**
   * No pulse despite an organized rhythm: pulseless electrical activity
   * (any organized rhythm) or pulseless VT. Absent = false. VF, torsades,
   * asystole and the legacy `pea` rhythm are pulseless regardless — see
   * hasPulse().
   */
  pulseless?: boolean;
}

/** Mean arterial pressure derived from SBP/DBP. */
export function map(v: Pick<NumericVitals, 'sbp' | 'dbp'>): number {
  return Math.round((v.sbp + 2 * v.dbp) / 3);
}

// ── Scenario definition ──────────────────────────────────────────────────────

export type Difficulty = 'beginner' | 'intermediate' | 'advanced';

export type TrainingLevel =
  | 'medical_student'
  | 'srna'
  | 'saa'
  | 'resident_junior'
  | 'resident_senior'
  | 'crna'
  | 'caa'
  | 'attending';

export const TRAINING_LEVEL_LABELS: Record<TrainingLevel, string> = {
  medical_student: 'Medical student',
  srna: 'SRNA',
  saa: 'SAA',
  resident_junior: 'Junior resident',
  resident_senior: 'Senior resident',
  crna: 'CRNA',
  caa: 'CAA',
  attending: 'Attending',
};

export interface ScenarioTags {
  topics: string[];
  difficulty: Difficulty;
  trainingLevels: TrainingLevel[];
}

export interface AirwayExam {
  mallampati: 1 | 2 | 3 | 4;
  mouthOpeningCm?: number;
  thyromentalCm?: number;
  neckMobility?: 'normal' | 'limited' | 'immobile';
  dentition?: string;
  notes?: string;
}

export interface Patient {
  name: string;
  age: number;
  sex: 'male' | 'female';
  weightKg: number;
  heightCm: number;
  asa: 1 | 2 | 3 | 4 | 5 | 6;
  allergies: string[];
  medications: string[];
  pmh: string[];
  airway: AirwayExam;
  /** Free-text surgical/anesthetic plan shown to learners at case start. */
  plan?: string;
}

/**
 * What kind of line a script line is: something faculty say (`say`),
 * something they do in the room (`do`), a change to the patient that fires
 * one of the scenario's events (`sim`), or a line held back until the
 * learners do or ask something (`if`).
 */
export type CueKind = 'say' | 'do' | 'sim' | 'if';

/**
 * One line of a phase's script: what a paper run sheet gives the
 * instructor, in order. Shown on the faculty run screen and nowhere else,
 * but for a line the case's rules also tell the learner station: the
 * author's choice, line by line (`src/lib/rules/case/lines.ts`).
 * The engine carries it and never reads it; nothing here changes the
 * patient except through the event a line names, which faculty fire.
 */
export interface Cue {
  /** Unique within the scenario. */
  id: string;
  kind: CueKind;
  /** The line itself. A `sim` line may leave it empty: its event's label
   *  then stands for it. */
  text: string;
  /** `say`, `if`: who faculty speak as ("Surgeon"). Absent = the instructor. */
  as?: string;
  /** `if` only: what the learners do or ask that calls for this line, in
   *  words. Faculty judge it; nothing checks it. */
  when?: string;
  /** `sim`: the event this line fires. An `if` line may name one too (a
   *  change that waits on what the learners do). */
  eventId?: string;
}

export interface Phase {
  id: string;
  label: string;
  description?: string;
  /**
   * Expected time budget for this phase in seconds — pacing display only
   * (the phase stepper shows elapsed-in-phase vs. target); never drives
   * engine behavior.
   */
  targetDurationSec?: number;
  /** The instructor's lines for this phase, in order. Faculty-only. */
  script?: Cue[];
  /** What faculty wait for before moving the case on, in words ("Monitors
   *  on and checked"). Shown beside the next-phase button; nothing checks it. */
  moveOn?: string;
  /**
   * The id of one of the scenario's events that fires when the case moves
   * forward into this phase: "the patient in this phase", as a state table
   * would give it. It is an event like any other (only the values it names
   * change, over the time it gives), so a phase with none changes nothing
   * by itself. Stepping back to an earlier phase fires nothing, and neither
   * does the first phase at the start: that is the starting state.
   */
  onEnter?: string;
}

/**
 * Someone in the room who is part of the case: a surgeon, a nurse, a family
 * member. Faculty-only, like the script.
 */
export interface CastMember {
  /** Who they are in the case ("Surgeon"). */
  role: string;
  /** Who plays them ("second instructor", "a learner"). */
  playedBy?: string;
  /** What they need to know to play it: their frame, cues and phrases. */
  brief?: string;
}

/**
 * A change applied to the patient's vitals. Numeric vitals ramp linearly to
 * `vitals` over `overSec` seconds (0 = instant), and so does the ST level in
 * `ecg`. Rhythm, capnogram shape and the other ECG changes are immediate.
 */
export interface VitalEffect {
  vitals?: Partial<NumericVitals>;
  rhythm?: Rhythm;
  /** Capnograph morphology change. Like rhythm, applied immediately. */
  capnoShape?: CapnoShape;
  /** Inspired CO2 target, mmHg. Ramps over `overSec`, like a numeric vital. */
  fico2?: number;
  /** PVC coupling-rate change. Like rhythm, applied immediately. */
  pvcFrequency?: PvcFrequency;
  /** ECG morphology change: only the fields listed change. `stMm` ramps over
   *  `overSec`; T wave, QRS width and QT apply immediately. */
  ecg?: EcgMorphology;
  /** Take the pulse away (true) or give it back (false), independent of the
   *  rhythm. Applied immediately. */
  pulseless?: boolean;
  /** Anesthesia-machine reading targets: only the fields listed change, and
   *  each ramps over `overSec`, like a numeric vital. */
  vent?: Partial<Ventilation>;
  /** Switch the volatile agent. Applied immediately. */
  agent?: AnestheticAgent;
  /** Neuromuscular block targets: only the fields listed change, and each
   *  ramps over `overSec`. The monitor shows them at its next measurement. */
  nmb?: Partial<NeuromuscularBlock>;
  /** Seconds over which numeric targets are reached. Default 0 (instant). */
  overSec?: number;
  /** Seconds to wait after the trigger before this effect begins. Default 0. */
  afterSec?: number;
}

export type EventCategory =
  | 'physiology'
  | 'airway'
  | 'circulation'
  | 'drug'
  | 'equipment'
  | 'surgical'
  | 'resolution'
  | 'other';

export interface ScenarioEvent {
  id: string;
  label: string;
  description?: string;
  category: EventCategory;
  effects: VitalEffect[];
  /**
   * If set, the engine fires this event automatically this many seconds after
   * the scenario starts (unless the faculty already fired or disabled it).
   */
  autoAtSec?: number;
  /** Optional phase hint shown to faculty ("usually triggered during…"). */
  phaseHint?: string;
  /**
   * Fired only when the instructor chooses it: Fire and N pass it over, and
   * it does not decide when the case's last event has fired. An event that
   * fires by itself (a timer, a phase's start, a rule) is not one, whatever
   * this says (`optionalEventIds`). Marks and scoring do not look at it.
   */
  optional?: boolean;
  /**
   * Expected learner actions this event embodies or responds to (e.g. an
   * epinephrine-response event ← the "give epinephrine" action). Ids must
   * exist in the scenario's expectedActions; display/grouping only — linking
   * never fires events or marks actions by itself.
   */
  actionIds?: string[];
  /**
   * Results (`Scenario.results` ids) this event sends to the student
   * display's Extras screen when it fires — the blood gas that comes back as
   * the crisis develops. Ids must exist in the scenario's results.
   */
  releasesResults?: string[];
}

/** How a result value compares with its reference range. */
export type ResultFlag = 'low' | 'high' | 'critical';

export interface ResultItem {
  /** What was measured: "pH", "PaCO₂", "K⁺". */
  name: string;
  /** As printed on the result: "7.06", "pending". */
  value: string;
  unit?: string;
  flag?: ResultFlag;
}

/**
 * A result learners can read on the student display's Extras screen — a
 * blood gas, a panel of labs. Authored in the scenario and released by an
 * event or by faculty, or typed by faculty during the session.
 */
export interface ResultPanel {
  id: string;
  /** The panel's name as the lab reports it: "Arterial blood gas". */
  label: string;
  items: ResultItem[];
  /** One line under the values: "Drawn on 100% O₂". */
  note?: string;
}

/**
 * A result as sent to displays: the panel, and when it came back. Without
 * the scenario's result id, which can name the case ("mh-abg") and goes over
 * the wire to learners — the engine keeps which panel each release came from.
 */
export interface ReleasedResult extends Omit<ResultPanel, 'id'> {
  /** Unique per release (a panel can be sent twice: a repeat gas). */
  releaseId: string;
  /** Elapsed scenario seconds at release. */
  atSec: number;
}

/** At most this many results are kept on the Extras screen (newest win). */
export const MAX_RELEASED_RESULTS = 20;

export type ActionStatus = 'pending' | 'done' | 'delayed' | 'missed' | 'incorrect';

export interface ExpectedAction {
  id: string;
  label: string;
  description?: string;
  /** Phase in which this action is expected (for grouping in the UI). */
  phase?: string;
  /** Critical actions are highlighted and heavily weighted in scoring. */
  critical: boolean;
  /** Points awarded when done on time. */
  points: number;
}

export interface RubricCategory {
  id: string;
  label: string;
  /** IDs of expected actions contributing to this category. */
  actionIds: string[];
}

export interface DebriefGuide {
  /** Key discussion points for the facilitator. */
  points: string[];
  /** Suggested open-ended debrief questions. */
  questions: string[];
}

// ── Alarm limits ─────────────────────────────────────────────────────────────

/** The monitor's patient category: which set of alarm limits it starts from. */
export type AlarmProfile = 'adult' | 'pediatric' | 'neonatal';

export const ALARM_PROFILE_LABELS: Record<AlarmProfile, string> = {
  adult: 'Adult',
  pediatric: 'Pediatric',
  neonatal: 'Neonatal',
};

/** The vitals that have alarm limits, in the order alarms are listed. */
export const ALARM_VITALS = ['hr', 'sbp', 'spo2', 'etco2', 'rr', 'temp'] as const satisfies readonly (keyof NumericVitals)[];
export type AlarmVital = (typeof ALARM_VITALS)[number];

/** The anesthesia-machine readings that have alarm limits: airway pressure,
 *  minute volume and inspired oxygen. */
export const MACHINE_ALARM_PARAMS = ['paw', 'mv', 'fio2'] as const;
export type MachineAlarmParam = (typeof MACHINE_ALARM_PARAMS)[number];

/** Everything with settable alarm limits: the vitals, then the machine readings. */
export const ALARM_PARAMS = [...ALARM_VITALS, ...MACHINE_ALARM_PARAMS] as const;
export type AlarmParam = (typeof ALARM_PARAMS)[number];

export const ALARM_BAND_KEYS = ['critLow', 'warnLow', 'warnHigh', 'critHigh'] as const;
export type AlarmBandKey = (typeof ALARM_BAND_KEYS)[number];

/**
 * One vital's limits. Below `warnLow` or above `warnHigh` is a warning; below
 * `critLow` or above `critHigh` is critical. A limit left out does not alarm.
 */
export type AlarmBand = Partial<Record<AlarmBandKey, number>>;

/** The limits in force: one band per vital and per machine reading. */
export type AlarmLimits = Record<AlarmParam, AlarmBand>;

/**
 * A scenario's changes to its profile's limits. Only the limits listed
 * change; `null` switches a limit off.
 */
export type AlarmLimitOverrides = Partial<Record<AlarmParam, Partial<Record<AlarmBandKey, number | null>>>>;

/** The two limits a clinician sets on a monitor: the low and the high warning limit. */
export type AlarmSide = 'low' | 'high';

export interface MonitoringConfig {
  /**
   * True = arterial line: BP displays continuously.
   * False/absent = NIBP cuff: BP updates only when the cuff cycles.
   */
  artLine?: boolean;
  /** Automatic cuff cycle interval in seconds (default 180). */
  nibpIntervalSec?: number;
  /**
   * True = the monitor shows a second ECG trace, lead V5, under lead II, with
   * its own ST readout. Absent/false = lead II only. Faculty can add or
   * remove it during a session.
   */
  v5?: boolean;
  /**
   * Which set of alarm limits the monitor starts from — its patient category.
   * Absent = adult. Faculty can switch it during a session.
   */
  alarmProfile?: AlarmProfile;
  /**
   * Changes to that profile's limits for this case (a parturient's heart
   * rate, a deliberately hypotensive technique). Only the limits listed
   * change; `null` switches one off.
   */
  alarmLimits?: AlarmLimitOverrides;
  /**
   * Vitals and machine readings whose limit alarms start switched off — the
   * monitor someone left with an alarm disabled. Each can be switched on or
   * off during a session.
   */
  alarmsOff?: AlarmParam[];
}

/** One level of a rating scale ("Met", "Partly met"; "4", "3", …). */
export interface AssessmentLevel {
  /** Unique within the scale. Descriptors, time limits and ratings refer to it. */
  id: string;
  label: string;
  /** What the level counts for, where a program adds ratings up. Optional:
   *  nothing in the studio computes a total from it. */
  value?: number;
}

/** A row measured from one of the scenario's events. */
export interface AssessmentTiming {
  /** The event the clock runs from (the first time it fires). */
  fromEventId: string;
  /**
   * Level id → seconds. A row stamped within that many seconds of the event
   * is proposed that level; the quickest limit that holds wins. Optional:
   * without it the time is only measured. Faculty always choose the level.
   */
  within?: Record<string, number>;
}

/** One thing rated: a task, a behaviour, a checklist item. */
export interface AssessmentRow {
  /** Unique within the scale. */
  id: string;
  label: string;
  /** A heading rows are gathered under ("Communication"). */
  group?: string;
  /** Level id → what that level looks like for this row. Optional per level. */
  descriptors?: Record<string, string>;
  /** Expected actions whose marks are this row's evidence, shown beside it. */
  actionIds?: string[];
  timing?: AssessmentTiming;
}

/**
 * A rating scale the case is assessed on: a program's own instrument, kept
 * with the case so that the case is whole by itself. The engine carries it
 * and never reads it; it changes nothing about the patient, the marks on
 * expected actions or the score. Faculty-only.
 */
export interface Assessment {
  title?: string;
  /** The scale, in the order it is shown. At least two levels. */
  levels: AssessmentLevel[];
  /** The label of an answer outside the scale ("Not applicable", "Not
   *  observed"). Absent = every row is rated on the scale or left blank. */
  notApplicable?: string;
  /** Who is rated: the team as one (the default), or each learner by name. */
  subject?: 'team' | 'learner';
  rows: AssessmentRow[];
}

/** One row's rating for one subject. */
export interface Rating {
  rowId: string;
  /** The learner rated, when the scale rates each learner; absent = the team. */
  subject?: string;
  /** The level chosen; absent with `notApplicable`, or while only stamped. */
  levelId?: string;
  notApplicable?: boolean;
  /** Elapsed scenario seconds when the level was chosen during the run. */
  atSec?: number;
  /** For a timed row: seconds from its event to the stamp. */
  sinceEventSec?: number;
  note?: string;
}

/** A session's ratings on its scenario's `assessment`. Faculty's record,
 *  kept beside the session; it can be completed or amended at the debrief. */
export interface AssessmentRecord {
  /** Who was rated: the team's name (one entry, optional), or the learners. */
  subjects: string[];
  ratedBy?: string;
  ratings: Rating[];
}

export interface Scenario {
  /** Stable identifier, kebab-case. */
  id: string;
  /** Semver-ish version string for authoring history. */
  version: string;
  title: string;
  summary: string;
  tags: ScenarioTags;
  learningObjectives: string[];
  /** Room / equipment / confederate setup instructions for faculty. */
  setup: string[];
  /**
   * What faculty read aloud to set the scene before the case starts.
   * Faculty-only on screen: it is spoken, never sent to a student display.
   */
  scene?: string;
  /** What ends the case, in words ("The patient is handed over"). Shown at
   *  the end of the script; nothing checks it. */
  endsWhen?: string;
  /**
   * Script lines that belong to no phase: what holds at any point in the
   * case ("if they give the reversal, …"). Same lines as a phase's `script`.
   */
  anytime?: Cue[];
  /** The people in the room who are part of the case, with their briefs. */
  cast?: CastMember[];
  patient: Patient;
  baselineVitals: Vitals;
  phases: Phase[];
  events: ScenarioEvent[];
  expectedActions: ExpectedAction[];
  /** Narrative description of the expected clinical progression. */
  expectedProgression: string[];
  correctManagement: string[];
  commonErrors: string[];
  debrief: DebriefGuide;
  rubric: RubricCategory[];
  /** Approximate run time in minutes, for the library view. */
  estimatedMinutes: number;
  /**
   * Hard time budget for a scheduled lab slot in seconds — pacing display
   * only (the run screen counts down against it); never drives engine
   * behavior. Distinct from estimatedMinutes, which is a library estimate.
   */
  targetDurationSec?: number;
  /** BP monitoring mode. Absent = NIBP cuff cycling at the default interval. */
  monitoring?: MonitoringConfig;
  /**
   * Results faculty can send to the student display's Extras screen (blood
   * gases, labs). Released by events (`releasesResults`) or from the run
   * screen. Optional: absent = none prepared.
   */
  results?: ResultPanel[];
  /**
   * The case's rules, for running it with a learner station: what is on
   * the station, what counts as each expected action, and what sets off
   * each event. A case file as the rules runtime reads it
   * (`src/lib/rules/case/schema.ts`), without the names it takes from the
   * scenario. The engine carries it and never reads it: with no rules, or
   * with rules turned off, the case is faculty-run. Optional.
   */
  rules?: ScenarioRules;
  /** The rating scale the case is assessed on. Optional. */
  assessment?: Assessment;
}

/** A scenario's rules. Opaque here: checked and compiled by the rules
 *  runtime, so that the engine does not depend on it. */
export type ScenarioRules = Record<string, unknown>;

// ── Runtime state ────────────────────────────────────────────────────────────

export type SimStatus = 'idle' | 'running' | 'paused' | 'ended';

export type LogKind =
  | 'session'
  | 'phase'
  | 'event'
  | 'vital_change'
  | 'action'
  | 'note'
  | 'alarm'
  | 'result'
  /** What learners entered at a station on a case with no rules. */
  | 'learner';

/** Where something the learners did came from: how it was entered (`touch`
 *  at a station, `voice` by the instructor for them), and the station's or
 *  the instructor's name in the session. Either is absent when the host did
 *  not say. */
export interface LogSource {
  via?: string;
  by?: string;
}

export interface LogEntry {
  /** Elapsed scenario seconds at which this occurred. */
  t: number;
  kind: LogKind;
  label: string;
  detail?: string;
  /** Only on what the learners did, on a run that takes their entries:
   *  what tells it from everything else in the log. The run's host adds
   *  it, from the inputs the session took; the engine never writes it.
   *  Absent in a record made before it was kept. */
  from?: LogSource;
}

export interface ActionRecord {
  actionId: string;
  status: ActionStatus;
  /** Elapsed seconds when marked (undefined while pending). */
  markedAtSec?: number;
  /** Said at the debrief, by an instructor, on a record known to lack part
   *  of what was done (`recordGapAt`): there, `missed` is otherwise not
   *  known. */
  judged?: true;
}

export interface AlarmState {
  /** What the alarm is about: a numeric vital, the rhythm, or a machine
   *  reading (airway pressure, tidal volume, inspired oxygen). */
  vital: keyof NumericVitals | 'rhythm' | 'paw' | 'vt' | 'fio2';
  level: 'warning' | 'critical';
  message: string;
  /**
   * Someone pressed Silence while this alarm was active: it no longer sounds
   * or flashes, but stays listed while its cause persists. It clears when
   * the cause does, so the same alarm coming back is a new one. Absent =
   * not acknowledged.
   */
  acknowledged?: boolean;
}

/** Last measured NIBP reading (cuff mode). */
export interface NibpReading {
  sbp: number;
  dbp: number;
  /** Elapsed scenario seconds when the cuff read. */
  atSec: number;
}

/**
 * Full serializable simulation state: what the faculty controller holds and
 * what gets archived for debriefing. Student displays are sent only its
 * monitor fields (src/lib/sync/displaySnapshot.ts), never the whole thing.
 * Vitals history is deliberately NOT part of the snapshot (it is archive-only,
 * via SimulationEngine.getHistory()) so a snapshot, rebuilt twice a second,
 * stays small.
 */
export interface SimSnapshot {
  scenarioId: string;
  sessionId: string;
  status: SimStatus;
  elapsedSec: number;
  phaseId: string;
  /** Elapsed time at the last phase change (phases move via setPhase — the
   *  run screen's phase stepper, or the co-pilot's set_phase command). Kept
   *  in the snapshot for archives and time-in-phase consumers.
   *  Optional: absent in snapshots archived before phase timers existed. */
  phaseChangedAtSec?: number;
  vitals: Vitals;
  /** Last cuff reading; null when the scenario uses an arterial line. */
  nibp: NibpReading | null;
  /**
   * The agent analyzer's derived reading: which agent, and the end-tidal
   * concentration as a multiple of the patient's age-adjusted MAC. Computed
   * by the engine (the display does not know the patient's age). Optional:
   * absent in snapshots archived before it existed.
   */
  gas?: { agent: AnestheticAgent; mac: number };
  /**
   * The twitch monitor's last measurement. Present only while a twitch
   * monitor is attached; like the cuff, it updates when the monitor
   * stimulates, not when the block changes.
   */
  tof?: TofReading;
  /** True while the monitor shows a V5 lead under lead II. Optional: absent
   *  (= lead II only) in snapshots archived before the V5 lead existed. */
  v5Lead?: boolean;
  alarms: AlarmState[];
  /** True while faculty has silenced audible/visual alarm emphasis. */
  alarmsSilenced: boolean;
  /**
   * The alarm limits in force and the profile they came from, so a display
   * can print them beside the numbers and the debrief can re-read the vitals
   * history against them. Optional: absent (= the adult profile) in
   * snapshots archived before limits could vary.
   */
  alarmLimits?: AlarmLimits;
  alarmProfile?: AlarmProfile;
  /** Vitals whose limit alarms are switched off: the monitor shows an
   *  alarms-off mark beside the number in place of its limits. Optional:
   *  absent (= none) in older snapshots. */
  alarmsOff?: AlarmParam[];
  /**
   * True while learners may operate the monitor's alarm setup from their
   * display (the display then offers it and sends requests; the session
   * applies them). Optional: absent (= no) in older snapshots.
   */
  learnerAlarmSetup?: boolean;
  actions: ActionRecord[];
  /** In live snapshots this is a capped tail of the newest entries (a
   *  snapshot is rebuilt twice a second — an uncapped log would grow every
   *  one with session length). Archived snapshots hold the full log via
   *  `engine.getFullLog()`. Not sent to displays. */
  log: LogEntry[];
  notes: FacultyNote[];
  firedEventIds: string[];
  /**
   * What the student display shows before the scenario starts: the patient's
   * pre-operative details. Present only while the session is idle and faculty
   * have turned the pre-brief on — absent once the scenario runs, so it adds
   * nothing to the twice-a-second broadcasts of a live session, and never
   * archived (archives are taken at the end).
   */
  preBrief?: PreBrief;
  /**
   * Results released to learners this session, oldest first, capped at
   * MAX_RELEASED_RESULTS. Shown on the student display's Extras screen.
   * Optional: absent (= none) in older snapshots.
   */
  results?: ReleasedResult[];
  /** Whether autoAtSec events fire on their own timeline this session.
   *  Optional: absent in snapshots archived before the toggle existed. */
  autoEventsEnabled?: boolean;
}

/**
 * The learner-facing pre-brief. Deliberately the patient only: the scenario's
 * title, summary, objectives and events would give the case away.
 */
export interface PreBrief {
  patient: Patient;
}

export interface FacultyNote {
  t: number;
  text: string;
  /** True when the note was added at debrief, not during the live session.
   *  Optional: absent on notes from archives that predate post-hoc editing. */
  postHoc?: boolean;
}

// ── Scoring ──────────────────────────────────────────────────────────────────

export interface CategoryScore {
  categoryId: string;
  label: string;
  earned: number;
  possible: number;
}

export interface ScoreReport {
  earned: number;
  possible: number;
  /** 0–100 */
  percent: number;
  categories: CategoryScore[];
  criticalMissed: ExpectedAction[];
  criticalDone: ExpectedAction[];
}

// ── Archived session (debrief input) ────────────────────────────────────────

/** Low-frequency vitals sample recorded for the debrief trend strip. */
export interface VitalsHistorySample {
  t: number;
  hr: number;
  sbp: number;
  dbp: number;
  spo2: number;
  etco2: number;
  rr: number;
  temp: number;
}

/** One input a session accepted, and the step it took effect on: something
 *  a learner did, or something the instructor did. Its own fields are the
 *  rules runtime's (`src/lib/rules/protocol`). */
export type ReplayInput = { step: number } & Record<string, unknown>;

/**
 * Kept with a session that ran by a case's rules: what it takes to run it
 * again exactly. The same case, given these inputs to this step, gives the
 * same record (`src/lib/rules/replayArchive.ts` checks it).
 */
export interface SessionReplay {
  /** The case it ran, and its version. */
  caseId: string;
  caseVersion: string;
  /** The version of the rules runtime's protocol the inputs are in. */
  protocol: number;
  started: boolean;
  /** Steps taken, a tenth of a second each. */
  steps: number;
  /** How much the run coached, when it was not `practice`: some rules and
   *  hints are for one level only, so the inputs give the same record only
   *  under the level they were taken at. Absent reads as `practice`. */
  mode?: 'guided' | 'practice' | 'exam';
  /**
   * `carried`: the case's rules went on until an ending was carried out,
   * and endings under one word were told apart. Absent in a session that
   * ran before that: its rules stopped the moment an ending's "when" held,
   * and its inputs give the same record only under that rule. Never added
   * to a record afterwards.
   */
  endings?: 'carried';
  inputLog: ReplayInput[];
}

/** A program of an institution whose database has several. */
export interface SessionProgram {
  id: string;
  /** As it was called then: it may not be readable later. Others can have
   *  the same name: write it with `programLabel`. */
  name: string;
  /** Its short name in the institution's database, which no other has. Absent
   *  where it was not known. */
  short?: string;
}

export interface ArchivedSession {
  sessionId: string;
  /** The id it was first kept under, when it has been given another since:
   *  ids are short, and another run on the device had come to have that one.
   *  Its row in an institution's archive keeps the first. */
  firstId?: string;
  /** The institution account that started it, or one that has since said it
   *  ran it: its upload goes under that one only. Absent when nobody was
   *  signed in when it started, and in older archives. */
  facultyId?: string;
  /** The program it was started for, written down at the start and never
   *  after: it is uploaded to that one or to none. Absent where the database
   *  has no programs, where none was settled at the start, and in older
   *  archives. */
  program?: SessionProgram;
  /** Read from a backup file on this device, and not run on it. */
  imported?: boolean;
  /**
   * The code students typed to join (the sync channel name). Usually equals
   * sessionId; differs when the code was reused for back-to-back runs so the
   * student displays never re-joined. Absent in pre-turnover archives.
   */
  sessionCode?: string;
  scenario: Scenario;
  snapshot: SimSnapshot;
  endedAtIso: string;
  score: ScoreReport;
  /** Sampled every 10 s of scenario time. Absent in pre-history archives. */
  history?: VitalsHistorySample[];
  /** Names of the learners in the session, entered at debrief. */
  learnerNames?: string[];
  /** Ratings on the scenario's `assessment`, when it has one. */
  assessment?: AssessmentRecord;
  /**
   * Cloud `scenario_versions.id` the run was pinned to — the exact approved
   * definition the session ran against. Absent offline, for unsynced
   * scenarios, and in pre-pinning archives. The frozen `scenario` above is
   * always the authoritative copy of what ran.
   */
  scenarioVersionId?: number;
  /** Every input, for a session that ran by a case's rules. Absent for a
   *  faculty-run session and in archives from before it was kept. */
  replay?: SessionReplay;
}
