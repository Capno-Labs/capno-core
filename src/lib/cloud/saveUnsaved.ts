import type { ArchivedSession } from '../engine/types';
import { runIdOf } from '../store/archiveStorage';
import { deleteSession, dropUnsaved, getSession, listSessions, saveUnsaved, unsaved } from '../store/sessionArchive';
import { drain, enqueue, forgetPrints, nameRows, unqueue } from './outbox';
import { sessionWasPushed } from './sessionCloud';

/** Sessions saved on this device late, or changed after their end, go to the
 *  institution's archive as any saved session does: the first try may have
 *  found nowhere to queue. One of which it is not known whose it is does not
 *  become that of whoever is in by now, or changes it: it waits for somebody
 *  to say so (`claimSession`). */
export function pushSaved(sessionIds: string[]): void {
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
  nameRows(); // while it is here
  dropUnsaved(sessionId);
  if (getSession(sessionId)) pushSaved([sessionId]);
  else notSent(session);
}

/** Delete a session from this device, and what of it waits to be sent: a
 *  backup of it opened later is not sent unasked. What there is room to save
 *  now is sent. False when the device refused. */
export function deleteHere(sessionId: string): boolean {
  const session = getSession(sessionId);
  nameRows(); // while it is here
  const recovered = deleteSession(sessionId);
  if (recovered === null) return false;
  notSent(session);
  pushSaved(recovered);
  return true;
}

/** These came from a backup file: what was known of the archive's copy was
 *  known for another copy than this. */
export function cameFromBackup(sessions: ArchivedSession[]): void {
  sessions.forEach((s) => forgetPrints(runIdOf(s)));
}

/** Nothing is left here of this session, unless another copy of it is. */
function notSent(session: ArchivedSession | undefined): void {
  if (!session) return;
  // It can have been known for the one that is gone.
  forgetPrints(runIdOf(session));
  if (listSessions().some((s) => runIdOf(s) === runIdOf(session))) return;
  unqueue('session', runIdOf(session));
}
