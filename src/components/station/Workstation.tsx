'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { formatClock } from '@/lib/format';
import { useMediaQuery } from '@/lib/hooks/useMediaQuery';
import type { LearnerView } from '@/lib/rules/case/view';
import { isFlowmeter, type Control, type StationTablet } from '@/lib/station/tablet';
import { shelvedControls, type TrayShelf } from '@/lib/station/tray';
import { Acts } from './Acts';
import { Conversation } from './Conversation';
import { Devices } from './Devices';
import { Dial } from './Dial';
import { DrugTray } from './DrugTray';
import { Flowmeter } from './Flowmeter';
import { RecordFoot } from './RecordFoot';

/**
 * Where the three panels stand side by side and keep their places: a
 * window at least 1024 px wide and 540 px tall (a tablet on its side, a
 * laptop). Anything else is laid out as a page to scroll.
 */
const BENCH = '(min-width: 1024px) and (min-height: 540px)';
/** Side by side: each panel as tall as the row, and scrolling, if it must,
 *  inside itself. The row itself never scrolls, so nothing a learner does
 *  in one panel moves another. */
const BENCH_GRID = 'grid min-h-0 flex-1 grid-cols-[28.5rem_minmax(21.5rem,1fr)_minmax(12.5rem,16rem)] grid-rows-[minmax(0,1fr)] gap-1.5 overflow-hidden p-1.5';
/** As a page: one column on a phone, the machine beside the tray on an
 *  upright tablet with the actions under both. The box scrolls as one. */
const PAGE_GRID = 'grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start items-start gap-2 overflow-y-auto p-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]';
const PANEL = 'card relative flex min-w-0 flex-col gap-1.5 !p-2';
const BENCH_PANEL = `${PANEL} min-h-0 overflow-hidden`;

/** What a flowmeter, a dial and the button to the settings take of the
 *  machine panel's height, px, each with the gap after it. */
const TALL_FLOWS = 292;
const SHORT_FLOWS = 188;
const DIAL = 112;
const SETTINGS = 50;
/** A device's row with the gap after it, and the heading over the rows. */
const DEVICE = 70;
const DEVICES_HEAD = 22;

/**
 * How the machine panel is laid out side by side, by the height it has
 * (`room`, px; null before it is measured) and how many dials the case
 * puts on the machine. The flows and what goes on the patient are always
 * in view together. The dials are under them where they fit, with the
 * tubes at half height if that is what it takes; where they do not, they
 * are one tap away behind "Machine settings", in the panel's own place
 * (a case with no devices keeps them under the flows, in a panel that
 * scrolls by itself).
 */
function machinePlan(room: number | null, dials: number, flows: number, devices: number): { short: boolean; behind: boolean } {
  if (room === null || flows === 0) return { short: false, behind: false };
  if (dials === 0) return { short: room < TALL_FLOWS, behind: false };
  // The devices stand beside the flows, and the dials go under whichever is taller.
  const beside = devices > 0 ? DEVICES_HEAD + devices * DEVICE : 0;
  if (room >= Math.max(TALL_FLOWS, beside) + dials * DIAL) return { short: false, behind: false };
  if (room >= Math.max(SHORT_FLOWS, beside) + dials * DIAL) return { short: true, behind: false };
  // With nothing to go on the patient there is nothing beside the flows to
  // keep in view: the dials stay under them, and the panel scrolls.
  if (devices === 0) return { short: true, behind: false };
  return { short: room < TALL_FLOWS + SETTINGS, behind: true };
}

/**
 * The learner station under a monitor (a solo run; `Station` with
 * `under="monitor"`), laid out as a workstation: one bar, three panels
 * that keep their places (the machine with the airway, the tray, what a
 * learner does and checks), and one line along the foot.
 *
 * Side by side (`BENCH`) nothing a learner does in one panel moves or
 * scrolls another:
 *
 * - The machine panel has the flows and, beside them, what goes on the
 *   patient, all in view at the start. Its other controls are under the
 *   flows where the panel is tall enough (`machinePlan`), and otherwise
 *   behind "Machine settings", which opens them over the panel and has a
 *   way back; the flows and the devices are still laid out underneath.
 *   In a window too short for all of it (under about 640 px, or while a
 *   notice stands over the station) the panel scrolls inside itself:
 *   every control in it can be reached, and still nothing else moves.
 * - The tray opens a dose in its own panel (`DrugTray`, `dose="beside"`).
 * - Actions and checks are two groups in one panel (`Acts`).
 * - The foot shows the newest thing told and the newest thing recorded,
 *   with Undo, and keeps its height whatever arrives (`RecordFoot`).
 *
 * In a narrower or a very short window the same parts are a page that
 * scrolls, the machine first.
 *
 * The bar has what is done in the case (Opening, Call out, Call for help)
 * and then, set apart, what is done to the run (the hosting page's
 * `actions`: where the monitor is, Pause, End).
 *
 * It draws and sends exactly what `Station` does: the same model, the
 * same calls, the same names to find things by.
 */
