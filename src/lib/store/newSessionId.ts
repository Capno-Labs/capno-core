import { generateSessionId } from '../engine/engine';
import { find, readStored } from './archiveStorage';
import { readAside } from './unsavedSessions';

/**
 * An id for a new session that no session on this device has. Ids are four
 * characters, and the archive keeps one session to an id: one that came up
 * again would put the new session in the place of the old.
 */
export function newSessionId(): string {
  const stored = readStored() ?? [];
  const taken = (id: string) => find(stored, id) || readAside().some((e) => e.session.sessionId === id);
  let id = generateSessionId();
  while (taken(id)) id = generateSessionId();
  return id;
}
