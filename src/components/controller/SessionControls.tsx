'use client';

import { useRouter } from 'next/navigation';
import { useState, type MouseEvent } from 'react';
import { SyncHealthBadge } from '@/components/SyncHealthBadge';
import { joinUrl } from '@/components/controller/JoinLink';
import { ConfirmButton } from '@/components/ui/ConfirmButton';
import { Menu, MenuItem } from '@/components/ui/Menu';
import { copyText } from '@/lib/clipboard';
import { formatClock } from '@/lib/format';
import { endedRecord } from '@/lib/store/afterEnd';
import { useControllerStore } from '@/lib/store/controllerStore';
import { toast } from '@/lib/store/toastStore';

/**
 * The session's controls in the run screen's bar (`RunCockpit`): the
 * session code with how it is syncing, Start or Resume or Pause, a menu of
 * what is used now and then, and End. Elapsed time is the bar's own.
 *
 * In the menu: copying the code and the display's join link, Auto events,
 * skipping ahead, and Reset. A run with a case's rules on, or with a
 * learner station and no rules, offers neither
 * skipping nor Reset, so they are not drawn there.
 */
export function SessionControls() {
  const router = useRouter();
  const {
    snapshot,
    sessionId,
    sessionCode,
    syncHealth,
    rules,
    start,
    pause,
    reset,
    endAndArchive,
    skipAhead,
    setAutoEvents,
    archiveWarning,
    notKeptSinceSec,
  } = useControllerStore();
  if (!snapshot) return null;

  const status = snapshot.status;
  const live = status === 'running' || status === 'paused';

  const handleEnd = () => {
    if (endAndArchive()) openDebrief();
  };
  /** The record of this run, never another's that has its short id by now. */
  const openDebrief = () => {
    const record = endedRecord();
    if (record) router.push(`/debrief/${record.sessionId}`);
    else toast('The original record of this run is no longer on this device. It may have been deleted in another tab: look under Debriefs.', 'error');
  };
  const copy = async (text: string, done: string) => {
    const ok = await copyText(text);
    toast(ok ? done : 'Copy failed', ok ? 'success' : 'error');
  };

  return (
    <div className="flex flex-wrap items-center gap-2 fit3:flex-nowrap">
      <div
        className="flex items-center gap-2 rounded-ctl bg-panel-2 px-2.5 py-1 ring-1 ring-line"
        title="The session code: the student display joins with it"
      >
        <span className="text-[9px] font-semibold uppercase leading-tight tracking-wider text-muted">Code</span>
        {/* `data-session-code` holds the code and nothing else: the marker
            the browser tests, the verify steps and the demo script read. */}
        <span className="font-mono text-lg font-bold tracking-[0.25em] text-ink" data-session-code>
          {sessionCode}
        </span>
        {status === 'running' && (
          <span className="h-1.5 w-1.5 rounded-full bg-green motion-safe:animate-pulse" title="Session running" />
        )}
        {status === 'paused' && <span className="h-1.5 w-1.5 rounded-full bg-warn" title="Session paused" />}
        <SyncHealthBadge health={syncHealth} />
      </div>

      {status !== 'running' && status !== 'ended' && (
        <button className="btn-primary px-5 text-base" onClick={start} data-tour="start">
          ▶ {status === 'paused' ? 'Resume' : 'Start'}
        </button>
      )}
      {status === 'running' && (
        <button className="btn-secondary" onClick={pause}>
          ⏸ Pause
        </button>
      )}

      {status !== 'ended' && (
        <Menu label="More session controls" triggerClassName="btn-ghost">
          <MenuItem icon="copy" onSelect={() => void copy(sessionCode, 'Code copied')}>
            Copy the session code
          </MenuItem>
          <MenuItem icon="link" onSelect={() => void copy(joinUrl(sessionCode), 'Join link copied')}>
            Copy the display’s join link
          </MenuItem>
          <MenuItem icon={snapshot.autoEventsEnabled ? 'check' : 'play'} onSelect={() => setAutoEvents(!snapshot.autoEventsEnabled)}>
            {/* The menu item's name says what it is now, as the old button did. */}
            Auto events: {snapshot.autoEventsEnabled ? 'on' : 'off'}
          </MenuItem>
          {/* Not on a run with a case's rules on: skipping would move the
              clock without the patient and the rules. */}
          {rules === null && snapshot.autoEventsEnabled && live && (
            <>
              <MenuItem icon="arrow-right" onSelect={() => skipAhead(60)}>
                +1 min
              </MenuItem>
              <MenuItem icon="arrow-right" onSelect={() => skipAhead(300)}>
                +5 min
              </MenuItem>
            </>
          )}
          {rules === null && status !== 'idle' && <ResetItem onConfirm={reset} />}
        </Menu>
      )}

      {status !== 'ended' && (
        // Wrapper span carries the tour anchor — ConfirmButton is shared UI.
        <span data-tour="end">
          <ConfirmButton
            label="■ End session"
            confirmLabel="Confirm end → debrief"
            onConfirm={handleEnd}
            className="btn-danger"
          />
        </span>
      )}
      {status !== 'ended' && notKeptSinceSec !== null && (
        <span role="alert" className="max-w-72 text-xs font-semibold leading-tight text-red" data-testid="not-kept">
          The browser has no room to keep this session up to date. If this page is reloaded, what was done after{' '}
          {formatClock(notKeptSinceSec)} is lost. Ending the session saves it.
        </span>
      )}
      {/* A case can end by itself: nobody is on the debrief yet to read it. */}
      {status === 'ended' && archiveWarning && (
        <span role="alert" className="max-w-72 text-xs font-semibold leading-tight text-red" data-archive-warning>
          {archiveWarning}
        </span>
      )}
      {status === 'ended' && (
        <button className="btn-primary" onClick={openDebrief}>
          Open debrief →
        </button>
      )}
    </div>
  );
}

/**
 * Reset, in the menu, discards the attempt and restarts the case. It asks
 * once more before it acts, and says what is lost and how to keep it
 * instead: the first press keeps the menu open on that question; "Discard
 * attempt and restart" acts and closes it.
 */
function ResetItem({ onConfirm }: { onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);
  const first = (e: MouseEvent) => {
    // The menu closes on any press inside it; this one keeps it open.
    e.stopPropagation();
    setAsking(true);
  };
  return asking ? (
    <>
      <p className="max-w-64 px-3 py-1.5 text-xs text-ink-2" data-reset-question onClick={(e) => e.stopPropagation()}>
        Discard this attempt and start the case again? The learner&apos;s name, ratings, marks, notes, results
        sent and lines ticked are lost, and nothing of it is saved. To keep it, choose <strong>End session</strong>{' '}
        instead.
      </p>
      <MenuItem icon="reset" tone="danger" onSelect={onConfirm}>
        Discard attempt and restart
      </MenuItem>
    </>
  ) : (
    <span onClick={first}>
      <MenuItem icon="reset" onSelect={() => undefined}>
        ↺ Reset
      </MenuItem>
    </span>
  );
}