export function Workstation({
  view,
  model,
  shelves,
  running,
  stalled,
  status,
  elapsedSec,
  unconfirmed,
  actions,
  opening,
  callOut,
}: {
  view: LearnerView;
  model: StationTablet;
  /** The tray's shelves, or null for a tray that is one list. */
  shelves: readonly TrayShelf[] | null;
  running: boolean;
  /** The station is not reaching the controller. */
  stalled: boolean;
  status: string;
  elapsedSec: number;
  /** How many entries the ended case never confirmed. */
  unconfirmed: number;
  actions?: ReactNode;
  /** The button that opens the case's opening again, where there is one. */
  opening: ReactNode;
  /** The button that opens what can be called out, where there is any. */
  callOut: ReactNode;
}) {
  const bench = useMediaQuery(BENCH);
  const onShelf = shelvedControls(shelves);
  const machine = view.controls.filter((c) => !onShelf.has(c.id));
  const flows = machine.filter(isFlowmeter);
  const dials = machine.filter((c) => !isFlowmeter(c));
  const devices = view.devices ?? [];
  const trayOnly = shelves !== null && machine.length === 0 && devices.length === 0 && view.steps.length === 0 && view.findings.length === 0 && view.statements.length === 0;

  // The machine panel's own height, less its padding: what `machinePlan` goes by.
  const machinePanel = useRef<HTMLElement | null>(null);
  const [room, setRoom] = useState<number | null>(null);
  useLayoutEffect(() => {
    const panel = machinePanel.current;
    if (!panel || !bench) {
      setRoom(null);
      return;
    }
    const measure = () => setRoom(Math.floor((panel.clientHeight - 16) / 4) * 4);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const sized = new ResizeObserver(measure);
    sized.observe(panel);
    return () => sized.disconnect();
  }, [bench, trayOnly]);
  // Three tubes or more leave the devices no room beside them: one under the other.
  const beside = bench && flows.length > 0 && flows.length <= 2 && devices.length > 0;
  const laid = bench ? machinePlan(room, dials.length, flows.length, flows.length <= 2 ? devices.length : 0) : { short: false, behind: false };
  const [settings, setSettings] = useState(false);
  const settingsOpen = settings && laid.behind;
  const settingsBack = useRef<HTMLButtonElement | null>(null);
  const settingsButton = useRef<HTMLButtonElement | null>(null);
  // Escape puts the settings away wherever the focus is: a tap on a button
  // does not give it the focus in every browser (an iPad's does not).
  useEffect(() => {
    if (!settingsOpen) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setSettings(false);
      requestAnimationFrame(() => settingsButton.current?.focus({ preventScroll: true }));
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [settingsOpen]);

  const dial = (c: Control) => (
    <Dial
      key={c.id}
      control={c}
      value={model.value(c)}
      disabled={!running}
      onStep={(direction) => model.adjust(c, direction)}
      onSet={(value, held) => model.setTo(c, value, held)}
      onHold={() => model.hold(c)}
      onRelease={() => model.release(c)}
    />
  );
  const undoable = model.undoable;
  const panel = bench ? BENCH_PANEL : PANEL;

  return (
    <>
      <header className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-line bg-panel px-2 py-1" data-testid="station-bar">
        <p className="line-clamp-2 min-w-0 flex-1 basis-28 text-sm font-semibold leading-tight text-ink" title={view.patient} data-testid="station-patient">
          {view.patient}
        </p>
        <p className="flex min-w-0 max-w-[15rem] items-center gap-1.5 text-sm leading-tight text-muted" role="status" data-testid="station-status">
          <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${running && !stalled ? 'bg-green' : 'bg-warn'}`} />
          {status}
        </p>
        <p className="font-mono text-xl font-bold tabular-nums text-ink" data-testid="station-clock">
          {formatClock(elapsedSec)}
        </p>
        {/* What is done in the case. */}
        <div className="flex items-center gap-1.5" role="group" aria-label="In the case">
          {opening}
          {callOut}
          <button
            type="button"
            className="btn min-h-11 bg-red-soft px-3.5 text-red ring-1 ring-red hover:brightness-110"
            disabled={!running}
            data-testid="call-help"
            onClick={() => model.callHelp()}
          >
            Call for help
          </button>
        </div>
        {/* What is done to the run: set apart, and drawn quieter. */}
        {actions && (
          <div className="flex items-center gap-1.5 rounded-full bg-surface p-0.5 ring-1 ring-line" role="group" aria-label="This run" data-testid="station-actions">
            {actions}
          </div>
        )}
      </header>

      <div className={bench ? BENCH_GRID : PAGE_GRID} data-testid="station-controls" data-bench={bench ? '' : undefined}>
        {!trayOnly && (
          <section ref={machinePanel} className={`${panel}${bench && !settingsOpen ? ' !overflow-y-auto overscroll-contain' : ''}`} aria-label="Machine" data-flows={laid.short ? 'short' : 'tall'}>
            <h2 className="sr-only">Machine</h2>
            {view.controls.length === 0 && devices.length === 0 && <p className="text-sm text-muted">This case has no controls to set.</p>}
            {view.controls.length > 0 && machine.length === 0 && devices.length === 0 && <p className="text-sm text-muted">This case&rsquo;s controls are on the tray.</p>}
            <div className={`flex gap-2 ${beside ? 'shrink-0 flex-row items-start' : 'flex-col'}${settingsOpen ? ' invisible' : ''}`}>
              {flows.length > 0 && (
                <div className={`flex flex-col gap-1.5 ${beside ? 'shrink-0' : ''}`}>
                  <div className={`flex flex-wrap justify-center gap-y-3 ${beside ? 'gap-x-1' : 'gap-x-6'}`} role="group" aria-label="Flowmeters">
                    {flows.map((c) => (
                      <Flowmeter
                        key={c.id}
                        control={c}
                        value={model.value(c)}
                        disabled={!running}
                        short={laid.short}
                        onStep={(direction) => model.adjust(c, direction)}
                        onSet={(value, held) => model.setTo(c, value, held)}
                        onHold={() => model.hold(c)}
                        onRelease={() => model.release(c)}
                      />
                    ))}
                  </div>
                  {laid.behind && (
                    <button
                      ref={settingsButton}
                      type="button"
                      className="btn-secondary min-h-11 !rounded-ctl !px-2.5"
                      aria-expanded={settingsOpen}
                      data-testid="machine-settings"
                      onClick={() => {
                        // The settings are drawn over the panel as it stands
                        // at its top, and the panel does not scroll under them.
                        if (machinePanel.current) machinePanel.current.scrollTop = 0;
                        setSettings(true);
                        requestAnimationFrame(() => settingsBack.current?.focus({ preventScroll: true }));
                      }}
                    >
                      Machine settings <span aria-hidden>›</span>
                    </button>
                  )}
                </div>
              )}
              {/* What goes on the patient stands with the flows: the mask and
                  the oxygen are worked together. */}
              {devices.length > 0 && (
                <div className={beside ? 'min-w-0 flex-1 border-l border-line pl-2' : flows.length > 0 ? 'border-t border-line pt-2' : ''}>
                  <Devices devices={devices} status={(id) => model.device(id)} doubt={(id) => model.inDoubt('device', id)} disabled={!running} onAsk={(device, to, shownRev) => model.askDevice(device, to, shownRev)} />
                </div>
              )}
            </div>
            {/* The other controls: under the flows where they fit; where they do
                not, drawn only in the settings, over the panel. One place or
                the other, never both: a control is one thing on the page. */}
            {!laid.behind && dials.map(dial)}
            {laid.behind && settingsOpen && (
              <div
                className="absolute inset-0 z-10 flex flex-col gap-1.5 rounded-card bg-panel p-2"
                role="group"
                aria-label="Machine settings"
                data-testid="machine-settings-panel"
              >
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    ref={settingsBack}
                    type="button"
                    className="btn-secondary min-h-11 shrink-0 !rounded-ctl !px-2.5"
                    data-testid="machine-settings-back"
                    onClick={() => {
                      setSettings(false);
                      requestAnimationFrame(() => settingsButton.current?.focus({ preventScroll: true }));
                    }}
                  >
                    <span aria-hidden>‹</span> Flows and airway
                  </button>
                  <h3 className="label !mb-0">Machine settings</h3>
                </div>
                <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain [&>*:first-child]:border-t-0 [&>*:first-child]:pt-0">{dials.map(dial)}</div>
              </div>
            )}
          </section>
        )}

        {/* The tray's panel is what the tray measures, and what its dose
            panel is drawn over where it is narrow (`DrugTray`). */}
        <section className={`${panel} [container-type:inline-size]${trayOnly && bench ? ' col-span-3' : ''}`} aria-label="Drugs and fluids">
          {shelves ? (
            <h2 className="sr-only">Drugs and fluids</h2>
          ) : (
            <div className="flex shrink-0 flex-wrap items-baseline justify-between gap-x-3">
              <h2 className="label !mb-0">Drugs and fluids</h2>
              {!bench && <span className="text-xs text-muted">Tap one, set an amount, give</span>}
            </div>
          )}
          <DrugTray
            drugs={view.drugs}
            fluids={view.fluids}
            countedItems={view.counted}
            shelves={shelves}
            embedded
            dose="beside"
            fills={bench}
            dial={dial}
            running={running}
            onGiveDrug={(drug, amount) => model.giveDrug(drug, amount)}
            onGiveFluid={(fluid, amount) => model.giveFluid(fluid, amount)}
            onGiveCounted={(item, amount) => model.giveCounted(item, amount)}
          />
        </section>

        {!trayOnly && (
          <section className={`${panel}${bench ? '' : ' md:col-span-2'}`} aria-label="Actions and checks">
            <Acts steps={view.steps} findings={view.findings} entries={model.entries} unconfirmed={unconfirmed > 0} disabled={!running} onPerform={(s) => model.perform(s)} onAsk={(f) => model.ask(f)} />
          </section>
        )}
      </div>

      <RecordFoot
        entries={model.entries}
        notices={model.notices}
        unconfirmed={unconfirmed > 0}
        canUndo={undoable !== undefined}
        onUndo={() => undoable && model.undo(undoable.ref)}
        told={<Conversation notices={model.notices} />}
      />
    </>
  );
}
