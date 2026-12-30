'use client';

import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { FacultyGate } from '@/components/FacultyGate';
import { NotUploadedNote } from '@/components/debrief/NotUploaded';
import { UploadsWaiting } from '@/components/debrief/UploadsWaiting';
import { UnreadableArchive } from '@/components/debrief/UnreadableArchive';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Menu, MenuItem } from '@/components/ui/Menu';
import { PageHead } from '@/components/ui/PageHead';
import { Skeleton } from '@/components/ui/Skeleton';
import { useAuthStore } from '@/lib/cloud/authStore';
import { cameFromBackup, deleteHere, pushSaved } from '@/lib/cloud/saveUnsaved';
import { cloudEligible } from '@/lib/cloud/outbox';
import {
  deleteCloudSession,
  listCloudSessions,
  sessionCloudId,
  sessionWasPushed,
  type CloudSessionSummary,
} from '@/lib/cloud/sessionCloud';
import type { ArchivedSession } from '@/lib/engine/types';
import {
  archiveReadable,
  BACKUP_REMINDER_AT,
  debriefHref,
  getRun,
  getSession,
  listSessions,
  listUnsaved,
  onArchiveChange,
  replaceAllSessions,
  unsaved,
  type UnsavedKind,
  versionOf,
} from '@/lib/store/sessionArchive';
import { downloadJson } from '@/lib/download';
import { confirmDialog } from '@/lib/store/dialogStore';
import { toast } from '@/lib/store/toastStore';
import { mergeImported, parseSessionExport, serializeSessions } from '@/lib/store/sessionExport';

type SortKey = 'date' | 'duration';

const SORTERS: Record<SortKey, (a: ArchivedSession, b: ArchivedSession) => number> = {
  date: (a, b) => b.endedAtIso.localeCompare(a.endedAtIso),
  duration: (a, b) => b.snapshot.elapsedSec - a.snapshot.elapsedSec,
};

const NOT_SAVED: Record<UnsavedKind, string> = {
  new: 'Not saved on this device: open it to export it or save it again',
  changes: 'Its latest changes are not saved: open it to save them again',
  'changed-elsewhere': 'Also changed in another tab: open it to choose which copy to keep',
  'deleted-elsewhere': 'The saved copy is gone: open it to save this one',
};

function NotSavedNote({ sessionId }: { sessionId: string }) {
  const state = unsaved(sessionId);
  return state && <p className="text-xs font-semibold text-red">{NOT_SAVED[state.kind]}</p>;
}

