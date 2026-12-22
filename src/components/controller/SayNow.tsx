'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTicks } from '@/components/controller/useTicks';
import { formatClock } from '@/lib/format';
import type { SpokenLine } from '@/lib/rules/session/session';
import { keepRunForReload, useControllerStore } from '@/lib/store/controllerStore';

/** A press this soon after what stands here changed was meant for what stood
 *  here before: the second tap of a doubled one, or a finger already on its
 *  way as the line appeared. */
const CHANGED_MS = 400;

/** The line to say now, with the others it settles, and what waits after. */
function useDue() {
  const sessionId = useControllerStore((s) => s.snapshot?.sessionId);
  const live = useControllerStore((s) => s.snapshot?.status === 'running' || s.snapshot?.status === 'paused');
  const spoken = useControllerStore((s) => s.rules?.spoken);
  const [said, tick] = useTicks('said', sessionId);
  const due = live && spoken ? spoken.filter((line) => !said.has(String(line.n))) : [];
  const line: SpokenLine | undefined = due[0];
  // The same words due again before they were said are said once.
  const same = line ? due.filter((l) => l.speaker === line.speaker && l.say === line.say) : [];
  return { live, line, same, waiting: due.length - same.length, tick };
}

/**
 * What someone in the room says at this moment, on a case that gives its
 * cast lines: who, the words, and a tick once they are said. It stands over
 * the next event, whichever tab is open, and takes its room from the foot of
 * the panel, so a line that comes due moves nothing the instructor is about
 * to press.
 *
 * One line at a time, the one that came due first: what is shown changes
 * only when it is ticked. After the last one its place is kept a moment, or
 * the panel would grow under the second tap of a doubled one, with an event
 * to fire just there. A learner station, where there is one, is shown the
 * same line by itself; this is for the instructor who says it aloud.
 */
export function SayNow() {
  const elapsedSec = useControllerStore((s) => s.snapshot?.elapsedSec ?? 0);
  const { live, line: next, same, waiting, tick } = useDue();
  /** The last line, ticked, whose place is still kept. */
  const [leaving, setLeaving] = useState<SpokenLine | null>(null);
  const line = leaving ?? next;
  const shownAt = useRef(-Infinity);
  useLayoutEffect(() => {
    shownAt.current = performance.now();
  }, [line?.n]);
  useEffect(() => {
    if (!leaving) return;
    const gone = setTimeout(() => setLeaving(null), CHANGED_MS);
    return () => clearTimeout(gone);
  }, [leaving]);

  if (!live || !line) return null;

  return (
    <section
      aria-label="Say now"
      data-say-now={line.n}
      className={`flex items-center gap-2.5 rounded-xl bg-panel px-3 py-1.5 ring-1 ring-line ${leaving ? 'opacity-50' : ''}`}
    >
      <div className="min-w-0 flex-1">
        <p className="flex items-baseline gap-1.5 text-[11px] leading-tight text-muted">
          <span className="font-extrabold uppercase tracking-[0.11em] text-brand-strong">Say now</span>
          <span className="font-mono tabular-nums">{formatClock(Math.max(0, elapsedSec - line.atSec))} ago</span>
          {!leaving && waiting > 0 && <span className="font-semibold text-ink-2">{waiting} more after this</span>}
        </p>
        {/* Keyed by the line: each opens at its start, though the one before
            was scrolled to its end. */}
        <p
          key={line.n}
          // A line too long for its box is scrolled with the keys too.
          ref={(p) => {
            if (p && p.scrollHeight > p.clientHeight) p.tabIndex = 0;
          }}
          className="max-h-24 overflow-y-auto text-sm leading-snug text-ink [overflow-wrap:anywhere]"
        >
          <span className="font-bold">{line.speaker}: </span>
          {line.say}
        </p>
      </div>
      <button
        type="button"
        data-said
        aria-label={`Said: ${line.speaker}`}
        aria-disabled={leaving !== null}
        className="btn-secondary h-11 min-w-16 shrink-0 px-3"
        // Enter held down is one press.
        onKeyDown={(e) => {
          if (e.repeat) e.preventDefault();
        }}
        onClick={(e) => {
          if (e.detail > 0) e.currentTarget.blur();
          if (leaving || performance.now() - shownAt.current < CHANGED_MS) return;
          // The run is kept with the line in it: a page that dies now comes
          // back with this line said, not with its tick on another.
          keepRunForReload();
          if (waiting === 0) setLeaving(line);
          tick(...same.map((l) => String(l.n)));
        }}
      >
        ✓ Said
      </button>
    </section>
  );
}

/**
 * The line to say, for a screen reader. Always on the page, so the first one
 * is read out too, and nothing but the line, so one that waits behind it
 * does not have it read again.
 */
export function SayNowAloud() {
  const { line } = useDue();
  return (
    <div role="status" className="sr-only" data-say-now-aloud>
      {line && (
        <p key={line.n}>
          Say now. {line.speaker}: {line.say}
        </p>
      )}
    </div>
  );
}
