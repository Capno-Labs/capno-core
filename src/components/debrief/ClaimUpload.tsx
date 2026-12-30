'use client';

import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { useAuthStore } from '@/lib/cloud/authStore';
import { usePrograms } from '@/lib/cloud/programs';
import { claimSession, mayClaim, sessionCloudId } from '@/lib/cloud/sessionCloud';
import type { ArchivedSession } from '@/lib/engine/types';
import { getSession } from '@/lib/store/sessionArchive';
import { toast } from '@/lib/store/toastStore';
import { askedUpload } from './askedUpload';

/** A session of which it is not known whose it is goes to nobody's archive by
 *  itself. Whoever ran it can say so; left alone, it stays on this device. */
export function ClaimUpload({ session, onClaimed }: { session: ArchivedSession; onClaimed: (now: ArchivedSession) => void }) {
  const user = useAuthStore((s) => s.user);
  useAuthStore((s) => s.profile?.role);
  usePrograms(); // where there are any, it is not offered
  const by = mayClaim(session);
  if (!by || by !== user?.id) return null;
  return (
    <div className="no-print" data-testid="claim-upload">
      <Callout tone="info" title="This session is on this device only">
        <p>
          This device does not know which account ran it, so it was not uploaded. If you ran it, you can send it to your
          institution under {user.email}.
        </p>
        <Button
          size="sm"
          className="mt-2"
          onClick={() => {
            void askedUpload(session, by, () => {
              const now = claimSession(session, by);
              if (now) onClaimed(now);
              else toast('Not uploaded: the account or the session has changed since this was shown. Reload the page.', 'error');
            }).then(() => {
              const now = getSession(session.sessionId);
              if (now && sessionCloudId(now) === sessionCloudId(session) && now.facultyId === by) onClaimed(now);
            });
          }}
        >
          I ran it: upload it
        </Button>
      </Callout>
    </div>
  );
}
