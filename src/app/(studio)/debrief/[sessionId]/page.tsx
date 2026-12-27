'use client';

import { useParams, usePathname } from 'next/navigation';
import { useEffect, useReducer, useState } from 'react';
import { FacultyGate } from '@/components/FacultyGate';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { PageSkeleton } from '@/components/ui/Skeleton';
import { ClaimUpload } from '@/components/debrief/ClaimUpload';
import { NotUploaded } from '@/components/debrief/NotUploaded';
import { DebriefDeck } from '@/components/debrief/DebriefDeck';
import { DebriefReport, type DebriefAmend } from '@/components/debrief/DebriefReport';
import { NotSaved } from '@/components/debrief/NotSaved';
import { Eyebrow } from '@/components/ui/PageHead';
import { isCloudFaculty, useAuthStore } from '@/lib/cloud/authStore';
import { pushSaved } from '@/lib/cloud/saveUnsaved';
import { amendment, type Amendment } from '@/lib/debrief/amend';
import { DECK_COPY } from '@/lib/debrief/deckCopy';
import { downloadJson } from '@/lib/download';
import type { ArchivedSession } from '@/lib/engine/types';
import { archiveReadable, debriefHref, getRun, getSession, onArchiveChange, updateSession } from '@/lib/store/sessionArchive';
import { serializeSessions } from '@/lib/store/sessionExport';
import { toast } from '@/lib/store/toastStore';

/** Said when a change was not made because another tab had changed the same
 *  thing. The others say it beside what was typed. */
const CHANGED_ELSEWHERE: Partial<Record<Amendment['kind'], string>> = {
  action: 'Not changed: this action was marked in another tab. It is shown as it is now; change it again if you want.',
  rate: 'Not changed: this was rated in another tab. It is shown as it is now; change it again if you want.',
  'delete-note': 'Not deleted: this note was changed or deleted in another tab. The notes are shown as they are now.',
  subjects: 'Not changed: these names were changed in another tab. Yours are still in the box: Enter there saves them, Escape lets them go.',
  'rated-by': 'Not changed: this name was changed in another tab. Yours is still in the box: Enter there saves it, Escape lets it go.',
};

