'use client';

import { useRef, useState, type ReactNode } from 'react';
import type {
  AlarmProfile,
  AnestheticAgent,
  CapnoShape,
  EcgLead,
  NumericVitals,
  PvcFrequency,
  QrsWidth,
  QtInterval,
  Rhythm,
  TWave,
} from '@/lib/engine/types';
import {
  AGENT_LABELS,
  AGENT_TAGS,
  ALARM_PROFILE_LABELS,
  CAPNO_SHAPE_LABELS,
  ecgMorphologyApplies,
  FICO2_MAX,
  NMB_META,
  rhythmPerfuses,
  formatStMm,
  NORMAL_ECG,
  PVC_FREQUENCY_LABELS,
  QRS_WIDTH_LABELS,
  QT_INTERVAL_LABELS,
  RHYTHM_LABELS,
  ST_FIELD,
  ST_MM_MAX,
  ST_MM_MIN,
  T_WAVE_LABELS,
  VENT_KEYS,
  VENT_META,
} from '@/lib/engine/types';
import { VITAL_META, blockDepth, BLOCK_DEPTH_LABELS, clampVital, roundVital } from '@/lib/engine/vitals';
import { useControllerStore } from '@/lib/store/controllerStore';
import {
  clampRampSec,
  loadRunLayout,
  MAX_RAMP_SEC,
  saveRunLayout,
  toggleControlGroup,
  type ControlGroup,
} from '@/components/controller/runLayout';
import { caseRhythms, rhythmsInOrder } from '@/components/controller/caseRhythms';
import { limitsText } from '@/components/monitor/readouts';

// 'depth' is intentionally omitted: it drives no alarms, waveforms, or
// scoring, so a faculty slider for it is clutter. It stays a numeric vital
// (still shown in the SEV tile and settable by scenarios), like agentFi.
const SLIDER_KEYS: (keyof NumericVitals)[] = [
  'hr',
  'sbp',
  'dbp',
  'spo2',
  'etco2',
  'rr',
  'temp',
  'agentEt',
];

const TRANSITIONS = [
  { label: 'Instant', sec: 0 },
  { label: '3 s', sec: 3 },
  { label: '10 s', sec: 10 },
  { label: '30 s', sec: 30 },
  { label: '1 min', sec: 60 },
];

/** "over 30 s" / "at once", for the return-to-start control. */
const rampWords = (sec: number) =>
  sec <= 0 ? 'at once' : sec % 60 === 0 ? `over ${sec / 60} min` : `over ${sec} s`;

function VitalSlider({
  vitalKey,
  current,
  overSec,
}: {
  vitalKey: keyof NumericVitals;
  current: number;
  overSec: number;
}) {
  const setVital = useControllerStore((s) => s.setVital);
  const meta = VITAL_META[vitalKey];
  const [draft, setDraft] = useState<number | null>(null);
  // Editing buffer for the typed input; null = not editing, mirror the live value.
  const [text, setText] = useState<string | null>(null);
  // Enter/Escape blur() before React re-renders, so onBlur would otherwise
  // re-commit (or commit a discarded) stale `text`.
  const skipBlurCommit = useRef(false);

  const shown = draft ?? current;
  const commit = () => {
    if (draft !== null && draft !== current) setVital(vitalKey, draft, overSec);
    setDraft(null);
  };
  const commitText = () => {
    const n = parseFloat(text ?? '');
    if (Number.isFinite(n)) setVital(vitalKey, roundVital(vitalKey, clampVital(vitalKey, n)), overSec);
    setText(null);
  };

  return (
    <div className="flex items-center gap-2">
      <span className="w-16 shrink-0 text-xs font-semibold text-ink-2">{meta.label}</span>
      <input
        type="range"
        min={meta.min}
        max={meta.max}
        step={meta.step}
        value={shown}
        onChange={(e) => setDraft(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') commit();
        }}
        className="h-2 flex-1 cursor-pointer accent-brand"
        aria-label={`${meta.label} target`}
      />
      <span className="flex w-24 shrink-0 items-center justify-end">
        <input
          type="number"
          min={meta.min}
          max={meta.max}
          step={meta.step}
          inputMode="decimal"
          value={text ?? shown.toFixed(meta.decimals)}
          onFocus={(e) => {
            setText(shown.toFixed(meta.decimals));
            e.target.select();
          }}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            if (skipBlurCommit.current) {
              skipBlurCommit.current = false;
              return;
            }
            commitText();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              commitText();
              skipBlurCommit.current = true;
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              setText(null);
              skipBlurCommit.current = true;
              e.currentTarget.blur();
            }
          }}
          className={`w-16 rounded-ctl bg-panel-2 px-1 py-0.5 text-right font-mono text-sm tabular-nums outline-none ring-focus focus:ring-1 ${
            draft !== null || text !== null ? 'text-brand-strong' : 'text-ink'
          }`}
          aria-label={`${meta.label} typed target`}
        />
        <span className="ml-0.5 w-7 text-[10px] text-faint">{meta.unit}</span>
      </span>
    </div>
  );
}

/**
 * A number with −/+ steps and a box to type into. Commits on a step, on
 * Enter, or on leaving the box; an empty or invalid entry restores the value.
 */
