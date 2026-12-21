import { useLayoutEffect, useRef, type RefObject } from 'react';
import { useTabPanel } from '@/components/ui/Tabs';

/**
 * Keeps a scroll box's place while its panel is hidden behind a tab: not
 * every browser keeps a hidden box's. Returns the box's `onScroll`.
 */
export function useKeptScroll(box: RefObject<HTMLElement | null>): () => void {
  const { active } = useTabPanel();
  const place = useRef(0);
  useLayoutEffect(() => {
    if (active && box.current && box.current.scrollTop !== place.current) box.current.scrollTop = place.current;
  }, [active, box]);
  return () => {
    if (active && box.current) place.current = box.current.scrollTop;
  };
}
