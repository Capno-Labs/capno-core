'use client';

import { cloudEligible, drain, enqueue } from '../cloud/outbox';
import { amendment, type Amendment } from '../debrief/amend';
import type { ArchivedSession } from '../engine/types';
import { useControllerStore } from './controllerStore';
import { updateSession } from './sessionArchive';
import { toast } from './toastStore';

/**
 * A note or a rating made on the run screen when the case has already ended
 * (its rules can end it while the instructor is still writing). The session
 * takes nothing more by then, and its record is kept: it goes into that, as
 * one made at the debrief does. Returns the record, or null when it was not
 * made, which is said.
 */
export function amendEnded(change: Amendment): ArchivedSession | null {
  let made = false;
  const now = updateSession(useControllerStore.getState().sessionId, (current) => {
    const patch = amendment(current, change);
    made = patch !== null;
    return patch;
  });
  if (!now || !made) {
    toast('Not saved: the case has ended, and its record was changed or deleted in another tab. Open the debrief to see it.', 'error');
    return null;
  }
  if (cloudEligible()) {
    enqueue('session', now.sessionId);
    void drain();
  }
  return now;
}
