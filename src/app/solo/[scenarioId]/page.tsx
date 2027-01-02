'use client';

import { useParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { joinUrl } from '@/components/controller/JoinLink';
import { MonitorDisplay } from '@/components/monitor/MonitorDisplay';
import { EarlierRecords, EndedRecord } from '@/components/station/EndedRecord';
import { OpeningBlock } from '@/components/station/Opening';
import { StackedMonitor } from '@/components/station/StackedMonitor';
import { Station } from '@/components/station/Station';
import { SafetyLine } from '@/components/station/StationNotice';
import { useMonitorTab } from '@/components/station/useMonitorTab';
import { tabStorage } from '@/components/station/useStation';
import { ConfirmButton } from '@/components/ui/ConfirmButton';
import { Toaster } from '@/components/ui/Toaster';
import { formatClock } from '@/lib/format';
import { useMediaQuery } from '@/lib/hooks/useMediaQuery';
import { useUnattendedRun } from '@/lib/hooks/useUnattendedRun';
import type { SessionMode } from '@/lib/rules/protocol';
import { claimDevice } from '@/lib/station/device';
import { soloCoaching } from '@/lib/station/solo';

/**
 * A solo run: one learner works a case alone, on their own device. This
 * page hosts the session, as the room screen does, with the case's rules
 * doing everything by themselves, and draws both halves of the room on one
 * screen: the monitor across the top and the learner station under it, at
 * every width (`Running`).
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

  return (
    <Running
      snapshot={snapshot}
      sessionCode={sessionCode}
      stationSecret={stationSecret}
      device={device}
      onStart={start}
      onPause={pause}
      onEnd={() => void endAndArchive()}
    />
  );
}

/**
 * The run itself: the monitor across the top and the learner station under
 * it, on one screen. The monitor has its share of the window and no more
 * (`StackedMonitor`); the station has the rest, and only its controls
 * scroll, so the readings, the clock, Pause, End and Undo stay where they
 * are. In a window too short for both (under 540 px: a phone on its side)
 * the page scrolls instead; `Station` turns at the same height.
 *
 * The monitor can be sent to a tab of its own (`useMonitorTab`); the
 * station then has this whole page, and Pause and End stay on it.
 */
function Running({
  snapshot,
  sessionCode,
  stationSecret,
  device,
  onStart,
  onPause,
  onEnd,
}: {
  snapshot: NonNullable<ReturnType<typeof useUnattendedRun>['snapshot']>;
  sessionCode: string;
  stationSecret: string | null;
  device: string;
  onStart: () => void;
  onPause: () => void;
  onEnd: () => void;
}) {
  // The monitor is drawn large where the window has the height for it.
  const roomy = useMediaQuery('(min-width: 1024px) and (min-height: 800px)');
  const [link, setLink] = useState<string | null>(null);
  useEffect(() => setLink(joinUrl(sessionCode, true)), [sessionCode]);
  const monitor = useMonitorTab(link);
  const paused = snapshot.status === 'paused';
  const away = monitor.place === 'away';
  // A notice takes a line from the station while it stands: it goes by
  // itself after a while, and the station has its height back.
  const { notice } = monitor;
  const dismiss = useRef(monitor.dismiss);
  dismiss.current = monitor.dismiss;
  useEffect(() => {
    if (!notice) return;
    const gone = window.setTimeout(() => dismiss.current(), 12_000);
    return () => window.clearTimeout(gone);
  }, [notice]);

  // The run's own controls stand at the end of the station's bar: one line
  // for both, and the height a second bar would take goes to the controls.
  const actions = (
    <>
      {away ? (
        <button className="btn-primary min-h-11 px-3" onClick={monitor.showHere} data-testid="monitor-here">
          Show monitor here
        </button>
      ) : (
        <button className="btn-ghost min-h-11 px-3" onClick={monitor.open} disabled={link === null || monitor.place === 'opening'} data-testid="monitor-tab">
          {monitor.place === 'opening' ? (
            'Opening…'
          ) : (
            <>
              Monitor in new tab <span aria-hidden>↗</span>
            </>
          )}
        </button>
      )}
      <button className={`${paused ? 'btn-primary' : 'btn-ghost'} min-h-11 px-3`} onClick={paused ? onStart : onPause} data-testid="solo-pause">
        {paused ? '▶ Resume' : '❚❚ Pause'}
      </button>
      <ConfirmButton label="■ End" confirmLabel="Confirm: end the case" onConfirm={onEnd} className="btn-ghost min-h-11 px-3" />
    </>
  );

  return (
    <main className="flex min-h-dvh flex-col bg-surface [@media(min-height:540px)]:h-dvh" data-testid="solo-running" data-monitor-place={monitor.place}>
      <div className="z-10 flex shrink-0 flex-col bg-monitor-bg" data-testid="solo-monitor">
        {!away && (
          <StackedMonitor>
            <MonitorDisplay snapshot={snapshot} compact={!roomy} showRhythmLabel={false} soundRole="display" />
          </StackedMonitor>
        )}
        {monitor.notice && (
          <p className="flex items-start justify-between gap-3 bg-warn-soft px-3 py-1.5 text-sm text-ink" role="status" data-testid="monitor-notice">
            <span>{monitor.notice}</span>
            <button className="btn-ghost btn-sm shrink-0" onClick={monitor.dismiss}>
              OK
            </button>
          </p>
        )}
      </div>
      <div className="min-h-0 flex-1 border-t border-line">
        {stationSecret ? (
          <Station code={sessionCode} secret={stationSecret} device={device} embedded under="monitor" actions={actions} />
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <p className="text-sm text-muted">This case has nothing to lay out on a station.</p>
            <div className="flex items-center gap-2">{actions}</div>
          </div>
        )}
      </div>
    </main>
  );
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
