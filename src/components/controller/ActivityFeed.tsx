'use client';

import { recentActivity, type ActivityLine } from '@/components/controller/activity';
import { Icon } from '@/components/ui/Icon';
import { formatClock } from '@/lib/format';
import { useControllerStore } from '@/lib/store/controllerStore';

const COLOR: Partial<Record<ActivityLine['kind'], string>> = {
  alarm: 'text-red',
  action: 'text-green',
  event: 'text-ink',
  learner: 'text-brand-strong',
};

/**
 * What has just happened, under the monitor beside the run sheet: the last
 * few entries of the log without its routine cuff readings
 * (`recentActivity`), and the way to the log in the Record tab. One entry where the window
 * is short, up to four where there is room.
 */
export function ActivityFeed({ onAll }: { onAll: () => void }) {
  const snapshot = useControllerStore((s) => s.snapshot);
  const sessionLog = useControllerStore((s) => s.sessionLog);
  if (!snapshot) return null;
  const lines = recentActivity(sessionLog(), 4);

  return (
    <section
      aria-label="Activity"
      className="relative flex flex-wrap items-center gap-x-2 rounded-xl bg-panel px-2.5 ring-1 ring-line roomy:px-3 roomy:pb-2 roomy:pt-1"
      data-run-activity
    >
      <h2 className="sr-only text-sm font-bold text-ink roomy:not-sr-only roomy:flex-1">Activity</h2>
      <ul className="min-w-0 flex-1 text-[13px] leading-5 roomy:order-last roomy:flex-none roomy:basis-full">
        {lines.map((line, i) => (
          <li key={line.n} className={`gap-2 ${i === 0 ? 'flex' : 'hidden roomy:flex'}`} title={line.text}>
            <span className="w-9 shrink-0 text-right tabular-nums text-muted">{formatClock(line.atSec)}</span>
            <span className={`min-w-0 truncate ${COLOR[line.kind] ?? 'text-ink-2'}`}>{line.text}</span>
          </li>
        ))}
        {lines.length === 0 && <li className="text-muted">Nothing yet.</li>}
      </ul>
      <button
        type="button"
        data-run-history
        title="The recent log, in Record"
        onClick={onAll}
        className="flex min-h-9 shrink-0 items-center gap-0.5 rounded-ctl px-1.5 text-xs font-bold text-brand-strong hover:bg-panel-2"
      >
        Timeline
        <Icon name="chevron-down" size={13} className="-rotate-90" />
      </button>
    </section>
  );
}
