'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { THIS_MACHINE } from '@/lib/station/line';

/** Where the run's monitor is: on this page, on its way to a tab of its
 *  own, or in that tab. */
export type MonitorPlace = 'here' | 'opening' | 'away';

/** How often the other tab is looked at. */
const LOOK_MS = 500;
/** A tab that has not drawn a monitor by then is given up on. */
const OPENING_MS = 10_000;
/** Looks in a row with no monitor there before it is called gone: a
 *  display that is joining again draws none for a moment. */
const GONE_LOOKS = 4;

/**
 * Whether the tab is still this run's display: on this origin, on the
 * display's page, joined to this run's code on this machine. A tab the
 * learner has sent anywhere else is theirs, and so is one this page can no
 * longer look into (another site): neither is ours to close or to reuse.
 */
function isOurs(tab: Window, url: string): boolean {
  try {
    const want = new URL(url);
    const at = new URL(tab.location.href);
    return (
      at.origin === want.origin &&
      at.pathname === want.pathname &&
      at.searchParams.get('code') === want.searchParams.get('code') &&
      at.searchParams.get(THIS_MACHINE) === want.searchParams.get(THIS_MACHINE)
    );
  } catch {
    return false;
  }
}

/** Whether the tab is still the empty page a new tab begins as, before
 *  it has gone to the address it was opened at. */
function isBlank(tab: Window): boolean {
  try {
    return tab.location.href === 'about:blank';
  } catch {
    return false;
  }
}

/** Whether it has a monitor drawn. */
function drawsMonitor(tab: Window): boolean {
  try {
    return tab.document.querySelector('[data-monitor]') !== null;
  } catch {
    return false;
  }
}

/**
 * The monitor in a tab of its own, for a learner who would rather have the
 * station fill this one (a second screen, or a window beside this one).
 *
 * The tab is the display any learner's screen already is (`/student`, told
 * to this machine only): it joins by the session's code, draws what the
 * run broadcasts and can change nothing. This page stays the run's one
 * host, with its clock, its record and its Pause and End.
 *
 * The monitor stays on this page until the other tab has drawn one, and
 * comes back by itself when that tab is blocked, closed, sent somewhere
 * else or stops drawing it, so a run is never left with no monitor. One
 * tab at most: while this page has one, opening again goes to it. It is
 * closed when the monitor is asked back, the run is over or this page is
 * left, so it does not go on to show the next learner's run.
 *
 * Only while it is still this run's display (`isOurs`). Once the learner
 * has used that tab for anything else it is theirs: it is let go of, never
 * closed, and the next time the monitor is sent out it goes to a new tab,
 * not that one.
 *
 * `url` is null while there is no run to show.
 */
export function useMonitorTab(url: string | null) {
  const [place, setPlace] = useState<MonitorPlace>('here');
  /** Why the monitor is here when it was asked to be elsewhere. */
  const [notice, setNotice] = useState<string | null>(null);
  // The tab, with the address it was opened at: what makes it ours.
  // `arrived`: it has been seen at that address. Until then it is the empty
  // page a new tab begins as, which is still ours; after, an empty page is
  // somewhere the learner sent it.
  const tab = useRef<{ window: Window; url: string; arrived: boolean } | null>(null);
  const stillOurs = (held: { window: Window; url: string; arrived: boolean }) =>
    isOurs(held.window, held.url) || (!held.arrived && isBlank(held.window));

  /** Let go of the tab, closing it only if it is still this run's display. */
  const release = useCallback(() => {
    const held = tab.current;
    tab.current = null;
    if (held && !held.window.closed && stillOurs(held)) held.window.close();
  }, []);

  const back = useCallback(
    (why: string | null) => {
      release();
      setPlace('here');
      setNotice(why);
    },
    [release],
  );

  const open = useCallback(() => {
    if (!url) return;
    setNotice(null);
    const held = tab.current;
    if (held && !held.window.closed && stillOurs(held)) {
      held.window.focus();
      return;
    }
    // A tab that is no longer ours is left as it is, and never opened into.
    tab.current = null;
    // From the press itself: a browser lets a page open a tab only then.
    // A new tab every time, under no name, so that a tab let go of earlier
    // can never be the one this goes to.
    const opened = window.open(url, '_blank');
    if (!opened) {
      setPlace('here');
      setNotice('The browser did not open a new tab, so the monitor stays here. Allow pop-ups for this page to try again.');
      return;
    }
    tab.current = { window: opened, url, arrived: false };
    setPlace('opening');
  }, [url]);

  const showHere = useCallback(() => back(null), [back]);

  // Watch the other tab while there is one.
  useEffect(() => {
    if (place === 'here') return;
    const since = Date.now();
    let missing = 0;
    const look = window.setInterval(() => {
      const held = tab.current;
      if (!held || held.window.closed) return back(place === 'away' ? 'The monitor tab was closed, so the monitor is back here.' : null);
      if (isOurs(held.window, held.url)) held.arrived = true;
      const ours = stillOurs(held);
      if (ours && held.arrived && drawsMonitor(held.window)) {
        missing = 0;
        if (place === 'opening') setPlace('away');
        return;
      }
      if (place === 'opening' && ours) {
        if (Date.now() - since > OPENING_MS) back('The new tab did not show the monitor, so it stays here.');
        return;
      }
      // Not drawing it, or gone somewhere else. A display that is joining
      // again draws none for a moment, so a few looks; then the monitor is
      // back here. `back` closes the tab only if it is still the display.
      missing += 1;
      if (missing >= GONE_LOOKS) {
        back(ours ? 'The monitor tab stopped showing this run, so the monitor is back here.' : 'The monitor tab is being used for something else, so the monitor is back here.');
      }
    }, LOOK_MS);
    return () => window.clearInterval(look);
  }, [place, back]);

  // No run to show (it has ended, or a new one is being set up), or this
  // page is going: the tab goes too, if it is still the display.
  useEffect(() => {
    if (!url) back(null);
  }, [url, back]);
  useEffect(() => {
    window.addEventListener('pagehide', release);
    return () => {
      window.removeEventListener('pagehide', release);
      release();
    };
  }, [release]);

  return { place, notice, open, showHere, dismiss: () => setNotice(null) };
}
