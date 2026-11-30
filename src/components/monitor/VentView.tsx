'use client';

import type { AlarmParam, Ventilation } from '@/lib/engine/types';
import type { DisplaySnapshot } from '@/lib/sync/displaySnapshot';
import { AGENT_TAGS, minuteVentilation } from '@/lib/engine/types';
import { TofTile } from './TofTile';
import { VitalTile } from './VitalTile';
import { Waveform } from './Waveform';
import { limitsText } from './readouts';
import { capnoScaleMax } from './waveforms';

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

/**
 * The ventilator and airway screen: a large capnogram, then every machine
 * reading at a size readable across the room, with the gas analyzer and the
 * twitch monitor. Same numbers, alarms and setup as the vitals view — only
 * the layout differs, so a lab can put it on a screen of its own.
 */
export function VentView({ snapshot, vent, frozen, tiles }: VentViewProps) {
  const v = snapshot.vitals;
  const lim = snapshot.alarmLimits;
  const { tileAlarm, setupFor, isOff } = tiles;
  const agent = snapshot.gas?.agent ?? v.agent ?? 'sevoflurane';
  const mac = snapshot.gas?.mac;
  const mvLimits = limitsText(lim?.mv, 'mv');

  return (
    <div className="relative flex flex-1 flex-col gap-2 rounded-lg bg-monitor-panel/50 p-2 ring-1 ring-monitor-grid">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-lg [background:radial-gradient(ellipse_at_center,transparent_60%,rgba(0,0,0,0.28)_100%)]"
      />
      <div className="grid flex-1 items-stretch gap-2 grid-cols-[1fr_minmax(168px,260px)]">
        <div className="flex min-w-0 flex-col">
          <div className="flex items-baseline justify-between px-1">
            <span className="text-xs font-bold uppercase tracking-wider text-vital-etco2">CO₂</span>
            <span className="text-xs font-mono text-vital-etco2/80">0–{capnoScaleMax(v.etco2)}</span>
          </div>
          <Waveform kind="capno" color="#facc15" hr={v.hr} rr={v.rr} spo2={v.spo2} etco2={v.etco2} rhythm={v.rhythm} capnoShape={v.capnoShape} fico2={v.fico2} frozen={frozen} heightClass="min-h-32 flex-1" />
        </div>
        <VitalTile
          label="EtCO₂"
          value={String(Math.round(v.etco2))}
          unit="mmHg"
          limits={limitsText(lim?.etco2)}
          alarmsOff={isOff('etco2')}
          onSetup={setupFor('etco2')}
          color="text-vital-etco2"
          {...tileAlarm('etco2')}
          trendValue={v.etco2}
          large
        />
      </div>

      {!vent && (
        <p className="px-1 text-sm text-monitor-ink/70">
          No machine readings connected. Airway pressures, volumes and inspired oxygen appear here when
          the monitor shows them.
        </p>
      )}

      <div className="grid gap-2 grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
        {vent && (
          <>
            <VitalTile
              label="Ppeak"
              value={String(vent.pip)}
              unit="cmH₂O"
              limits={limitsText(lim?.paw, 'paw')}
              alarmsOff={isOff('paw')}
              onSetup={setupFor('paw')}
              color="text-monitor-ink"
              {...tileAlarm('paw')}
              trendValue={vent.pip}
              large
            />
            <VitalTile label="Pplat" value={String(vent.pplat)} unit="cmH₂O" color="text-monitor-ink" trendValue={vent.pplat} large />
            <VitalTile label="PEEP" value={String(vent.peep)} unit="cmH₂O" color="text-monitor-ink" trendValue={vent.peep} large />
            <VitalTile
              label="VT"
              value={String(vent.vt)}
              unit="mL"
              limits={mvLimits && `MV ${mvLimits}`}
              alarmsOff={isOff('mv')}
              onSetup={setupFor('mv')}
              color="text-monitor-ink"
              {...tileAlarm('vt')}
              trendValue={vent.vt}
              large
            />
            <VitalTile
              label="MV"
              value={minuteVentilation(vent.vt, v.rr).toFixed(1)}
              unit="L/min"
              color="text-monitor-ink"
              trendValue={minuteVentilation(vent.vt, v.rr)}
              large
            />
          </>
        )}
        <VitalTile
          label="RR"
          value={String(Math.round(v.rr))}
          unit="/min"
          limits={limitsText(lim?.rr)}
          alarmsOff={isOff('rr')}
          onSetup={setupFor('rr')}
          color="text-monitor-ink"
          {...tileAlarm('rr')}
          trendValue={v.rr}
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
        <VitalTile label="FiCO₂" value={String(Math.round(v.fico2 ?? 0))} unit="mmHg" color="text-monitor-ink" trendValue={v.fico2 ?? 0} large />
        <VitalTile
          label={AGENT_TAGS[agent]}
          value={v.agentEt.toFixed(1)}
          unit="% Et"
          sub={`Fi ${v.agentFi.toFixed(1)}${mac === undefined ? '' : ` · MAC ${mac.toFixed(1)}`} · Depth ${Math.round(v.depth)}`}
          color="text-vital-agent"
          trendValue={v.agentEt}
          large
        />
        {snapshot.tof && <TofTile reading={snapshot.tof} />}
      </div>
    </div>
  );
}
