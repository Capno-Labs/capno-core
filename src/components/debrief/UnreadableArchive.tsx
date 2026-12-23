'use client';

import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { downloadJson } from '@/lib/download';
import { unreadableArchive } from '@/lib/store/archiveStorage';
import { confirmDialog } from '@/lib/store/dialogStore';
import { deleteUnreadableArchive } from '@/lib/store/sessionArchive';

/** The saved debriefs are there and cannot be read, or the browser gives
 *  none: said, with a copy to keep and, only when asked for, a new start. */
export function UnreadableArchive({ onDeleted }: { onDeleted: (saved: string[]) => void }) {
  const stored = unreadableArchive();
  const startAgain = async () => {
    const ok = await confirmDialog({
      title: 'Delete what cannot be read?',
      body: 'Every debrief saved on this device before now is deleted, and new ones can be saved again. Download the file first: a debrief may still be recovered from it. This cannot be undone.',
      confirmLabel: 'Delete and start again',
      tone: 'danger',
    });
    if (ok) onDeleted(deleteUnreadableArchive());
  };
  return (
    <Callout
      tone="danger"
      title="The debriefs saved on this device cannot be read"
      actions={
        stored !== null && (
          <>
            <Button
              variant="secondary"
              icon="download"
              onClick={() => downloadJson(`capno-unreadable-${new Date().toISOString().slice(0, 10)}.txt`, stored)}
            >
              Download the file
            </Button>
            <Button variant="secondary" onClick={() => void startAgain()}>
              Delete and start again
            </Button>
          </>
        )
      }
    >
      They have not been changed or deleted, and nothing is written over them.{' '}
      {stored === null
        ? 'This browser is not giving the page its storage: check that it may keep data for this site, then reload.'
        : 'Part of what is stored is damaged.'}{' '}
      Until this is settled, a session that ends is kept in its tab only: export it as JSON before you close the tab.
    </Callout>
  );
}
