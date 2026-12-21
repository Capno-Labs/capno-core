'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { FlowRail } from '@/components/controller/FlowRail';
import { PhaseStepper } from '@/components/controller/PhaseStepper';
import { RulesLevel, RulesSuggestions } from '@/components/controller/RulesPanel';
import { RunDock } from '@/components/controller/RunDock';
import { SessionControls } from '@/components/controller/SessionControls';
import { VitalControls } from '@/components/controller/VitalControls';
import { MonitorDisplay } from '@/components/monitor/MonitorDisplay';
import { Station } from '@/components/station/Station';
import { Icon } from '@/components/ui/Icon';
import { Tabs } from '@/components/ui/Tabs';
import { nextUnfiredEvent, sessionPace } from '@/lib/engine/flow';
import { formatClock } from '@/lib/format';
import { useBeforeUnload } from '@/lib/hooks/useBeforeUnload';
import { useKeyboardShortcuts } from '@/lib/hooks/useKeyboardShortcuts';
import { useWakeLock } from '@/lib/hooks/useWakeLock';
import { PAD_DEVICE, useControllerStore } from '@/lib/store/controllerStore';

/**
 * The places a host can put something of its own on the run screen. Each
 * takes a plain node, is drawn bare (no box and no label of the screen's
 * around it) and is left empty when it is not given. The screen lays the
 * places out; a host lays out only the inside of its own piece.
 */
export interface RunCockpitProps {
  /** The small line above the case's title. Left out, it reads "Live session". */
  eyebrow?: ReactNode;
  /** In the top bar's first line, before the session controls. */
  beforeControls?: ReactNode;
  /** The end of the top bar's second line, after the phases. */
  barEnd?: ReactNode;
  /**
   * The host's piece of the Set up tab, the tab beside the vitals that is
   * open before the start and one tap away after it: connecting the
   * displays and the station, what the run is set to. On a run with a
   * case's rules on, how much they do stands at the top of that tab
   * whether or not the host gives a piece. With neither, there is no Set
   * up tab and the vitals stand alone.
   */
  setup?: ReactNode;
  /**
   * Under the top bar, above the zones: anything of the host's own that is
   * not a panel (the studio's guided tour). The host decides when each is
   * shown. In a fitted window whatever stands here takes its height from
   * the zones, so a tall piece caps its own height and scrolls inside it
   * (`fit:max-h-[38dvh] fit:shrink-0 fit:overflow-y-auto`). What is set
   * before the start goes in `setup`, not here.
   */
  underBar?: ReactNode;
  /**
   * A panel of the host's own over the vitals, at the top of their rail.
   * If it is to have a name for a screen reader it gives itself one, and
   * when it draws nothing it leaves no gap.
   */
  overVitals?: ReactNode;
  /** One more panel, under the vitals. */
  underVitals?: ReactNode;
  /**
   * True where the host already gives the screen its width, its margins
   * and, when the window has room, its height (the studio's shell does).
   * Left out, the screen frames itself and is the page's `<main>`. It must
   * then be the only thing that takes room in the window: no padding
   * around it, nothing above it, and no `<main>` of the host's around it.
   */
  framed?: boolean;
}

/**
 * The screen is a column and, when the window has room, a fitted one whose
 * zones scroll and not the page. Inside a host's frame it takes the height
 * the frame has left.
 */
const FRAMED = 'space-y-3 fit:flex fit:min-h-0 fit:flex-1 fit:flex-col';
/**
 * With no frame it is its own: margins for the top bar to reach across,
 * and the window's height when it is fitted. It takes that height itself
 * and asks its parent for none, so a box of the host's around it needs no
 * height of its own. The box must have no padding and nothing above the
 * screen: either pushes a fitted screen past the end of the window, and
 * the page scrolls by as much.
 */
const ALONE = 'mx-auto w-full max-w-[1760px] space-y-3 px-4 pb-6 md:px-7 fit:flex fit:h-dvh fit:flex-col fit:pb-3';

