'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityFeed } from '@/components/controller/ActivityFeed';
import { ChangePanel, ManualChip, NO_CHANGE, type ChangeView } from '@/components/controller/ChangePanel';
import { FitMonitor } from '@/components/controller/FitMonitor';
import { FlowRail, type FlowView } from '@/components/controller/FlowRail';
import { FITTED_WINDOW } from '@/components/controller/fitScale';
import { fireNext } from '@/components/controller/fireOnce';
import { LearnersFeed, LearnersLast } from '@/components/controller/LearnersFeed';
import { NextBar } from '@/components/controller/NextBar';
import { nextEventOf } from '@/components/controller/nextEvent';
import { NoteBox } from '@/components/controller/NotesPanel';
import { PatientDetails } from '@/components/controller/PatientCard';
import { PhaseStepper } from '@/components/controller/PhaseStepper';
import { ResultsList } from '@/components/controller/ResultsPanel';
import { RulesLevel, RulesSuggestions } from '@/components/controller/RulesPanel';
import { RunRecord, type RecordView } from '@/components/controller/RunRecord';
import type { ControlGroup } from '@/components/controller/runLayout';
import { bringBelowBar } from '@/components/controller/runBar';
import { RunTools, type RunTool } from '@/components/controller/RunTools';
import { SayNow, SayNowAloud } from '@/components/controller/SayNow';
import { SessionControls } from '@/components/controller/SessionControls';
import { VitalControls } from '@/components/controller/VitalControls';
import { MonitorDisplay } from '@/components/monitor/MonitorDisplay';
import { Station } from '@/components/station/Station';
import { Icon } from '@/components/ui/Icon';
import { releaseHiddenFocus, TabList, TabPanel, tabPanelId, type TabItem } from '@/components/ui/Tabs';
import { sessionPace } from '@/lib/engine/flow';
import { formatClock } from '@/lib/format';
import { useBeforeUnload } from '@/lib/hooks/useBeforeUnload';
import { useKeyboardShortcuts } from '@/lib/hooks/useKeyboardShortcuts';
import { useMediaQuery } from '@/lib/hooks/useMediaQuery';
import { useWakeLock } from '@/lib/hooks/useWakeLock';
import { hasScript } from '@/lib/scenarios/script';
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
   * The host's piece of the Set up tab, the panel's tab that is open
   * before the start and one tap away after it: connecting the displays
   * and the station, what the run is set to. On a run with a case's rules
   * on, how much they do stands at the top of that tab whether or not the
   * host gives a piece. With neither, there is no Set up tab.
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
   * A panel of the host's own at the top of the Patient tab, over the
   * chart and the results: what the host knows of the patient that the
   * screen does not. If it is to have a name for a screen reader it gives
   * itself one, and when it draws nothing it leaves no gap.
   */
  patient?: ReactNode;
  /**
   * A panel of the host's own over the vital controls, at the top of the
   * Controls. Named and drawn as `patient` is.
   */
  overVitals?: ReactNode;
  /** One more panel, under the vital controls. */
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

/** The panel's tabs, in their order. `change` (a shortcut, or one vital sign) is there beside the run sheet only. */
type PanelTab = 'run' | 'change' | 'controls' | 'learners' | 'patient' | 'record' | 'setup';

/** Where the Controls leave the tabs for a column of their own: the `desk` breakpoint. */
const WIDE = '(min-width: 1440px)';

/** The groups of the Controls that a tool opens. */
const REVEALS: Partial<Record<string, readonly ControlGroup[]>> = { rhythm: ['rhythm'], airway: ['capno', 'machine'] };

