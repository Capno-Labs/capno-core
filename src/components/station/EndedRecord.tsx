'use client';

import { useState } from 'react';
import { saveSessionAgain } from '@/lib/cloud/saveUnsaved';
import { unsaved } from '@/lib/store/sessionArchive';

/**
 * Where the record is of a case that ended with nobody at the controls:
 * `saved` says it when it is on this device. When the device could not store
 * it, that is said here, as no instructor is on a screen that would.
 */
export function EndedRecord({ sessionId, saved }: { sessionId: string; saved: string }) {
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
