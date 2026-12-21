'use client';

import { useCallback, useSyncExternalStore } from 'react';

/**
 * Whether the window matches a media query now, kept up to date as the
 * window changes. Before the page is in a window (a server render) it is
 * false. For a choice that is the page's own to make (what a row of tabs
 * offers, say); what is only laid out differently is the stylesheet's.
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (changed: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', changed);
      return () => list.removeEventListener('change', changed);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}
