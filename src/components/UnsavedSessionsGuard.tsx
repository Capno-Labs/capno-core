'use client';

import { useEffect } from 'react';
import { listUnsaved } from '@/lib/store/sessionArchive';

/**
 * Asks before the tab is closed while it holds a session, or changes to one,
 * that the device could not store: closing it is what loses them. On every
 * page, since any of them can be the one open in that tab. Looked at as the
 * page is left. A browser may still not ask: those of phones and tablets
 * often do not, and none does on a page nobody has touched.
 */
export function UnsavedSessionsGuard() {
  useEffect(() => {
    const ask = (e: BeforeUnloadEvent) => {
      if (listUnsaved().length === 0) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, []);
  return null;
}
