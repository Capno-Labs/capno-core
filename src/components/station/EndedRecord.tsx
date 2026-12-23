'use client';

import { useState } from 'react';
import { saveSessionAgain } from '@/lib/cloud/saveUnsaved';
import { useControllerStore } from '@/lib/store/controllerStore';
import { idOfRun, listUnsaved, unsaved } from '@/lib/store/sessionArchive';

/** What the record of the run on screen is kept under by now. */
function useRecordId(sessionId: string): string {
  const endedAtIso = useControllerStore((s) => s.archivedEndIso);
  return endedAtIso === null ? sessionId : idOfRun(sessionId, endedAtIso);
}

/**
 * Where the record is of a case that ended with nobody at the controls:
 * `saved` says it when it is on this device. When the device could not store
 * it, that is said here, as no instructor is on a screen that would.
 */
export function EndedRecord({ sessionId: ranAs, saved }: { sessionId: string; saved: string }) {
  const sessionId = useRecordId(ranAs);
  const [tries, setTries] = useState(0);
  if (!unsaved(sessionId)) return <>{saved}</>;
  return (
    <span data-testid="record-not-saved">
      <strong className="text-red">The record is not saved: this device could not store it.</strong> It is in this tab
      only. Leave the tab as it is and tell your instructor.{' '}
      <button
        className="btn-secondary btn-sm"
        onClick={() => {
          saveSessionAgain(sessionId);
          setTries(tries + 1);
        }}
      >
        Save again
      </button>
      {tries > 0 && <span role="status"> Still not saved.</span>}
    </span>
  );
}

/** Records of cases that ended here before this one and are not saved, or not
 *  with their latest changes: said on the cards of the next, as long as it
 *  is so. */
export function EarlierRecords({ sessionId: ranAs }: { sessionId: string }) {
  const sessionId = useRecordId(ranAs);
  const [tries, setTries] = useState(0);
  const earlier = listUnsaved().filter((id) => id !== sessionId);
  if (earlier.length === 0) return null;
  const whole = earlier.filter((id) => ['new', 'deleted-elsewhere'].includes(unsaved(id)?.kind ?? '')).length;
  return (
    <p className="text-sm text-ink-2" data-testid="earlier-not-saved">
      <strong className="text-red">
        {whole === 0
          ? 'Changes to the record of a case run before are not saved'
          : whole === 1
            ? 'The record of a case run before is not saved'
            : `The records of ${whole} cases run before are not saved`}
      </strong>{' '}
      and {whole === 1 ? 'is' : 'are'} in this tab only. Leave the tab open and tell your instructor.{' '}
      <button
        className="btn-secondary btn-sm"
        onClick={() => {
          for (const id of earlier) saveSessionAgain(id);
          setTries(tries + 1);
        }}
      >
        Save again
      </button>
      {tries > 0 && <span role="status"> Still not saved: your instructor can settle it under Debriefs, in this tab.</span>}
    </p>
  );
}
