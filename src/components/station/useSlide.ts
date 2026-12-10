'use client';

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';

export type SlideKey = 'up' | 'down' | 'pageUp' | 'pageDown' | 'home' | 'end';

export interface SlideOptions {
  /** The scale runs up the screen, not across it. */
  vertical?: boolean;
  disabled?: boolean;
  /** Where the value sits along the scale now, 0..1; null when it reads nothing. */
  level: number | null;
  /** A finger has come down on the thumb. */
  onHold?: () => void;
  /** Dragged or tapped to a place along the scale. `held`: the finger is still down. */
  onMove: (level: number, held: boolean) => void;
  /** The finger has lifted from a drag, or the drag was taken away. */
  onRelease?: () => void;
  onKey: (key: SlideKey) => void;
}

interface Drag {
  pointer: number;
  x: number;
  y: number;
  onThumb: boolean;
  moved: boolean;
  /** How far from the value's own place the thumb was caught, so it does not jump to the finger. */
  offset: number;
}

const KEYS: Record<string, SlideKey> = {
  ArrowUp: 'up',
  ArrowRight: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'down',
  PageUp: 'pageUp',
  PageDown: 'pageDown',
  Home: 'home',
  End: 'end',
};

/** How far a finger off the thumb has to travel sideways before it is a drag and not a tap. */
const TAKES_HOLD_PX = 8;

const within = (level: number) => Math.min(1, Math.max(0, level));

/**
 * One way of touching every graded control on a learner station: a
 * flowmeter, a dial, a syringe. The element it is put on is the slider
 * (`role="slider"` and the ARIA values are the caller's).
 *
 * - Drag the thumb. On a scale that runs across the screen, a drag from
 *   anywhere along it takes hold too.
 * - A tap on the scale goes there.
 * - A swipe up or down that starts off the thumb is the page scrolling: it
 *   changes nothing. That needs `touch-action: pan-y` on the slider and
 *   `touch-action: none` on the thumb.
 * - Arrow keys, Page Up and Down, Home and End.
 */
export function useSlide<Rail extends HTMLElement = HTMLDivElement, Thumb extends HTMLElement = HTMLDivElement>(options: SlideOptions) {
  const latest = useRef(options);
  latest.current = options;
  const rail = useRef<Rail>(null);
  const thumb = useRef<Thumb>(null);
  const drag = useRef<Drag | null>(null);

  const levelAt = (e: PointerEvent) => {
    const box = rail.current?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) return 0;
    return latest.current.vertical ? 1 - (e.clientY - box.top) / box.height : (e.clientX - box.left) / box.width;
  };

  /** A drag that is over, however it ended. */
  const drop = useCallback(() => {
    const was = drag.current;
    drag.current = null;
    if (was && (was.moved || was.onThumb)) latest.current.onRelease?.();
  }, []);

  // A drag cut short by the session stopping, or by the control leaving the screen, is let go.
  const { disabled } = options;
  useEffect(() => {
    if (disabled) drop();
  }, [disabled, drop]);
  useEffect(() => drop, [drop]);

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    const now = latest.current;
    if (now.disabled || e.button !== 0 || drag.current) return;
    const onThumb = thumb.current?.contains(e.target as Node) ?? false;
    drag.current = {
      pointer: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      onThumb,
      moved: false,
      offset: onThumb && now.level !== null ? levelAt(e) - now.level : 0,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // The pointer has already gone: the drag ends with it.
    }
    if (onThumb) now.onHold?.();
    e.currentTarget.focus({ preventScroll: true });
  };

  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    const now = latest.current;
    if (!d || e.pointerId !== d.pointer || now.disabled) return;
    if (!d.moved) {
      const dx = Math.abs(e.clientX - d.x);
      const dy = Math.abs(e.clientY - d.y);
      // Off the thumb, only a sideways drag along a sideways scale takes hold.
      const takes = d.onThumb ? (now.vertical ? dy : dx) > 2 : !now.vertical && dx > TAKES_HOLD_PX && dx > dy;
      if (!takes) return;
      d.moved = true;
    }
    now.onMove(within(levelAt(e) - d.offset), true);
  };

  const finish = (e: PointerEvent<HTMLElement>, cancelled: boolean) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    const now = latest.current;
    if (!d.moved && !d.onThumb && !cancelled && !now.disabled) {
      drag.current = null;
      now.onMove(within(levelAt(e)), false);
    } else drop();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const key = KEYS[e.key];
    if (!key || latest.current.disabled || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    latest.current.onKey(key);
  };

  return {
    rail,
    thumb,
    /** Put these on the slider element. */
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: (e: PointerEvent<HTMLElement>) => finish(e, false),
      onPointerCancel: (e: PointerEvent<HTMLElement>) => finish(e, true),
      onLostPointerCapture: (e: PointerEvent<HTMLElement>) => finish(e, true),
      onKeyDown,
    },
  };
}

/** The width of an element, kept up as it changes; `fallback` until it is on the screen. */
export function useWidth<T extends HTMLElement>(ref: RefObject<T | null>, fallback: number): number {
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const read = () => {
      const next = Math.round(element.getBoundingClientRect().width);
      if (next > 0) setWidth(next);
    };
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
