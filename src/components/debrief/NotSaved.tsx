'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { saveSessionAgain, takeSavedCopy } from '@/lib/cloud/saveUnsaved';
import { confirmDialog } from '@/lib/store/dialogStore';
import { unsaved, type UnsavedKind } from '@/lib/store/sessionArchive';
import { toast } from '@/lib/store/toastStore';

const TITLE: Record<UnsavedKind, string> = {
  new: 'This session is not saved on this device',
  changes: 'The latest changes to this session are not saved',
  'changed-elsewhere': 'This session was also changed in another tab',
  'deleted-elsewhere': 'The saved copy of this session is gone',
};

const NO_ROOM = 'This browser could not store';
const MAKE_ROOM = 'To make room, delete old sessions under Debriefs in this tab, then save again.';

/** What of a debrief is not saved on this device, and the way back. */
export function NotSaved({ sessionId, onChange }: { sessionId: string; onChange: () => void }) {
  // Read as the page draws. A press can leave the page's session as it was
  // and this changed, so it draws again by itself.
  const [, setPressed] = useState(0);
  const state = unsaved(sessionId);
  if (!state) return null;
  const { kind, where } = state;
  const lostWhen =
    where === 'tab'
      ? 'kept in this tab: a reload keeps it, and closing the tab loses it.'
      : 'on this page only: a reload or closing the tab loses it.';

  const drawn = () => {
    setPressed((n) => n + 1);
    onChange();
  };
  /** Another tab may have changed or deleted the session since this was
   *  drawn: the press was then for what is no longer so. */
  const stands = () => {
    if (unsaved(sessionId)?.kind === kind) return true;
    drawn();
    return false;
  };
  const save = (over: boolean) => {
    if (!stands()) return;
    if (saveSessionAgain(sessionId, { over })) toast('Saved on this device', 'success');
    else toast('Still not stored on this device. Export it, or delete old sessions first.', 'error');
    drawn();
  };
  const drop = async () => {
    if (
      kind === 'deleted-elsewhere' &&
      !(await confirmDialog({
        title: 'Delete this session?',
        body: 'This copy is the only one left on this device.',
        confirmLabel: 'Delete session',
        tone: 'danger',
      }))
    )
      return;
    if (!stands()) return;
    takeSavedCopy(sessionId);
    drawn();
  };

  const says: Record<UnsavedKind, string> = {
    new: `${NO_ROOM} it: its storage is full or blocked. It is ${lostWhen} Export it as JSON now. ${MAKE_ROOM} You can run the next student meanwhile, in this tab.`,
    changes: `The session is saved as it was before them. ${NO_ROOM} the changes: its storage is full or blocked. What you see here is ${lostWhen} ${MAKE_ROOM}`,
    'changed-elsewhere': `What you see here has changes that were not saved, and the saved copy has others. This device keeps one of the two. If you are not sure, export this one as JSON first. This one is ${lostWhen}`,
    'deleted-elsewhere': `It was deleted in another tab, or cleared from this browser. What you see here is ${lostWhen}`,
  };

  return (
    <Callout
      tone="danger"
      title={TITLE[kind]}
      className="no-print"
      actions={
        kind === 'changed-elsewhere' || kind === 'deleted-elsewhere' ? (
          <>
            <Button variant="secondary" onClick={() => save(true)}>
              Save this copy
            </Button>
            <Button variant="secondary" onClick={() => void drop()}>
              {kind === 'changed-elsewhere' ? 'Use the saved copy' : 'Delete it'}
            </Button>
          </>
        ) : (
          <Button variant="secondary" onClick={() => save(false)}>
            Save again
          </Button>
        )
      }
    >
      <span data-unsaved={kind} data-unsaved-where={where}>
        {says[kind]}
      </span>
    </Callout>
  );
}
