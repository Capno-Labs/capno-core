'use client';

import { useEffect, useReducer } from 'react';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { useAuthStore } from '@/lib/cloud/authStore';
import { onUploadsChange } from '@/lib/cloud/outbox';
import { programLabel } from '@/lib/cloud/programLabel';
import { usePrograms } from '@/lib/cloud/programs';
import { uploadAgain, uploadState, type UploadState } from '@/lib/cloud/sessionCloud';
import type { ArchivedSession } from '@/lib/engine/types';
import { toast } from '@/lib/store/toastStore';

function useUploadState(session: ArchivedSession): UploadState {
  const [, drawAgain] = useReducer((n: number) => n + 1, 0);
  useEffect(() => onUploadsChange(drawAgain), []);
  useAuthStore((s) => s.user);
  useAuthStore((s) => s.profile?.role);
  usePrograms();
  return uploadState(session);
}

function why(state: NonNullable<UploadState>, session: ArchivedSession): string {
  const program = session.program && programLabel(session.program);
  switch (state) {
    case 'no-program':
      return 'This device does not know which program it was run for, so it was not sent to any.';
    case 'ended':
      return `It was run for ${program ?? 'a program'}, and the account that ran it no longer has access there. It was not sent to any other program.`;
    case 'refused':
      return `${program ?? 'Your institution'} did not accept it from the account that ran it.`;
    case 'waits':
      return 'The last try did not get through. It is tried again by itself while the account that ran it is signed in here.';
    case 'unheard':
      return 'This device has no record that it reached the institution archive.';
  }
}

/** Over a debrief that is on this device and not in the institution archive. */
export function NotUploaded({ session }: { session: ArchivedSession }) {
  const state = useUploadState(session);
  const user = useAuthStore((s) => s.user?.id);
  if (!state) return null;
  // With no program written down, another try would end the same way.
  const again = state !== 'waits' && state !== 'no-program' && session.facultyId === user;
  return (
    <div className="no-print" data-testid="not-uploaded" data-why={state}>
      <Callout tone="info" title={state === 'waits' ? 'Not uploaded yet' : 'Not uploaded'}>
        <p>{why(state, session)} The debrief is on this device. Export JSON makes a copy you can keep elsewhere.</p>
        {again && (
          <Button
            size="sm"
            className="mt-2"
            onClick={() => {
              if (!uploadAgain(session)) toast('Not uploaded: the account that ran it is not signed in.', 'error');
            }}
          >
            Try again
          </Button>
        )}
      </Callout>
    </div>
  );
}

/** The same, on its line in the list. */
export function NotUploadedNote({ session }: { session: ArchivedSession }) {
  const state = useUploadState(session);
  return state && <p className="text-xs font-semibold text-muted">{state === 'waits' ? 'Not uploaded yet' : 'Not uploaded'}</p>;
}
