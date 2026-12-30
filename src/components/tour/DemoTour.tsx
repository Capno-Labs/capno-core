'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { DEMO_TOUR_STEPS, markDemoSeen } from '@/lib/demoTour';

const CARD_W = 320;
/** Rough card height used only to decide whether to flip above the anchor. */
const CARD_H_ESTIMATE = 220;
const GAP = 12;

/**
 * The part of `el` that is actually on screen: its box clipped by every
 * scrolling or clipping ancestor. The cockpit's rails live inside scroll
 * boxes, so an anchor's own rect can run past what the user can see.
 */
function visibleRect(el: Element): DOMRect {
  let { top, left, right, bottom } = el.getBoundingClientRect();
  for (let p = el.parentElement; p; p = p.parentElement) {
    const style = getComputedStyle(p);
    if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
    const r = p.getBoundingClientRect();
    top = Math.max(top, r.top);
    left = Math.max(left, r.left);
    right = Math.min(right, r.right);
    bottom = Math.min(bottom, r.bottom);
  }
  return new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top));
}

/**
 * Hand-rolled coach marks for the guided demo (no tour library — invariant
 * 6). The page stays fully interactive: no backdrop, and the highlight ring
 * is pointer-events-none. Closing by any route (Finish, Skip, Esc) persists
 * the seen flag so the tour only self-opens once.
 *
 * Keyboard: Esc closes from anywhere; Enter/arrows navigate only while the
 * card owns focus, so the cockpit's Space/N shortcuts keep working.
 */
