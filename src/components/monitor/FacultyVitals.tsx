'use client';

import type { ReactNode } from 'react';
import type { Ventilation } from '@/lib/engine/types';
import { AGENT_TAGS, minuteVentilation, RHYTHM_LABELS } from '@/lib/engine/types';
import type { DisplaySnapshot } from '@/lib/sync/displaySnapshot';
import type { BeatClock } from './beatClock';
import { limitsText, NO_READING } from './readouts';
import { TofTile } from './TofTile';
import type { TileHelpers } from './VentView';
import { VitalTile } from './VitalTile';
import { Waveform } from './Waveform';
import { capnoScaleMax } from './waveforms';

/** What the monitor prints, worked out once in `MonitorDisplay` for both of its faces. */
export interface MonitorReadings {
  hr: number;
  st: string;
  stV5: string;
  noPulse: boolean;
  bp: string;
  map: number;
  cuffFailed: boolean;
  /** How long ago the cuff was read, "00:08". */
  cuffAge: string;
  vent: Required<Ventilation> | null;
  agent: keyof typeof AGENT_TAGS;
  mac: number | undefined;
}

/** A trace with its number beside it. */
const ROW = 'grid grid-cols-[minmax(0,1fr)_minmax(7.25rem,27%)] items-center gap-2 border-b border-monitor-grid pb-0.5';

function Trace({ name, note, color, children }: { name: string; note?: ReactNode; color: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className={`flex items-baseline justify-between gap-2 text-[11px] leading-tight ${color}`}>
        <span className="shrink-0 font-bold">{name}</span>
        <span className="min-w-0 truncate opacity-80">{note}</span>
      </div>
      {children}
    </div>
  );
}

/**
 * The vitals as the instructor has them beside the run sheet: the traces and
 * their numbers large and without boxes, everything else in a strip under
 * them. It draws the same signals and the same readings as the learners'
 * monitor, with the same alarms, limits and alarm setup; only the layout is
 * its own. The learners' monitor never has this face.
 */