function NumberStepper({
  label,
  value,
  unit,
  min,
  max,
  step,
  onCommit,
}: {
  label: string;
  value: number;
  unit: string;
  min: number;
  max: number;
  step: number;
  onCommit: (value: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const commitText = () => {
    const n = Number(text);
    if (text !== null && text.trim() !== '' && Number.isFinite(n)) onCommit(clamp(n));
    setText(null);
  };
  return (
    <span className="flex items-center gap-1">
      <span className="w-12 text-xs font-semibold text-ink-2">{label}</span>
      <button
        className="btn-secondary btn-sm"
        onClick={() => onCommit(clamp(value - step))}
        disabled={value <= min}
        aria-label={`Lower ${label} by ${step}`}
      >
        −
      </button>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        inputMode="decimal"
        value={text ?? String(value)}
        onFocus={(e) => {
          setText(String(value));
          e.target.select();
        }}
        onChange={(e) => setText(e.target.value)}
        onBlur={commitText}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          else if (e.key === 'Escape') {
            setText(null);
            e.currentTarget.blur();
          }
        }}
        className="w-16 rounded-ctl bg-panel-2 px-1 py-0.5 text-right font-mono text-sm tabular-nums text-ink outline-none ring-focus focus:ring-1"
        aria-label={`${label} target`}
      />
      <button
        className="btn-secondary btn-sm"
        onClick={() => onCommit(clamp(value + step))}
        disabled={value >= max}
        aria-label={`Raise ${label} by ${step}`}
      >
        +
      </button>
      <span className="w-10 text-[10px] text-faint">{unit}</span>
    </span>
  );
}

/**
 * One folded group of the card. Its line says what the group is set to, so
 * a glance reads the patient's state without opening it; a press opens or
 * closes it. Closed, its controls are not drawn.
 */
function Fold({
  group,
  title,
  summary,
  open,
  onToggle,
  children,
}: {
  group: ControlGroup;
  title: string;
  summary: string;
  open: boolean;
  onToggle: (group: ControlGroup) => void;
  children: ReactNode;
}) {
  const id = `vitals-group-${group}`;
  return (
    // Outlined, not filled: the controls inside keep the filled look they
    // have everywhere else on the card.
    <div className="rounded-ctl ring-1 ring-line" data-group={group}>
      <button
        type="button"
        className="flex w-full items-center gap-2 rounded-ctl px-2 py-1.5 text-left hover:bg-panel-2"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => onToggle(group)}
      >
        <span className="w-28 shrink-0 text-xs font-semibold text-ink-2">{title}</span>
        <span className="min-w-0 flex-1 truncate text-xs text-muted" data-group-summary>
          {summary}
        </span>
        <span aria-hidden className="shrink-0 text-xs text-faint">
          {open ? '▾' : '▸'}
        </span>
      </button>
      {open && (
        <div id={id} className="space-y-2 px-2 pb-2 pt-1">
          {children}
        </div>
      )}
    </div>
  );
}

/**
 * The label of a button that says the opposite once it is pressed ("Add V5
 * lead", "Remove V5 lead"). It always takes the width of the longer of its
 * two labels, whatever the fonts, so the button keeps its size: a press
 * never moves it or wraps it onto another line, and the same spot under
 * the finger presses it again. The other label is drawn unseen behind it
 * (a pseudo-element, so it is neither read out nor part of the text), and
 * neither wraps: squeezed, the button would grow a line and narrow.
 */
function SwapLabel({ on, onLabel, offLabel }: { on: boolean; onLabel: string; offLabel: string }) {
  return (
    <span
      className="grid whitespace-nowrap after:invisible after:col-start-1 after:row-start-1 after:content-[attr(data-other)]"
      data-other={on ? offLabel : onLabel}
    >
      <span className="col-start-1 row-start-1">{on ? onLabel : offLabel}</span>
    </span>
  );
}

/**
 * A row of the card with words and a button that says the opposite once
 * pressed. The button has a column of its own at the top right, so the
 * words wrap beside it and never push it onto a line of its own: a press
 * that changes the words' length does not move it.
 */
const TOGGLE_ROW = 'grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 rounded-ctl bg-panel-2 px-2 py-1.5';

/** "0:42", for a reading's time. */
const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

/** Groups asked for by a shortcut; `visit` is another number each time one is. */
export interface Reveal {
  visit: number;
  groups: readonly ControlGroup[];
}
const NOTHING: Reveal = { visit: 0, groups: [] };

/**
 * Manual vital sign control: sliders + rhythm selector + transition speed.
 * `reveal`: groups open for now because the instructor asked for them by a
 * shortcut. That is not one of the groups they keep open, and is not
 * remembered. One closed by hand is open again when it is next asked for.
 */
