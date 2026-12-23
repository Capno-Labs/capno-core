import type { ArchivedSession } from '../engine/types';
import { runIdOf } from '../store/archiveStorage';
import { deleteSession, dropUnsaved, getSession, listSessions, saveUnsaved, unsaved } from '../store/sessionArchive';
import { drain, enqueue, unqueue, uploadsAs } from './outbox';
import { sessionWasPushed } from './sessionCloud';

/** Sessions saved on this device late go to the institution's archive as any
 *  saved session does: the first try may have found nowhere to queue. One run
 *  with nobody signed in is nobody's upload, and does not become that of
 *  whoever is in by now. */
export function pushSaved(sessionIds: string[]): void {
  if (sessionIds.length === 0 || !uploadsAs()) return;
  for (const id of sessionIds) {
    const session = getSession(id);
    if (session && (session.facultyId || sessionWasPushed(session))) enqueue('session', id);
  }
  void drain();
}

/** The instructor asks for this one to be saved: whether it is now. `over`:
 *  this copy was chosen over the one another tab left. */
export function saveSessionAgain(sessionId: string, options?: { over?: boolean }): boolean {
  pushSaved(saveUnsaved(sessionId, options));
  return unsaved(sessionId) === null;
}

/** The saved copy was chosen over this one: the institution's archive may
 *  have been sent this one, so it is sent the saved one again. */
export function takeSavedCopy(sessionId: string): void {
  const session = getSession(sessionId);
  dropUnsaved(sessionId);
  if (getSession(sessionId)) pushSaved([sessionId]);
  else notSent(session);
}

/** Delete a session from this device, and what of it waits to be sent: a
 *  backup of it opened later is not sent unasked. What there is room to save
 *  now is sent. False when the device refused. */
export function deleteHere(sessionId: string): boolean {
  const session = getSession(sessionId);
  const recovered = deleteSession(sessionId);
  if (recovered === null) return false;
  notSent(session);
  pushSaved(recovered);
  return true;
}

/** Nothing is left here of this session, unless another copy of it is. */
function notSent(session: ArchivedSession | undefined): void {
  if (!session || listSessions().some((s) => runIdOf(s) === runIdOf(session))) return;
  unqueue('session', runIdOf(session));
}
