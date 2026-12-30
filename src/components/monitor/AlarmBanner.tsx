'use client';

import type { AlarmState } from '@/lib/engine/types';

interface AlarmBannerProps {
  alarms: AlarmState[];
  silenced: boolean;
  /** Two lines in a narrow column, each message whole. The height is the same
   *  with no alarm, so that one that comes moves nothing under it. */
  twoLines?: boolean;
}

export function AlarmBanner({ alarms, silenced, twoLines = false }: AlarmBannerProps) {
  if (alarms.length === 0) {
    return (
      <div className={`flex items-center rounded-md bg-monitor-panel text-xs ${twoLines ? 'h-10 min-w-0 flex-1 px-2' : 'h-9 px-3'} font-mono text-[#8d9688] ring-1 ring-monitor-grid`}>
        No active alarms
      </div>
    );
  }

  const critical = alarms.filter((a) => a.level === 'critical');
  const shown = critical.length > 0 ? critical : alarms;
  const isCritical = critical.length > 0;
  // Flash only for an alarm nobody has silenced: acknowledging switches the
  // alarm lamps off, and the message stays with a tick beside it.
  const flashing = !silenced && shown.some((a) => !a.acknowledged);

  return (
    <div
      role="alert"
      className={`flex items-center rounded-md ${
        twoLines
          ? 'h-10 min-w-0 flex-1 flex-wrap gap-x-3 overflow-y-auto px-2 text-xs leading-4 [align-content:safe_center]'
          : 'h-9 gap-4 overflow-x-auto px-3 text-sm'
      } font-mono font-bold uppercase tracking-wide ${
        isCritical
          ? `bg-red-950 text-red-300 ring-2 ring-red-500 ${flashing ? 'animate-alarm-flash' : ''}`
          : 'bg-yellow-950 text-yellow-300 ring-2 ring-yellow-500/70'
      }`}
    >
      {silenced && <span className="text-xs normal-case opacity-70">⏸ alarms paused</span>}
      {shown.map((a, i) => (
        <span
          key={`${a.vital}-${i}`}
          className={`${twoLines ? '' : 'whitespace-nowrap'} ${a.acknowledged ? 'opacity-70' : ''}`}
          title={a.acknowledged ? 'Silenced — still out of range' : undefined}
        >
          {a.acknowledged && <span aria-label="Silenced">✓ </span>}
          {a.message}
        </span>
      ))}
    </div>
  );
}
