import { useCallback, useLayoutEffect, useMemo, useRef, type PointerEvent, type RefObject, type TouchEvent } from 'react';

/** A glide the panel asked for has arrived by then, or something stopped it. */
const GLIDE_MS = 1500;
/** A glide sent somewhere else on its way may go on as it was for this long. */
const TURN_MS = 150;
/** A glide that has come no closer in this long was dropped by the browser. */
const STALL_MS = 250;
const PAD = 8;

/**
 * How the event list follows the case: it keeps the event that fired last
 * and the next one in view, and stops doing so once the instructor moves
 * the list.
 *
 * It holds two things. What it follows (`followed`), until the instructor
 * moves the list or `forget` is called. And where it is going (`glide`),
 * because the list is often changed while it is still on its way: what is
 * right is decided from where it will be and not from where it is at that
 * instant.
 *
 * The instructor moved the list when a finger or the wheel did, or a press
 * on its scroll bar; and when it scrolls and nothing here made it: away from
 * where a glide was taking it, or with no glide and no change of the list's
 * own height, which moves what is under it. The list is never sent anywhere
 * under a finger.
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
  const glide = useRef<{ top: number; until: number; turned: number } | null>(null);
  /** Where the last glide was to end: it is there from a pixel away, and may still take that pixel. */
  const sentTo = useRef<number | null>(null);
  /** Where the list was last seen: not every browser keeps a hidden list's place. */
  const place = useRef(0);
  const height = useRef(0);
  /** Set while a scroll may come of a change in the list's height: from where, and how far at most. */
  const resized = useRef<{ from: number; by: number } | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  /** A finger is on the list. */
  const held = useRef(false);
  /** Set while `land` may have to go to its place once more. */
  const landing = useRef<object | null>(null);

  const forget = useCallback(() => {
    followed.current = null;
    glide.current = null;
    landing.current = null;
  }, []);

  // After every drawing, before anything below looks at the list.
  useLayoutEffect(() => {
    const el = box.current;
    if (!active || !el || el.scrollHeight === height.current) return;
    const by = Math.abs(el.scrollHeight - height.current) + 2;
    height.current = el.scrollHeight;
    if (glide.current) glide.current.top = Math.min(glide.current.top, el.scrollHeight - el.clientHeight);
    // The browser says so on the next frame, or the one after.
    const mine = { from: place.current, by };
    resized.current = mine;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (resized.current === mine) resized.current = null;
      }),
    );
  });

  /** Brings an event's card and the next event's into view. With `orNext`, the next one's alone if the event has gone to the Done line. */
  const bring = useCallback(
    (id: string, orNext: boolean) => {
      const el = box.current;
      if (!el || el.scrollHeight <= el.clientHeight + 1 || held.current || busyRef.current()) return;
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
      const at = glide.current?.top ?? el.scrollTop;
      let target = at;
      // Both in view from the very top: prefer it, so the Done line shows.
      if (to <= el.clientHeight) target = 0;
      else if (from < at) target = from;
      else if (to > at + el.clientHeight) target = to - el.clientHeight;
      target = Math.min(Math.max(0, target), el.scrollHeight - el.clientHeight);
      // On its way, it is sent again even to the same place: the list has
      // changed under the glide.
      if (Math.abs(target - el.scrollTop) < 1 && !glide.current) return;
      const passing = glide.current !== null && Math.abs(target - el.scrollTop) < 2;
      const now = performance.now();
      const mine = { top: target, until: now + GLIDE_MS, turned: glide.current ? now : -Infinity };
      sentTo.current = target;
      glide.current = mine;
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const send = () => el.scrollTo({ top: target, behavior: reduced ? 'auto' : 'smooth' });
      send();
      // A browser may drop a glide when the page is drawn anew as it sets
      // off (WebKit, when the list shifts by a part of a pixel): it is then
      // taken there at once. Whoever moves the list ends the glide, so one
      // that is still wanted and has not moved was not stopped by a hand.
      const watch = (from: number) =>
        window.setTimeout(() => {
          if (glide.current !== mine || held.current) return;
          const left = Math.abs(el.scrollTop - mine.top);
          if (left <= 1) return;
          if (left > from - 2) el.scrollTo({ top: mine.top, behavior: 'instant' });
          else watch(left);
        }, STALL_MS);
      watch(Math.abs(el.scrollTop - target));
      // Sent, on its way, to the very place it is passing: a browser may take
      // that as done, and stop a glide that has already gone a frame further.
      if (passing) {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (glide.current === mine && Math.abs(el.scrollTop - target) > 1) send();
          }),
        );
      }
    },
    [box],
  );

  /** Ends a glide that has arrived. One that has not in all its time was stopped, and the list is let be. */
  const arrive = useCallback(() => {
    const el = box.current;
    if (!glide.current || !el) return;
    if (Math.abs(el.scrollTop - glide.current.top) <= 1) glide.current = null;
    else if (performance.now() > glide.current.until) forget();
  }, [box, forget]);

  /** The list is somewhere else than it was last seen. */
  const onScroll = useCallback(() => {
    const el = box.current;
    if (!activeRef.current || !el) return;
    const was = place.current;
    place.current = el.scrollTop;
    const shift = resized.current;
    const ofItself = shift !== null && Math.abs(place.current - shift.from) <= shift.by;
    const going = glide.current;
    if (going) {
      // Turned on its way: it may pass where it is to end, and come back.
      if (performance.now() - going.turned < TURN_MS) return;
      const away = Math.abs(place.current - going.top) - Math.abs(was - going.top);
      if (away > 2 && !ofItself) return forget();
      return arrive();
    }
    const still = Math.abs(place.current - was) < 1 || Math.abs(place.current - (sentTo.current ?? -9)) <= 1;
    if (!ofItself && !still) followed.current = null;
  }, [arrive, box, forget]);

  /** An event fired and its card is drawn. Behind a tab, it is followed on the way back. */
  const follow = useCallback(
    (id: string) => {
      if (activeRef.current) arrive();
      followed.current = id;
      if (activeRef.current) bring(id, false);
    },
    [arrive, bring],
  );

  /** Finished cards have just left the list for the Done line. */
  const settle = useCallback(() => {
    if (!activeRef.current) return;
    // Moved in this very frame, and the browser has yet to say so.
    onScroll();
    arrive();
    if (followed.current !== null) bring(followed.current, true);
  }, [arrive, bring, onScroll]);

  /** Goes to a place at once, and follows nothing: where the instructor asked to be. */
  const land = useCallback(
    (top: number) => {
      const el = box.current;
      if (!el) return;
      forget();
      const mine = {};
      landing.current = mine;
      const to = Math.min(Math.max(0, top), el.scrollHeight - el.clientHeight);
      const send = () => el.scrollTo({ top: to, behavior: 'instant' });
      send();
      // A glide stopped by it may already have gone a frame further.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (landing.current !== mine) return;
          landing.current = null;
          if (Math.abs(el.scrollTop - to) > 1) send();
        }),
      );
    },
    [box, forget],
  );

  // Back on screen: the list where it was left, then what it follows, which
  // may have fired, or had its cards put away, meanwhile.
  useLayoutEffect(() => {
    const el = box.current;
    if (!active || !el) return;
    glide.current = null;
    if (el.scrollTop !== place.current) el.scrollTop = place.current;
    place.current = el.scrollTop;
    if (followed.current !== null) bring(followed.current, true);
  }, [active, box, bring]);

  /** For the list's own element. A press on it and on nothing in it is one on its scroll bar. */
  const hands = useMemo(() => {
    // Heard where the finger came down: a card put away under it, or drawn
    // anew because it fired, is no longer in the list, and the list would
    // hear it neither move nor lifted.
    const down = (e: TouchEvent) => {
      held.current = true;
      const on = e.target;
      const lifted = (up: Event) => {
        if ((up as unknown as TouchEvent).touches.length > 0) return;
        held.current = false;
        on.removeEventListener('touchmove', forget);
        on.removeEventListener('touchend', lifted);
        on.removeEventListener('touchcancel', lifted);
      };
      on.addEventListener('touchmove', forget, { passive: true });
      on.addEventListener('touchend', lifted);
      on.addEventListener('touchcancel', lifted);
    };
    return {
      onScroll,
      onWheel: forget,
      onTouchStart: down,
      onPointerDown: (e: PointerEvent) => {
        if (e.target === e.currentTarget && e.pointerType === 'mouse') forget();
      },
    };
  }, [forget, onScroll]);

  return { follow, settle, forget, land, hands };
}