/** A tab whose content scrolls as one, in a fitted window. */
const SCROLLS = 'fit:min-h-0 fit:overflow-y-auto fit:overscroll-contain fit:p-px';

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
 * the monitor and one panel beside it. Under the monitor is a box for a
 * faculty note. The panel has one set of tabs, the same at every width:
 *  - **Run**: the case's flow: what to do now, its script where it has
 *    one, and all its events;
 *  - **Controls**: the vital controls, with the host's panels over and
 *    under them;
 *  - **Learners**, on a run that takes learner stations: the instructor's
 *    own pad, for what the learners were seen or heard to do, with the last
 *    thing they did in a line over it and all of it in a list under it;
 *  - **Patient**: the host's panel, the chart, and results to send;
 *  - **Record**: the log, the notes taken, the rating scale;
 *  - **Set up**, where there is something to set: how much the rules do,
 *    and the host's piece. It is open before the start (and again after a
 *    Reset); Run is open from the start. Which tab is open is not kept for
 *    the next run.
 * The next event and Fire stand under the panel whichever tab is open
 * (`NextBar`), with Rate, a tap to the rating scale and a tap back, on a
 * case that has one.
 * With the run sheet in place of the Now view (`RunSheet`, a button there)
 * the panel is the wider of two columns at every width. Its tabs, the
 * Controls among them, are then a grid of tools under the monitor
 * (`RunTools`), with what has just happened (`ActivityFeed`), and the
 * monitor has a face of its own for the instructor.
 * Otherwise, on a wide window (`desk`), the Controls are a column of their
 * own beside the panel, and the panel's other tabs are as before.
 *
 * When the window has room (the `fit` variants in tailwind.config.ts) the
 * screen fills the height it is given and each column scrolls on its own,
 * so the monitor stays on screen; otherwise the page scrolls and the
 * command bar sticks.
 *
 * It does not need the studio's shell. Inside the shell (`framed`) it
 * takes the shell's width and height, and its bar sticks under the shell's
 * (`--topbar-h`). With no shell it frames itself, as the page's `<main>`,
 * and its bar sticks at the top of the window.
 *
 * The zones carry `data-run-zone` (monitor, panel, flow for what the Run
 * tab holds, controls), the clock `data-run-clock` and the screen
 * `data-run-screen`: fixed markers for the browser tests, which a zone
 * keeps wherever it is moved to. The tour's `data-tour` anchors are
 * separate.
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
  patient,
  overVitals,
  underVitals,
  framed = false,
}: RunCockpitProps) {
  const {
    engine,
    snapshot,
    setAlarmsSilenced,
    cycleNibp,
    acknowledgeAlarms,
    stepAlarmLimit,
    setAlarmOff,
    start,
    pause,
    rules,
    stationSecret,
    learnerPad,
  } = useControllerStore();
  // The run's own id, and not the one its record is kept under: that can be
  // another once it has ended, and what is half written here stays.
  const sessionId = snapshot?.sessionId ?? '';

  // The panel's tab: Set up is open before the start (where there is
  // one) and Run from the start on, and Set up again after a Reset, which
  // is a new start. Between those the instructor chooses. On a wide window
  // the Controls are not a tab: if they were the tab open, Run is.
  const idle = snapshot?.status === 'idle';
  const hasSetup = setup != null || rules !== null;
  const opening: PanelTab = idle && hasSetup ? 'setup' : 'run';
  // Turned in the same render as the start (or the Reset) that turns it,
  // so that no tap in between is undone a moment later.
  const [chosen, setChosen] = useState<{ opening: PanelTab; tab: PanelTab }>({ opening, tab: opening });
  if (chosen.opening !== opening) setChosen({ opening, tab: opening });
  const tab = chosen.opening === opening ? chosen.tab : opening;
  const setTab = (next: PanelTab) => setChosen({ opening, tab: next });
  const wide = useMediaQuery(WIDE);
  // The run sheet in place of the Now view, once it is asked for in this
  // run. Asked for before the start it is for reading ahead, and the run
  // still starts on Now. It has the screen laid out for it at every width: two columns, the
  // wider one the panel's, with the panel's tabs under the monitor and the
  // Controls one of them.
  const [sheetFor, setSheetFor] = useState<{ sessionId: string; idle: boolean } | null>(null);
  const sheet = sheetFor?.sessionId === sessionId && sheetFor.idle === idle;
  const ownColumn = wide && !sheet;
  const shown: PanelTab = (ownColumn && tab === 'controls') || (!sheet && tab === 'change') ? 'run' : tab;
  const panels = useId();
  // The Controls are hidden by width and tab together, and not by a
  // `TabPanel`: the focus is taken back here from them once they are gone.
  const controls = useRef<HTMLDivElement | null>(null);
  useEffect(() => releaseHiddenFocus(controls.current), [shown, ownColumn]);

  // Which list of the record is open, and where Rate was pressed: the tab
  // and the list to go back to, and how far the page was scrolled (it
  // scrolls only where the screen is not fitted to the window). Reset
  // starts these again with the rest of the attempt.
  const fitted = useMediaQuery(FITTED_WINDOW);
  const [record, setRecord] = useState<{ sessionId: string; view: RecordView }>({ sessionId, view: 'log' });
  const recordView = record.sessionId === sessionId ? record.view : 'log';
  const setRecordView = (view: RecordView) => setRecord({ sessionId, view });
  // Which view of the case is open, once one is chosen. A choice holds for
  // the part of the run it was made in: what was opened to read ahead
  // before the start is not what the case starts on.
  const [flow, setFlow] = useState<{ sessionId: string; idle: boolean; view: FlowView } | null>(null);
  const flowView = flow?.sessionId === sessionId && flow.idle === idle ? flow.view : null;
  const [review, setReview] = useState(0);
  const setFlowView = (view: FlowView) => setFlow({ sessionId, idle, view });
  const [change, setChange] = useState<{ sessionId: string; view: ChangeView } | null>(null);
  const changeView: ChangeView = change?.sessionId === sessionId ? change.view : NO_CHANGE;
  const setChangeView = (view: ChangeView) => setChange({ sessionId, view });
  // Beside the run sheet the tabs are tools, and some open a part of a tab:
  // which one was pressed, and the part to bring to the top once it is drawn.
  const [tool, setTool] = useState<string | null>(null);
  // Counted, so that a group closed by hand opens again on the next press.
  const [visit, setVisit] = useState(0);
  const goTo = useRef<string | null>(null);
  useLayoutEffect(() => {
    const part = goTo.current === null ? null : document.querySelector<HTMLElement>(goTo.current);
    goTo.current = null;
    if (!part) return;
    const box = part.closest<HTMLElement>('[data-tab-panel], [data-run-controls]');
    if (fitted && box) box.scrollTop += part.getBoundingClientRect().top - box.getBoundingClientRect().top;
    else if (!fitted) {
      part.scrollIntoView({ block: 'start', behavior: 'instant' });
      bringBelowBar(part);
    }
  });
  const cameFrom = useRef<{ sessionId: string; tab: PanelTab; view: RecordView; pageAt: number } | null>(null);
  const panelTop = useRef<HTMLDivElement | null>(null);
  // Where the page is to be once the tab just chosen is drawn.
  const pageTo = useRef<number | 'panel' | null>(null);
  useLayoutEffect(() => {
    const to = pageTo.current;
    pageTo.current = null;
    if (to === null || fitted) return;
    if (to !== 'panel') {
      window.scrollTo({ top: to, behavior: 'instant' });
      return;
    }
    // The scale starts at the panel's top: brought into the window only if
    // it is out of it, so that the monitor above stays in view if it was.
    const panel = panelTop.current;
    if (!panel || bringBelowBar(panel)) return;
    if (panel.getBoundingClientRect().top > window.innerHeight * 0.75) panel.scrollIntoView({ block: 'start', behavior: 'instant' });
  });

  useBeforeUnload(snapshot?.status === 'running' || snapshot?.status === 'paused');
  // The controller is often a tablet on a stand: its screen stays awake
  // while a session is loaded, as the student display's does. Once the
  // session has ended there is nothing left to watch, and the device may
  // sleep as it usually would.
  useWakeLock(snapshot !== null && snapshot.status !== 'ended');

  // Space = start/pause; N = fire the next event in narrative order (or the
  // instructor's pinned "make next" override, when one is set). Once the
  // case's last event has fired there is no next one, and N does nothing. N is
  // the only event-firing key, it always matches the bar under the panel
  // and the Flow panel's "Next up" highlight (that card is pinned even when
  // a filter would hide it), it only works while the session is live, and the hook guards
  // against key repeat and focused inputs — a grid of number keys would be
  // a stray-keypress hazard, one deliberate key is a pacing tool.
  useKeyboardShortcuts(
    {
      ' ': () => (snapshot?.status === 'running' ? pause() : start()),
      n: () => {
        if (!engine || !snapshot) return;
        if (snapshot.status !== 'running' && snapshot.status !== 'paused') return;
        // As the run stands at the press: never an event the patient will
        // not take, one a rule of the case will fire, or one it is offering
        // (N accepts no offer).
        const next = nextEventOf(engine, snapshot, useControllerStore.getState().rules?.events);
        if (next) fireNext(next.id);
      },
    },
    !!snapshot && snapshot.status !== 'ended',
  );

  if (!engine || !snapshot) return null;

  // The soonest automatic event is not always the next in order, so it is
  // named in the top bar as its time comes.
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

  const tabs: TabItem<PanelTab>[] = [
    { id: 'run', label: 'Run' },
    ...(sheet ? [{ id: 'change' as const, label: changeView.list === 'events' ? 'Events' : 'Vitals' }] : []),
    ...(ownColumn ? [] : [{ id: 'controls' as const, label: 'Controls' }]),
    ...(takesLearners ? [{ id: 'learners' as const, label: 'Learners' }] : []),
    { id: 'patient', label: 'Patient' },
    { id: 'record', label: 'Record' },
    ...(hasSetup ? [{ id: 'setup' as const, label: 'Set up' }] : []),
  ];
  // A tab the instructor chose themself is where they are now: Rate's way
  // back is to where Rate was pressed, and that is no longer it.
  const chooseTab = (next: PanelTab) => {
    cameFrom.current = null;
    setTool(null);
    setTab(next);
  };
  // What each of the panel's tabs hands its panel. A panel stays mounted
  // while another tab is open.
  const panel = (id: Exclude<PanelTab, 'controls'>) => ({
    panels,
    id,
    label: tabs.find((t) => t.id === id)?.label ?? id,
    active: shown === id,
    onShow: () => chooseTab(id),
  });

  // Rate: to the scale, and from it back to where the instructor was.
  const rated = engine.scenario.assessment !== undefined;
  const rating = rated && shown === 'record' && recordView === 'rating';
  const from = cameFrom.current?.sessionId === sessionId ? cameFrom.current : null;
  const backTab = from && tabs.some((t) => t.id === from.tab) ? from.tab : 'run';
  const pressRate = () => {
    if (!rating) {
      cameFrom.current = { sessionId, tab: shown, view: recordView, pageAt: window.scrollY };
      pageTo.current = 'panel';
      setRecordView('rating');
      setTab('record');
      return;
    }
    cameFrom.current = null;
    pageTo.current = from?.pageAt ?? null;
    if (from) setRecordView(from.view);
    setTab(backTab);
  };
  const nextBar = (className: string) => (
    <div className={`flex flex-col gap-1.5 empty:hidden ${className}`} data-run-foot>
      <SayNow />
      <NextBar
        className="rounded-xl"
        onReview={() => {
          setFlowView('events');
          setReview((n) => n + 1);
          chooseTab('run');
        }}
        rate={
          rated
            ? { backTo: rating ? (tabs.find((t) => t.id === backTab)?.label ?? 'Run') : null, onPress: pressRate }
            : undefined
        }
      />
    </div>
  );

  const tabRow = (
    <TabList
      label="Run screen"
      tabs={tabs}
      value={shown}
      onChange={chooseTab}
      panels={panels}
      // Six tabs fit one line on a panel 360px wide (a window 1024
      // wide, a run that takes learner stations): each name on one
      // line, a little less room around it.
      className="flex shrink-0 [&>[role=tab]]:whitespace-nowrap [&>[role=tab]]:px-1.5"
    />
  );

  const toSheet = () => {
    setFlowView('now');
    pageTo.current = 'panel';
    chooseTab('run');
  };
  /** A tool that opens a tab, at one part of it if `part` finds one. Pressed again, back to the sheet. */
  const opens = (id: string, label: string, icon: RunTool['icon'], title: string, to: PanelTab, part?: string): RunTool => {
    const on = tool === id && shown === to;
    return {
      id,
      label,
      icon,
      title,
      on,
      panel: tabPanelId(panels, to),
      onPress: () => {
        if (on) return toSheet();
        if (part) goTo.current = part;
        else pageTo.current = 'panel';
        chooseTab(to);
        setTool(id);
        setVisit((n) => n + 1);
      },
    };
  };
  const inFlow = (id: FlowView, label: string, icon: RunTool['icon'], title: string): RunTool => ({
    id,
    label,
    icon,
    title,
    on: shown === 'run' && flowView === id,
    onPress: () => {
      if (shown === 'run' && flowView === id) return toSheet();
      setFlowView(id);
      pageTo.current = 'panel';
      chooseTab('run');
    },
  });
  const inRecord = (view: RecordView, label: string, icon: RunTool['icon'], title: string): RunTool => {
    const on = shown === 'record' && recordView === view;
    return {
      id: view,
      label,
      icon,
      title,
      on,
      panel: tabPanelId(panels, 'record'),
      onPress: () => {
        if (on) return toSheet();
        setRecordView(view);
        pageTo.current = 'panel';
        chooseTab('record');
      },
    };
  };
  const openChange = (view: ChangeView) => {
    setSheetFor({ sessionId, idle });
    setChangeView(view);
    pageTo.current = 'panel';
    chooseTab('change');
  };
  const inChange = (list: ChangeView['list'], label: string, icon: RunTool['icon'], title: string): RunTool => {
    const on = shown === 'change' && changeView.list === list;
    return {
      id: list === 'events' ? 'add-event' : 'vitals',
      label,
      icon,
      title,
      on,
      panel: tabPanelId(panels, 'change'),
      onPress: () => (on ? toSheet() : openChange({ ...changeView, list })),
    };
  };
  const tools: RunTool[] = [
    inChange('events', 'Events', 'plus', 'Change one vital sign now, from a shortcut'),
    inChange('vitals', 'Vitals', 'settings', 'Change, hold or give back one vital sign'),
    opens('rhythm', 'Rhythm', 'pulse', 'Rhythm, in Controls', 'controls', '[data-run-zone="controls"] [data-group="rhythm"]'),
    opens('airway', 'Airway', 'airflow', 'CO₂ waveform, machine and agent, in Controls', 'controls', '[data-run-zone="controls"] [data-group="capno"]'),
    opens('results', 'Results', 'flask', 'Results to send', 'patient', '[data-run-part="results"]'),
    takesLearners
      ? opens('learners', 'Log action', 'syringe', 'Enter what the learners did', 'learners')
      : {
          id: 'note',
          label: 'Note',
          icon: 'edit',
          title: 'Write a note for the debrief',
          onPress: () => document.querySelector<HTMLElement>('[data-note-box] input')?.focus(),
        },
    opens('reference', 'Reference', 'book', 'The patient’s chart', 'patient', '[data-run-part="chart"]'),
  ];
  const moreTools: RunTool[] = [
    inRecord('log', 'Log', 'file', 'The recent log, in Record'),
    inRecord('notes', 'Notes', 'edit', 'The notes taken, in Record'),
    opens('patient', 'Patient', 'user', 'The whole Patient tab', 'patient', '[data-run-patient]'),
    ...(hasSetup ? [opens('setup', 'Set up', 'tablet', 'The learner station, the displays, and what this run is set to', 'setup')] : []),
    ...(hasScript(engine.scenario) ? [inFlow('script', 'Script', 'file', 'The script, phase by phase')] : []),
    inFlow('events', 'All events', 'library', 'Every event, to fire any of them'),
    {
      id: 'focused',
      label: 'Focused view',
      icon: 'undo',
      title: 'Back to Now: only what this moment needs',
      onPress: () => {
        setSheetFor(null);
        toSheet();
      },
    },
  ];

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
      <div
        data-run-bar
        className="sticky top-[var(--topbar-h,0px)] z-20 -mx-4 space-y-2 border-b border-line bg-surface px-4 py-2 md:-mx-7 md:px-7 fit:static fit:shrink-0"
      >
        {/* One row at the three-column width: a long title truncates rather
            than pushing the controls onto a second line (every line here
            is height the monitor and dock lose). */}
        <header className="flex flex-wrap items-center justify-between gap-3 fit:flex-nowrap">
          <SayNowAloud />
          <div className="flex min-w-0 items-baseline gap-3 fit:flex-1">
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
          <span className="flex flex-wrap items-center gap-2 fit:shrink-0 fit:flex-nowrap">
            {beforeControls}
            <SessionControls />
          </span>
        </header>
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <PhaseStepper />
          </div>
          <ManualChip onOpen={(vital) => openChange({ ...changeView, list: 'vitals', vital })} />
          {barEnd}
        </div>
      </div>

      {underBar}

      {/* The monitor beside one panel. Below `lg` (a tablet held upright, a
          narrow window) they are one column: the monitor, then the panel.
          From `lg` they are two columns, the monitor on the left and at
          least 520px wide: narrower, its tiles under the traces go two to a
          row instead of three, a monitor with the machine readings on it
          is a row taller, and it has to be scaled further to fit. At `desk`
          the Controls come out of the panel's tabs into a third column of
          their own, so the sliders stay beside whatever tab is open; the
          panel's zone dissolves there (`desk:contents`) so that its tabs
          and the Controls are both columns of the grid. With the run sheet on
          they are two columns there too, two fifths and three: the sheet's
          rows need the width.

          Fitted (the `fit` variants: a window 1024 px wide and 640 px tall
          or more), the grid takes the height left under the bar, and each
          column scrolls on its own and keeps its scroll to itself: the
          open tab, the Controls, and the monitor's column. The monitor
          preview scales itself to that column (`FitMonitor`), so the whole
          monitor stays in view with every row on it (an arterial line, V5,
          machine readings and a twitch monitor each add one); only past
          its least scale does its column scroll.
          The bar never moves, and the page does not scroll. The 1px padding
          keeps the cards' rings from being clipped by the box that scrolls.

          The `fit*` variants sort before the screen variants, so a fit
          utility that must override `md:`/`desk:` on the same element is
          written stacked (`desk:fit3:…`). */}
      <div
        className={`grid gap-3 fit:min-h-0 fit:flex-1 fit:grid-rows-[minmax(0,1fr)] ${
          sheet
            ? 'lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]'
            : 'lg:grid-cols-[minmax(520px,1.1fr)_minmax(0,1fr)] desk:grid-cols-[minmax(0,1.25fr)_minmax(380px,1fr)_minmax(340px,0.8fr)] desk:fit3:grid-rows-[minmax(0,1fr)_auto]'
        }`}
        data-run-layout={sheet ? 'sheet' : 'panels'}
      >
        <div
          className={`min-w-0 space-y-3 fit:min-h-0 fit:overflow-y-auto fit:overscroll-contain fit:p-px ${
            sheet ? 'fit:space-y-1.5 roomy:space-y-2' : 'fit:space-y-2 desk:fit3:row-span-2'
          }`}
          data-run-zone="monitor"
          data-fit-column
        >
          {/* The frame keeps the monitor's natural height (no explicit
              height: the alarm-setup overlay and the monitor's own h-full
              size against it). */}
          <div className="overflow-hidden rounded-xl ring-1 ring-line">
            {/* Beside the run sheet the monitor's own header holds this. */}
            <div className={`items-center justify-between bg-panel px-3 py-1.5 fit:py-1 ${sheet ? 'hidden' : 'flex'}`}>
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
            <FitMonitor layout={sheet ? 'sheet' : 'panels'}>
              <MonitorDisplay
                snapshot={snapshot}
                compact
                alarmSetup={{ stepLimit: stepAlarmLimit, setOff: setAlarmOff, silence: acknowledgeAlarms }}
                faculty={
                  sheet
                    ? {
                        onCycleCuff: cycleNibp,
                        footEnd: (
                          <button
                            type="button"
                            data-pause-alarms
                            aria-pressed={snapshot.alarmsSilenced}
                            aria-label="Pause all alarms"
                            title={snapshot.alarmsSilenced ? 'All alarms are paused: press to turn them on' : 'Pause all alarms'}
                            onClick={() => setAlarmsSilenced(!snapshot.alarmsSilenced)}
                            className={`flex h-11 w-9 items-center justify-center rounded ring-1 ${
                              snapshot.alarmsSilenced ? 'bg-yellow-950 text-yellow-300 ring-yellow-500/70' : 'ring-monitor-grid hover:bg-monitor-panel'
                            }`}
                          >
                            <Icon name={snapshot.alarmsSilenced ? 'bell-off' : 'bell'} size={15} />
                          </button>
                        ),
                      }
                    : undefined
                }
              />
            </FitMonitor>
          </div>
          {sheet && (
            <>
              <RunTools first={tools} more={moreTools} />
              <ActivityFeed
                onAll={() => {
                  setRecordView('log');
                  pageTo.current = 'panel';
                  chooseTab('record');
                }}
              />
            </>
          )}
          {/* Keyed by the session, as the attempt's other pieces are: a Reset
              starts a new one, and what was half written for the attempt it
              discards goes with it. */}
          <NoteBox key={sessionId} short={sheet} />
        </div>

        <div className={`flex min-w-0 flex-col gap-2 fit:min-h-0 ${sheet ? '' : 'desk:contents'}`} data-run-zone="panel">
          <div
            className={`flex min-w-0 flex-col gap-2 fit:min-h-0 ${sheet ? '' : 'desk:col-start-2 desk:row-start-1'} ${
              shown === 'controls' ? '' : 'fit:flex-1'
            }`}
          >
            <div ref={panelTop} className="-mb-2 scroll-mt-[calc(var(--topbar-h,0px)+7rem)]" />
            {/* What the rules suggest, while they only suggest, stands over
                the tabs: an answer waits on the instructor whichever tab is
                open. */}
            <RulesSuggestions />
            {!sheet && tabRow}
            {sheet && shown !== 'run' && (
              <div className="flex shrink-0 items-center gap-3">
                <button type="button" data-to-sheet aria-controls={tabPanelId(panels, 'run')} onClick={toSheet} className="btn-secondary h-11 shrink-0 px-3">
                  <Icon name="arrow-left" size={15} /> Run sheet
                </button>
                <h2 className="min-w-0 truncate text-sm font-bold text-ink">{tabs.find((t) => t.id === shown)?.label}</h2>
              </div>
            )}
            <TabPanel {...panel('run')} className="flex flex-col fit:min-h-0 fit:flex-1">
              {/* The tour's anchor for the Flow: on the page whichever tab
                  is open, so that the tour finds it behind the Run tab and
                  opens that tab. */}
              <div className="flex flex-col fit:h-full fit:min-h-0" data-run-zone="flow" data-tour="flow">
                <FlowRail
                  key={sessionId}
                  view={flowView}
                  onView={setFlowView}
                  review={review}
                  sheet={sheet}
                  onSheet={(on) => setSheetFor(on ? { sessionId, idle } : null)}
                />
              </div>
            </TabPanel>
            {sheet && (
              <TabPanel {...panel('change')} className="fit:min-h-0 fit:flex-1">
                <ChangePanel
                  key={sessionId}
                  view={changeView}
                  onView={setChangeView}
                  onAllEvents={() => {
                    setFlowView('events');
                    chooseTab('run');
                  }}
                  onControls={() => {
                    pageTo.current = 'panel';
                    chooseTab('controls');
                  }}
                />
              </TabPanel>
            )}
            {takesLearners && (
              <TabPanel {...panel('learners')} className={`space-y-2 ${SCROLLS}`}>
                <LearnersLast />
                <div className="overflow-hidden rounded-xl ring-1 ring-line" data-run-learners>
                  <Station key={sessionId} code={sessionId} secret="" device={PAD_DEVICE} pad={learnerPad} judged={!rules?.byHand} />
                </div>
                <LearnersFeed />
              </TabPanel>
            )}
            <TabPanel {...panel('patient')} className={`space-y-3 ${SCROLLS}`}>
              <div data-run-patient className="space-y-3">
                {patient}
                <section className="card space-y-2" aria-label="Chart" data-run-part="chart">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-muted">Chart</h2>
                  <PatientDetails patient={engine.scenario.patient} />
                </section>
                <section className="card space-y-2" aria-label="Results" data-run-part="results">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-muted">Results</h2>
                  <ResultsList key={sessionId} />
                </section>
              </div>
            </TabPanel>
            <TabPanel {...panel('record')} className="flex flex-col fit:min-h-0 fit:flex-1">
              <RunRecord key={sessionId} view={recordView} onView={setRecordView} />
            </TabPanel>
            {hasSetup && (
              <TabPanel {...panel('setup')} className={`space-y-3 ${SCROLLS}`}>
                <div className="space-y-3" data-run-setup>
                  <RulesLevel />
                  {setup}
                </div>
              </TabPanel>
            )}
          </div>
          {/* The Controls: a tab of the panel up to `desk`, a column of
              their own from there. One box either way, so nothing in it is
              drawn twice or loses what it holds when the window is
              widened. Which of the two it is, is the stylesheet's: shown
              by the `desk` breakpoint, or by its tab below it. */}
          <div
            ref={controls}
            id={tabPanelId(panels, 'controls')}
            role={ownColumn ? 'region' : 'tabpanel'}
            aria-label="Controls"
            data-run-controls
            // For what reads the page and not its styles (the tour finds a
            // hidden tab's panel by it). From `desk` the stylesheet shows
            // the column whatever this says (not with the run sheet on), as it must before the page
            // knows the window's width.
            hidden={!ownColumn && shown !== 'controls'}
            className={`${shown === 'controls' ? 'block' : 'hidden'} ${sheet ? '' : 'desk:col-start-3 desk:row-start-1 desk:block desk:fit3:row-span-2'} ${SCROLLS} fit:flex-1`}
          >
            <div className="space-y-3" data-tour="vitals" data-run-zone="controls">
              {overVitals}
              <VitalControls reveal={sheet ? { visit, groups: REVEALS[tool ?? ''] ?? [] } : undefined} />
              {underVitals}
            </div>
          </div>
          {fitted && nextBar(`shrink-0 rounded-xl ${sheet ? '' : 'desk:col-start-2 desk:row-start-2'}`)}
        </div>
      </div>
      {/* Where the page scrolls the bar is the page's: at the foot of the
          window, over a host's own bar along it on a phone, wherever the
          page is scrolled to. */}
      {!fitted &&
        nextBar(
          `sticky z-20 -mx-2 rounded-xl shadow-pop md:mx-0 ${
            framed ? 'bottom-[calc(4.25rem+env(safe-area-inset-bottom))] md:bottom-2' : 'bottom-2'
          }`,
        )}
    </Frame>
  );
}
