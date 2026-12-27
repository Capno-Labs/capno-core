import type { ActionStatus, LogEntry } from '@/lib/engine/types';

/** What an entry's own detail reads as, for a mark. */
const MARK: Partial<Record<string, string>> = {
  done: 'Observed',
  delayed: 'Delayed',
  incorrect: 'Incorrect',
  missed: 'Missed',
} satisfies Partial<Record<ActionStatus, string>>;

export interface ActivityLine {
  /** Its place in the log: what tells two that read alike apart. */
  n: number;
  atSec: number;
  kind: LogEntry['kind'];
  text: string;
}

/** A cuff reading that was taken as usual. One that found no pulse is not. */
const routine = (entry: LogEntry) => entry.kind === 'vital_change' && entry.detail === 'cuff cycle';

const words = ({ kind, label, detail }: LogEntry): string => {
  if (kind === 'event') return `${label} · fired`;
  if (kind === 'action' && detail !== undefined) return `${label} · ${MARK[detail] ?? detail}`;
  if (kind === 'note') return `Note · ${label}`;
  return detail === undefined ? label : `${label} · ${detail}`;
};

/**
 * The last few things that happened, newest first, for under the monitor:
 * the session's log less its routine cuff readings, which come every few
 * minutes and would push out everything else. Nothing is taken from the log
 * itself. Alarms are not left out.
 */
export function recentActivity(log: readonly LogEntry[], most: number): ActivityLine[] {
  const lines: ActivityLine[] = [];
  for (let n = log.length - 1; n >= 0 && lines.length < most; n--) {
    if (!routine(log[n])) lines.push({ n, atSec: log[n].t, kind: log[n].kind, text: words(log[n]) });
  }
  return lines;
}
