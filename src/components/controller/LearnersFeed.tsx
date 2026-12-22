'use client';

import { formatClock } from '@/lib/format';
import { FEED_LINES, learnersFeed } from '@/lib/station/feed';
import { useControllerStore } from '@/lib/store/controllerStore';

/** The newest of what the learners did, read from the session's log as it
 *  is drawn, so it says what the record says (`src/lib/station/feed.ts`). */
function useFeed(most: number) {
  // Drawn again each time the run is told to the screen.
  const snapshot = useControllerStore((s) => s.snapshot);
  const sessionLog = useControllerStore((s) => s.sessionLog);
  return snapshot ? learnersFeed(sessionLog(), most) : [];
}

/**
 * The last thing the learners did, in one line over the pad: what a station
 * sent is seen without leaving the tray. One line and no more, there from
 * the start, so the tray stays in reach and an entry that arrives does not
 * move what is about to be pressed.
 */
export function LearnersLast() {
  const [last] = useFeed(1);
  return (
    <p className="flex items-baseline gap-2 px-1 text-sm" data-feed-last>
      <span className="shrink-0 text-xs font-bold uppercase tracking-wider text-muted">Last entry</span>
      {last ? (
        <>
          <span className="shrink-0 font-mono text-xs tabular-nums text-muted">{formatClock(last.atSec)}</span>
          <span className="min-w-0 flex-1 truncate font-medium text-ink">{last.text}</span>
          <span className="shrink-0 text-xs text-muted">{last.from}</span>
        </>
      ) : (
        <span className="text-faint">None yet</span>
      )}
    </p>
  );
}

/**
 * What the learners did, under the pad in the Learners tab: each entry
 * once, newest first, with its time and whether a station sent it or the
 * instructor entered it.
 */
export function LearnersFeed() {
  // One more than is shown, to know whether there are earlier ones.
  const found = useFeed(FEED_LINES + 1);
  const lines = found.slice(0, FEED_LINES);

  return (
    <section className="card space-y-1.5 !p-3" aria-label="What the learners did" data-run-feed>
      <h2 className="text-sm font-bold uppercase tracking-wider text-muted">What the learners did</h2>
      {lines.length === 0 ? (
        <p className="text-sm text-faint">Nothing entered yet.</p>
      ) : (
        <ol className="space-y-1 text-sm">
          {lines.map((line) => (
            <li key={line.n} className="flex items-baseline gap-2" data-feed-line>
              <span className="shrink-0 font-mono text-xs tabular-nums text-muted">{formatClock(line.atSec)}</span>
              <span className="min-w-0 flex-1 font-medium text-ink [overflow-wrap:anywhere]">{line.text}</span>
              <span className="shrink-0 text-xs text-muted">{line.from}</span>
            </li>
          ))}
        </ol>
      )}
      {found.length > FEED_LINES && <p className="text-xs text-faint">Earlier entries are in the debrief.</p>}
    </section>
  );
}