/** List of completed sessions stored on this device. */
export default function DebriefListPage() {
  // null until the device archive has been read (avoids an empty-state flash).
  const [sessions, setSessions] = useState<ArchivedSession[] | null>(null);
  const [cloudSessions, setCloudSessions] = useState<CloudSessionSummary[] | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const authStatus = useAuthStore((s) => s.status);
  const authRole = useAuthStore((s) => s.profile?.role);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('date');

  useEffect(() => {
    setSessions(listSessions());
    useAuthStore.getState().init();
    // Another tab wrote it. Not every change is told (a browser can hold back
    // a tab in the background), so what a press acts on is read again.
    return onArchiveChange(() => setSessions(listSessions()));
  }, []);

  /** The session of a row as this device has it by now, or undefined, said:
   *  it is gone, and another run may have its short id. */
  const asItIs = (row: ArchivedSession): ArchivedSession | undefined => {
    const now = getRun(row.sessionId, row.endedAtIso);
    setSessions(listSessions());
    if (now) return now;
    toast('This debrief is no longer on this device: it was deleted in another tab. The list is shown as it is now.', 'error');
    return undefined;
  };

  const exportAll = () => {
    const now = listSessions();
    setSessions(now);
    if (now.length === 0) toast('Nothing to export: the debriefs were deleted in another tab.', 'error');
    else downloadJson(`capno-sessions-${new Date().toISOString().slice(0, 10)}.json`, serializeSessions(now));
  };

  const exportOne = (row: ArchivedSession) => {
    const now = asItIs(row);
    if (now) downloadJson(`capno-session-${now.sessionId}.json`, serializeSessions([now]));
  };

  useEffect(() => {
    if (!cloudEligible()) return;
    let cancelled = false;
    void listCloudSessions().then((list) => {
      if (!cancelled) setCloudSessions(list);
    });
    return () => {
      cancelled = true;
    };
  }, [authStatus, authRole]);

  /**
   * Delete one session from the institution archive and say what happened.
   * The database decides who may; a refusal is reported, never assumed.
   */
  const deleteFromArchive = async (cloudId: string) => {
    const result = await deleteCloudSession(cloudId);
    if (result.ok) {
      setCloudSessions((list) => list?.filter((c) => c.cloudId !== cloudId) ?? list);
      if (result.outcome === 'deleted') toast('Deleted from the institution archive', 'success');
      else toast('Nothing to delete: the institution archive has no copy your account can see.');
      return;
    }
    if (result.reason === 'refused') {
      toast(
        'Not deleted. Only the instructor who ran the session, or an owner or administrator of your institution, can delete it from the archive.',
        'error',
      );
      return;
    }
    toast(`Not deleted from the institution archive: ${result.error}`, 'error');
  };

  const deleteDebrief = async (row: ArchivedSession) => {
    const s = asItIs(row);
    if (!s) return;
    const asked = versionOf(s.sessionId);
    const cloudId = sessionCloudId(s);
    const archived =
      cloudEligible() &&
      ((cloudSessions?.some((c) => c.cloudId === cloudId) ?? false) || sessionWasPushed(s));
    const ok = await confirmDialog({
      title: 'Delete this debrief?',
      body: `The report for “${s.scenario.title}” (session ${s.sessionId}) will be removed from this device. Export it first if you need a copy.${
        archived ? ' A copy is also in the institution archive; you will be asked about it next.' : ''
      }`,
      confirmLabel: 'Delete debrief',
      tone: 'danger',
    });
    if (!ok) return;
    // The question was about the debrief as it was then.
    if (!asItIs(s)) return;
    if (versionOf(s.sessionId) !== asked) {
      toast('Not deleted: this debrief was changed in another tab while the question was open. Look at it again, then delete it if you still want to.', 'error');
      return;
    }
    if (!deleteHere(s.sessionId)) {
      toast('Not deleted: this browser refused the change, or the saved debriefs cannot be read. Nothing was removed.', 'error');
      return;
    }
    setSessions(listSessions());
    if (!archived) {
      toast('Debrief deleted', 'success');
      return;
    }
    const alsoArchive = await confirmDialog({
      title: 'Delete the archive copy too?',
      body: `“${s.scenario.title}” (session ${s.sessionId}) is gone from this device. Its copy in the institution archive can still be opened by faculty at your institution. Deleting that copy removes it for everyone and cannot be undone.`,
      confirmLabel: 'Delete from archive',
      cancelLabel: 'Keep in archive',
      tone: 'danger',
    });
    if (!alsoArchive) {
      toast('Debrief deleted from this device. The archive copy was kept.', 'success');
      return;
    }
    await deleteFromArchive(cloudId);
  };

  const deleteArchived = async (c: CloudSessionSummary) => {
    const onDevice = (sessions ?? []).some((s) => sessionCloudId(s) === c.cloudId);
    const when = c.endedAtIso ? `, ${new Date(c.endedAtIso).toLocaleString()}` : '';
    const ok = await confirmDialog({
      title: 'Delete from the institution archive?',
      body: `“${c.title}”${when} will be deleted from the institution archive for everyone at your institution. This cannot be undone. ${
        onDevice
          ? 'The copy on this device stays under Debriefs and will not be uploaded again from here.'
          : 'Open it and export a PDF first if you need a copy.'
      } Copies on other devices and exported files are not affected.`,
      confirmLabel: 'Delete from archive',
      tone: 'danger',
    });
    if (ok) await deleteFromArchive(c.cloudId);
  };

  const importFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseSessionExport(String(reader.result));
      if (!parsed.ok) {
        toast(parsed.errors.join(' '), 'error');
        return;
      }
      const before = new Set(listSessions().map((s) => s.sessionId));
      const { merged, added, skipped, clashing } = mergeImported(listSessions(), parsed.sessions);
      const waiting = listUnsaved();
      if (!replaceAllSessions(merged)) {
        toast(
          archiveReadable()
            ? 'Nothing was imported: this device could not store all of it. The debriefs already here are unchanged. To make room, delete ones you no longer need.'
            : 'Nothing was imported: the debriefs saved on this device cannot be read, and nothing is written over them.',
          'error',
        );
        return;
      }
      cameFromBackup(merged.filter((s) => !before.has(s.sessionId)));
      // One the device had no room for before may be saved with them.
      pushSaved(waiting.filter((id) => getSession(id) && !unsaved(id)));
      setSessions(listSessions());
      toast(
        `Imported ${added} session${added === 1 ? '' : 's'}${skipped > clashing ? ` (${skipped - clashing} skipped — already on this device)` : ''}.`,
        'success',
      );
      if (clashing > 0)
        toast(
          `${clashing} not imported: ${clashing === 1 ? 'its code is' : 'their codes are'} used by another session on this device. Keep the backup file.`,
          'error',
        );
    };
    reader.readAsText(file);
  };

  const notHere = new Set(listUnsaved().filter((id) => ['new', 'deleted-elsewhere'].includes(unsaved(id)?.kind ?? '')));
  const savedHere = (sessions ?? []).filter((s) => !notHere.has(s.sessionId)).length;

  const q = query.trim().toLowerCase();
  const visible = (sessions ?? [])
    .filter(
      (s) =>
        q === '' ||
        s.scenario.title.toLowerCase().includes(q) ||
        s.sessionId.toLowerCase().includes(q),
    )
    .sort(SORTERS[sort]);

  return (
    <FacultyGate>
      <div className="mx-auto max-w-4xl space-y-6">
        <PageHead
          eyebrow="Debriefs"
          title="Debrief while it's fresh."
          lede="Sessions are stored on this device. Open one to walk the room through the debrief, check the record, or export a PDF. Use JSON export to back up session history or move it to another machine."
          actions={
            <>
              <Button
                variant="secondary"
                icon="download"
                onClick={exportAll}
                disabled={!sessions || sessions.length === 0}
              >
                Export all
              </Button>
              <Button variant="secondary" icon="upload" onClick={() => fileInput.current?.click()}>
                Import
              </Button>
              <input
                ref={fileInput}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) importFile(f);
                  e.target.value = '';
                }}
              />
            </>
          }
        />

        {sessions !== null && !archiveReadable() && (
          <UnreadableArchive
            onDeleted={(saved) => {
              pushSaved(saved);
              setSessions(listSessions());
            }}
          />
        )}

        <UploadsWaiting />

        {savedHere >= BACKUP_REMINDER_AT && (
          <p className="text-sm text-muted" data-testid="backup-reminder">
            {savedHere} debriefs are saved on this device. <strong>Export all</strong> makes a backup file. They stay here
            until you delete them.
          </p>
        )}

        {sessions === null && (
          <div className="space-y-2" role="status">
            <span className="sr-only">Loading sessions…</span>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-[4.5rem] w-full !rounded-card" />
            ))}
          </div>
        )}

        {sessions !== null && sessions.length === 0 && archiveReadable() && (
          <EmptyState
            icon="debrief"
            title="No debriefs yet."
            body="Run a case and end the session — the debrief walkthrough and its printable record appear here."
            action={
              <Button variant="primary" href="/scenarios" arrow>
                Open the case library
              </Button>
            }
            secondaryAction={
              <Button variant="ghost" icon="upload" onClick={() => fileInput.current?.click()}>
                Import sessions
              </Button>
            }
          />
        )}

        {sessions !== null && sessions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <input
              className="input w-full sm:w-64"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by case or code…"
              aria-label="Search sessions"
            />
            <select
              className="input w-auto"
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKey)}
              aria-label="Sort sessions"
            >
              <option value="date">Newest first</option>
              <option value="duration">Longest</option>
            </select>
          </div>
        )}

        <ul className="space-y-2">
          {visible.map((s) => (
            <li key={s.sessionId} className="card flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="font-bold">{s.scenario.title}</h2>
                <p className="font-mono text-[11px] text-faint">
                  {new Date(s.endedAtIso).toLocaleString()} · session {s.sessionId} ·{' '}
                  {Math.floor(s.snapshot.elapsedSec / 60)} min
                </p>
                <NotSavedNote sessionId={s.sessionId} />
                <NotUploadedNote session={s} />
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="primary"
                  href={debriefHref(s)}
                  onClick={(e: MouseEvent) => {
                    if (!asItIs(s)) e.preventDefault();
                  }}
                  arrow
                >
                  Open debrief
                </Button>
                <Menu label={`More actions for session ${s.sessionId}`}>
                  <MenuItem
                    icon="download"
                    onSelect={() => exportOne(s)}
                  >
                    Export JSON
                  </MenuItem>
                  <MenuItem
                    icon="trash"
                    tone="danger"
                    onSelect={() => void deleteDebrief(s)}
                  >
                    Delete debrief
                  </MenuItem>
                </Menu>
              </div>
            </li>
          ))}
          {sessions !== null && sessions.length > 0 && visible.length === 0 && (
            <li className="card text-sm text-muted">No sessions match “{query}”.</li>
          )}
        </ul>

        {cloudSessions !== null && (
          <section className="space-y-2">
            <h2 className="text-lg font-bold">Institution archive</h2>
            <p className="text-sm text-muted">
              Sessions pushed by faculty accounts across all devices. Read-only here — amendments
              happen on the device that ran the session and re-sync automatically, unless the debrief says otherwise. The instructor
              who ran a session can delete it from the archive; so can an owner or administrator of
              your institution.
            </p>
            <ul className="space-y-2">
              {cloudSessions.map((s) => (
                <li
                  key={s.cloudId}
                  className="card flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <h3 className="font-bold">{s.title}</h3>
                    <p className="text-xs text-faint">
                      {s.endedAtIso ? new Date(s.endedAtIso).toLocaleString() : ''}
                      {s.learnerNames.length > 0 ? ` · ${s.learnerNames.join(', ')}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      href={`/debrief/cloud/${encodeURIComponent(s.cloudId)}`}
                      arrow
                    >
                      Open debrief
                    </Button>
                    <Menu label={`More actions for archived session ${s.title}`}>
                      <MenuItem icon="trash" tone="danger" onSelect={() => void deleteArchived(s)}>
                        Delete from archive
                      </MenuItem>
                    </Menu>
                  </div>
                </li>
              ))}
              {cloudSessions.length === 0 && (
                <li className="card text-sm text-muted">
                  No sessions in the institution archive yet.
                </li>
              )}
            </ul>
          </section>
        )}
      </div>
    </FacultyGate>
  );
}
