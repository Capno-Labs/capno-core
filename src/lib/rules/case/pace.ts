import { z } from 'zod';

/**
 * How a case squeezes real time courses into a teaching session. A time is
 * divided by `divideBy`, then held to no more than `longestSec` and no less
 * than `shortestSec`. A time of zero stays zero.
 *
 * A pace is a teaching choice, so none is built in: a host offers the paces
 * a case may name (`CompileOptions.paces`), or a case writes its own out.
 * A host's pace may hold more than these three numbers for its own kind of
 * patient. It is handed on to that patient whole.
 */
export interface Pace {
  divideBy: number;
  longestSec: number;
  shortestSec: number;
}

/** A pace a case writes out in full. Anything more it holds is kept. */
export const paceSchema = z
  .object({
    divideBy: z.number().finite().positive(),
    longestSec: z.number().finite().positive(),
    shortestSec: z.number().finite().nonnegative(),
  })
  .passthrough();

/** A time at a pace. Arithmetic only: with no pace, the time itself. */
export function paced(sec: number, pace?: Pace): number {
  if (!pace || sec === 0) return sec;
  return Math.min(pace.longestSec, Math.max(pace.shortestSec, sec / pace.divideBy));
}
