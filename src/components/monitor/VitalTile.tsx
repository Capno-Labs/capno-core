'use client';

import { useEffect, useRef, useState } from 'react';

interface VitalTileProps {
  label: string;
  value: string;
  unit?: string;
  /** The alarm limits for this number, printed small beside the unit. */
  limits?: string;
  /** This number's limit alarms are switched off: an alarms-off mark takes
   *  the place of the limits, as on a real monitor. */
  alarmsOff?: boolean;
  /** Selecting the number opens its alarm setup. Absent = not operable. */
  onSetup?: () => void;
  sub?: string;
  /** Related readings stacked beside the main number, as an anesthesia
   *  machine groups them (Pmean and PEEP beside Ppeak). */
  side?: readonly { label: string; value: string }[];
  color: string; // tailwind text color class
  alarm?: 'warning' | 'critical';
  /** The alarm has been silenced: keep its colour, stop the flashing. */
  alarmAcknowledged?: boolean;
  /** Numeric value for trend arrow computation (optional). */
  trendValue?: number;
  large?: boolean;
  /** Without its box, for the instructor's face of the monitor: `lead` is a
   *  number beside its trace, `row` one of the strip under them. */
  plain?: 'lead' | 'row';
  /** Small, right after the number (a mean pressure). Drawn on a plain one only. */
  beside?: string;
}

/**
 * A numeric tile on the monitor. Shows a trend arrow (▲/▼) when the value has
 * moved meaningfully over the last ~15 seconds, and flashes on critical alarm.
 */
export function VitalTile({
  label,
  value,
  unit,
  limits,
  alarmsOff = false,
  onSetup,
  sub,
  side,
  color,
  alarm,
  alarmAcknowledged = false,
  trendValue,
  large = false,
  plain,
  beside,
}: VitalTileProps) {
  const [trend, setTrend] = useState<'up' | 'down' | null>(null);
  const history = useRef<{ t: number; v: number }[]>([]);

  useEffect(() => {
    if (trendValue === undefined || Number.isNaN(trendValue)) {
      // No reading (lost signal): drop the arrow and start afresh when one returns.
      history.current = [];
      setTrend(null);
      return;
    }
    const now = Date.now();
    history.current.push({ t: now, v: trendValue });
    history.current = history.current.filter((h) => now - h.t <= 15000);
    const oldest = history.current[0];
    if (oldest) {
      const delta = trendValue - oldest.v;
      const threshold = Math.max(2, Math.abs(oldest.v) * 0.04);
      setTrend(delta > threshold ? 'up' : delta < -threshold ? 'down' : null);
    }
  }, [trendValue]);

  const alarmClass =
    alarm === 'critical'
      ? `${alarmAcknowledged ? '' : 'animate-alarm-flash'} ring-2 ring-red-500`
      : alarm === 'warning'
        ? 'ring-2 ring-yellow-400/70'
        : 'ring-1 ring-monitor-grid';

  const operable = onSetup
    ? {
        role: 'button',
        tabIndex: 0,
        'aria-label': `${label} alarm setup`,
        onClick: onSetup,
        onKeyDown: (e: React.KeyboardEvent) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSetup();
          }
        },
      }
    : {};

  if (plain) {
    const lead = plain === 'lead';
    // On the strip the unit goes where there is room for it.
    const unitAbove = lead || beside !== undefined || !(limits || alarmsOff);
    return (
      <div
        className={`min-w-0 rounded-md ${lead ? 'px-1 text-right' : 'px-0.5'} ${alarm ? alarmClass : ''} ${
          onSetup ? 'cursor-pointer hover:bg-monitor-panel focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70' : ''
        }`}
        {...operable}
      >
        <div className={`flex flex-wrap items-baseline gap-x-1 whitespace-nowrap text-[10px] leading-tight text-[#a8b0a2] ${lead ? 'justify-end' : ''}`}>
          <span className={`text-[11px] font-bold ${color}`}>{label}</span>
          {unitAbove && unit && <span>{unit}</span>}
          {alarmsOff ? (
            <span title="Alarms off for this measurement" aria-label="Alarms off">
              🔕
            </span>
          ) : (
            limits && (
              <span className="tabular-nums" data-tile-limits title={`Alarm limits ${limits}`}>
                {limits}
              </span>
            )
          )}
        </div>
        <div className={`flex items-baseline gap-1 whitespace-nowrap ${lead ? 'justify-end' : ''}`}>
          {trend && (
            // Off the numbers' line, so that one that comes makes the row no taller.
            <span className={`self-center leading-none ${color} ${lead ? 'text-sm' : 'order-last text-[10px]'}`} title={trend === 'up' ? 'rising' : 'falling'}>
              {trend === 'up' ? '▲' : '▼'}
            </span>
          )}
          <span
            className={`font-bold leading-none tracking-tight tabular-nums ${color} ${lead ? 'text-[34px] roomy:text-5xl' : 'text-[20px] roomy:text-[26px]'}`}
            data-tile-value
          >
            {value}
          </span>
          {beside && <span className={`text-[11px] tabular-nums ${color}`}>{beside}</span>}
          {!unitAbove && unit && <span className="text-[10px] text-[#a8b0a2]">{unit}</span>}
        </div>
        {sub && (
          <div className="text-[10px] leading-tight tabular-nums text-[#a8b0a2]">
            {sub}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className={`flex flex-col rounded-lg bg-monitor-panel px-3 py-2 ${alarmClass} ${
        onSetup ? 'cursor-pointer hover:bg-monitor-panel/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70' : ''
      }`}
      {...operable}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className={`text-[11px] font-semibold uppercase tracking-wider ${color} opacity-80`}>
          {label}
        </span>
        <span className="flex items-baseline gap-1.5 whitespace-nowrap text-[10px] text-[#8d9688]">
          {alarmsOff ? (
            <span title="Alarms off for this measurement" aria-label="Alarms off">
              🔕
            </span>
          ) : (
            limits && (
              <span className="font-mono" title="Alarm limits">
                {limits}
              </span>
            )
          )}
          {unit && <span>{unit}</span>}
        </span>
      </div>
      {/* Takes the spare height, so a tile stretched beside a trace keeps
          its numbers in the middle rather than under the label. */}
      <div className="flex flex-1 items-center justify-between gap-3">
        <div className="flex items-baseline gap-1">
          <span
            className={`font-mono font-bold leading-none ${color} ${
              large ? 'text-5xl md:text-6xl' : 'text-3xl md:text-4xl'
            }`}
            // The reading itself, for the browser tests to find.
            data-tile-value
          >
            {value}
          </span>
          {trend && (
            <span className={`${color} text-lg`} title={trend === 'up' ? 'rising' : 'falling'}>
              {trend === 'up' ? '▲' : '▼'}
            </span>
          )}
        </div>
        {side && side.length > 0 && (
          <dl className="grid grid-cols-[auto_auto] items-baseline gap-x-2 text-right font-mono">
            {side.map((s) => (
              <div key={s.label} className="contents">
                <dt className="text-[11px] uppercase tracking-wider text-[#8d9688]">{s.label}</dt>
                <dd className={`font-bold leading-tight ${color} ${large ? 'text-xl md:text-2xl' : 'text-base'}`}>
                  {s.value}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      {sub && <div className="mt-0.5 text-xs font-mono text-[#a8b0a2]">{sub}</div>}
    </div>
  );
}
