import { cloudEligible, drain, enqueue } from './outbox';
import './sessionCloud'; // registers the session push handler
import { unsaved, saveUnsaved } from '../store/sessionArchive';

/** Sessions saved on this device late go to the institution's archive as any
 *  saved session does: the first try may have found nowhere to queue. */
export function pushSaved(sessionIds: string[]): void {
  if (sessionIds.length === 0 || !cloudEligible()) return;
  for (const id of sessionIds) enqueue('session', id);
  void drain();
}

/** The instructor asks for this one to be saved: whether it is now. `over`:
 *  this copy was chosen over the one another tab left. */
export function saveSessionAgain(sessionId: string, options?: { over?: boolean }): boolean {
  pushSaved(saveUnsaved(sessionId, options));
  return unsaved(sessionId) === null;
}
