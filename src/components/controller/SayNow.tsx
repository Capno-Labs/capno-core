'use client';

import { useRef } from 'react';
import { useTicks } from '@/components/controller/useTicks';
import { formatClock } from '@/lib/format';
import { useControllerStore } from '@/lib/store/controllerStore';

/** The second tap of a doubled one, which is by then on the next line. */
const DOUBLED_MS = 400;

/**
 * What someone in the room says at this moment, on a case that gives its
 * cast lines: who, the words, and a tick once they are said. It stands over
 * the next event, whichever tab is open, and takes its room from the foot of
 * the panel, so a line that comes due moves nothing the instructor is about
 * to press.
 *
 * One line at a time, the one that came due first: what is shown changes
 * only when it is ticked. A learner station, where there is one, is shown
 * the same line by itself; this is for the instructor who says it aloud.
 */
export function SayNow() {
  const sessionId = useControllerStore((s) => s.snapshot?.sessionId);
  const status = useControllerStore((s) => s.snapshot?.status);
  const elapsedSec = useControllerStore((s) => s.snapshot?.elapsedSec ?? 0);
  const spoken = useControllerStore((s) => s.rules?.spoken);
  const [said, tick] = useTicks('said', sessionId);
  const tickedAt = useRef(-Infinity);

  if (!spoken || (status !== 'running' && status !== 'paused')) return null;
  const due = spoken.filter((line) => !said.has(String(line.n)));
  const line = due[0];
  if (!line) return null;
  const waiting = due.length - 1;

  return (
    <section aria-label="Say now" data-say-now={line.n} className="flex items-center gap-2.5 rounded-xl bg-panel px-3 py-1.5 ring-1 ring-line">
      <div className="min-w-0 flex-1" role="status">
        <p className="flex items-baseline gap-1.5 text-[11px] leading-tight text-muted">
          <span className="font-extrabold uppercase tracking-[0.11em] text-brand-strong">Say now</span>
          <span className="font-mono tabular-nums" aria-hidden>
            {formatClock(Math.max(0, elapsedSec - line.atSec))} ago
          </span>
          {waiting > 0 && <span className="font-semibold text-ink-2">{waiting} more after this</span>}
        </p>
        <p className="max-h-24 overflow-y-auto text-sm leading-snug text-ink [overflow-wrap:anywhere]">
          <span className="font-bold">{line.speaker}: </span>
          {line.say}
        </p>
      </div>
      <button
        type="button"
        data-said
        aria-label={`Said: ${line.speaker}`}
        className="btn-secondary h-11 min-w-16 shrink-0 px-3"
        // Enter held down is one press.
        onKeyDown={(e) => {
          if (e.repeat) e.preventDefault();
        }}
        onClick={(e) => {
          if (e.detail > 0) e.currentTarget.blur();
          const at = performance.now();
          if (at - tickedAt.current < DOUBLED_MS) return;
          tickedAt.current = at;
          tick(String(line.n));
        }}
      >
        ✓ Said
      </button>
    </section>
  );
}
