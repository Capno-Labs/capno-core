import { useControllerStore } from '@/lib/store/controllerStore';

/** A second press for the same event within this long is the first one again. */
const AGAIN_MS = 1500;
/** A press this soon after the next event changed was meant for the one before. */
const CHANGED_MS = 400;

let last: { run: string; eventId: string; at: number } | null = null;
let changedAt = -Infinity;

/**
 * Fires an event that has not fired yet, once, however many presses arrive
 * for it: every control that offers such an event fires it through this.
 * The screen learns that an event has fired a moment after the press (at
 * once on a case run by hand, at the session's next step on a run with
 * rules), and until then it still offers it. Firing an event again on
 * purpose is the event list's and the script's "again".
 */
export function fireOnce(eventId: string): void {
  const { sessionId, triggerEvent } = useControllerStore.getState();
  const at = performance.now();
  if (last && last.run === sessionId && last.eventId === eventId && at - last.at < AGAIN_MS) return;
  last = { run: sessionId, eventId, at };
  triggerEvent(eventId);
}

/** The bar says so when the event it shows as next has changed. */
export function nextHasChanged(): void {
  changedAt = performance.now();
}

/** Whether a press now was meant for what the bar showed before. */
export function nextJustChanged(): boolean {
  return performance.now() - changedAt < CHANGED_MS;
}

/**
 * Fires the next event: the bar's Fire and the N key. Not in the instant
 * after the next event changed (a doubled press, or an event that fired by
 * itself as the finger came down): that press was for the one before.
 */
export function fireNext(eventId: string): void {
  if (nextJustChanged()) return;
  // On a run with rules an event fires at the session's next step, and a
  // paused session takes none: the one pressed before is still waiting, and
  // what the bar offers is not up to date. The press lets it go ahead.
  const { sessionId, snapshot, start } = useControllerStore.getState();
  if (snapshot?.status === 'paused' && last?.run === sessionId && !snapshot.firedEventIds.includes(last.eventId)) {
    start();
    return;
  }
  fireOnce(eventId);
}
