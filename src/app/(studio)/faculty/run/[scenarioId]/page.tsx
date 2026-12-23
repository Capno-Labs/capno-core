'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { FacultyGate } from '@/components/FacultyGate';
import { CopilotPanel } from '@/components/controller/CopilotPanel';
import { RunCockpit } from '@/components/controller/RunCockpit';
import { RunSetup } from '@/components/controller/RunSetup';
import { SyncPill } from '@/components/shell/SyncPill';
import { DemoTour } from '@/components/tour/DemoTour';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { hasSeenDemo } from '@/lib/demoTour';
import { getScenario } from '@/lib/scenarios';
import { useControllerStore } from '@/lib/store/controllerStore';
import { fetchKeptRun, keptRunIsAway } from '@/lib/store/keptRun';
import { resumable } from '@/lib/store/resumeRun';
import { sweepSpares } from '@/lib/store/spareRoom';

/**
 * The studio's host of the run screen. It loads the case named in the
 * address into the controller store, keeps the screen behind the faculty
 * gate, and runs the guided tour. The screen itself is `RunCockpit`
 * (`src/components/controller/RunCockpit.tsx`), which lays out everything
 * drawn here; this page hands it the pieces that are the studio's own:
 * the tour and its button, its piece of the Set up tab, the co-pilot,
 * and the shell's sync pill and theme toggle.
 */
export default function FacultyRunPage() {
  const params = useParams<{ scenarioId: string }>();
  const { engine, snapshot, loadScenario, teardown } = useControllerStore();
  const [notFound, setNotFound] = useState(false);
  /** What this tab kept elsewhere for want of room has been looked for. */
  const [fetched, setFetched] = useState(false);
  // ?code=XXXX from the "Run next student" turnover, read exactly once per
  // page instance (null = read, none present). The ref keeps the load effect
  // idempotent under StrictMode's double-invocation.
  const turnoverCode = useRef<string | null | undefined>(undefined);
  // ?demo=1 from the homepage CTA, consumed in the same one-shot read.
  const demoFlag = useRef(false);
  const [demoRequested, setDemoRequested] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);

  useEffect(() => {
    const scenario = getScenario(params.scenarioId);
    if (!scenario) {
      setNotFound(true);
      return;
    }
    // The turnover code reuses the previous session's sync channel so
    // connected student displays pick the new run up without re-joining.
    // It is one-shot state, not addressable state: strip it from the URL
    // immediately after consumption so a duplicated tab, refresh, or
    // history/bookmark revisit can't spin up a second controller on a
    // channel that is live elsewhere (one authority per session).
    if (turnoverCode.current === undefined) {
      const search = new URLSearchParams(window.location.search);
      turnoverCode.current = search.get('code');
      demoFlag.current = search.get('demo') !== null;
      if (turnoverCode.current || demoFlag.current) {
        window.history.replaceState(null, '', window.location.pathname);
      }
    }
    if (demoFlag.current) {
      setDemoRequested(true);
      // Self-open only on first sight; returning users get the Restart button.
      if (!hasSeenDemo()) setTourOpen(true);
    }
    // A run with the case's rules on that this tab was hosting comes back
    // where it stood (a reload, or leaving the page and returning).
    if (keptRunIsAway()) {
      void fetchKeptRun().then(() => setFetched(true));
      return;
    }
    sweepSpares();
    const back = resumable(scenario);
    if (back) loadScenario(scenario, undefined, back);
    else loadScenario(scenario, turnoverCode.current ?? undefined);
    return () => teardown();
  }, [params.scenarioId, fetched, loadScenario, teardown]);

  if (notFound) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <p className="text-ink-2">Scenario “{params.scenarioId}” not found.</p>
        <Link href="/scenarios" className="btn-primary">
          Back to library
        </Link>
      </div>
    );
  }

  // Until the run is loaded there is nothing to gate or to draw.
  if (!engine || !snapshot) return null;

  return (
    <FacultyGate>
      <RunCockpit
        // The shell gives the screen its width and, when the window has
        // room, its height.
        framed
        beforeControls={
          demoRequested &&
          !tourOpen && (
            <button
              className="btn-ghost text-xs"
              onClick={() => setTourOpen(true)}
              title="Replay the guided walkthrough"
            >
              ↻ Restart tour
            </button>
          )
        }
        // The viewport-fit cockpit hides the shell's top bar to give its
        // height to the monitor; its sync pill and theme toggle ride in
        // the screen's own bar instead.
        barEnd={
          <span className="hidden shrink-0 items-center gap-2 fit:flex">
            <SyncPill />
            <ThemeToggle />
          </span>
        }
        underBar={tourOpen && <DemoTour onClose={() => setTourOpen(false)} />}
        setup={<RunSetup />}
        underVitals={<CopilotPanel />}
      />
    </FacultyGate>
  );
}
