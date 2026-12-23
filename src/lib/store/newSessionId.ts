import { generateSessionId } from '../engine/engine';
import { find, readStored } from './archiveStorage';
import { readAside } from './unsavedSessions';

/**
 * An id for a new session that no session on this device has. Ids are four
 * characters, and the archive keeps one session to an id: one that came up
 * again would put the new session in the place of the old.
 */
export function newSessionId(): string {
  return freeSessionId(generateSessionId());
}

/**
 * The id to keep a session under as it ends: its own, unless a session here
 * already has it. A duplicate of the tab brings back the same run, and each
 * of the two can be ended: both are kept.
 */
export function freeSessionId(id: string): string {
  const stored = readStored() ?? [];
  const taken = (one: string) => find(stored, one) || readAside().some((e) => e.session.sessionId === one);
  let free = id;
  while (taken(free)) free = generateSessionId();
  return free;
}
