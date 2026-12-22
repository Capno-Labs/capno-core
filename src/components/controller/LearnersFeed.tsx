'use client';

import { formatClock } from '@/lib/format';
import { FEED_LINES, learnersFeed } from '@/lib/station/feed';
import { useControllerStore } from '@/lib/store/controllerStore';

/**
 * What the learners did, over the pad in the Learners tab: each entry once,
 * newest first, with its time and whether a station sent it or the
 * instructor entered it. It is read from the session's log as it is drawn,
 * so it says what the record says (`src/lib/station/feed.ts`).
 *
 * It is the same height from the start: the pad stands under it, and an
 * entry that arrives must not move what the instructor is about to press.
 */
export function LearnersFeed() {
  // Drawn again each time the run is told to the screen.
  const snapshot = useControllerStore((s) => s.snapshot);
  const sessionLog = useControllerStore((s) => s.sessionLog);
  if (!snapshot) return null;
  // One more than is shown, to know whether there are earlier ones.
  const found = learnersFeed(sessionLog(), FEED_LINES + 1);
  const lines = found.slice(0, FEED_LINES);

  return (
    <section className="card space-y-1.5 !p-3" aria-label="What the learners did" data-run-feed>
      <h2 className="text-sm font-bold uppercase tracking-wider text-muted">What the learners did</h2>
      {/* A keyboard scrolls only what it can focus. */}
      <div className="h-28 overflow-y-auto overscroll-contain" tabIndex={0} role="group" aria-label="Entries, newest first">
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
        {found.length > FEED_LINES && <p className="pt-1 text-xs text-faint">Earlier entries are in the debrief.</p>}
      </div>
    </section>
  );
}
