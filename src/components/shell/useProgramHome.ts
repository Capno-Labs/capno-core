'use client';

import { useEffect, useState } from 'react';
import { openedFromPortal, programHomeUrl } from '@/lib/accountPortal';

/** Kept for the tab's life only (`sessionStorage`): a new tab is not one the portal opened. */
export const FROM_PORTAL_KEY = 'capno:from-portal';

type TabStorage = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * The way back to the account portal's first page (a program's home) for
 * this tab, or null: null where no portal is configured (the default) and
 * in a tab the portal did not open. A page arrived at from the portal marks
 * the tab, so the link stays while the studio is used in it.
 */
export function programHomeForTab(
  referrer: string,
  storage: TabStorage | null,
  raw: string | undefined = process.env.NEXT_PUBLIC_ACCOUNT_PORTAL_URL,
): string | null {
  const url = programHomeUrl(raw);
  if (!url) return null;
  const now = openedFromPortal(referrer, raw);
  try {
    if (now) storage?.setItem(FROM_PORTAL_KEY, '1');
    return now || storage?.getItem(FROM_PORTAL_KEY) === '1' ? url : null;
  } catch {
    // Storage refused (a private window's settings): this page only.
    return now ? url : null;
  }
}

/**
 * `programHomeForTab` for the page. Read in an effect, so the server's
 * drawing and the browser's first are the same (no link).
 */
export function useProgramHome(): string | null {
  const [home, setHome] = useState<string | null>(null);
  useEffect(() => {
    let storage: TabStorage | null = null;
    try {
      storage = window.sessionStorage;
    } catch {
      storage = null;
    }
    setHome(programHomeForTab(document.referrer, storage));
  }, []);
  return home;
}
