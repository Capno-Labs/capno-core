import { useLayoutEffect, useRef, type RefObject } from 'react';
import { useTabPanel } from '@/components/ui/Tabs';

/**
 * Keeps a scroll box's place while its panel is hidden behind a tab: not
 * every browser keeps a hidden box's. Returns the box's `onScroll`. When
 * `topWhen` changes the box goes back to its top, hidden or not.
 */
export function useKeptScroll(box: RefObject<HTMLElement | null>, topWhen?: string): () => void {
  const { active } = useTabPanel();
  const place = useRef(0);
  const shownFor = useRef(topWhen);
  useLayoutEffect(() => {
    if (shownFor.current === topWhen) return;
    shownFor.current = topWhen;
    place.current = 0;
    if (box.current) box.current.scrollTop = 0;
  }, [topWhen, box]);
  useLayoutEffect(() => {
    if (active && box.current && box.current.scrollTop !== place.current) box.current.scrollTop = place.current;
  }, [active, box]);
  return () => {
    if (active && box.current) place.current = box.current.scrollTop;
  };
}