export function DemoTour({ onClose }: { onClose: () => void }) {
  const [idx, setIdx] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  // Where each box round a step's anchor stood when the tour first met it.
  const rest = useRef(new Map<Element, { top: number; left: number }>());
  const step = DEMO_TOUR_STEPS[idx];
  const last = idx === DEMO_TOUR_STEPS.length - 1;

  const close = useCallback(() => {
    markDemoSeen();
    onClose();
  }, [onClose]);

  // An anchor behind a tab that is not chosen (the run screen's Controls,
  // while Set up is open before the start; the Flow inside the Run tab) is
  // shown first: its tab is chosen, and the anchor is looked for again once
  // it is on the page (a tab inside a tab takes two turns).
  const [shown, setShown] = useState(0);

  // Find and track the step's anchor. Missing anchors (conditional controls,
  // future drift) fall back to a centered card — the tour never strands.
  useEffect(() => {
    const el = step.anchor ? document.querySelector(step.anchor) : null;
    if (!el) {
      setRect(null);
      return;
    }
    const hiddenPanel = el.closest('[role="tabpanel"][hidden]');
    if (hiddenPanel && shown < 3) {
      // Its tab, or beside the run sheet the tool that opens it.
      document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(hiddenPanel.id)}"]`)?.click();
      const again = window.setTimeout(() => setShown((n) => n + 1), 60);
      return () => window.clearTimeout(again);
    }
    // Showing the anchor may scroll a box inside the page: a column of
    // the run screen, or its open tab. No later step need be in that box,
    // so nothing would scroll it back, and the instructor would find it
    // somewhere else after the tour. So when the step is left, each box
    // round its anchor is sent back to where the tour first found it. The
    // page itself is not one of them: the next step scrolls it to its own
    // anchor.
    const found = rest.current;
    const around: Element[] = [];
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      around.push(p);
      if (!found.has(p)) found.set(p, { top: p.scrollTop, left: p.scrollLeft });
    }
    // The boxes round the anchor that scroll, and have something to scroll.
    const scrolling = around.filter(
      (box) => box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY),
    );
    // An anchor taller than a box that scrolls it is shown from its top.
    // Centred, the run screen's Controls would show their folded groups,
    // and the sliders the step is about would be out of sight above them.
    const height = el.getBoundingClientRect().height;
    const fromTop = scrolling.some((box) => height > box.clientHeight + 1);
    // Only the page glides. A box inside the page is moved at once, and
    // put back at once when the step is left. When these were glides too,
    // WebKit was seen to leave the box where the step had put it: when a
    // step was left as soon as it was reached, and when the window was
    // resized on the step.
    el.scrollIntoView({ block: fromTop ? 'start' : 'center', behavior: scrolling.length ? 'instant' : 'smooth' });
    let raf = 0;
    const measure = () => {
      raf = 0;
      setRect(visibleRect(el));
    };
    measure();
    const onMove = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    // Re-measure while the smooth scroll settles, then stop polling.
    const settle = window.setInterval(measure, 200);
    const stop = window.setTimeout(() => window.clearInterval(settle), 1500);
    return () => {
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
      if (raf) cancelAnimationFrame(raf);
      window.clearInterval(settle);
      window.clearTimeout(stop);
      for (const box of around) {
        const was = found.get(box);
        if (was) box.scrollTo({ ...was, behavior: 'instant' });
      }
    };
  }, [step, shown]);

  useEffect(() => {
    cardRef.current?.focus({ preventScroll: true });
  }, [idx]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  const next = () => {
    setShown(0);
    if (last) close();
    else setIdx((i) => i + 1);
  };
  const back = () => {
    setShown(0);
    setIdx((i) => Math.max(0, i - 1));
  };

  // Below `sm` the card is a bottom sheet; anchored cards sit under their
  // target (flipped above when there's no room), clamped to the viewport. An
  // anchor with room neither below nor above — a cockpit rail that runs the
  // height of the viewport — gets the card beside it instead.
  const narrow = typeof window !== 'undefined' && window.innerWidth < 640;
  let cardClass = 'fixed z-50';
  let cardStyle: CSSProperties | undefined;
  if (narrow) {
    cardClass += ' inset-x-0 bottom-0 rounded-t-xl';
  } else if (rect) {
    const roomBelow = rect.bottom + GAP + CARD_H_ESTIMATE <= window.innerHeight;
    const roomAbove = rect.top - GAP - CARD_H_ESTIMATE >= 0;
    cardClass += ' rounded-xl';
    if (roomBelow || roomAbove) {
      cardStyle = {
        width: CARD_W,
        left: Math.max(GAP, Math.min(rect.left, window.innerWidth - CARD_W - GAP)),
        ...(roomBelow
          ? { top: rect.bottom + GAP }
          : { bottom: Math.max(GAP, window.innerHeight - rect.top + GAP) }),
      };
    } else {
      const fitsRight = rect.right + GAP + CARD_W + GAP <= window.innerWidth;
      cardStyle = {
        width: CARD_W,
        left: fitsRight ? rect.right + GAP : Math.max(GAP, rect.left - GAP - CARD_W),
        top: Math.max(GAP, Math.min(rect.top + GAP, window.innerHeight - CARD_H_ESTIMATE - GAP)),
      };
    }
  } else {
    cardClass += ' left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-xl';
    cardStyle = { width: CARD_W, maxWidth: 'calc(100vw - 24px)' };
  }

  return (
    <>
      {rect && !narrow && (
        <div
          className="pointer-events-none fixed z-40 rounded-lg ring-2 ring-brand"
          style={{
            top: rect.top - 4,
            left: rect.left - 4,
            width: rect.width + 8,
            height: rect.height + 8,
          }}
        />
      )}
      <div
        ref={cardRef}
        role="dialog"
        aria-label={`Demo tour: ${step.title}`}
        tabIndex={-1}
        className={`${cardClass} border border-brand/30 bg-panel p-4 shadow-2xl outline-none`}
        style={cardStyle}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'ArrowRight') {
            e.preventDefault();
            next();
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            back();
          }
        }}
      >
        <p className="text-[10px] uppercase tracking-wider text-brand-strong">
          Demo tour · {idx + 1} / {DEMO_TOUR_STEPS.length}
        </p>
        <h2 className="mt-1 text-sm font-bold text-ink">{step.title}</h2>
        <p className="mt-1 text-sm text-ink-2">{step.body}</p>
        <div className="mt-3 flex items-center justify-between gap-2">
          <button className="text-xs text-faint hover:text-ink-2" onClick={close}>
            Skip tour
          </button>
          <span className="flex gap-2">
            {idx > 0 && (
              <button className="btn-ghost text-xs" onClick={back}>
                ← Back
              </button>
            )}
            <button className="btn-primary btn-sm" onClick={next}>
              {last ? 'Finish' : 'Next →'}
            </button>
          </span>
        </div>
      </div>
    </>
  );
}
