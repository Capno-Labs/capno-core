import type { ReleasedResult } from '../engine/types';

/**
 * Which results a student display has already shown on its Extras screen,
 * so that the others are announced as new (a badge on the Extras tab, a
 * "New result" button on the other screens).
 *
 * A result is known by its release id, the time it was sent and its name.
 * A new attempt on the same code (a Reset, "Run next student") numbers its
 * releases from the start again, so the controller tags the release ids it
 * sends with a random word of the attempt's own (`forDisplays`): a display
 * that missed the moment the list went empty, and is then sent the new
 * attempt's first result under the old one's name, at the same second, does
 * not take it for the one it showed last time. The display is sent nothing
 * more for this: no session id, nothing a learner could not already see.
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

/** Random hex, eight characters: one attempt's word for its results. */
export function attemptTag(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * A snapshot as the displays are sent it: each released result's id
 * prefixed with the attempt's tag. Only the copy on the wire changes; the
 * controller, its archive and a withdrawal go on using the engine's ids.
 */
export function forDisplays<S extends { results?: ReleasedResult[] }>(snapshot: S, tag: string): S {
  if (!snapshot.results || snapshot.results.length === 0) return snapshot;
  return { ...snapshot, results: snapshot.results.map((r) => ({ ...r, releaseId: `${tag}.${r.releaseId}` })) };
}
