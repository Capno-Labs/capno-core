'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { FacultyGate } from '@/components/FacultyGate';
import { RunElsewhere } from '@/components/controller/RunElsewhere';
import { StationLink } from '@/components/controller/StationLink';
import { MonitorDisplay } from '@/components/monitor/MonitorDisplay';
import { EarlierRecords, EndedRecord } from '@/components/station/EndedRecord';
import { OpeningBlock } from '@/components/station/Opening';
import { ConfirmButton } from '@/components/ui/ConfirmButton';
import { Toaster } from '@/components/ui/Toaster';
import { formatClock } from '@/lib/format';
import { useUnattendedRun } from '@/lib/hooks/useUnattendedRun';

/**
 * The room screen: a case run with nobody at the controls. This page hosts
 * the session, as the faculty controller does, with the case's rules doing
 * everything by themselves, and shows the monitor. Learners work at a
 * learner station; the case marks and answers by its rules and ends at its
 * own end. It belongs on the screen that stays on: while it is closed the
 * case does not run, and reloaded it comes back where it stood.
 *
 * It is a screen learners look at, so it shows what a student display
 * shows and no more: not the case's title, not a mark, not a score.
 * Before the start it shows the patient's line and, for a case that has
 * one, the opening its learner station is sent. The record is saved on
 * this device for the instructor's debrief.
 */
export default function RoomPage() {
  return (
    <FacultyGate>
      <Room />
      <Toaster />
    </FacultyGate>
  );
}

function Room() {
  const params = useParams<{ scenarioId: string }>();
  const { found, runAgain, host, opening, engine, snapshot, sessionId, sessionCode, stationSecret, stationsHere, syncHealth, rules, start, endAndArchive } =
    useUnattendedRun(params.scenarioId);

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
  if (host.state.at === 'elsewhere' || host.state.at === 'gone') {
    return (
      <main className="min-h-screen px-4">
        <RunElsewhere host={host} />
      </main>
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
        {/* The case's opening for learners, when it has one: the same
            lines their station shows while it waits. */}
        <OpeningBlock lines={opening} testId="room-opening" />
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
        <EarlierRecords sessionId={sessionId} />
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
          {rules?.endedBy ? 'It ran to its end' : 'It was ended here'} at {formatClock(snapshot.elapsedSec)}.{' '}
          <EndedRecord
            sessionId={sessionId}
            saved="The record is saved on this device: your instructor opens it from Debriefs."
          />
        </p>
        <EarlierRecords sessionId={sessionId} />
        <button className="btn-secondary" onClick={runAgain} data-testid="room-again">
          Run this case again
        </button>
        <p className="text-xs text-faint">Simulation only — not for clinical use.</p>
      </Centered>
    );
  }

  return (
    <main className="relative h-screen bg-monitor-bg" data-testid="room-running">
      <MonitorDisplay snapshot={snapshot} showRhythmLabel={false} soundRole="display" />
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
