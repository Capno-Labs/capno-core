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
 * The last thing the learners did, over the pad: what a station sent is
 * seen without leaving the tray. When and from whom on one line, what on
 * the next, both there from the start, so the tray stays in reach and an
 * entry that arrives does not move what is about to be pressed.
 *
 * What was given is never cut short, for the reason a station's own strip
 * does not cut it: a name can end in its strength, which would then be read
 * as the amount given. Too long for the line, it goes on to another.
 *
 * Read out as it changes, whole. Nothing else says an entry was made: the
 * pad's strip is not read out.
 */
export function LearnersLast() {
  const [last] = useFeed(1);
  return (
    <div className="px-1" aria-live="polite" aria-atomic="true" data-feed-last>
      <p className="flex items-baseline gap-2 text-xs text-muted">
        <span className="font-bold uppercase tracking-wider">Last entry</span>
        {last && (
          <>
            <span className="font-mono tabular-nums">{formatClock(last.atSec)}</span>
            <span className="ml-auto">{last.from}</span>
          </>
        )}
      </p>
      {/* Keyed by the entry: the same thing given again in the same second
          is a new line to read out too. */}
      <p key={last?.n} className={`text-sm leading-5 [overflow-wrap:anywhere] ${last ? 'font-medium text-ink' : 'text-faint'}`} data-feed-last-text>
        {last ? last.text : 'None yet'}
      </p>
    </div>
  );
}

/**
 * What the learners did, under the pad in the Learners tab: each entry
 * once, newest first, with its time and whether a station sent it or the
 * instructor entered it.
 */
export function LearnersFeed() {
  const tryRun = useControllerStore((s) => s.tryRun);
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
      {found.length > FEED_LINES && (
        <p className="text-xs text-faint">{tryRun ? 'Only the latest entries are listed.' : 'Earlier entries are in the debrief.'}</p>
      )}
    </section>
  );
}