/**
 * The run screen: the faculty controller for a live session, on whatever is
 * loaded in the controller store. A host loads the run and draws this; the
 * studio's host is `/faculty/run/[scenarioId]`.
 *
 * Besides the run, a host gives it four things. Next's router: End goes
 * to `/debrief/<session id>`, so the host has a page there, or draws
 * something else once the session has ended. A student display at
 * `/student`, where the join link in the bar points. A mounted `Toaster`
 * (the app's root layout has one): what was copied, what a run with its
 * rules on would not do, and that a cleared mark has left an action to the
 * instructor, are said in toasts. And a stylesheet built
 * over this folder with the `desk` breakpoint and the `fit` variants of
 * tailwind.config.ts.
 *
 * A command bar (title, clock, session controls, phase stepper) sits over
 * the cockpit. Up to `desk` the cockpit is two columns (monitor preview +
 * physiology on the left, case flow + the notes/log/patient dock on the
 * right — iPad landscape keeps this layout); at `desk` it becomes a
 * three-zone cockpit: case-flow rail, monitor with the dock beneath, and a
 * physiology rail. Below `lg` (iPad portrait) everything collapses to a
 * single monitor-first stack.
 *
 * When the window has room (the `fit` variants in tailwind.config.ts) the
 * cockpit fills the height it is given and each zone scrolls on its own, so
 * the monitor and the next event stay on screen; otherwise the page scrolls
 * and the command bar sticks. One layout is different: in the two-column
 * fit the monitor and the vitals share the left column and scroll together
 * as one, so there the monitor can be scrolled out of sight (see the grid
 * below).
 *
 * It does not need the studio's shell. Inside the shell (`framed`) it
 * takes the shell's width and height, and its bar sticks under the shell's
 * (`--topbar-h`). With no shell it frames itself, as the page's `<main>`,
 * and its bar sticks at the top of the window.
 *
 * The four zones carry `data-run-zone` (monitor, vitals, flow, dock), the
 * clock `data-run-clock` and the screen `data-run-screen`: fixed markers
 * for the browser tests, which a zone keeps wherever it is moved to. The
 * tour's `data-tour` anchors are separate.
 *
 * The screen keeps itself awake while a session is loaded, warns before a
 * live one is closed, and takes two keys: Space and N.
 */
