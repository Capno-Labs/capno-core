import { useCallback, useLayoutEffect, useMemo, useRef, type PointerEvent, type RefObject, type TouchEvent } from 'react';

const PAD = 8;

/** A wheel is turning until it has been still for this long: a slow page
 *  takes half a second and more to draw what a turn did. */
const WHEEL_MS = 1000;

/**
 * How the event list follows the case: it keeps the event that fired last
 * and the next one in view, and stops doing so once the instructor moves
 * the list.
 *
 * What it follows (`followed`) is held until the instructor moves the list
 * or `forget` is called.
 *
 * It goes to its place at once, and not by a smooth scroll. A browser that
 * is told to scroll smoothly cannot be called off, and one turn of the wheel
 * on the way was lost; moved in small steps from here, the turn was lost
 * whenever it came in the same frame as a step. The card that fired flashes,
 * which says where it is.
 *
 * The instructor moved the list when a finger or the wheel did, or a press
 * on its scroll bar; and when it is not where it was last seen or put, and
 * no change of the list's own height, which moves what is under it, was the
 * cause. The list is never moved under a finger.
 *
 * What is in view keeps its place on the screen when a card above it is put
 * away: that is the browser's own doing (scroll anchoring) and is left to
 * it. Without it everything would jump up under the finger that is about to
 * mark or fire something.
 *
 * It scrolls the list's own box and never the page.
 */
