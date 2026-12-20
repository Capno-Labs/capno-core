'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { formatClock } from '@/lib/format';
import type { Notice } from '@/lib/station/tablet';

/** A press that came to nothing and a prompt are lines of the conversation
 *  like any other, and each keeps the colour that tells it from what was
 *  said in the room. */
const LOOK: Record<Notice['kind'], string> = {
  told: '',
  refused: 'rounded-ctl bg-red-soft px-2 py-0.5 ring-1 ring-red',
  cue: 'rounded-ctl bg-warn-soft px-2 py-0.5 ring-1 ring-warn',
};

/** How near its end the list counts as standing at it: a zoomed screen
 *  loses a pixel or two to rounding. */
const AT_END_PX = 4;

/**
 * The conversation at a learner station: everything it was told, in the
 * order it was said, oldest first, each line with its time. A second
 * answer does not replace the first, and nothing leaves the list while
 * the case runs, so a learner can read back what the surgeon said five
 * minutes ago.
 *
 * The list scrolls by itself. While it stands at its end, a line that
 * arrives moves it there, so the newest line is the one in view, and it
 * is drawn larger than the ones before it. A learner who has scrolled
 * back to read is left where they are: a button says a line has come and
 * takes them to it.
 *
 * The region that reads the lines out (`role="log"`) is on the page from
 * the start, empty and out of sight, because a region that arrives with
 * its first line already in it may not be read out. Nothing is drawn
 * until something has been said.
 */
export function Conversation({ notices }: { notices: readonly Notice[] }) {
  const log = useRef<HTMLDivElement>(null);
  // Where the list stood when it last moved: a line that arrives does not move it.
  const atEnd = useRef(true);
  const [missed, setMissed] = useState(false);
  const newest = notices[notices.length - 1];
  const empty = notices.length === 0;

  const toEnd = useCallback(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
    atEnd.current = true;
    setMissed(false);
  }, []);

  // By the newest line and not the count: a list that is full lets its
  // oldest line go as each new one arrives, and is as long as it was.
  useEffect(() => {
    if (!newest || atEnd.current) toEnd();
    else setMissed(true);
  }, [newest, toEnd]);

  const onScroll = () => {
    const el = log.current;
    if (!el) return;
    atEnd.current = el.scrollTop + el.clientHeight >= el.scrollHeight - AT_END_PX;
    if (atEnd.current) setMissed(false);
  };

  return (
    <div className={empty ? 'sr-only' : 'relative mx-3 mb-2 shrink-0'}>
      <div
        ref={log}
        className={empty ? undefined : 'max-h-40 overflow-y-auto rounded-ctl bg-panel px-3 py-2 ring-1 ring-line'}
        role="log"
        aria-label="What you were told"
        tabIndex={empty ? undefined : 0}
        onScroll={onScroll}
      >
        {!empty && (
          <ol className="space-y-1" data-testid="station-said">
            {notices.map((one, i) => (
              <li
                key={i}
                className={`flex items-baseline gap-3 ${one === newest ? 'text-base font-medium text-ink' : 'text-sm text-ink-2'} ${LOOK[one.kind]}`}
                data-kind={one.kind}
              >
                <span className="font-mono text-xs text-muted">{formatClock(one.atSec)}</span>
                <span className="select-text">{one.text}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
      {missed && !empty && (
        <button type="button" className="btn-secondary absolute bottom-2 right-3 min-h-11 px-4 shadow-pop" data-testid="station-said-newest" onClick={toEnd}>
          New line below
        </button>
      )}
    </div>
  );
}