export function VitalControls({ reveal: { visit, groups: revealed } = NOTHING }: { reveal?: Reveal }) {
  const engine = useControllerStore((s) => s.engine);
  const snapshot = useControllerStore((s) => s.snapshot);
  const setRhythm = useControllerStore((s) => s.setRhythm);
  const setCapnoShape = useControllerStore((s) => s.setCapnoShape);
  const setPvcFrequency = useControllerStore((s) => s.setPvcFrequency);
  const setEcg = useControllerStore((s) => s.setEcg);
  const setPulseless = useControllerStore((s) => s.setPulseless);
  const setFico2 = useControllerStore((s) => s.setFico2);
  const setVent = useControllerStore((s) => s.setVent);
  const setVentShown = useControllerStore((s) => s.setVentShown);
  const setFio2Held = useControllerStore((s) => s.setFio2Held);
  const setAgent = useControllerStore((s) => s.setAgent);
  const setNmb = useControllerStore((s) => s.setNmb);
  const setAlarmProfile = useControllerStore((s) => s.setAlarmProfile);
  const setLearnerAlarmSetup = useControllerStore((s) => s.setLearnerAlarmSetup);
  const setTofAttached = useControllerStore((s) => s.setTofAttached);
  const measureTof = useControllerStore((s) => s.measureTof);
  const cycleNibp = useControllerStore((s) => s.cycleNibp);
  const setArtLine = useControllerStore((s) => s.setArtLine);
  const setV5Lead = useControllerStore((s) => s.setV5Lead);
  const returnToStart = useControllerStore((s) => s.returnToStart);
  const returnsToStart = useControllerStore((s) => s.returnsToStart);
  /** The run takes a learner station, by a case's rules or with none. */
  const takesStation = useControllerStore((s) => s.rules !== null);
  const rulesOn = useControllerStore((s) => s.rules !== null && !s.rules.byHand);
  // The ramp is the instructor's own setting and is remembered on this
  // device (runLayout.ts). It is read as the card mounts: the card is drawn
  // only once a run has loaded in the browser, never by the server, so the
  // stored value cannot disagree with a server render.
  const [overSec, setRamp] = useState(() => loadRunLayout().rampSec);
  const setOverSec = (sec: number) => {
    setRamp(sec);
    saveRunLayout({ rampSec: sec });
  };
  /** The return-to-start button asks once before it acts. */
  const [confirmReturn, setConfirmReturn] = useState(false);
  // Which groups are open: read as the card mounts, like the ramp.
  const [openGroups, setOpenGroups] = useState<ControlGroup[]>(() => loadRunLayout().openControls);
  // Those revealed that have been closed by hand in this visit.
  const [closed, setClosed] = useState<{ visit: number; groups: ControlGroup[] }>({ visit, groups: [] });
  const shut = closed.visit === visit ? closed.groups : [];
  const isOpen = (group: ControlGroup) => (revealed.includes(group) ? !shut.includes(group) : openGroups.includes(group));
  const toggle = (group: ControlGroup) => {
    if (revealed.includes(group)) {
      const open = isOpen(group);
      setClosed({ visit, groups: open ? [...shut, group] : shut.filter((g) => g !== group) });
      // Closed by hand, it is not kept open either.
      if (!open || !openGroups.includes(group)) return;
    }
    const next = toggleControlGroup(openGroups, group);
    setOpenGroups(next);
    saveRunLayout({ openControls: next });
  };
  // The case's own rhythms, offered first. Read on each draw: an event
  // added during the run may name one, and reading a case is a walk over
  // about a hundred small objects (well under a tenth of a millisecond).
  const own = engine ? caseRhythms(engine.getEffectiveScenario()) : [];
  if (!engine || !snapshot) return null;
  const { others } = rhythmsInOrder(own);

  const ecg = { ...NORMAL_ECG, ...snapshot.vitals.ecg };
  // ST stepper for one lead: half-millimetre steps, following the selected ramp.
  const stStepper = (lead: EcgLead) => {
    const field = ST_FIELD[lead];
    const target = engine.getStTarget(lead);
    const step = (by: number) => {
      const next = Math.min(ST_MM_MAX, Math.max(ST_MM_MIN, Math.round((target + by) * 2) / 2));
      if (next !== target) setEcg({ [field]: next }, overSec);
    };
    return (
      <span className="flex items-center gap-1" key={lead}>
        <span className="w-10 text-xs font-semibold text-ink-2">ST {lead}</span>
        <button
          className="btn-secondary btn-sm"
          onClick={() => step(-0.5)}
          disabled={target <= ST_MM_MIN}
          aria-label={`Lower the ST segment in lead ${lead} by half a millimetre`}
        >
          −
        </button>
        <span
          className={`w-20 text-center font-mono text-sm tabular-nums ${target !== 0 ? 'text-vital-ecg' : 'text-ink'}`}
          title={`ST level in lead ${lead}, mm: negative is depression, positive is elevation. Changes over the selected ramp.`}
        >
          {formatStMm(target)} mm
        </span>
        <button
          className="btn-secondary btn-sm"
          onClick={() => step(0.5)}
          disabled={target >= ST_MM_MAX}
          aria-label={`Raise the ST segment in lead ${lead} by half a millimetre`}
        >
          +
        </button>
        {target !== 0 && (
          <button className="btn-ghost btn-sm" onClick={() => setEcg({ [field]: 0 }, overSec)}>
            baseline
          </button>
        )}
      </span>
    );
  };
  const fico2Target = engine.getFico2Target();
  const machineShown = engine.getVentShown();
  const fio2Held = engine.getFio2Held();
  const agent = snapshot.gas?.agent ?? 'sevoflurane';
  const tof = snapshot.tof;
  const alarmProfile = snapshot.alarmProfile ?? 'adult';
  const hrLimits = snapshot.alarmLimits?.hr;
  const sbpLimits = snapshot.alarmLimits?.sbp;
  const tofCountTarget = engine.getNmbTarget('tofCount');
  const ecgChip = (active: boolean) =>
    `rounded-ctl px-2 py-1 text-xs font-semibold ${
      active ? 'bg-vital-ecg/20 text-vital-ecg ring-1 ring-vital-ecg' : 'bg-panel-2 text-muted hover:bg-panel-3'
    }`;
  const rhythm = snapshot.vitals.rhythm;
  const rhythmChip = (r: Rhythm) => (
    <button
      key={r}
      onClick={() => setRhythm(r)}
      aria-pressed={rhythm === r}
      className={`rounded-ctl px-2 py-1 text-xs font-semibold ${
        rhythm === r ? 'bg-vital-ecg/20 text-vital-ecg ring-1 ring-vital-ecg' : 'bg-panel-2 text-muted hover:bg-panel-3'
      }`}
    >
      {RHYTHM_LABELS[r]}
    </button>
  );

  // What each folded group is set to, in a line.
  const rhythmSummary = [
    RHYTHM_LABELS[rhythm],
    rhythm === 'pvc' ? PVC_FREQUENCY_LABELS[snapshot.vitals.pvcFrequency ?? 'occasional'].toLowerCase() : null,
    rhythmPerfuses(rhythm) && snapshot.vitals.pulseless ? 'no pulse' : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const stII = engine.getStTarget('II');
  const stV5 = engine.getStTarget('V5');
  const ecgSummary =
    [
      stII !== 0 ? `ST II ${formatStMm(stII)} mm` : null,
      snapshot.v5Lead && stV5 !== 0 ? `ST V5 ${formatStMm(stV5)} mm` : null,
      ecg.tWave !== NORMAL_ECG.tWave ? `T ${T_WAVE_LABELS[ecg.tWave].toLowerCase()}` : null,
      ecg.qrs !== NORMAL_ECG.qrs ? `QRS ${QRS_WIDTH_LABELS[ecg.qrs].toLowerCase()}` : null,
      ecg.qt !== NORMAL_ECG.qt ? `QT ${QT_INTERVAL_LABELS[ecg.qt].toLowerCase()}` : null,
    ]
      .filter(Boolean)
      .join(' · ') || 'Normal';
  const capnoSummary = [
    CAPNO_SHAPE_LABELS[snapshot.vitals.capnoShape ?? 'normal'],
    fico2Target > 0 ? `inspired CO₂ ${fico2Target} mmHg` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const machineSummary = [
    machineShown ? (fio2Held ? 'Readings shown · FiO₂ held' : 'Readings shown') : 'No readings',
    snapshot.gas ? `${AGENT_TAGS[agent]} MAC ${snapshot.gas.mac.toFixed(1)}` : AGENT_TAGS[agent],
  ].join(' · ');
  const alarmSummary = [
    ALARM_PROFILE_LABELS[alarmProfile],
    hrLimits ? `HR ${limitsText(hrLimits)}` : null,
    sbpLimits ? `SBP ${limitsText(sbpLimits)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const twitchSummary = tof
    ? `${tof.ratio !== null ? `${tof.ratio}%` : tof.ptc !== null ? `count 0, PTC ${tof.ptc}` : `count ${tof.count}`} at ${clock(tof.atSec)}`
    : 'Not attached';

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <h2 className="text-sm font-bold uppercase tracking-wider text-muted">Vitals</h2>
        <div className="flex flex-wrap items-center gap-1" role="radiogroup" aria-label="Transition speed">
          <span className="mr-1 text-[10px] uppercase text-faint">ramp</span>
          {TRANSITIONS.map((t) => (
            <button
              key={t.sec}
              role="radio"
              aria-checked={overSec === t.sec}
              onClick={() => setOverSec(t.sec)}
              className={`rounded-ctl px-2 py-1 text-xs font-semibold ${
                overSec === t.sec
                  ? 'bg-brand text-on-brand'
                  : 'bg-panel-2 text-muted hover:bg-panel-3'
              }`}
            >
              {t.label}
            </button>
          ))}
          <label
            className={`flex items-center gap-1 rounded-ctl px-1.5 py-0.5 text-xs font-semibold ${
              TRANSITIONS.some((t) => t.sec === overSec) ? 'bg-panel-2 text-muted' : 'bg-brand text-on-brand'
            }`}
            title="Any other ramp, in seconds: a change made now takes this long to arrive"
          >
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={MAX_RAMP_SEC}
              step={1}
              aria-label="Ramp in seconds"
              className="w-12 rounded-ctl bg-panel px-1 py-0.5 text-right font-mono text-xs text-ink"
              value={overSec}
              onChange={(e) => {
                const sec = Number(e.target.value);
                if (Number.isFinite(sec)) setOverSec(clampRampSec(sec));
              }}
            />
            s
          </label>
        </div>
      </div>

      <div className="space-y-3">
          <div className="space-y-1.5">
            {SLIDER_KEYS.map((k) => (
              <VitalSlider key={k} vitalKey={k} current={snapshot.vitals[k]} overSec={overSec} />
            ))}
          </div>

        {/* Not offered for a patient that computes its own numbers: it has
            no start values to go back to (the store's `returnsToStart`). On
            a run with rules the question says what else the return does
            there, and what the rules do afterwards. */}
        {returnsToStart && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-ctl bg-panel-2 px-2 py-1.5" data-return-to-start>
            {confirmReturn ? (
              <>
                <span className="min-w-0 flex-1 basis-40 text-xs text-ink-2">
                  Take every vital, the rhythm and the machine readings back to where the case started,{' '}
                  {rampWords(overSec)}?
                  {rulesOn && (
                    <span className="mt-1 block text-muted">
                      Changes still on their way from an event that you or the rules fired are dropped; with Auto
                      events on, timed events still come, and so do the later changes of one that has fired. The
                      clock, the marks and what the learners have given and set stay. The rules go on reading the
                      numbers and answering what the learners do; an event they fire only once does not come again
                      by itself.
                    </span>
                  )}
                </span>
                <span className="flex shrink-0 gap-1">
                  <button
                    className="btn-primary btn-sm"
                    onClick={() => {
                      returnToStart(overSec);
                      setConfirmReturn(false);
                    }}
                  >
                    Return
                  </button>
                  <button className="btn-ghost btn-sm" onClick={() => setConfirmReturn(false)}>
                    Cancel
                  </button>
                </span>
              </>
            ) : (
              <>
                <span className="min-w-0 flex-1 basis-40 text-xs text-muted">
                  The patient has settled: back to the start values, {rampWords(overSec)}.
                </span>
                <button className="btn-secondary btn-sm shrink-0" onClick={() => setConfirmReturn(true)}>
                  Return to start values
                </button>
              </>
            )}
          </div>
        )}

        {snapshot.nibp ? (
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 rounded-ctl bg-panel-2 px-2 py-1.5">
            <span className="min-w-0 flex-1 basis-44 text-xs text-muted">
              Cuff last read{' '}
              <span className="font-mono text-ink">
                {snapshot.nibp.sbp}/{snapshot.nibp.dbp}
              </span>{' '}
              at {Math.floor(snapshot.nibp.atSec / 60)}:
              {String(snapshot.nibp.atSec % 60).padStart(2, '0')} — sliders set the true pressure;
              the monitor updates when the cuff cycles.
            </span>
            <span className="flex shrink-0 gap-1.5">
              <button className="btn-secondary btn-sm" onClick={cycleNibp}>
                Cycle NIBP now
              </button>
              <button
                className="btn-secondary btn-sm"
                onClick={() => setArtLine(true)}
                title="Switch to continuous arterial pressure with an ART waveform on the monitor"
              >
                Place A-line
              </button>
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 rounded-ctl bg-panel-2 px-2 py-1.5">
            <span className="min-w-0 flex-1 basis-44 text-xs text-muted">
              <span className="font-semibold text-vital-nibp">Arterial line in place</span> — the
              monitor shows beat-to-beat pressure and an ART waveform.
            </span>
            <button
              className="btn-secondary shrink-0 !py-1 text-xs"
              onClick={() => setArtLine(false)}
              title="Return to NIBP cuff mode (takes an immediate cuff reading)"
            >
              Remove A-line
            </button>
          </div>
        )}

        {/* Everything after the sliders folds, each group showing what it
            is set to, so the card is the sliders and a few lines. Which
            groups are open is the instructor's and is remembered on this
            device (runLayout.ts). Rhythm and the capnogram come first: they
            are the live controls after the sliders; the monitor's setup
            (machine readings, agent, alarm limits, twitch monitor, V5 lead)
            follows. */}
        <div className="space-y-1.5" data-vitals-groups>
          <Fold group="rhythm" title="Rhythm" summary={rhythmSummary} open={isOpen('rhythm')} onToggle={toggle}>
            <div className="space-y-1.5">
              {own.length > 0 && (
                <div>
                  <span className="label">In this case</span>
                  <div className="flex flex-wrap gap-1" data-rhythms="case">
                    {own.map(rhythmChip)}
                  </div>
                </div>
              )}
              <div>
                {own.length > 0 && <span className="label">Other rhythms</span>}
                <div className="flex flex-wrap gap-1" data-rhythms="others">
                  {others.map(rhythmChip)}
                </div>
              </div>
            </div>
            <div>
              <span className="label">Pulse</span>
              {rhythmPerfuses(snapshot.vitals.rhythm) ? (
                <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Pulse">
                  <button
                    onClick={() => setPulseless(false)}
                    className={ecgChip(!snapshot.vitals.pulseless)}
                    aria-pressed={!snapshot.vitals.pulseless}
                  >
                    Present
                  </button>
                  <button
                    onClick={() => setPulseless(true)}
                    className={
                      snapshot.vitals.pulseless
                        ? 'rounded-ctl bg-red-soft px-2 py-1 text-xs font-semibold text-red ring-1 ring-red'
                        : 'rounded-ctl bg-panel-2 px-2 py-1 text-xs font-semibold text-muted hover:bg-panel-3'
                    }
                    aria-pressed={Boolean(snapshot.vitals.pulseless)}
                    title="Keep this rhythm on the ECG but take the pulse away: PEA, or pulseless VT. The pleth and arterial trace go flat, SpO₂ loses its reading and the cuff fails. Set the pressures yourself."
                  >
                    Absent (PEA / pulseless VT)
                  </button>
                  {snapshot.vitals.pulseless && (
                    <span className="text-xs text-faint">
                      stays absent when you change rhythm — switch back to Present for return of circulation
                    </span>
                  )}
                </div>
              ) : (
                <span className="text-xs text-faint">
                  None — this rhythm never has a pulse
                  {snapshot.vitals.pulseless ? ' (and Pulse is set to Absent for the next rhythm)' : ''}.
                </span>
              )}
            </div>

            {snapshot.vitals.rhythm === 'pvc' && (
              <div>
                <span className="label">PVC frequency</span>
                <div className="flex flex-wrap gap-1">
                  {(Object.keys(PVC_FREQUENCY_LABELS) as PvcFrequency[]).map((f) => (
                    <button
                      key={f}
                      onClick={() => setPvcFrequency(f)}
                      className={`rounded-ctl px-2 py-1 text-xs font-semibold ${
                        (snapshot.vitals.pvcFrequency ?? 'occasional') === f
                          ? 'bg-vital-ecg/20 text-vital-ecg ring-1 ring-vital-ecg'
                          : 'bg-panel-2 text-muted hover:bg-panel-3'
                      }`}
                    >
                      {PVC_FREQUENCY_LABELS[f]}
                    </button>
                  ))}
                </div>
              </div>
            )}

          </Fold>

          <Fold group="ecg" title="ECG complex" summary={ecgSummary} open={isOpen('ecg')} onToggle={toggle}>
            <div className="space-y-1.5">
              {!ecgMorphologyApplies(snapshot.vitals.rhythm) && (
                <span className="block text-xs text-faint">Not drawn in this rhythm.</span>
              )}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                {stStepper('II')}
                {snapshot.v5Lead && stStepper('V5')}
                <span className="flex items-center gap-1" role="group" aria-label="T wave">
                  <span className="text-xs font-semibold text-ink-2">T</span>
                  {(Object.keys(T_WAVE_LABELS) as TWave[]).map((t) => (
                    <button key={t} onClick={() => setEcg({ tWave: t })} className={ecgChip(ecg.tWave === t)}>
                      {T_WAVE_LABELS[t]}
                    </button>
                  ))}
                </span>
                <span className="flex items-center gap-1" role="group" aria-label="QRS width">
                  <span className="text-xs font-semibold text-ink-2">QRS</span>
                  {(Object.keys(QRS_WIDTH_LABELS) as QrsWidth[]).map((q) => (
                    <button key={q} onClick={() => setEcg({ qrs: q })} className={ecgChip(ecg.qrs === q)}>
                      {QRS_WIDTH_LABELS[q]}
                    </button>
                  ))}
                </span>
                <span className="flex items-center gap-1" role="group" aria-label="QT interval">
                  <span className="text-xs font-semibold text-ink-2">QT</span>
                  {(Object.keys(QT_INTERVAL_LABELS) as QtInterval[]).map((q) => (
                    <button key={q} onClick={() => setEcg({ qt: q })} className={ecgChip(ecg.qt === q)}>
                      {QT_INTERVAL_LABELS[q]}
                    </button>
                  ))}
                </span>
              </div>
            </div>

          </Fold>

          <Fold group="capno" title="CO₂ waveform" summary={capnoSummary} open={isOpen('capno')} onToggle={toggle}>
            <div>
              <div className="flex flex-wrap gap-1">
                {(Object.keys(CAPNO_SHAPE_LABELS) as CapnoShape[]).map((s) => (
                  <button
                    key={s}
                    onClick={() => setCapnoShape(s)}
                    className={`rounded-ctl px-2 py-1 text-xs font-semibold ${
                      (snapshot.vitals.capnoShape ?? 'normal') === s
                        ? 'bg-vital-etco2/20 text-vital-etco2 ring-1 ring-vital-etco2'
                        : 'bg-panel-2 text-muted hover:bg-panel-3'
                    }`}
                  >
                    {CAPNO_SHAPE_LABELS[s]}
                  </button>
                ))}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1">
                <span className="text-xs font-semibold text-ink-2">Inspired CO₂</span>
                <button
                  className="btn-secondary btn-sm"
                  onClick={() => setFico2(Math.max(0, fico2Target - 1), overSec)}
                  disabled={fico2Target <= 0}
                  aria-label="Lower the inspired CO2 by 1 mmHg"
                >
                  −
                </button>
                <span
                  className={`w-20 text-center font-mono text-sm tabular-nums ${fico2Target > 0 ? 'text-vital-etco2' : 'text-ink'}`}
                  title="Inspired CO₂ — the capnogram's baseline. Above zero is rebreathing: exhausted absorbent or a stuck valve. Changes over the selected ramp."
                >
                  {fico2Target} mmHg
                </span>
                <button
                  className="btn-secondary btn-sm"
                  onClick={() => setFico2(Math.min(FICO2_MAX, fico2Target + 1), overSec)}
                  disabled={fico2Target >= FICO2_MAX}
                  aria-label="Raise the inspired CO2 by 1 mmHg"
                >
                  +
                </button>
                {fico2Target > 0 && (
                  <button className="btn-ghost btn-sm" onClick={() => setFico2(0, overSec)}>
                    zero
                  </button>
                )}
                {(snapshot.vitals.capnoShape ?? 'normal') === 'esophageal' && (
                  <span className="text-xs text-faint">
                    esophageal: the EtCO₂ reading starts under 10 and is gone by the seventh breath, whatever the slider says
                  </span>
                )}
              </div>
            </div>

          </Fold>

          <Fold group="machine" title="Machine and agent" summary={machineSummary} open={isOpen('machine')} onToggle={toggle}>
            <div className="space-y-1.5">
              <div className={TOGGLE_ROW}>
                <span className="min-w-0 flex-1 basis-44 text-xs text-muted">
                  {machineShown ? (
                    <>
                      <span className="font-semibold text-ink-2">Machine readings on the monitor</span> —
                      airway pressure, tidal volume, fresh gas flows and inspired oxygen. They read what
                      you set; inspired oxygen follows the O₂ and air flows.
                    </>
                  ) : (
                    <>
                      <span className="font-semibold text-ink-2">No machine readings</span> — add airway
                      pressure, tidal volume and inspired oxygen tiles to the monitor.
                    </>
                  )}
                </span>
                <button
                  className="btn-secondary btn-sm shrink-0"
                  onClick={() => setVentShown(!machineShown)}
                  title="Show or hide the anesthesia machine tiles on every display"
                >
                  <SwapLabel on={machineShown} onLabel="Hide machine readings" offLabel="Show machine readings" />
                </button>
              </div>
              {machineShown && (
                <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                  {VENT_KEYS.filter((key) => key !== 'fio2' || fio2Held).map((key) => (
                    <NumberStepper
                      key={key}
                      label={VENT_META[key].label}
                      unit={VENT_META[key].unit}
                      min={VENT_META[key].min}
                      max={VENT_META[key].max}
                      step={VENT_META[key].step}
                      value={engine.getVentTarget(key)}
                      onCommit={(value) => setVent({ [key]: value }, overSec)}
                    />
                  ))}
                </div>
              )}
              {machineShown && (
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 text-xs text-muted">
                  <span className="min-w-0 flex-1 basis-44">
                    {fio2Held ? (
                      <>
                        <span className="font-semibold text-ink-2">FiO₂ held</span> — it reads what you set,
                        whatever the flowmeters deliver (a supply fault).
                      </>
                    ) : (
                      <>
                        <span className="font-semibold text-ink-2">
                          FiO₂ {snapshot.vitals.vent?.fio2 ?? Math.round(engine.getVentTarget('fio2'))}%
                        </span>{' '}
                        — heading for {engine.getVentTarget('fio2')}% from the flowmeters; faster at higher
                        flow.
                      </>
                    )}
                  </span>
                  <button
                    className="btn-secondary btn-sm shrink-0"
                    onClick={() => setFio2Held(!fio2Held)}
                    title={
                      fio2Held
                        ? 'Let inspired oxygen follow the O₂ and air flows again'
                        : 'Set inspired oxygen yourself, whatever the flowmeters deliver — for a supply fault'
                    }
                  >
                    {fio2Held ? 'Follow the flowmeters' : 'Hold FiO₂'}
                  </button>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Volatile agent">
                <span className="w-12 text-xs font-semibold text-ink-2">Agent</span>
                {(Object.keys(AGENT_LABELS) as AnestheticAgent[]).map((a) => (
                  <button
                    key={a}
                    onClick={() => setAgent(a)}
                    className={ecgChip(agent === a)}
                    title={AGENT_LABELS[a]}
                  >
                    {AGENT_TAGS[a]}
                  </button>
                ))}
                {snapshot.gas && (
                  <span className="ml-1 text-xs text-faint" title="End-tidal concentration as a multiple of this patient's age-adjusted MAC">
                    MAC {snapshot.gas.mac.toFixed(1)} at Et {snapshot.vitals.agentEt.toFixed(1)}%
                  </span>
                )}
              </div>
            </div>

          </Fold>

          <Fold group="alarms" title="Alarm limits" summary={alarmSummary} open={isOpen('alarms')} onToggle={toggle}>
            <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Alarm limits">
              <span className="w-12 text-xs font-semibold text-ink-2">Alarms</span>
              {(Object.keys(ALARM_PROFILE_LABELS) as AlarmProfile[]).map((p) => (
                <button
                  key={p}
                  onClick={() => setAlarmProfile(p)}
                  className={ecgChip(alarmProfile === p)}
                  title={`Use the ${ALARM_PROFILE_LABELS[p].toLowerCase()} alarm limits on every display`}
                >
                  {ALARM_PROFILE_LABELS[p]}
                </button>
              ))}
              {hrLimits && sbpLimits && (
                <span className="ml-1 text-xs text-faint" title="The warning limits now in force">
                  HR {limitsText(hrLimits)} · SBP {limitsText(sbpLimits)}
                </span>
              )}
              <span className="basis-full text-xs text-faint">
                Select a number on the monitor preview to set its high and low limit or switch its alarm
                off.
              </span>
              {/* Not on a run with rules or a station: a display is not offered the alarm
                  setup there, so there is nothing to switch. */}
              {!takesStation && (
                <label className="flex basis-full cursor-pointer items-center gap-2 text-xs text-ink-2">
                  <input
                    type="checkbox"
                    className="accent-brand"
                    checked={snapshot.learnerAlarmSetup ?? false}
                    onChange={(e) => setLearnerAlarmSetup(e.target.checked)}
                  />
                  Learners can do the same on their display, and press Silence — each is logged as theirs
                </label>
              )}
            </div>

          </Fold>

          <Fold group="twitch" title="Twitch monitor" summary={twitchSummary} open={isOpen('twitch')} onToggle={toggle}>
            <div className="space-y-1.5">
              <div className={TOGGLE_ROW}>
                <span className="min-w-0 flex-1 basis-44 text-xs text-muted">
                  {tof ? (
                    <>
                      <span className="font-semibold text-ink-2">Twitch monitor last read</span>{' '}
                      <span className="font-mono text-ink">
                        {tof.ratio !== null
                          ? `${tof.ratio}%`
                          : tof.ptc !== null
                            ? `count 0, PTC ${tof.ptc}`
                            : `count ${tof.count}`}
                      </span>{' '}
                      ({BLOCK_DEPTH_LABELS[blockDepth(tof)]}) at {Math.floor(tof.atSec / 60)}:
                      {String(tof.atSec % 60).padStart(2, '0')} — you set the block; the monitor shows it
                      when it next stimulates.
                    </>
                  ) : (
                    <>
                      <span className="font-semibold text-ink-2">No twitch monitor</span> — add a
                      train-of-four tile to the monitor.
                    </>
                  )}
                </span>
                {/* Attach / Remove keeps the top; Stimulate now, once there
                    is a monitor to stimulate, goes under it and not beside
                    it, which on a narrow row would squeeze it. */}
                <span className="flex flex-col items-end gap-1.5">
                  <button
                    className="btn-secondary btn-sm"
                    onClick={() => setTofAttached(!tof)}
                    title="Attach or remove the twitch monitor on every display"
                  >
                    <SwapLabel on={!!tof} onLabel="Remove twitch monitor" offLabel="Attach twitch monitor" />
                  </button>
                  {tof && (
                    <button className="btn-secondary btn-sm" onClick={measureTof}>
                      Stimulate now
                    </button>
                  )}
                </span>
              </div>
              {tof && (
                <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                  <NumberStepper
                    label="Count"
                    unit={NMB_META.tofCount.unit}
                    min={NMB_META.tofCount.min}
                    max={NMB_META.tofCount.max}
                    step={NMB_META.tofCount.step}
                    value={tofCountTarget}
                    onCommit={(value) => setNmb({ tofCount: Math.round(value) }, overSec)}
                  />
                  {/* The ratio compares the fourth twitch with the first, and the
                      post-tetanic count is taken when there are none: each control
                      appears only where its reading exists. */}
                  {tofCountTarget === 4 && (
                    <NumberStepper
                      label="Ratio"
                      unit={NMB_META.tofRatio.unit}
                      min={NMB_META.tofRatio.min}
                      max={NMB_META.tofRatio.max}
                      step={NMB_META.tofRatio.step}
                      value={engine.getNmbTarget('tofRatio')}
                      onCommit={(value) => setNmb({ tofRatio: value }, overSec)}
                    />
                  )}
                  {tofCountTarget === 0 && (
                    <NumberStepper
                      label="PTC"
                      unit={NMB_META.ptc.unit}
                      min={NMB_META.ptc.min}
                      max={NMB_META.ptc.max}
                      step={NMB_META.ptc.step}
                      value={engine.getNmbTarget('ptc')}
                      onCommit={(value) => setNmb({ ptc: Math.round(value) }, overSec)}
                    />
                  )}
                </div>
              )}
            </div>

          </Fold>

          <Fold group="leads" title="ECG leads" summary={snapshot.v5Lead ? 'II and V5' : 'II only'} open={isOpen('leads')} onToggle={toggle}>
            <div className={TOGGLE_ROW}>
              <span className="min-w-0 flex-1 basis-44 text-xs text-muted">
                {snapshot.v5Lead ? (
                  <>
                    <span className="font-semibold text-vital-ecg">Leads II and V5</span> — the monitor
                    shows both, each with its own ST level.
                  </>
                ) : (
                  <>
                    <span className="font-semibold text-ink-2">Lead II only</span> — add V5, the lead
                    that shows most intraoperative ischemia.
                  </>
                )}
              </span>
              <button
                className="btn-secondary btn-sm shrink-0"
                onClick={() => setV5Lead(!snapshot.v5Lead)}
                title="Show or hide a V5 ECG trace under lead II on every display"
              >
                <SwapLabel on={!!snapshot.v5Lead} onLabel="Remove V5 lead" offLabel="Add V5 lead" />
              </button>
            </div>
          </Fold>
        </div>
      </div>
    </section>
  );
}