export function RunCockpit({
  eyebrow = 'Live session',
  beforeControls,
  barEnd,
  setup,
  underBar,
  overVitals,
  underVitals,
  framed = false,
}: RunCockpitProps) {
  const {
    engine,
    snapshot,
    setAlarmsSilenced,
    acknowledgeAlarms,
    stepAlarmLimit,
    setAlarmOff,
    start,
    pause,
    triggerEvent,
    rules,
    sessionId,
    stationSecret,
    learnerPad,
  } = useControllerStore();

  // The right rail's tabs: Set up is open before the start and Vitals
  // from the start on (and Set up again after a Reset, which is a new
  // start). Between those the instructor chooses. A run that takes
  // learner stations has a third, Learners, where the instructor enters
  // what the learners did.
  const idle = snapshot?.status === 'idle';
  const [railTab, setRailTab] = useState<'vitals' | 'learners' | 'setup'>(idle ? 'setup' : 'vitals');
  useEffect(() => setRailTab(idle ? 'setup' : 'vitals'), [idle]);

  useBeforeUnload(snapshot?.status === 'running' || snapshot?.status === 'paused');
  // The controller is often a tablet on a stand: its screen stays awake
  // while a session is loaded, as the student display's does. Once the
  // session has ended there is nothing left to watch, and the device may
  // sleep as it usually would.
  useWakeLock(snapshot !== null && snapshot.status !== 'ended');

  // Space = start/pause; N = fire the next event in narrative order (or the
  // instructor's pinned "make next" override, when one is set). N is
  // the only event-firing key, it always matches the Flow panel's visible
  // "Next up" highlight (the panel pins that card even when a filter would
  // hide it), it only works while the session is live, and the hook guards
  // against key repeat and focused inputs — a grid of number keys would be
  // a stray-keypress hazard, one deliberate key is a pacing tool.
  useKeyboardShortcuts(
    {
      ' ': () => (snapshot?.status === 'running' ? pause() : start()),
      n: () => {
        if (!engine || !snapshot) return;
        if (snapshot.status !== 'running' && snapshot.status !== 'paused') return;
        const next = nextUnfiredEvent(
          engine.getEvents(),
          new Set(snapshot.firedEventIds),
          engine.getPinnedNextEventId(),
        );
        if (next) triggerEvent(next.id);
      },
    },
    !!snapshot && snapshot.status !== 'ended',
  );

  if (!engine || !snapshot) return null;

  // The old script rail flashed imminent autos in the sticky bar; keep that
  // safety net when auto events are on and the Flow panel may be scrolled away.
  const imminentAuto =
    snapshot.autoEventsEnabled && snapshot.status === 'running'
      ? engine
          .getEvents()
          .filter((e) => e.autoAtSec !== undefined && !snapshot.firedEventIds.includes(e.id))
          .map((e) => ({ label: e.label, remaining: e.autoAtSec! - snapshot.elapsedSec }))
          .filter((x) => x.remaining > 0 && x.remaining <= 30)
          .sort((a, b) => a.remaining - b.remaining)[0]
      : undefined;

  // Pace against the lab slot (authored budget, else the library estimate).
  const pace = sessionPace(engine.scenario, snapshot.elapsedSec);
  const hardBudget = engine.scenario.targetDurationSec !== undefined;
  const paceLive = snapshot.status === 'running' || snapshot.status === 'paused';

  // A run that takes stations takes what the instructor enters for the
  // learners too: the same tray, at a pad that is not on the stations'
  // line. It is a new pad for each run.
  const takesLearners = stationSecret !== null;

  // The vitals rail: the host's panel over the vital controls, the
  // controls, and the host's panel under them. Drawn alone, or as the
  // Vitals tab beside Set up.
  const vitals = (
    <>
      {overVitals}
      <VitalControls />
      {underVitals}
    </>
  );

  // In a host's frame the screen is a box of the frame's `<main>`. Alone
  // it is the page's main part itself, so the page has that landmark and
  // the bar's `<header>` is not taken for the page's banner.
  const Frame = framed ? 'div' : 'main';

  return (
    <Frame className={framed ? FRAMED : ALONE} data-run-screen>
      {/* Command bar: title, clock, and session controls. Sticky while the
          page scrolls; in the viewport-fit cockpit nothing scrolls past it.
          Kept compact so the monitor preview keeps its height on iPad
          (still fully supported, just no longer the primary device). It
          sticks under the shell's top bar, whose height the shell gives as
          `--topbar-h`; with no shell that is the top of the window. */}
      <div className="sticky top-[var(--topbar-h,0px)] z-20 -mx-4 space-y-2 border-b border-line bg-surface px-4 py-2 md:-mx-7 md:px-7 fit:static fit:shrink-0">
        {/* One row at the three-zone width: a long title truncates rather
            than pushing the controls onto a second line (every line here
            is height the monitor and dock lose). */}
        <header className="flex flex-wrap items-center justify-between gap-3 fit3:flex-nowrap">
          <div className="flex min-w-0 items-baseline gap-3 fit3:flex-1">
            <div className="min-w-0">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.11em] text-brand-strong">
                {eyebrow}
              </div>
              <h1
                className="truncate text-xl font-bold tracking-[-0.02em]"
                title={engine.scenario.title}
              >
                {engine.scenario.title}
              </h1>
            </div>
            <span className="shrink-0 font-mono text-3xl font-bold tabular-nums text-ink" data-run-clock>
              {formatClock(snapshot.elapsedSec)}
            </span>
            {paceLive && (
              <span
                className={`shrink-0 self-center rounded-ctl px-2 py-1 font-mono text-xs font-semibold tabular-nums ring-1 ${
                  pace.state === 'over'
                    ? 'bg-warn-soft text-warn-strong ring-warn/40'
                    : pace.state === 'low'
                      ? 'bg-panel-2 text-warn-strong ring-warn/40'
                      : 'bg-panel-2 text-muted ring-line'
                }`}
                title={`${hardBudget ? 'Lab slot budget' : 'Estimated run time'}: ${formatClock(pace.budgetSec)}`}
              >
                {pace.state === 'over'
                  ? `+${formatClock(pace.overBySec)} over`
                  : `${formatClock(pace.remainingSec)} left`}
              </span>
            )}
            {imminentAuto && (
              <span
                className="shrink-0 self-center rounded-ctl bg-warn-soft px-2 py-1 text-xs font-semibold text-warn-strong ring-1 ring-warn/40 motion-safe:animate-pulse"
                title="Scripted event about to fire automatically"
              >
                ⏱ {imminentAuto.label} · {formatClock(imminentAuto.remaining)}
              </span>
            )}
          </div>
          <span className="flex flex-wrap items-center gap-2 fit3:shrink-0 fit3:flex-nowrap">
            {beforeControls}
            <SessionControls />
          </span>
        </header>
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <PhaseStepper />
          </div>
          {barEnd}
        </div>
      </div>

      {underBar}

      {/* Cockpit grid. Below `desk` this is the proven two-column layout
          (iPad landscape stays two columns — see tailwind.config.ts); at
          `desk` the wrappers dissolve (display: contents) into the
          three-zone cockpit: case-flow rail | monitor + dock | physiology
          rail. Every zone needs min-w-0 so waveforms and truncated text can
          shrink inside grid tracks.

          Row 2 is flexible at `desk` so the rails (which span both rows)
          stretch it rather than row 1 — otherwise a gap opens between the
          monitor and the dock.

          Viewport fit: the grid takes the height left under the command
          bar. At `fit3` row 1 is the monitor's own height and row 2 (the
          dock) takes the rest; the rails span both and scroll. At `fit2`
          the right column is a flex stack (the dock keeps a fixed height
          there, so the Flow gets the room), and the left column scrolls
          as one: the monitor, then the vitals, each at its own height.
          Where both fit the column, nothing scrolls. The right column and
          the bar do not move, and the page stays fitted.

          Why the left column scrolls as one at `fit2`. If the vitals took
          what the monitor leaves of the column and scrolled inside that,
          they would often have a strip or nothing: in the studio a run
          with a case's rules on (the machine readings on the monitor, the
          rules' band over the grid) would leave them 47px in a window
          1366 by 950, and the band under the bar before the start would
          leave them nothing. The page does not scroll at `fit2`, so they
          could not be reached at all. What it costs is in a tall window,
          where the monitor would leave the vitals room: the monitor does
          not stay put over them there, and goes up out of sight as the
          column is scrolled.

          The grid's own overflow is a safety valve for a monitor taller
          than the window allows (an arterial line, V5, machine readings
          and a twitch monitor each add a row). At `fit3` the grid is a
          size container and the rails are pinned at its visible height
          (100cqh, sticky), so only the centre column moves when that
          happens — the Flow and the vitals stay put. At `fit2` the
          monitor is in the left column, which takes that scroll itself.

          The `fit*` variants sort before the screen variants, so a fit
          utility that must override `md:`/`desk:` on the same element is
          written stacked (`desk:fit3:…`). */}
      <div className="grid gap-3 lg:grid-cols-2 desk:grid-cols-[minmax(340px,0.8fr)_minmax(0,1.6fr)_minmax(340px,0.8fr)] desk:grid-rows-[auto_1fr] fit:min-h-0 fit:flex-1 fit:overflow-y-auto fit2:grid-rows-[minmax(0,1fr)] fit3:[container-type:size] desk:fit3:grid-rows-[auto_minmax(108px,1fr)]">
        {/* lg left column: preview + physiology controls.

            Below `lg` (a tablet held upright, a narrow window) there is
            one column, and both column wrappers dissolve into the grid
            (`max-lg:contents`) so that the four panes can be put in
            working order: the monitor, then the rail that runs the case
            (script, events, assessment), then the vitals, then the dock.
            In DOM order the case rail would come after the whole vitals
            rail, more than two screens down.

            At `fit2` it is the box that scrolls, with the monitor and the
            vitals in it, and it keeps that scroll to itself. A scroll box
            clips what it holds at its own edge, and the monitor's ring is
            drawn a pixel outside the monitor, so the column is a pixel
            wider on each side (a negative margin) and padded back by as
            much: nothing in it changes size. That keeps the ring on the
            right, towards the other column. On the left the grid clips
            the ring at its own edge, as it did before the column was a
            scroll box. */}
        <div className="min-w-0 max-lg:contents lg:space-y-3 desk:space-y-0 desk:contents fit2:-mx-px fit2:overflow-y-auto fit2:overscroll-contain fit2:px-px">
          {/* The frame keeps the monitor's natural height (no explicit
              height: the alarm-setup overlay and the monitor's own h-full
              size against it). */}
          <div
            className="min-w-0 max-lg:order-1 desk:col-start-2 desk:row-start-1"
            data-run-zone="monitor"
          >
            <div className="overflow-hidden rounded-xl ring-1 ring-line">
              <div className="flex items-center justify-between bg-panel px-3 py-1.5">
                <span className="text-xs font-semibold uppercase tracking-wider text-faint">
                  Live monitor (what students see)
                </span>
                <button
                  className="inline-flex items-center gap-1 text-xs text-muted hover:text-ink"
                  onClick={() => setAlarmsSilenced(!snapshot.alarmsSilenced)}
                >
                  <Icon name={snapshot.alarmsSilenced ? 'bell-off' : 'bell'} size={13} />
                  {snapshot.alarmsSilenced ? 'alarms paused' : 'pause all alarms'}
                </button>
              </div>
              <MonitorDisplay
                snapshot={snapshot}
                compact
                alarmSetup={{ stepLimit: stepAlarmLimit, setOff: setAlarmOff, silence: acknowledgeAlarms }}
              />
            </div>
          </div>
          {/* Physiology rail: the host's own panel over the vitals when it
              has one, the vitals, then the host's panel under them. At
              `fit3` it is a scroll box of its own and keeps its scroll to
              itself. At `fit2` it is as tall as what it holds, and the
              column round it is what scrolls. The 1px padding keeps the
              cards' rings from being clipped by whichever box that is. */}
          <div
            className="min-w-0 space-y-3 max-lg:order-3 desk:col-start-3 desk:row-start-1 desk:row-span-2 desk:self-start fit:p-px fit3:sticky fit3:top-0 fit3:h-[100cqh] fit3:overflow-y-auto fit3:overscroll-contain"
            data-tour={setup || rules ? undefined : 'vitals'}
            data-run-zone="vitals"
          >
            {setup || rules || takesLearners ? (
              <Tabs
                label="Right rail"
                tabs={[
                  {
                    id: 'vitals' as const,
                    label: 'Vitals',
                    // The tour's anchor is inside the tab, so its step on
                    // the vitals shows this tab when Set up is open.
                    panel: (
                      <div className="space-y-3" data-tour="vitals">
                        {vitals}
                      </div>
                    ),
                  },
                  ...(takesLearners
                    ? [
                        {
                          id: 'learners' as const,
                          label: 'Learners',
                          panel: (
                            <div className="overflow-hidden rounded-xl ring-1 ring-line" data-run-learners>
                              <Station key={sessionId} code={sessionId} secret="" device={PAD_DEVICE} pad={learnerPad} />
                            </div>
                          ),
                        },
                      ]
                    : []),
                  {
                    id: 'setup' as const,
                    label: 'Set up',
                    panel: (
                      <div className="space-y-3" data-run-setup>
                        <RulesLevel />
                        {setup}
                      </div>
                    ),
                  },
                ]}
                value={railTab}
                onChange={setRailTab}
                listClassName="flex"
              />
            ) : (
              vitals
            )}
          </div>
        </div>

        {/* lg right column: case flow (events + linked actions), then the
            notes/log/patient dock (which sits under the monitor at desk). */}
        <div className="min-w-0 max-lg:contents lg:space-y-3 desk:space-y-0 desk:contents fit2:flex fit2:min-h-0 fit2:flex-col">
          <div
            className="min-w-0 max-lg:order-2 desk:col-start-1 desk:row-start-1 desk:row-span-2 desk:self-start fit2:min-h-0 fit2:flex-1 fit3:sticky fit3:top-0 fit3:h-[100cqh]"
            data-run-zone="flow"
          >
            <div className="flex flex-col gap-3 fit:h-full fit:min-h-0">
              <RulesSuggestions />
              <div className="fit:min-h-0 fit:flex-1">
                <FlowRail />
              </div>
            </div>
          </div>
          <div
            className="min-w-0 max-lg:order-4 desk:col-start-2 desk:row-start-2 desk:self-start fit2:h-56 fit2:shrink-0 fit3:min-h-0 desk:fit3:self-stretch"
            data-run-zone="dock"
          >
            <RunDock />
          </div>
        </div>
      </div>
    </Frame>
  );
}
