import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';

/** A glide the panel asked for has arrived by then, or something stopped it. */
const GLIDE_MS = 1500;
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
 * The instructor moved the list when it scrolls and nothing here made it:
 * no glide, and no change of the list's own height, which moves what is
 * under it. A wheel, a finger, the keys and the scroll bar are all that.
 *
 * Some browsers move a list by themselves when something above what is in
 * view changes height, to keep that in place (scroll anchoring). It is off
 * while the list follows, where it would undo what was decided here, and
 * on once the instructor has moved the list, where it keeps their place.
 *
 * It scrolls the list's own box and never the page. Where the box does not
 * scroll (the page does) it does nothing.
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
  const glide = useRef<{ top: number; until: number } | null>(null);
  /** Where the last glide was to end: it is there from a pixel away, and may still take that pixel. */
  const sentTo = useRef<number | null>(null);
  /** Where the list was last seen: not every browser keeps a hidden list's place. */
  const place = useRef(0);
  const height = useRef(0);
  /** Set while a scroll may come of a change in the list's height. */
  const resized = useRef<object | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  const setFollowed = useCallback(
    (id: string | null) => {
      followed.current = id;
      box.current?.style.setProperty('overflow-anchor', id === null ? 'auto' : 'none');
    },
    [box],
  );
  const forget = useCallback(() => {
    setFollowed(null);
    glide.current = null;
  }, [setFollowed]);

  // After every drawing, before anything below looks at the list.
  useLayoutEffect(() => {
    const el = box.current;
    if (!active || !el || el.scrollHeight === height.current) return;
    height.current = el.scrollHeight;
    if (glide.current) glide.current.top = Math.min(glide.current.top, el.scrollHeight - el.clientHeight);
    // The browser says so on the next frame, or the one after.
    const mine = {};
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
      if (!el || el.scrollHeight <= el.clientHeight + 1 || busyRef.current()) return;
      const cards = [...el.querySelectorAll<HTMLElement>('[data-flow-card]')].filter(
        (card) => !card.closest('[data-flow-done-group]'),
      );
      const next = cards.find((card) => card.dataset.flowState === 'next');
      const lead = cards.find((card) => card.dataset.flowCard === id) ?? (orNext ? next : undefined);
      if (!lead) return;
      setFollowed(id);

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
      const mine = { top: target, until: performance.now() + GLIDE_MS };
      sentTo.current = target;
      glide.current = mine;
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const send = () => el.scrollTo({ top: target, behavior: reduced ? 'auto' : 'smooth' });
      send();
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
    [box, setFollowed],
  );

  /** Ends a glide that has arrived; one that never did was stopped by the instructor. */
  const arrive = useCallback(() => {
    const el = box.current;
    if (!glide.current || !el) return;
    if (Math.abs(el.scrollTop - glide.current.top) <= 1) glide.current = null;
    else if (performance.now() > glide.current.until) forget();
  }, [box, forget]);

  /** An event fired and its card is drawn. Behind a tab, it is followed on the way back. */
  const follow = useCallback(
    (id: string) => {
      if (!activeRef.current) setFollowed(id);
      else {
        arrive();
        bring(id, false);
      }
    },
    [arrive, bring, setFollowed],
  );

  /** Finished cards have just left the list for the Done line. */
  const settle = useCallback(() => {
    if (!activeRef.current) return;
    arrive();
    if (followed.current !== null) bring(followed.current, true);
  }, [arrive, bring]);

  /** Goes to a place at once, and follows nothing: where the instructor asked to be. */
  const land = useCallback(
    (top: number) => {
      const el = box.current;
      if (!el) return;
      forget();
      const to = Math.min(Math.max(0, top), el.scrollHeight - el.clientHeight);
      const send = () => el.scrollTo({ top: to, behavior: 'instant' });
      send();
      // A glide stopped by it may already have gone a frame further.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (followed.current === null && Math.abs(el.scrollTop - to) > 1) send();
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

  const onScroll = useCallback(() => {
    const el = box.current;
    if (!activeRef.current || !el) return;
    const was = place.current;
    place.current = el.scrollTop;
    if (glide.current) return arrive();
    const still = Math.abs(place.current - was) < 1 || Math.abs(place.current - (sentTo.current ?? -9)) <= 1;
    if (resized.current === null && !still) setFollowed(null);
  }, [arrive, box, setFollowed]);

  return { follow, settle, forget, land, onScroll };
}
