'use client';

import { create } from 'zustand';
import { pushSaved } from '../cloud/saveUnsaved';
import { amendment, type Amendment } from '../debrief/amend';
import type { ArchivedSession, FacultyNote } from '../engine/types';
import { useControllerStore } from './controllerStore';
import { getSession, idOfRun, unsaved, updateSession } from './sessionArchive';
import { toast } from './toastStore';

/** The notes of the record a late one went into: the session itself, which
 *  the run screen shows, has ended without it. */
const useEndedNotes = create<{ sessionId: string; endedAtIso: string | null; notes: FacultyNote[] }>(() => ({
  sessionId: '',
  endedAtIso: null,
  notes: [],
}));

/** The record kept of the run on screen, or undefined: it is not on this
 *  device. Ids are short, so once it is deleted another run can have its id:
 *  that one's record is never this one's. */
export function endedRecord(): ArchivedSession | undefined {
  const { sessionId, archivedEndIso } = useControllerStore.getState();
  if (archivedEndIso === null) return undefined;
  const record = getSession(idOfRun(sessionId, archivedEndIso));
  return record?.endedAtIso === archivedEndIso ? record : undefined;
}

/** The notes of the run on screen, with those added after it ended. */
export function useRunNotes(): FacultyNote[] | undefined {
  const ended = useEndedNotes();
  const sessionId = useControllerStore((s) => s.sessionId);
  const endedAtIso = useControllerStore((s) => s.archivedEndIso);
  const notes = useControllerStore((s) => s.snapshot?.notes);
  return notes && ended.sessionId === sessionId && ended.endedAtIso === endedAtIso ? ended.notes : notes;
}

/**
 * A note or a rating made on the run screen when the case has already ended
 * (its rules can end it while the instructor is still writing). The session
 * takes nothing more by then, and its record is kept: it goes into that, as
 * one made at the debrief does. Returns the record, or null when it was not
 * made, which is said.
 */
export function amendEnded(change: Amendment): ArchivedSession | null {
  let made = false;
  const { sessionId, archivedEndIso: endedAtIso, tryRun } = useControllerStore.getState();
  // A try has no record for it to go into.
  if (tryRun) {
    toast('Not kept: this was a try of your draft, and nothing of a try is saved.', 'info');
    return null;
  }
  const now = updateSession(endedRecord()?.sessionId ?? '', (current) => {
    if (current.endedAtIso !== endedAtIso) return null;
    const patch = amendment(current, change);
    made = patch !== null;
    return patch;
  });
  if (!now || !made) {
    toast('Not saved: the case has ended, and its record was changed or deleted in another tab. Look under Debriefs before you go on.', 'error');
    return null;
  }
  useEndedNotes.setState({ sessionId, endedAtIso, notes: now.snapshot.notes });
  if (unsaved(now.sessionId)) {
    useControllerStore.setState({
      archiveWarning: 'Not saved: this device could not store all of it. Open the debrief to export it or save it again.',
    });
  }
  pushSaved([now.sessionId]);
  return now;
}
