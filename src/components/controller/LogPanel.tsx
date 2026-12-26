'use client';

import type { LogEntry } from '@/lib/engine/types';
import { formatClock } from '@/lib/format';
import { sourceNames } from '@/lib/station/feed';
import { useControllerStore } from '@/lib/store/controllerStore';

const KIND_COLORS: Record<LogEntry['kind'], string> = {
  session: 'text-muted',
  phase: 'text-warn-strong',
  event: 'text-red',
  vital_change: 'text-warn-strong',
  action: 'text-green',
  note: 'text-violet',
  alarm: 'text-red',
  result: 'text-cyan',
  learner: 'text-brand-strong',
};

/** An entry shown only where there is room for more than one under the monitor. */
const ROOMY = 'hidden [@media(min-width:1440px)_and_(min-height:800px)]:flex';

/**
 * Live chronological event log (newest first), in the run screen's Record
 * tab. The tab gives it its height and its scroll. With `latest`, only the
 * last few entries, for under the monitor (one in a window with little
 * height or width).
 */
export function LogList({ latest }: { latest?: number }) {
  const snapshot = useControllerStore((s) => s.snapshot);
  const sessionLog = useControllerStore((s) => s.sessionLog);
  if (!snapshot) return null;
  // As much of the log's end as the snapshot carries, named from the whole of it.
  const log = sessionLog();
  const nameOf = sourceNames(log);
  const shown = log.slice(Math.max(log.length - snapshot.log.length, latest === undefined ? 0 : log.length - latest));

  return (
    <ul className="space-y-0.5 font-mono text-xs" aria-label={latest === undefined ? 'Log' : 'Latest activity'}>
      {shown.reverse().map((entry, i) => {
        // What the learners did reads as theirs, whatever answered it.
        const from = nameOf(entry);
        const note = entry.detail ?? from;
        return (
          <li
            key={`${entry.t}-${i}`}
            className={latest === undefined ? 'flex gap-2' : `gap-2 whitespace-nowrap ${i === 0 ? 'flex' : ROOMY}`}
          >
            <span className="shrink-0 tabular-nums text-faint">{formatClock(entry.t)}</span>
            <span className={`min-w-0 ${latest === undefined ? '' : 'truncate'} ${from ? KIND_COLORS.learner : KIND_COLORS[entry.kind]}`}>
              {entry.label}
              {note && <span className="text-faint"> — {note}</span>}
            </span>
          </li>
        );
      })}
      {snapshot.log.length === 0 && <li className="text-faint">No entries yet.</li>}
    </ul>
  );
}
