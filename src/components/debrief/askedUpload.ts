'use client';

import { compareArchived, lookUp, noteSame, replaceArchived, stillHere, type LookedUp, type Replaced } from '@/lib/cloud/sessionCloud';
import type { ArchivedSession } from '@/lib/engine/types';
import { confirmDialog } from '@/lib/store/dialogStore';
import { toast } from '@/lib/store/toastStore';

const LOOKED_UP: Record<LookedUp, string> = {
  found: 'is in the institution archive under your account. Nothing was changed. The copy on this device can differ from it.',
  other: 'is in the institution archive under another account or program. Nothing was changed.',
  none: 'was not found among the archived sessions your account can see. It stays on this device.',
  unknown: 'could not be checked: there was no clear answer from the institution archive. Nothing was changed. Try again later.',
};
const REPLACED: Record<Replaced, string> = {
  replaced: 'was uploaded: this device’s copy replaced the archived one.',
  changed: 'was not sent: this copy, the archived one or the account has changed since you were asked. Nothing was replaced. Look again before you decide.',
  gone: 'was not sent: it is no longer in the institution archive, and it was not put back. It stays on this device.',
  unknown: 'may not have been replaced: there was no clear answer from the institution archive. It is not tried again by itself. Check the connection, then try again.',
};
const say = (session: ArchivedSession, what: string) => toast(`Session ${session.sessionId} ${what}`);

/** Looks, says what the archive answered, and changes nothing. */
export async function checkArchive(session: ArchivedSession, by: string | null): Promise<LookedUp> {
  const answer = by ? await lookUp(session, by) : 'unknown';
  say(session, LOOKED_UP[answer]);
  return answer;
}

/**
 * An upload somebody asks for, of a session this device cannot say has not
 * arrived. It is looked for first. Where the archive has another copy, that is
 * replaced after a yes, at once, or not at all (`replaceArchived`). Where it
 * has none, `send` queues it, and what is queued never replaces anything.
 * With no clear answer nothing is sent. `replace`: only for what is there.
 */
export async function askedUpload(session: ArchivedSession, by: string | null, send: () => void, { replace = false } = {}): Promise<void> {
  if (session.facultyId && session.facultyId !== by) {
    say(session, 'is another account’s. Nothing was sent. That account can upload it, signed in on this device.');
    return;
  }
  const compared = by ? await compareArchived(session, by) : null;
  if (!compared) {
    say(session, by ? REPLACED.changed : LOOKED_UP.unknown);
    return;
  }
  const { is } = compared;
  if (is === 'unknown' || is === 'other' || (replace && is === 'none')) {
    say(session, LOOKED_UP[is]);
    return;
  }
  if (is === 'same') {
    say(session, noteSame(compared) ? 'is in the institution archive already, the same as here.' : REPLACED.changed);
    return;
  }
  if (is === 'none') {
    if (stillHere(compared)) send();
    else say(session, REPLACED.changed);
    return;
  }
  const yes = await confirmDialog({
    title: 'Replace the archived copy?',
    body: `Session ${session.sessionId} is already in the institution archive, and differs from this device’s copy. This copy would replace what is there, including learner names, the score and changes made since. The archived copy cannot be brought back. If you are not sure, cancel and compare the two in Debriefs.`,
    confirmLabel: 'Replace archived copy',
    tone: 'danger',
  });
  if (yes) say(session, REPLACED[await replaceArchived(compared)]);
}
