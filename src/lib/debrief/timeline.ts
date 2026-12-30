import { isManualEntry } from '../engine/engine';
import type { LogEntry } from '../engine/types';
import { sourceNames } from '../station/feed';

/** Past this many lines the timeline leaves out changes to the vitals. */
const ALL_LINES_BELOW = 80;

export interface TimelineRow {
  entry: LogEntry;
  /** Who it came from, for what the learners did. */
  from?: string;
}

/**
 * The written record's timeline: the session's log, less the changes to
 * the vitals when it is long. A number that the instructor took over from
 * the case, or gave back, stays. What the learners did always stays, whatever
 * answered it, with who it came from.
 */
export function timeline(log: readonly LogEntry[]): TimelineRow[] {
  const nameOf = sourceNames(log);
  return log
    .filter((entry) => entry.from || entry.kind !== 'vital_change' || log.length < ALL_LINES_BELOW || isManualEntry(entry))
    .map((entry) => {
      const from = nameOf(entry);
      return { entry, ...(from === undefined ? {} : { from }) };
    });
}
