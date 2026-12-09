'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { FacultyGate } from '@/components/FacultyGate';
import { StationLink } from '@/components/controller/StationLink';
import { MonitorDisplay } from '@/components/monitor/MonitorDisplay';
import { ConfirmButton } from '@/components/ui/ConfirmButton';
import { Toaster } from '@/components/ui/Toaster';
import { formatClock } from '@/lib/format';
import { useBeforeUnload } from '@/lib/hooks/useBeforeUnload';
import { useWakeLock } from '@/lib/hooks/useWakeLock';
import { caseFor } from '@/lib/rules/builtin';
import { getScenario } from '@/lib/scenarios';
import { useControllerStore } from '@/lib/store/controllerStore';
import { resumable } from '@/lib/store/resumeRun';

/**
 * The room screen: a case run with nobody at the controls. This page hosts
 * the session, as the faculty controller does, with the case's rules doing
 * everything by themselves, and shows the monitor. Learners work at a
 * learner station; the case marks and answers by its rules and ends at its
 * own end. It belongs on the screen that stays on: while it is closed the
 * case does not run, and reloaded it comes back where it stood.
 *
 * It is a screen learners look at, so it shows what a student display
 * shows and no more: not the case's title, not a mark, not a score. The
 * record is saved on this device for the instructor's debrief.
 */
export default function RoomPage() {
  return (
    <FacultyGate>
      <Room />
      <Toaster />
    </FacultyGate>
  );
}

type Found = 'looking' | 'no-scenario' | 'no-rules' | 'ready';

function Room() {
  const params = useParams<{ scenarioId: string }>();
  const { engine, snapshot, sessionCode, stationSecret, stationsHere, syncHealth, rules, loadScenario, teardown, start, endAndArchive, setRulesLevel } =
    useControllerStore();
  const [found, setFound] = useState<Found>('looking');
  /** Bumped to host a fresh session of the same case. */
  const [again, setAgain] = useState(0);

  useEffect(() => {
    const scenario = getScenario(params.scenarioId);
    if (!scenario) {
      setFound('no-scenario');
      return;
    }
    // A run this tab was already hosting comes here as it stands: set up
    // on the controller and handed over, or this page reloaded.
    const back = again === 0 ? resumable(scenario) : null;
    const shipped = back ?? caseFor(scenario);
    if (!shipped) {
      setFound('no-rules');
      return;
    }
    loadScenario(scenario, undefined, back ?? { ...shipped, level: 'automatic' });
    setFound('ready');
    return () => teardown();
  }, [params.scenarioId, again, loadScenario, teardown]);

  // Nobody is here to accept a suggestion: whatever level a run came in
  // at, on this screen the rules do everything by themselves.
  const level = rules?.level;
  const status = snapshot?.status;
  useEffect(() => {
    if (level !== undefined && level !== 'automatic' && status !== 'ended') setRulesLevel('automatic');
  }, [level, status, setRulesLevel]);

  useWakeLock(Boolean(snapshot));
  useBeforeUnload(status === 'running' || status === 'paused');

  if (found === 'no-scenario' || found === 'no-rules') {
    return (
      <Centered>
        <p className="label">Room screen</p>
        <h1 className="text-xl font-bold text-ink">
          {found === 'no-scenario' ? 'There is no such case on this device.' : 'This case cannot run by itself.'}
        </h1>
        <p className="text-sm text-ink-2">
          {found === 'no-scenario'
            ? 'Open the room screen from the case’s run page.'
            : 'It has no rules, or rules that do not run, so there is nothing to mark what learners do or to move the case on. Run it from the controller, or give it rules in the case editor.'}
        </p>
        <Link className="btn-secondary" href={found === 'no-rules' ? `/faculty/run/${params.scenarioId}` : '/scenarios'}>
          {found === 'no-rules' ? 'Open the controller' : 'Case library'}
        </Link>
      </Centered>
    );
  }
  if (found !== 'ready' || !engine || !snapshot) return <main className="min-h-screen" />;

  const { patient } = engine.scenario;
  const who = `${patient.name}, ${patient.age} y, ${patient.weightKg} kg`;
  const otherDevices = !stationsHere && syncHealth.some((h) => h.kind === 'supabase');

  if (snapshot.status === 'idle') {
    return (
      <Centered>
        <p className="label">Room screen · session {sessionCode}</p>
        <h1 className="text-2xl font-bold tracking-tight text-ink">{who}</h1>
        <p className="text-sm text-ink-2">
          This screen runs the case and shows the monitor. Nobody is at the controls: the case marks what is done at the
          learner station and moves on by its rules. Leave this page open on the room’s screen.
        </p>
        {stationSecret && (
          <div className="flex flex-wrap items-center gap-2 rounded-ctl bg-panel-2 p-3 text-sm" data-testid="room-station">
            <span className="font-semibold text-ink">Learner station</span>
            <StationLink code={sessionCode} secret={stationSecret} otherDevices={otherDevices} />
            <span className="basis-full text-xs text-faint">
              {otherDevices
                ? 'Open it on the learners’ device with the link or the QR code, or in another window here.'
                : 'Open it in another window of this browser, on a screen the learners can reach.'}
            </span>
          </div>
        )}
        <button className="btn-primary px-6 py-3 text-base" onClick={start} data-testid="room-start">
          ▶ Start the case
        </button>
        <p className="text-xs text-faint">
          The record is saved on this device when the case ends. Simulation only — not for clinical use.
        </p>
      </Centered>
    );
  }

  if (snapshot.status === 'ended') {
    return (
      <Centered>
        <p className="label">Room screen · session {sessionCode}</p>
        <h1 className="text-2xl font-bold tracking-tight text-ink">The case has ended.</h1>
        <p className="text-sm text-ink-2" data-testid="room-ended">
          {rules?.endedBy ? 'It ran to its end' : 'It was ended here'} at {formatClock(snapshot.elapsedSec)}. The record is saved
          on this device: your instructor opens it from Debriefs.
        </p>
        <button className="btn-secondary" onClick={() => setAgain((n) => n + 1)} data-testid="room-again">
          Run this case again
        </button>
        <p className="text-xs text-faint">Simulation only — not for clinical use.</p>
      </Centered>
    );
  }

  return (
    <main className="relative h-screen bg-monitor-bg" data-testid="room-running">
      <MonitorDisplay snapshot={snapshot} soundRole="display" />
      <div className="absolute bottom-3 right-3 flex items-center gap-2">
        {snapshot.status === 'paused' && (
          <button className="btn-primary btn-sm" onClick={start}>
            ▶ Resume
          </button>
        )}
        <ConfirmButton label="■ End" confirmLabel="Confirm: end the case" onConfirm={() => void endAndArchive()} className="btn-ghost btn-sm" />
      </div>
    </main>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center px-6 py-10">
      <div className="card w-full max-w-xl space-y-4">{children}</div>
    </main>
  );
}
