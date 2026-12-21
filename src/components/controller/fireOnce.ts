import { useControllerStore } from '@/lib/store/controllerStore';

/** A second press for the same event within this long is the first one again. */
const AGAIN_MS = 1500;

let last: { run: string; eventId: string; at: number } | null = null;

/**
 * Fires an event that has not fired yet, once, however many presses arrive
 * for it: the bar, the N key and the Now view all fire through this. The
 * screen learns that an event has fired a moment after the press (at once
 * on a case run by hand, at the session's next step on a run with rules),
 * and until then it still offers it. Firing an event again on purpose is
 * the event list's and the script's "again".
 */
export function fireOnce(eventId: string): void {
  const { sessionId, triggerEvent } = useControllerStore.getState();
  const at = performance.now();
  if (last && last.run === sessionId && last.eventId === eventId && at - last.at < AGAIN_MS) return;
  last = { run: sessionId, eventId, at };
  triggerEvent(eventId);
}
