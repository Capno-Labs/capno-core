/**
 * Which session, if any, is a try of a draft (`tryRun.ts`, and `tryRun` in
 * the controller store). What a run keeps in the tab beside itself (the
 * ratings being made, the lines ticked) asks here before it writes: a
 * try's stay in the page's memory, so the tab keeps nothing of a try and a
 * run it had kept keeps what was its own. Set by the controller store as
 * it loads a case, and by nothing else.
 */
let tried: string | null = null;

export function noteTry(sessionId: string | null): void {
  tried = sessionId;
}

export const isTry = (sessionId: string): boolean => tried !== null && tried === sessionId;

/** Whether the session this page is running is a try. */
export const aTryIsOn = (): boolean => tried !== null;
