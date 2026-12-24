'use client';

import { Suspense, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { BrandMark } from '@/components/brand/BrandMark';
import { BootOverlay } from '@/components/monitor/BootOverlay';
import { MonitorDisplay } from '@/components/monitor/MonitorDisplay';
import { MonitorTabs } from '@/components/monitor/MonitorTabs';
import { PreBrief } from '@/components/monitor/PreBrief';
import { unlockMonitorAudio } from '@/components/monitor/monitorAudioContext';
import { SyncHealthBadge } from '@/components/SyncHealthBadge';
import { CodeInput } from '@/components/ui/CodeInput';
import { Icon } from '@/components/ui/Icon';
import { DISPLAY_COPY } from '@/lib/displayCopy';
import {
  nextVentOnVitals,
  parseVentOnVitals,
  VENT_ON_VITALS_KEY,
  ventShownOnVitals,
  viewFromParam,
  type MonitorView,
  type VentOnVitals,
} from '@/lib/sync/displayPresence';
import { useWakeLock } from '@/lib/hooks/useWakeLock';
import { THIS_MACHINE } from '@/lib/station/line';
import { useStudentStore } from '@/lib/store/studentStore';
import { resultKey, seenAfter } from '@/lib/sync/resultNotice';

/**
 * Student display: join a session by code, then show the full-screen monitor.
 * Designed to run on a projector, wall display, or iPad at the head of bed.
 * A ?code=XXXX link (copied from the faculty controller) joins directly, and
 * &view=vitals|vent|extras picks the screen, so a lab can open one window
 * per screen, each on its own view.
 */

/** This window's choice for the vitals view's machine readings. */
function useVentOnVitals(): [VentOnVitals, () => void] {
  const [mode, setMode] = useState<VentOnVitals>('auto');
  useEffect(() => {
    try {
      setMode(parseVentOnVitals(window.localStorage.getItem(VENT_ON_VITALS_KEY)));
    } catch {
      // Storage blocked: keep the default.
    }
  }, []);
  const cycle = () =>
    setMode((current) => {
      const next = nextVentOnVitals(current);
      try {
        window.localStorage.setItem(VENT_ON_VITALS_KEY, next);
      } catch {
        // Storage blocked: the choice lasts until reload.
      }
      return next;
    });
  return [mode, cycle];
}
function StudentContent() {
  const { sessionId, snapshot, phase, syncHealth, join, rejoin, thisMachine: joinedHere, leave, requestMonitor, otherViews, setOwnViews } =
    useStudentStore();
  const [code, setCode] = useState('');
  const search = useSearchParams();
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [booted, setBooted] = useState(false);
  const hasSnapshot = Boolean(snapshot);
  const urlCode = search.get('code');
  // A run kept to its own machine (a try) says so in its link: this display
  // then keeps to this machine too, in every window it opens and on reload.
  const linkSaysHere = search.get(THIS_MACHINE) === '1';
  const [view, setView] = useState<MonitorView>(() => viewFromParam(search.get('view')));
  const [ventMode, cycleVentMode] = useVentOnVitals();

  // Results this window has shown on its Extras screen. The others are new:
  // a badge on the Extras tab, and a "New result" button on the other
  // screens unless another window is already showing Extras. A result is
  // known by more than its release id, and an emptied list is forgotten,
  // so that a new attempt on the same code announces its own results
  // (`src/lib/sync/resultNotice.ts`).
  const [seenResults, setSeenResults] = useState<ReadonlySet<string>>(() => new Set());
  const results = snapshot?.results;
  // Run on each snapshot; with nothing new it hands back the same set, and
  // nothing is drawn again.
  useEffect(() => {
    setSeenResults((seen) => seenAfter(seen, results ?? [], view === 'extras'));
  }, [view, results]);
  const unseen = (results ?? []).filter((r) => !seenResults.has(resultKey(r)));
  const newResultLabel = otherViews.includes('extras') ? undefined : unseen.at(-1)?.label;

  // Tell the session's other displays which screen this window shows.
  useEffect(() => setOwnViews([view]), [view, setOwnViews]);

  // Leaving the page (closing the window, navigating away) says so at once,
  // so another screen gets its machine readings back without a wait.
  useEffect(() => {
    window.addEventListener('pagehide', leave);
    return () => window.removeEventListener('pagehide', leave);
  }, [leave]);

  const selectView = (next: MonitorView) => {
    setView(next);
    // Keep the address in step, so a reload or a copied link keeps the screen.
    const url = new URL(window.location.href);
    url.searchParams.set('view', next);
    window.history.replaceState(window.history.state, '', url);
  };

  const openWindow = (next: MonitorView) => {
    const url = new URL('/student', window.location.origin);
    url.searchParams.set('code', sessionId);
    // By the session this window has joined, not by its address.
    if (joinedHere) url.searchParams.set(THIS_MACHINE, '1');
    url.searchParams.set('view', next);
    window.open(url.toString(), '_blank');
  };

  // Re-arm the power-on moment for the next join.
  useEffect(() => {
    if (!hasSnapshot) setBooted(false);
  }, [hasSnapshot]);

  // Keep the projector/iPad awake while the monitor is showing.
  useWakeLock(Boolean(snapshot));

  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  useEffect(() => () => leave(), [leave]);

  // Auto-join from the URL. Runs only when the code in it changes, so a
  // Cancel (store update, same code) doesn't re-trigger it — the code stays
  // prefilled in the form for manual retry — and neither does a tab switch,
  // which rewrites only the view in the address.
  useEffect(() => {
    if (urlCode && urlCode.trim().length >= 4) {
      setCode(urlCode.toUpperCase());
      join(urlCode, linkSaysHere);
    }
  }, [urlCode, linkSaysHere, join]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    // The Join click is the gesture browsers require before audio may play,
    // so the monitor has its pulse tone and alarms from the first beat.
    unlockMonitorAudio();
    // The code typed is the one the link prefilled: the link's word still holds.
    join(code, linkSaysHere && code.trim().toUpperCase() === urlCode?.trim().toUpperCase());
  };

  if (!sessionId) {
    return (
      <main className="surface-blue flex min-h-screen items-center justify-center px-6 py-10">
        <div className="relative w-full max-w-md">
          <BrandMark size="lg" tone="white" />
          <h1 className="display mt-6 text-[clamp(2.75rem,12vw,4.5rem)]">
            {DISPLAY_COPY.studentJoin.map((line, i) => (
              <span
                key={line}
                className="block motion-safe:animate-poster-rise"
                style={{ animationDelay: `${i * 50}ms` }}
              >
                {line}
              </span>
            ))}
          </h1>
          <p className="mt-3 text-poster-muted">
            Enter the 4-character session code shown on the faculty controller.
          </p>
          <form onSubmit={submit} className="card mt-6 space-y-4 text-center text-ink">
            <CodeInput value={code} onChange={setCode} autoFocus />
            <button type="submit" className="btn-primary w-full" disabled={code.trim().length < 4}>
              Join session
            </button>
          </form>
          <Link href="/" className="mt-5 inline-block text-sm text-poster-muted hover:text-white">
            ← Back to home
          </Link>
        </div>
      </main>
    );
  }

  if (phase === 'join_failed') {
    return (
      <main className="flex min-h-screen items-center justify-center px-6">
        <div className="card w-full max-w-sm space-y-4 text-center motion-safe:animate-shake">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-red-soft text-red">
            <Icon name="alert" size={22} />
          </span>
          <h1 className="text-xl font-bold">No controller responded</h1>
          <p className="text-sm text-muted">
            Nothing answered for code{' '}
            <span className="font-mono font-bold text-ink">{sessionId}</span>. Check the code
            and that the faculty controller is open. Joining from a different device requires the
            Supabase realtime backend on both sides.
          </p>
          <div className="flex justify-center gap-2">
            <button
              className="btn-primary"
              onClick={() => {
                unlockMonitorAudio();
                rejoin();
              }}
            >
              Retry
            </button>
            <button className="btn-ghost" onClick={leave}>
              Cancel
            </button>
          </div>
        </div>
      </main>
    );
  }

  if (!snapshot) {
    if (phase === 'ended') {
      return (
        <main className="flex min-h-screen flex-col items-center justify-center gap-4">
          <p className="text-ink-2">Session ended by faculty.</p>
          <button className="btn-primary" onClick={leave}>
            Join another session
          </button>
        </main>
      );
    }
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4">
        <div className="motion-safe:animate-pulse">
          <BrandMark size="lg" />
        </div>
        <div className="flex gap-2" aria-hidden>
          {sessionId.split('').map((char, i) => (
            <div
              key={i}
              className="flex h-12 w-9 items-center justify-center rounded-lg bg-panel-2 font-mono text-2xl text-muted ring-1 ring-line"
            >
              {char}
            </div>
          ))}
        </div>
        <p className="text-muted">
          Waiting for session <span className="sr-only">{sessionId}</span>…
        </p>
        <p className="max-w-sm text-center text-xs text-faint">
          Make sure the faculty controller is open. On a different device, both machines need the
          Supabase realtime backend configured.
        </p>
        <button className="btn-ghost" onClick={leave}>
          Cancel
        </button>
      </main>
    );
  }

  return (
    <main className="relative h-screen">
      {phase === 'stale' && (
        <div className="absolute left-1/2 top-2 z-10 -translate-x-1/2 rounded-ctl bg-monitor-stale-bg px-3 py-1 text-xs text-monitor-stale-ink ring-1 ring-monitor-stale-line">
          Connection to controller lost — showing last received data
        </div>
      )}
      {phase === 'ended' && (
        <div className="absolute left-1/2 top-2 z-10 -translate-x-1/2 rounded-ctl bg-monitor-panel px-3 py-1 text-xs text-monitor-ink ring-1 ring-monitor-grid">
          Session ended by faculty
        </div>
      )}
      {/* Cross-device sessions get a corner sync indicator; the badge is
          omitted entirely on the default same-device setup to keep the
          projector view clean. */}
      {syncHealth.some((h) => h.kind === 'supabase') && (
        <div className="absolute bottom-2 right-3 z-10">
          <SyncHealthBadge health={syncHealth} />
        </div>
      )}
      {typeof document !== 'undefined' && document.fullscreenEnabled && (
        <button
          className="absolute right-2 top-2 z-10 rounded-ctl bg-monitor-panel p-1.5 text-monitor-ink opacity-40 ring-1 ring-monitor-grid transition-opacity hover:opacity-100"
          title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
          onClick={() => {
            if (isFullscreen) void document.exitFullscreen().catch(() => {});
            else void document.documentElement.requestFullscreen().catch(() => {});
          }}
        >
          <Icon name="fullscreen" size={16} />
        </button>
      )}
      {snapshot.status === 'idle' && snapshot.preBrief ? (
        // Before the start: the patient's pre-op details, if faculty left
        // them on. The monitor powers on (boot overlay) when the scenario runs.
        <PreBrief brief={snapshot.preBrief} />
      ) : (
        <>
          {!booted && <BootOverlay onDone={() => setBooted(true)} />}
          <MonitorDisplay
            snapshot={snapshot}
            showRhythmLabel={false}
            soundRole="display"
            view={view}
            showVent={ventShownOnVitals(ventMode, otherViews)}
            toolbar={
              <MonitorTabs
                view={view}
                onSelect={selectView}
                onOpenWindow={openWindow}
                otherViews={otherViews}
                ventMode={ventMode}
                onVentMode={cycleVentMode}
                unseenResults={view === 'extras' ? 0 : unseen.length}
                newResultLabel={newResultLabel}
              />
            }
            // Learners operate the alarms (setup and Silence) when faculty allow it. The
            // display changes nothing itself: each press is a request, and
            // the session's next snapshot shows the result.
            alarmSetup={
              snapshot.learnerAlarmSetup
                ? {
                    stepLimit: (vital, side, direction) =>
                      requestMonitor({ kind: 'alarmLimitStep', vital, side, direction }),
                    setOff: (vital, off) => requestMonitor({ kind: 'alarmOff', vital, off }),
                    silence: () => requestMonitor({ kind: 'silence' }),
                  }
                : undefined
            }
          />
        </>
      )}
    </main>
  );
}

export default function StudentPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-monitor-bg" />}>
      <StudentContent />
    </Suspense>
  );
}
