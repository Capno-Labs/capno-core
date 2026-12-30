'use client';

import { useEffect, useReducer } from 'react';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { useAuthStore } from '@/lib/cloud/authStore';
import { onUploadsChange } from '@/lib/cloud/outbox';
import { programLabel } from '@/lib/cloud/programLabel';
import { usePrograms } from '@/lib/cloud/programs';
import { canOnlyCheck, learnArchived, mayClaim, uploadAgain, uploadState, type UploadState } from '@/lib/cloud/sessionCloud';
import type { ArchivedSession } from '@/lib/engine/types';
import { toast } from '@/lib/store/toastStore';
import { askedUpload } from './askedUpload';

function useUploadState(session: ArchivedSession): UploadState {
  const [, drawAgain] = useReducer((n: number) => n + 1, 0);
  useEffect(() => onUploadsChange(drawAgain), []);
  useAuthStore((s) => s.user);
  useAuthStore((s) => s.profile?.role);
  usePrograms();
  return uploadState(session);
}

/** Of one left by an older version, whether it arrived is not known. */
const titleOf = (state: NonNullable<UploadState>) =>
  ({ waits: 'Upload not confirmed yet', 'changes-wait': 'Latest changes not confirmed yet', 'changes-kept': 'Latest changes saved on this device only', unclaimed: 'Upload not confirmed', differs: 'Not the same as the archived copy' } as Partial<Record<string, string>>)[state] ?? 'Not uploaded';

function why(state: NonNullable<UploadState>, session: ArchivedSession): string {
  const program = session.program && programLabel(session.program);
  switch (state) {
    case 'no-program':
      return 'This device does not know which program it was run for, so it was not sent to any.';
    case 'ended':
      return `It was run for ${program ?? 'a program'}, and the account that ran it no longer has access there. It was not sent to any other program.`;
    case 'refused':
      return `${program ?? 'Your institution'} did not accept it from the account that ran it.`;
    case 'differs':
      return 'The institution archive has a copy of it that differs from this one: it was changed elsewhere, this copy is older, or the connection was lost as a change was sent. This one was not sent over it.';
    case 'waits':
      return 'There was no clear answer to the last try, so it may or may not have arrived. It is tried again by itself while the account that ran it is signed in here.';
    case 'changes-wait':
      return 'There was no clear answer when they were sent, so they may or may not have arrived. They are tried again by themselves while the account that ran it is signed in here.';
    case 'changes-kept':
      return 'The institution archive did not take them: it no longer has this session, or this account may not change it there. They are not tried again by themselves, and are on this device only.';
    case 'unclaimed':
      return canOnlyCheck(session)
        ? 'It has waited since before an update. This device does not know which account ran it, or for which program, so it is not sent by itself and cannot be sent to a program now. It may have arrived before the update: Debriefs can check the archive.'
        : 'It has waited since before an update. This device does not know which account ran it, so it is not sent by itself. If you ran it, say so in Debriefs.';
    case 'unheard':
      return 'This device has no record that it reached the institution archive.';
  }
}

/** Over a debrief that is on this device and not in the institution archive. */
export function NotUploaded({ session }: { session: ArchivedSession }) {
  const state = useUploadState(session);
  const user = useAuthStore((s) => s.user?.id);
  const role = useAuthStore((s) => s.profile?.role);
  // Once for each run that is opened, not for each change of it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void learnArchived(session), [session.sessionId, session.endedAtIso, user, role]);
  // `ClaimUpload` says it then, and has the button for it.
  if (!state || (state === 'unclaimed' && mayClaim(session))) return null;
  // With no program written down, another try would end the same way.
  const again = state !== 'waits' && state !== 'changes-wait' && state !== 'changes-kept' && state !== 'unclaimed' && state !== 'no-program' && session.facultyId === user;
  return (
    <div className="no-print" data-testid="not-uploaded" data-why={state}>
      <Callout tone="info" title={titleOf(state)}>
        <p>{why(state, session)} The debrief is on this device. Export JSON makes a copy you can keep elsewhere.</p>
        {again && (
          <Button
            size="sm"
            className="mt-2"
            onClick={() => {
              void askedUpload(session, user ?? null, () => {
                if (!uploadAgain(session)) toast('Not uploaded: the account that ran it is not signed in.', 'error');
              }, { replace: state === 'differs' });
            }}
          >
            {state === 'differs' ? 'Replace archived copy…' : 'Try again'}
          </Button>
        )}
      </Callout>
    </div>
  );
}

/** The same, on its line in the list. */
export function NotUploadedNote({ session }: { session: ArchivedSession }) {
  const state = useUploadState(session);
  return state && <p className="text-xs font-semibold text-muted">{titleOf(state)}</p>;
}
