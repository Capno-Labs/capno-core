/** The rule `FitMonitor.tsx` scales the run screen's monitor preview by: framework-free, so it tests in Node. */

/** A window the run screen fits (the `fit` variants in tailwind.config.ts). */
export const FITTED_WINDOW = 'screen and (min-width: 1024px) and (min-height: 640px)';

/**
 * The least the monitor preview is scaled to. Smaller, its numbers are too
 * small to read across a desk, and its column scrolls instead.
 */
export const LEAST_SCALE = 0.6;

/**
 * The scale that lets a monitor `natural` px tall fit `room` px: never
 * larger than the monitor is, never smaller than `LEAST_SCALE`.
 */
export function fittingScale(room: number, natural: number): number {
  if (!(natural > 0) || !(room > 0)) return 1;
  return Math.min(1, Math.max(LEAST_SCALE, room / natural));
}
