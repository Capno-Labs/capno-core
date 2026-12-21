'use client';

import { createContext, useContext } from 'react';

/**
 * Where a monitor draws what opens over it (its alarm setup), when the box
 * it is drawn in says so. The run screen scales its monitor preview down
 * to fit a short window (`FitMonitor`), and a panel to be pressed with a
 * finger must not shrink with it: the preview hands it an element of its
 * own, over the scaled monitor and at full size. Anywhere else (a student
 * display, the solo page) there is none, and the panel opens inside the
 * monitor as it always has.
 */
export const MonitorOverlayHost = createContext<HTMLElement | null>(null);

export function useMonitorOverlayHost(): HTMLElement | null {
  return useContext(MonitorOverlayHost);
}