export function FacultyVitals({
  snapshot,
  clock,
  frozen,
  tiles: { tileAlarm, setupFor, isOff },
  readings: r,
  onCycleCuff,
  footEnd,
}: {
  snapshot: DisplaySnapshot;
  clock: BeatClock;
  frozen: boolean;
  tiles: TileHelpers;
  readings: MonitorReadings;
  onCycleCuff?: () => void;
  /** After Cycle cuff, at the end of the foot. */
  footEnd?: ReactNode;
}) {
  const v = snapshot.vitals;
  const lim = snapshot.alarmLimits;
  const cuff = snapshot.nibp;
  const v5 = snapshot.v5Lead === true;
  const rows = 3 + (cuff ? 0 : 1) + (v5 ? 1 : 0);
  const height = ['h-8 roomy:h-14 desk:roomy:h-16', 'h-7 roomy:h-11', 'h-6 roomy:h-9'][rows - 3];
  const wave = { hr: v.hr, rr: v.rr, spo2: v.spo2, etco2: v.etco2, rhythm: v.rhythm, frozen, heightClass: height, graticule: false };
  const mv = limitsText(lim?.mv, 'mv');

  return (
    <div className="flex flex-col gap-1" data-monitor-face="faculty">
      <div className={ROW}>
        <Trace name="ECG II" note={`${RHYTHM_LABELS[v.rhythm]} · ${r.st}`} color="text-vital-ecg">
          <Waveform kind="ecg" clock={clock} color="#73ef82" pvcFrequency={v.pvcFrequency} ecg={v.ecg} {...wave} />
        </Trace>
        <VitalTile plain="lead" label="HR" value={String(r.hr)} unit="bpm" limits={limitsText(lim?.hr)} alarmsOff={isOff('hr')} onSetup={setupFor('hr')} color="text-vital-ecg" {...tileAlarm('hr', 'rhythm')} trendValue={v.hr} />
      </div>
      {v5 && (
        <div className={ROW}>
          <Trace name="ECG V5" color="text-vital-ecg">
            <Waveform kind="ecg" lead="V5" clock={clock} color="#73ef82" pvcFrequency={v.pvcFrequency} ecg={v.ecg} {...wave} />
          </Trace>
          <VitalTile plain="row" label="ST V5" value={r.stV5} unit="mm" color="text-vital-ecg" />
        </div>
      )}
      {!cuff && (
        <div className={ROW}>
          <Trace name="ART" note="0–170" color="text-vital-nibp">
            <Waveform kind="art" clock={clock} pulseless={r.noPulse} color="#f87171" sbp={v.sbp} dbp={v.dbp} {...wave} />
          </Trace>
          <VitalTile plain="row" label="ART" value={r.bp} unit="mmHg" limits={limitsText(lim?.sbp)} alarmsOff={isOff('sbp')} onSetup={setupFor('sbp')} beside={`(${r.map})`} color="text-vital-nibp" {...tileAlarm('sbp', 'dbp')} trendValue={v.sbp} />
        </div>
      )}
      <div className={ROW}>
        <Trace name="Pleth" color="text-vital-spo2">
          <Waveform kind="pleth" clock={clock} pulseless={r.noPulse} color="#38bdf8" {...wave} />
        </Trace>
        <VitalTile plain="lead" label="SpO₂" value={r.noPulse ? NO_READING : String(Math.round(v.spo2))} unit="%" limits={limitsText(lim?.spo2)} alarmsOff={isOff('spo2')} onSetup={setupFor('spo2')} color="text-vital-spo2" {...tileAlarm('spo2')} trendValue={r.noPulse ? undefined : v.spo2} />
      </div>
      <div className={ROW}>
        <Trace name="CO₂" note={`Fi ${Math.round(v.fico2 ?? 0)} · 0–${capnoScaleMax(v.etco2)}`} color="text-vital-etco2">
          <Waveform kind="capno" color="#facc15" capnoShape={v.capnoShape} fico2={v.fico2} {...wave} />
        </Trace>
        <VitalTile plain="lead" label="EtCO₂" value={String(Math.round(v.etco2))} unit="mmHg" limits={limitsText(lim?.etco2)} alarmsOff={isOff('etco2')} onSetup={setupFor('etco2', 'rr')} color="text-vital-etco2" {...tileAlarm('etco2')} trendValue={v.etco2} />
      </div>

      <div className={`grid gap-0.5 ${cuff ? 'grid-cols-[1.95fr_1.05fr_1.35fr_0.95fr]' : 'grid-cols-3'}`}>
        {cuff && (
          <VitalTile plain="row" label="NIBP" value={r.bp} beside={r.cuffFailed ? undefined : `(${r.map})`} unit="mmHg" limits={limitsText(lim?.sbp)} alarmsOff={isOff('sbp')} onSetup={setupFor('sbp')} sub={r.cuffFailed ? 'no reading' : undefined} color="text-vital-nibp" {...tileAlarm('sbp', 'dbp')} trendValue={r.cuffFailed ? undefined : cuff.sbp} />
        )}
        <VitalTile plain="row" label="RR" value={String(Math.round(v.rr))} unit="/min" limits={limitsText(lim?.rr)} alarmsOff={isOff('rr')} onSetup={setupFor('etco2', 'rr')} color="text-monitor-ink" {...tileAlarm('rr')} trendValue={v.rr} />
        <VitalTile plain="row" label="Temp" value={v.temp.toFixed(1)} unit="°C" limits={limitsText(lim?.temp)} alarmsOff={isOff('temp')} onSetup={setupFor('temp')} color="text-vital-temp" {...tileAlarm('temp')} trendValue={v.temp} />
        <VitalTile plain="row" label={AGENT_TAGS[r.agent]} value={v.agentEt.toFixed(1)} unit="% Et" color="text-vital-agent" trendValue={v.agentEt} />
      </div>
      {(r.vent || snapshot.tof) && (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(4.75rem,1fr))] gap-1 border-t border-monitor-grid pt-1">
          {r.vent && (
            <>
              <VitalTile plain="row" label="Paw" value={String(r.vent.pip)} unit="cmH₂O" limits={limitsText(lim?.paw, 'paw')} alarmsOff={isOff('paw')} onSetup={setupFor('paw')} sub={`Pplat ${r.vent.pplat} · PEEP ${r.vent.peep}`} color="text-monitor-ink" {...tileAlarm('paw')} trendValue={r.vent.pip} />
              <VitalTile plain="row" label="VT" value={String(r.vent.vt)} unit="mL" limits={mv && `MV ${mv}`} alarmsOff={isOff('mv')} onSetup={setupFor('mv')} sub={`MV ${minuteVentilation(r.vent.vt, v.rr).toFixed(1)}`} color="text-monitor-ink" {...tileAlarm('vt')} trendValue={r.vent.vt} />
              <VitalTile plain="row" label="O₂" value={String(r.vent.fio2)} unit="% Fi" limits={limitsText(lim?.fio2, 'fio2')} alarmsOff={isOff('fio2')} onSetup={setupFor('fio2')} color="text-monitor-ink" {...tileAlarm('fio2')} trendValue={r.vent.fio2} />
            </>
          )}
          {snapshot.tof && <TofTile plain reading={snapshot.tof} />}
        </div>
      )}
      <div className="flex min-h-11 items-center gap-1.5 text-[11px] leading-tight text-[#a8b0a2]">
        <div className="min-w-0 flex-1 tabular-nums">
          {(frozen || cuff) && (
            <div>
              {frozen && <span className="font-bold capitalize">{snapshot.status === 'idle' ? 'standby' : snapshot.status}</span>}
              {frozen && cuff && ' · '}
              {cuff && `Cuff ${r.cuffAge} ago`}
            </div>
          )}
          <div>{`Fi ${v.agentFi.toFixed(1)}${r.mac === undefined ? '' : ` · MAC ${r.mac.toFixed(1)}`} · Depth ${Math.round(v.depth)}`}</div>
        </div>
        {cuff && onCycleCuff && (
          <button
            type="button"
            data-cycle-cuff
            onClick={onCycleCuff}
            className="h-11 shrink-0 rounded-md bg-monitor-panel px-2 text-xs font-semibold text-monitor-ink ring-1 ring-inset ring-monitor-grid hover:bg-monitor-grid"
          >
            Cycle cuff
          </button>
        )}
        <div className="flex shrink-0 gap-1.5 text-[#dce3d9]">{footEnd}</div>
      </div>
    </div>
  );
}
