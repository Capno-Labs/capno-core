'use client';

import { useEffect, useRef } from 'react';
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

/**
 * The conversation at a learner station: everything it was told, in the
 * order it was said, oldest first, each line with its time. A second
 * answer does not replace the first, and nothing leaves the list while
 * the case runs, so a learner can read back what the surgeon said five
 * minutes ago.
 *
 * The list scrolls by itself. When a line arrives it is moved to its end,
 * so the newest line is the one in view, and it is drawn larger than the
 * ones before it. Nothing is drawn until something has been said.
 */
export function Conversation({ notices }: { notices: readonly Notice[] }) {
  const list = useRef<HTMLOListElement>(null);
  const newest = notices[notices.length - 1];
  // By the newest line and not the count: a list that is full lets its
  // oldest line go as each new one arrives, and is as long as it was.
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [newest]);

  if (notices.length === 0) return null;
  return (
    <ol
      ref={list}
      className="mx-3 mb-2 max-h-40 shrink-0 space-y-1 overflow-y-auto rounded-ctl bg-panel px-3 py-2 ring-1 ring-line"
      role="log"
      aria-label="What you were told"
      tabIndex={0}
      data-testid="station-said"
    >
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
  );
}
