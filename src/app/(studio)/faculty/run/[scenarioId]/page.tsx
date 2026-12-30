'use client';

import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { FacultyGate } from '@/components/FacultyGate';
import { CopilotPanel } from '@/components/controller/CopilotPanel';
import { RunCockpit } from '@/components/controller/RunCockpit';
import { RunElsewhere } from '@/components/controller/RunElsewhere';
import { RunSetup } from '@/components/controller/RunSetup';
import { UnfinishedRun } from '@/components/controller/UnfinishedRun';
import { SyncPill } from '@/components/shell/SyncPill';
import { DemoTour } from '@/components/tour/DemoTour';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { hasSeenDemo } from '@/lib/demoTour';
import { useRunHost } from '@/lib/hooks/useRunHost';
import { getScenario } from '@/lib/scenarios';
import { useControllerStore } from '@/lib/store/controllerStore';
import { canGoOn, leftBehind, resumable, type LeftRun } from '@/lib/store/resumeRun';
import { sweepSpares } from '@/lib/store/spareRoom';
import { toast } from '@/lib/store/toastStore';
import { editorOf, readTry } from '@/lib/store/tryRun';

/** What the address said has been used, and is not to be used again. */
const usedAddress = () => {
  if (window.location.search) window.history.replaceState(null, '', window.location.pathname);
};

/**
 * The studio's host of the run screen. It loads the case named in the
 * address into the controller store, keeps the screen behind the faculty
 * gate, and runs the guided tour. The screen itself is `RunCockpit`
 * (`src/components/controller/RunCockpit.tsx`), which lays out everything
 * drawn here; this page hands it the pieces that are the studio's own:
 * the tour and its button, its piece of the Set up tab, the co-pilot,
 * and the shell's sync pill and theme toggle.
 *
 * With `?try=1` it hosts a try instead: the case editor's draft, which
 * this tab was handed (`tryRun.ts`), run so that nothing is kept of it.
 * A try asks nothing of a run this tab has kept and does not touch it.
 */
export default function FacultyRunPage() {
  const params = useParams<{ scenarioId: string }>();
  const router = useRouter();
  const { engine, snapshot, tryRun, loadScenario, teardown } = useControllerStore();
  const [notFound, setNotFound] = useState(false);
  /** A try was asked for and this tab has no draft for it. */
  const [tryGone, setTryGone] = useState(false);
  // Read the draft flag from the route before the ownership check runs.
  const rehearsing = useSearchParams().has('try');
  // An unfinished run this tab holds that the session asked for would replace.
  const [left, setLeft] = useState<LeftRun | null>(null);
  // ?code=XXXX from the "Run next student" turnover, read exactly once per
  // page instance (null = read, none present). The ref keeps the load effect
  // idempotent under StrictMode's double-invocation.
  const turnoverCode = useRef<string | null | undefined>(undefined);
  // Asked for the next learner's session: a copy of another page's run is
  // no use to it.
  const host = useRunHost(params.scenarioId, { rehearsing, canGoOn, fresh: () => Boolean(turnoverCode.current ?? new URLSearchParams(window.location.search).get('code')) });
  const mayHost = rehearsing || host.state.at === 'here';
  // ?demo=1 from the homepage CTA, consumed in the same one-shot read.
  const demoFlag = useRef(false);
  const [demoRequested, setDemoRequested] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);

  useEffect(() => {
    if (rehearsing) {
      // The address keeps `try`: reloaded, the page tries the draft again
      // from its start, and never opens the saved case as a real session.
      const draft = readTry();
      turnoverCode.current = null;
      if (!draft || draft.scenario.id !== params.scenarioId) {
        setTryGone(true);
        return;
      }
      loadScenario(draft.scenario, undefined, undefined, undefined, true);
      return () => teardown();
    }
    const scenario = getScenario(params.scenarioId);
    if (!scenario) {
      setNotFound(true);
      return;
    }
    // The turnover code reuses the previous session's sync channel so
    // connected student displays pick the new run up without re-joining.
    // It is one-shot state, not addressable state: strip it from the URL
    // as the session is opened (`usedAddress`) so a duplicated tab, refresh, or
    // history/bookmark revisit can't spin up a second controller on a
    // channel that is live elsewhere (one authority per session).
    if (turnoverCode.current === undefined) {
      const search = new URLSearchParams(window.location.search);
      turnoverCode.current = search.get('code');
      demoFlag.current = search.get('demo') !== null;
    }
    if (demoFlag.current) {
      setDemoRequested(true);
      // Self-open only on first sight; returning users get the Restart button.
      if (!hasSeenDemo()) setTourOpen(true);
    }
    if (!mayHost) return;
    sweepSpares();
    // Asked for the next learner, or for another case, with a run unfinished
    // in this tab: neither is given up, or taken for the other, unasked.
    const unfinished = leftBehind(scenario, Boolean(turnoverCode.current));
    setLeft(unfinished);
    // The address keeps the code meanwhile: reloaded, the page asks again.
    // Either answer opens a session on this page, which leaving it closes.
    if (unfinished) return () => teardown();
    usedAddress();
    // A run with the case's rules on that this tab was hosting comes back
    // where it stood (a reload, or leaving the page and returning).
    const back = turnoverCode.current ? null : resumable(scenario);
    if (back) loadScenario(scenario, undefined, back);
    else loadScenario(scenario, turnoverCode.current ?? undefined);
    return () => teardown();
  }, [params.scenarioId, rehearsing, mayHost, loadScenario, teardown]);

  if (tryGone) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3" data-testid="try-gone">
        <p className="max-w-md text-center text-ink-2">
          This tab has no draft to try here. Your unsaved changes are kept in the editor: open the case there and press Try it again.
        </p>
        <Link href={editorOf(params.scenarioId)} className="btn-primary">
          Back to the editor
        </Link>
      </div>
    );
  }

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

  if (host.state.at === 'elsewhere' || host.state.at === 'gone') {
    return (
      <FacultyGate>
        <RunElsewhere host={host} />
      </FacultyGate>
    );
  }

  if (left) {
    const open = () => {
      const scenario = getScenario(params.scenarioId);
      if (!scenario) return;
      if (left.started) {
        // Ended as it stands: its record is made, and is its own.
        loadScenario(left.scenario, undefined, left.back);
        useControllerStore.getState().endAndArchive();
        const { archiveWarning } = useControllerStore.getState();
        toast(archiveWarning ?? 'The unfinished session is saved in Debriefs.', archiveWarning ? 'error' : 'success');
      }
      usedAddress();
      loadScenario(scenario, turnoverCode.current ?? undefined);
      setLeft(null);
    };
    const goBack = () => {
      // The code was for the session not opened.
      turnoverCode.current = null;
      if (left.scenario.id !== params.scenarioId) return router.push(`/faculty/run/${left.scenario.id}`);
      usedAddress();
      loadScenario(left.scenario, undefined, left.back);
      setLeft(null);
    };
    return (
      <FacultyGate>
        <UnfinishedRun left={left} onOpen={open} onBack={goBack} />
      </FacultyGate>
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
        eyebrow={tryRun ? <span data-testid="try-banner">Trying your draft · nothing is kept</span> : undefined}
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
