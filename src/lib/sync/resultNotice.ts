import type { ReleasedResult } from '../engine/types';

/**
 * Which results a student display has already shown on its Extras screen,
 * so that the others are announced as new (a badge on the Extras tab, a
 * "New result" button on the other screens).
 *
 * A result is known by its release id, the time it was sent and its name,
 * not its release id alone: a new attempt on the same code (a Reset, "Run
 * next student") numbers its releases from the start again, and a display
 * that stayed joined would otherwise take the new attempt's first result
 * for the one it showed last time. The display is sent nothing more for
 * this: no session id, nothing a learner could not already see.
 */
export function resultKey(result: Pick<ReleasedResult, 'releaseId' | 'atSec' | 'label'>): string {
  return `${result.releaseId}@${result.atSec}:${result.label}`;
}

/**
 * What the display has seen, after it has been sent `results`. When the
 * list is empty (a new attempt, or every result withdrawn) it forgets them
 * all; while it is showing the Extras screen it has seen every result on
 * it. Otherwise nothing changes, and the same set is handed back.
 */
export function seenAfter(
  seen: ReadonlySet<string>,
  results: readonly Pick<ReleasedResult, 'releaseId' | 'atSec' | 'label'>[],
  showingExtras: boolean,
): ReadonlySet<string> {
  if (results.length === 0) return seen.size === 0 ? seen : new Set();
  if (!showingExtras) return seen;
  const keys = results.map(resultKey);
  return keys.every((key) => seen.has(key)) ? seen : new Set([...seen, ...keys]);
}