export default function DebriefSessionPage() {
  // By the address, which can have changed under the page (below): going back
  // to it brings the address back, and the parameter it was opened with.
  const opened = useParams<{ sessionId: string }>().sessionId;
  const inAddress = /\/debrief\/([^/]+)\/?$/.exec(usePathname())?.[1];
  const params = { sessionId: inAddress ? decodeURIComponent(inAddress) : opened };
  const [session, setSession] = useState<ArchivedSession | null | undefined>(undefined);
  /** The run asked for is not here, and another with its short id is. */
  const [gone, setGone] = useState(false);
  const [presenting, setPresenting] = useState(false);
  const archives = useAuthStore((s) => s.status === 'signed_in' && isCloudFaculty());

  /** What the address asks for. One from the list says which run it meant
   *  (`debriefHref`). */
  const asked = () => {
    const ended = new URLSearchParams(window.location.search).get('ended');
    return ended === null ? getSession(params.sessionId) : getRun(params.sessionId, ended);
  };

  useEffect(() => {
    const found = asked();
    // It has another id by now: the address follows, or a reload finds nothing.
    if (found && found.sessionId !== params.sessionId) window.history.replaceState(null, '', debriefHref(found));
    setGone(!found && getSession(params.sessionId) !== undefined);
    setSession(found ?? null);
    // `asked` reads the address.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.sessionId]);

  /** The session shown, as this device has it by now, or undefined. Another
   *  run with its short id is not it. */
  const asItIs = () => (session ? getRun(session.sessionId, session.endedAtIso) : asked());

  // Another tab changed it: show that. One deleted there stays on the page,
  // and what is typed here with it.
  const [, drawAgain] = useReducer((n: number) => n + 1, 0);
  useEffect(
    () =>
      onArchiveChange(() => {
        const now = asItIs();
        if (now) {
          setSession(now);
          // It waits to be saved, and another run came with its id. The address
          // follows without a new page, which would drop what is being typed.
          if (now.sessionId !== session?.sessionId) window.history.replaceState(null, '', debriefHref(now));
        }
        drawAgain();
      }),
  );

  if (session === undefined) return <PageSkeleton kind="report" />;

  // Amended sessions re-push to the institution archive: an update of the row
  // this device created, never a new row (a deleted session stays deleted).
  const repush = (sessionId: string) => pushSaved([sessionId]);

  /** Post-hoc changes: each is made to the session as it is saved by then,
   *  so that what another tab changed of it stays. */
  const amend: DebriefAmend | undefined = session
    ? (change) => {
        let result = 'gone' as 'kept' | 'changed-elsewhere' | 'gone';
        const now = updateSession(session.sessionId, (current) => {
          // Another session with this one's short id is not the one shown.
          if (current.endedAtIso !== session.endedAtIso) return null;
          const patch = amendment(current, change);
          result = patch ? 'kept' : 'changed-elsewhere';
          return patch;
        });
        // The archive no longer having it, or not being readable, is the one
        // way a change is not kept at all.
        if (!now || result === 'gone') {
          toast('Not changed: this session could not be read from this device. It may have been deleted in another tab.', 'error');
          return false;
        }
        setSession(now);
        if (result === 'changed-elsewhere') {
          toast(CHANGED_ELSEWHERE[change.kind] ?? 'Not changed yet: it was changed in another tab, and is shown as it is now.', 'error');
          return false;
        }
        // Ratings stay on this device.
        if (!['rate', 'subjects', 'rated-by'].includes(change.kind)) repush(now.sessionId);
        return true;
      }
    : undefined;

  if (session === null) {
    return (
      <FacultyGate>
        <EmptyState
          icon="debrief"
          title={archiveReadable() ? 'Debrief not found.' : 'This debrief cannot be read.'}
          body={
            gone ? (
              <>
                This debrief is no longer on this device: it was deleted, here or in another tab. Another session
                has its code, “{params.sessionId}”, and is listed in Debriefs.
              </>
            ) : archiveReadable() ? (
              <>
                Session “{params.sessionId}” is not on this device. Reports live in the browser that
                ran the session — or in the institution archive when you are signed in.
              </>
            ) : (
              <>
                The debriefs saved on this device cannot be read, so whether session “{params.sessionId}”
                is among them is not known. None has been changed or deleted. Debriefs says what can be done.
              </>
            )
          }
          action={
            <Button variant="primary" href="/debrief" arrow>
              All debriefs
            </Button>
          }
        />
      </FacultyGate>
    );
  }

  const runNextHref = `/faculty/run/${session.scenario.id}?code=${session.sessionCode ?? session.sessionId}`;

  return (
    <FacultyGate>
      <div className="mx-auto max-w-4xl space-y-4">
        <NotSaved sessionId={session.sessionId} onChange={() => setSession(asItIs() ?? null)} />
        <NotUploaded session={session} />
        <ClaimUpload session={session} onClaimed={setSession} />
        <header className="no-print card flex flex-wrap items-center justify-between gap-x-6 gap-y-4 !p-5">
          <div className="min-w-0">
            <div className="mb-1.5">
              <Eyebrow>Session report</Eyebrow>
            </div>
            <p className="truncate text-2xl font-bold tracking-[-0.02em]">
              {session.scenario.title}
            </p>
            <p className="mt-1 text-xs text-muted">
              Completed {new Date(session.endedAtIso).toLocaleString()} ·{' '}
              {Math.floor(session.snapshot.elapsedSec / 60)} min · session {session.sessionId}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              icon="fullscreen"
              onClick={() => setPresenting(true)}
              title="Walk the room through the debrief, one card at a time"
            >
              Start debrief
            </Button>
            <Button
              variant="secondary"
              icon="play"
              href={runNextHref}
              title="Relaunch this scenario fresh on the same session code — connected student displays reconnect without re-joining"
            >
              Run next student
            </Button>
            <Button variant="secondary" icon="print" onClick={() => window.print()}>
              Export PDF
            </Button>
            <Button
              variant="secondary"
              icon="download"
              onClick={() =>
                downloadJson(`capno-session-${session.sessionId}.json`, serializeSessions([session]))
              }
            >
              Export JSON
            </Button>
          </div>
        </header>
        <DebriefReport session={session} amend={amend} ratings={archives ? 'here-only' : 'here'} />
      </div>
      <DebriefDeck
        session={session}
        open={presenting}
        onClose={() => setPresenting(false)}
        onAddTakeaway={(text) =>
          amend?.({
            kind: 'add-note',
            note: {
              t: session.snapshot.elapsedSec,
              text: `${DECK_COPY.takeaways.notePrefix}${text}`,
              postHoc: true,
            },
          })
        }
        endActions={
          <Button variant="primary" icon="play" href={runNextHref}>
            Run next student
          </Button>
        }
      />
    </FacultyGate>
  );
}
