'use client';

import { useRef } from 'react';
import type { AlarmParam, Ventilation } from '@/lib/engine/types';
import type { DisplaySnapshot } from '@/lib/sync/displaySnapshot';
import { AGENT_TAGS, minuteVentilation } from '@/lib/engine/types';
import { TofTile } from './TofTile';
import { VitalTile } from './VitalTile';
import { Waveform } from './Waveform';
import { limitsText } from './readouts';
import { BeatClock } from './beatClock';
import { capnoScaleMax, flowScaleMax, meanAirwayPressure, pawScaleMax, staticCompliance } from './waveforms';

/** A trace beside its numbers; the number column is wide enough for the
 *  readings stacked beside the main one. */
const ROW = 'grid min-h-0 flex-1 items-stretch gap-2 grid-cols-[1fr_minmax(180px,280px)]';
const TRACE_H = 'min-h-20 flex-1';

/** How a tile gets its alarm state and setup, shared with the vitals view. */
export interface TileHelpers {
  tileAlarm: (...vitals: string[]) => { alarm?: 'warning' | 'critical'; alarmAcknowledged?: boolean };
  setupFor: (...vitals: AlarmParam[]) => (() => void) | undefined;
  isOff: (vital: AlarmParam) => boolean;
}

interface VentViewProps {
  snapshot: DisplaySnapshot;
  /** The machine readings, complete, or null when the monitor shows none. */
  vent: Ventilation | null;
  frozen: boolean;
  tiles: TileHelpers;
}

/** A trace's name and scale, printed above it. */
function TraceLabel({ name, scale, color }: { name: string; scale: string; color: string }) {
  return (
    <div className="flex items-baseline justify-between px-1">
      <span className={`text-xs font-bold uppercase tracking-wider ${color}`}>{name}</span>
      <span className={`text-xs font-mono ${color} opacity-80`}>{scale}</span>
    </div>
  );
}

/**
 * The ventilator and airway screen, laid out as an anesthesia machine's
 * display is: airway pressure, flow and CO₂ traces stacked on one time
 * axis, each with its numbers beside it (Ppeak with Pmean, Pplat and PEEP;
 * tidal volume with minute ventilation; end-tidal with inspired CO₂), then
 * a strip for respiration, the agent and oxygen, and the twitch monitor.
 * Same numbers, alarms and setup as the vitals view — only the layout
 * differs, so a lab can put it on a screen of its own.
 */