export function useListFollow({
  box,
  active,
  busy,
}: {
  box: RefObject<HTMLElement | null>;
  /** Whether the list is on screen; it can be behind a tab. */
  active: boolean;
  /** The instructor is typing in the panel: the list keeps still. */
  busy: () => boolean;
}) {
  const followed = useRef<string | null>(null);
  /** Where the list was last seen or put: not every browser keeps a hidden list's place. */
  const place = useRef(0);
  const height = useRef(0);
  /** Set while a scroll may come of a change in the list's height: how far at most. */
  const resized = useRef<{ by: number } | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  /** The fingers that came down on the list and are still there. */
  const held = useRef(new Set<number>());

  const forget = useCallback(() => {
    followed.current = null;
  }, []);

  const wheeledAt = useRef(-Infinity);
  const onWheel = useCallback(() => {
    wheeledAt.current = performance.now();
    forget();
  }, [forget]);

  /** How long until the wheel counts as still, 0 if it does. A card put away
   *  above what is in view has the browser move the list, and WebKit then
   *  drops a turn it has heard and not drawn yet: nothing is put away until. */
  const turning = useCallback(() => Math.max(0, wheeledAt.current + WHEEL_MS - performance.now()), []);

  /** Puts the list somewhere, at once. */
  const put = useCallback((el: HTMLElement, top: number) => {
    el.scrollTop = top;
    place.current = el.scrollTop;
  }, []);

  // After every drawing, before anything below looks at the list.
  useLayoutEffect(() => {
    const el = box.current;
    if (!active || !el || el.scrollHeight === height.current) return;
    const by = Math.abs(el.scrollHeight - height.current) + 2;
    height.current = el.scrollHeight;
    // The browser says so on the next frame, or the one after.
    const mine = { by };
    resized.current = mine;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (resized.current === mine) resized.current = null;
      }),
    );
  });

  /** Whether the list is somewhere else than it was last seen or put. */
  const onScroll = useCallback(() => {
    const el = box.current;
    if (!activeRef.current || !el) return;
    const moved = Math.abs(el.scrollTop - place.current);
    if (moved <= 1) return;
    place.current = el.scrollTop;
    if (moved > (resized.current?.by ?? 0)) forget();
  }, [box, forget]);

  /** Brings an event's card and the next event's into view. With `orNext`, the next one's alone if the event has gone to the Done line. */
  const bring = useCallback(
    (id: string, orNext: boolean) => {
      const el = box.current;
      if (!el || el.scrollHeight <= el.clientHeight + 1 || held.current.size > 0 || busyRef.current()) return;
      const cards = [...el.querySelectorAll<HTMLElement>('[data-flow-card]')].filter(
        (card) => !card.closest('[data-flow-done-group]'),
      );
      const next = cards.find((card) => card.dataset.flowState === 'next');
      const lead = cards.find((card) => card.dataset.flowCard === id) ?? (orNext ? next : undefined);
      if (!lead) return;

      const boxTop = el.getBoundingClientRect().top;
      const span = (card: HTMLElement) => {
        const { top, height: tall } = card.getBoundingClientRect();
        const from = top - boxTop + el.scrollTop;
        return { from, to: from + tall };
      };
      const a = span(lead);
      const b = next ? span(next) : a;
      let from = Math.min(a.from, b.from) - PAD;
      let to = Math.max(a.to, b.to) + PAD;
      if (to - from > el.clientHeight) {
        // Both don't fit: the fired card wins while it has actions to mark,
        // and the next one otherwise.
        const wins = lead.dataset.flowState === 'watching' ? a : b;
        from = wins.from - PAD;
        to = Math.min(wins.to + PAD, from + el.clientHeight);
      }
      const at = el.scrollTop;
      let target = at;
      // Both in view from the very top: prefer it, so the Done line shows.
      if (to <= el.clientHeight) target = 0;
      else if (from < at) target = from;
      else if (to > at + el.clientHeight) target = to - el.clientHeight;
      target = Math.min(Math.max(0, target), el.scrollHeight - el.clientHeight);
      if (Math.abs(target - at) >= 1) put(el, target);
    },
    [box, put],
  );

  /** An event fired and its card is drawn. Behind a tab, it is followed on the way back. */
  const follow = useCallback(
    (id: string) => {
      // Moved in this very frame, and the browser has yet to say so.
      onScroll();
      followed.current = id;
      if (activeRef.current) bring(id, false);
    },
    [bring, onScroll],
  );

  /** Finished cards have just left the list for the Done line. */
  const settle = useCallback(() => {
    if (!activeRef.current) return;
    onScroll();
    if (followed.current !== null) bring(followed.current, true);
  }, [bring, onScroll]);

  /** Goes to a place at once, and follows nothing: where the instructor asked to be. */
  const land = useCallback(
    (top: number) => {
      const el = box.current;
      if (!el) return;
      forget();
      put(el, Math.min(Math.max(0, top), el.scrollHeight - el.clientHeight));
    },
    [box, forget, put],
  );

  // Back on screen: the list where it was left, then what it follows, which
  // may have fired, or had its cards put away, meanwhile.
  useLayoutEffect(() => {
    const el = box.current;
    if (!active || !el) return;
    put(el, place.current);
    if (followed.current !== null) bring(followed.current, true);
  }, [active, box, bring, put]);

  /** For the list's own element. A press on it and on nothing in it is one on its scroll bar. */
  const hands = useMemo(() => {
    // Heard where the finger came down: a card put away under it, or drawn
    // anew because it fired, is no longer in the list, and the list would
    // hear it neither move nor lifted.
    const down = (e: TouchEvent) => {
      const on = e.target;
      const fingers = (of: TouchEvent) => Array.from(of.changedTouches, (touch) => touch.identifier);
      const mine = fingers(e);
      for (const id of mine) held.current.add(id);
      // Its own, as a second finger on the same card has: the first one
      // lifted must not take the other's away.
      const moved = () => forget();
      const lifted = (up: Event) => {
        // Not another finger's, on this card or elsewhere on the screen.
        for (const id of fingers(up as unknown as TouchEvent)) held.current.delete(id);
        if (mine.some((id) => held.current.has(id))) return;
        on.removeEventListener('touchmove', moved);
        on.removeEventListener('touchend', lifted);
        on.removeEventListener('touchcancel', lifted);
      };
      on.addEventListener('touchmove', moved, { passive: true });
      on.addEventListener('touchend', lifted);
      on.addEventListener('touchcancel', lifted);
    };
    return {
      onScroll,
      onWheel,
      onTouchStart: down,
      onPointerDown: (e: PointerEvent) => {
        if (e.target === e.currentTarget && e.pointerType === 'mouse') forget();
      },
    };
  }, [forget, onScroll, onWheel]);

  return { follow, settle, forget, land, turning, hands };
}
