'use client';

import { useParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { MonitorDisplay } from '@/components/monitor/MonitorDisplay';
import { EarlierRecords, EndedRecord } from '@/components/station/EndedRecord';
import { OpeningBlock } from '@/components/station/Opening';
import { Station } from '@/components/station/Station';
import { SafetyLine } from '@/components/station/StationNotice';
import { tabStorage } from '@/components/station/useStation';
import { ConfirmButton } from '@/components/ui/ConfirmButton';
import { Toaster } from '@/components/ui/Toaster';
import { formatClock } from '@/lib/format';
import { useUnattendedRun } from '@/lib/hooks/useUnattendedRun';
import type { SessionMode } from '@/lib/rules/protocol';
import { claimDevice } from '@/lib/station/device';
import { soloCoaching } from '@/lib/station/solo';

/**
 * A solo run: one learner works a case alone, on their own device. This
 * page hosts the session, as the room screen does, with the case's rules
 * doing everything by themselves, and draws both halves of the room on one
 * screen: the monitor and the learner station, side by side on a wide
 * screen and one above the other on a narrow one.
 *
 * It is practice. The case, its rules and its marks are all in this
 * browser, so it is not a place for a graded run, and the page says so.
 * The run sends nothing over the network: its station and its monitor are
 * kept to this machine (`useUnattendedRun`, `alone`).
 *
 * It is a screen a learner looks at, so while the case runs it shows what
 * a student display and a learner station show and no more: not the
 * case's title, not a mark, not a score. Before the start it shows the
 * patient's line and, for a case that has one, the opening its learner
 * station is sent. It is not behind the faculty gate: it is the learner's
 * own page.
 */

type Opened = { mode: SessionMode | undefined; device: string };

export default function SoloPage() {
  const params = useParams<{ scenarioId: string }>();
  // Read once the page is in the browser: how much the link asks the run
  // to coach, and this tab's name as a station.
  const [opened, setOpened] = useState<Opened | null>(null);
  const read = useRef(false);
  useEffect(() => {
    // Once: a development build runs effects twice.
    if (read.current) return;
    read.current = true;
    const mode = soloCoaching(window.location.search);
    void claimDevice(tabStorage(), (bytes) => crypto.getRandomValues(bytes), navigator.locks ?? null).then((device) =>
      setOpened({ mode, device }),
    );
  }, []);

  if (!opened) return <main className="min-h-screen" />;
  return (
    <>
      <Solo scenarioId={params.scenarioId} mode={opened.mode} device={opened.device} />
      <Toaster />
    </>
  );
}

function Solo({ scenarioId, mode, device }: { scenarioId: string; mode: SessionMode | undefined; device: string }) {
  const { found, runAgain, opening, engine, snapshot, sessionId, sessionCode, stationSecret, rules, start, pause, endAndArchive } = useUnattendedRun(
    scenarioId,
    { alone: true, mode },
  );
  const wide = useWide();

  if (found === 'no-scenario' || found === 'no-rules') {
    return (
      <Centered>
        <h1 className="text-xl font-bold text-ink">
          {found === 'no-scenario' ? 'This case is not on this device.' : 'This case cannot run by itself.'}
        </h1>
        <p className="text-sm text-ink-2" data-testid="solo-missing">
          {found === 'no-scenario'
            ? 'A solo run opens a case that comes with the app, or one saved in this browser. Ask whoever sent you the link.'
            : 'It has no rules, or rules that do not run, so there is nothing to answer what you do or to move the case on. Ask whoever sent you the link.'}
        </p>
      </Centered>
    );
  }
  if (found !== 'ready' || !engine || !snapshot) return <main className="min-h-screen" />;

  const { patient } = engine.scenario;
  const who = `${patient.name}, ${patient.age} y, ${patient.weightKg} kg`;

  if (snapshot.status === 'idle') {
    return (
      <Centered>
        <h1 className="text-2xl font-bold tracking-tight text-ink" data-testid="solo-patient">
          {who}
        </h1>
        {/* The case's opening for learners, when it has one. Once the case
            is running it is under the station's Opening button. */}
        <OpeningBlock lines={opening} testId="solo-opening" />
        <p className="text-sm text-ink-2">
          You work this case on your own. The monitor and your station are on this one screen: give the drugs, turn the
          controls, report each step and say what you see. The case answers by its rules and ends at its own end.
        </p>
        <EarlierRecords sessionId={sessionId} />
        <button className="btn-primary px-6 py-3 text-base" onClick={start} data-testid="solo-start">
          ▶ Start the case
        </button>
        <p className="text-xs text-faint" data-testid="solo-practice">
          This is practice. The case, its rules and the record of your run are kept on this device.
        </p>
      </Centered>
    );
  }

  if (snapshot.status === 'ended') {
    return (
      <Centered>
        <h1 className="text-2xl font-bold tracking-tight text-ink">The case has ended.</h1>
        <p className="text-sm text-ink-2" data-testid="solo-ended">
          {rules?.endedBy ? 'It ran to its end' : 'You ended it'} at {formatClock(snapshot.elapsedSec)}.{' '}
          <EndedRecord sessionId={sessionId} saved="The record is kept on this device." />
        </p>
        <EarlierRecords sessionId={sessionId} />
        <button className="btn-secondary" onClick={runAgain} data-testid="solo-again">
          Run this case again
        </button>
      </Centered>
    );
  }

  const paused = snapshot.status === 'paused';
  return (
    <main className="flex min-h-dvh flex-col bg-surface lg:h-dvh lg:flex-row" data-testid="solo-running">
      {/* Beside the station on a wide screen. On a narrow one the station
          is beneath it: on an upright tablet the monitor stays in view
          while the station scrolls; on a phone it would leave the station
          no room, so the page scrolls between the two. */}
      <div
        className="z-10 flex shrink-0 flex-col bg-monitor-bg lg:min-h-0 lg:min-w-0 lg:flex-1 [@media(min-width:768px)_and_(min-height:900px)]:sticky [@media(min-width:768px)_and_(min-height:900px)]:top-0"
        data-testid="solo-monitor"
      >
        <div className="lg:min-h-0 lg:flex-1">
          <MonitorDisplay snapshot={snapshot} compact={!wide} showRhythmLabel={false} soundRole="display" />
        </div>
        <div className="flex shrink-0 items-center justify-between gap-2 px-3 pb-2 lg:pb-3">
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">Solo run · practice</p>
          <div className="flex items-center gap-2">
            <button className={paused ? 'btn-primary btn-sm' : 'btn-ghost btn-sm'} onClick={paused ? start : pause} data-testid="solo-pause">
              {paused ? '▶ Resume' : '❚❚ Pause'}
            </button>
            <ConfirmButton label="■ End" confirmLabel="Confirm: end the case" onConfirm={() => void endAndArchive()} className="btn-ghost btn-sm" />
          </div>
        </div>
      </div>
      <div className="lg:min-h-0 lg:w-[26rem] lg:shrink-0 lg:border-l lg:border-line">
        {stationSecret ? (
          <Station code={sessionCode} secret={stationSecret} device={device} embedded />
        ) : (
          <p className="p-6 text-sm text-muted">This case has nothing to lay out on a station.</p>
        )}
      </div>
    </main>
  );
}

/** Whether the window is wide enough for the monitor and the station side
 *  by side (the `lg` breakpoint the layout turns at). False until the page
 *  is in the browser. */
function useWide(): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(min-width: 1024px)');
    const read = () => setWide(query.matches);
    read();
    query.addEventListener('change', read);
    return () => query.removeEventListener('change', read);
  }, []);
  return wide;
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center px-6 py-10">
      <div className="card w-full max-w-xl space-y-4">
        <p className="label">Solo run</p>
        {children}
        <SafetyLine />
      </div>
    </main>
  );
}