export function VentView({ snapshot, vent, frozen, tiles }: VentViewProps) {
  const v = snapshot.vitals;
  const lim = snapshot.alarmLimits;
  const { tileAlarm, setupFor, isOff } = tiles;
  const agent = snapshot.gas?.agent ?? v.agent ?? 'sevoflurane';
  const mac = snapshot.gas?.mac;
  const mvLimits = limitsText(lim?.mv, 'mv');
  const compliance = vent && staticCompliance(vent);

  // One breath clock for the three traces, so a breath lines up down the screen.
  const clockRef = useRef<BeatClock | null>(null);
  clockRef.current ??= new BeatClock(Date.now());
  const clock = clockRef.current;
  clock.setInput({ hr: v.hr, rr: v.rr, rhythm: v.rhythm, pvcEveryN: 4, frozen });
  const trace = { clock, hr: v.hr, rr: v.rr, spo2: v.spo2, etco2: v.etco2, rhythm: v.rhythm, frozen, heightClass: TRACE_H };

  return (
    <div className="relative flex flex-1 flex-col gap-2 rounded-lg bg-monitor-panel/50 p-2 ring-1 ring-monitor-grid">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-lg [background:radial-gradient(ellipse_at_center,transparent_60%,rgba(0,0,0,0.28)_100%)]"
      />
      {vent && (
        <>
          <div className={ROW}>
            <div className="flex min-w-0 flex-col">
              <TraceLabel name="Paw" scale={`0–${pawScaleMax(vent.pip)}`} color="text-monitor-ink" />
              <Waveform kind="paw" color="#dce3d9" vent={vent} {...trace} />
            </div>
            <VitalTile
              label="Ppeak"
              value={String(vent.pip)}
              unit="cmH₂O"
              limits={limitsText(lim?.paw, 'paw')}
              alarmsOff={isOff('paw')}
              onSetup={setupFor('paw')}
              side={[
                { label: 'Pmean', value: String(Math.round(meanAirwayPressure(vent, v.rr))) },
                { label: 'Pplat', value: String(vent.pplat) },
                { label: 'PEEP', value: String(vent.peep) },
              ]}
              color="text-monitor-ink"
              {...tileAlarm('paw')}
              trendValue={vent.pip}
              large
            />
          </div>
          <div className={ROW}>
            <div className="flex min-w-0 flex-col">
              <TraceLabel name="Flow" scale={`±${flowScaleMax(vent, v.rr)} L/min`} color="text-vital-ecg" />
              <Waveform kind="flow" color="#73ef82" vent={vent} {...trace} />
            </div>
            <VitalTile
              label="TVexp"
              value={String(vent.vt)}
              unit="mL"
              limits={mvLimits && `MV ${mvLimits}`}
              alarmsOff={isOff('mv')}
              onSetup={setupFor('mv')}
              side={[{ label: 'MV', value: minuteVentilation(vent.vt, v.rr).toFixed(1) }]}
              color="text-vital-ecg"
              {...tileAlarm('vt')}
              trendValue={vent.vt}
              large
            />
          </div>
        </>
      )}
      <div className={ROW}>
        <div className="flex min-w-0 flex-col">
          <TraceLabel name="CO₂" scale={`0–${capnoScaleMax(v.etco2)}`} color="text-vital-etco2" />
          <Waveform kind="capno" color="#facc15" capnoShape={v.capnoShape} fico2={v.fico2} {...trace} />
        </div>
        <VitalTile
          label="EtCO₂"
          value={String(Math.round(v.etco2))}
          unit="mmHg"
          limits={limitsText(lim?.etco2)}
          alarmsOff={isOff('etco2')}
          onSetup={setupFor('etco2')}
          side={[{ label: 'Fi', value: String(Math.round(v.fico2 ?? 0)) }]}
          color="text-vital-etco2"
          {...tileAlarm('etco2')}
          trendValue={v.etco2}
          large
        />
      </div>

      {!vent && (
        <p className="px-1 text-sm text-monitor-ink/70">
          No machine readings connected. Airway pressure, flow, volumes and inspired oxygen appear here
          when the monitor shows them.
        </p>
      )}

      <div className="grid gap-2 grid-cols-[repeat(auto-fit,minmax(13rem,1fr))]">
        <VitalTile
          label="Resp"
          value={String(Math.round(v.rr))}
          unit="/min"
          limits={limitsText(lim?.rr)}
          alarmsOff={isOff('rr')}
          onSetup={setupFor('rr')}
          side={vent ? [{ label: 'Compl', value: compliance ? String(Math.round(compliance)) : '--' }] : undefined}
          color="text-monitor-ink"
          {...tileAlarm('rr')}
          trendValue={v.rr}
          large
        />
        <VitalTile
          label={`Agent · ${AGENT_TAGS[agent]}`}
          value={v.agentEt.toFixed(1)}
          unit="% Et"
          side={[
            { label: 'Fi', value: v.agentFi.toFixed(1) },
            ...(mac === undefined ? [] : [{ label: 'MAC', value: mac.toFixed(1) }]),
          ]}
          sub={`Depth ${Math.round(v.depth)}`}
          color="text-vital-agent"
          trendValue={v.agentEt}
          large
        />
        {vent && (
          <VitalTile
            label="O₂"
            value={String(vent.fio2)}
            unit="% Fi"
            limits={limitsText(lim?.fio2, 'fio2')}
            alarmsOff={isOff('fio2')}
            onSetup={setupFor('fio2')}
            color="text-monitor-ink"
            {...tileAlarm('fio2')}
            trendValue={vent.fio2}
            large
          />
        )}
        {snapshot.tof && <TofTile reading={snapshot.tof} />}
      </div>
    </div>
  );
}
