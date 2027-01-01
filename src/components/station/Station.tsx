'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { formatClock } from '@/lib/format';
import { useWakeLock } from '@/lib/hooks/useWakeLock';
import type { LineEnd } from '@/lib/station/line';
import { isFlowmeter, type Control, type Entry } from '@/lib/station/tablet';
import type { HostMessage, StationMessage } from '@/lib/station/wire';
import { shelvedControls, trayShelves } from '@/lib/station/tray';
import { Conversation } from './Conversation';
import { OpeningLines } from './Opening';
import { SaySheet } from './SaySheet';
import { Sheet } from './Sheet';
import { Devices } from './Devices';
import { Dial } from './Dial';
import { DrugTray } from './DrugTray';
import { Flowmeter } from './Flowmeter';
import { SafetyLine, StationNotice } from './StationNotice';
import { useStation } from './useStation';
import { Workstation } from './Workstation';

const ENTRY_NOTE: Record<Entry['state'], string> = { held: 'sending', waiting: 'sending', sent: '', refused: 'not done', unconfirmed: 'not confirmed' };
const ENTRY_LOOK: Record<Entry['state'], string> = { held: 'bg-warn-soft', waiting: 'bg-warn-soft', sent: 'bg-panel-2', refused: 'bg-red-soft', unconfirmed: 'bg-warn-soft' };

const PANEL = 'card flex flex-col gap-2 !p-3';
/** On its own page each panel scrolls by itself, side by side with the others. */
const PANEL_OWN_SCROLL = 'lg:min-h-0 lg:overflow-y-auto';
const ACT_BUTTON =
  'flex min-h-14 flex-col justify-center gap-0.5 rounded-ctl px-3 py-1.5 text-left ring-1 transition duration-150 ease-brand disabled:cursor-not-allowed disabled:opacity-40';

/**
 * The learner station: a touch screen the learners work the case on. Laid
 * out where things sit around a workstation: the machine on the left, the
 * drug tray in the middle, the steps and what can be checked on the right,
 * the conversation and the record along the bottom.
 *
 * It draws what the controller sends it (names, units and ranges) and
 * sends what the learner did. It has no vital sign, mark or score to show:
 * the monitor is the student display's.
 *
 * A case can come with an opening: a few lines for the learners to read
 * before the start. While the station waits to start it draws them in a
 * card above the panels, where there is nothing else to do yet; once the
 * case is running the card makes way for the work, and an Opening button
 * beside the clock opens the same lines again. A case with no opening has
 * neither.
 *
 * `embedded`: it is drawn inside the page that hosts its run (a solo run),
 * beside that page's monitor. It then fills the space it is given instead
 * of the window, as one column that scrolls as a whole, keeps its end of
 * the line to this machine, and does not show the session's code, which
 * nobody else is to join by.
 *
 * `under="monitor"`: embedded under the page's monitor, which has the top
 * of the window (a solo run). The station has the rest of the height and
 * all of the width, and is laid out as a workstation (`Workstation`): one
 * bar, the machine with the airway, the tray and the actions as panels
 * that keep their places, and one line along the foot. The model, what is
 * sent and the names things are found by are this file's, the same.
 *
 * `pad`: it is the instructor's, on the run screen, where faculty enter
 * what the learners did (said aloud, or seen done) on a run whose
 * learners have no station or cannot reach it. It is drawn as an embedded
 * one, joined to the run through `pad` and not by a line, and says whose
 * it is. What is entered counts as the learners' own.
 */
export function Station({
  code,
  secret,
  device,
  embedded: embeddedHere = false,
  thisMachine = false,
  pad,
  judged = true,
  under,
  actions,
}: {
  code: string;
  secret: string;
  device: string;
  embedded?: boolean;
  /** In a window of its own, on a run kept to its machine (a try): its end of the line stays on this machine. */
  thisMachine?: boolean;
  pad?: () => LineEnd<StationMessage, HostMessage> | null;
  /** For the pad: whether the case has rules that judge what is entered. */
  judged?: boolean;
  /** Embedded under the page's monitor, across the whole width. */
  under?: 'monitor';
  /** The hosting page's own controls for the run (where the monitor is,
   *  Pause, End), drawn at the end of the station's bar, set apart. */
  actions?: ReactNode;
}) {
  const embedded = embeddedHere || pad !== undefined;
  // Beside a monitor it fills the height it is given and scrolls inside it.
  // The pad stands in a panel that scrolls itself, so it is as tall as it is.
  const fills = embeddedHere && pad === undefined;
  // Under the monitor: the height it is given at every width, as a workstation.
  const stacked = fills && under === 'monitor';
  const station = useStation(code, secret, device, thisMachine && !embedded ? 'machine' : embedded, pad);
  const view = station?.view ?? null;
  const running = view !== null && station?.state === 'running' && !station.lost;
  const [calling, setCalling] = useState(false);
  const closeSheet = useCallback(() => setCalling(false), []);
  // A sheet left open when the session holds or ends does not come back by itself.
  useEffect(() => {
    if (!running) setCalling(false);
  }, [running]);
  // The opening is on the screen while the station waits to start, and one
  // tap away after that: held or ended, it can still be read.
  const waiting = station?.state === 'waiting';
  const [reading, setReading] = useState(false);
  const closeOpening = useCallback(() => setReading(false), []);
  useEffect(() => {
    if (waiting) setReading(false);
  }, [waiting]);
  // A station sits untouched while the team works: keep its screen on.
  useWakeLock(view !== null);
  // The tray's shelves, for a case that names any; null for a tray that is one list.
  const shelves = useMemo(() => (view ? trayShelves(view) : null), [view]);

  if ((!station || !view) && embedded) {
    return (
      <div className="flex h-full min-h-40 flex-col items-center justify-center gap-3 p-6 text-sm text-muted" data-testid="station-notice">
        Setting up the station…
        {/* The run can be held or ended before its station is drawn. */}
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </div>
    );
  }
  if (!station || !view) {
    return (
      <StationNotice>
        <p className="text-base font-semibold text-ink">Waiting for the controller of session {code}.</p>
        <p>
          Keep the faculty controller open with this session loaded. A learner station reaches it in the same browser on the
          same computer.
        </p>
      </StationNotice>
    );
  }

  const { model, outbox, state, elapsedSec, lost } = station;
  // The case is over and nobody has said they have these: not in the record, as far as this station knows.
  // At the end: what is still on its way with nobody answering, and what a
  // reload left this page unable to say arrived.
  const unconfirmed = state === 'ended' ? (outbox.stalled ? model.unconfirmed : 0) + model.doubted : 0;
  const status = unconfirmed > 0
    ? `Case ended: ${unconfirmed === 1 ? 'one entry was' : `${unconfirmed} entries were`} not confirmed. Tell your instructor`
    : outbox.stalled
    ? `Not reaching the controller: ${outbox.waiting} waiting to send`
    : lost || state === null
      ? 'Waiting for the controller'
      : state === 'waiting'
        ? 'Waiting to start'
        : state === 'running'
          ? 'Running'
          : state === 'paused'
            ? 'Paused'
            : 'Case ended';
  const undoable = model.undoable;
  const recent = model.entries.slice(-4).reverse();
  // A control a shelf lists is drawn in that shelf's tab, so the machine leaves it out.
  const onShelf = shelvedControls(shelves);
  const machine = view.controls.filter((c) => !onShelf.has(c.id));
  // The gas flows stand together, as the tubes do on a machine; every other control is a dial under them.
  const flows = machine.filter(isFlowmeter);
  const dials = machine.filter((c) => !isFlowmeter(c));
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
  // A case that is only a tray (a station on a run with no rules): the tray
  // has the whole width, and nothing stands empty beside it.
  const devices = view.devices ?? [];
  const trayOnly = shelves !== null && machine.length === 0 && devices.length === 0 && view.steps.length === 0 && view.findings.length === 0 && view.statements.length === 0;
  const opening = view.opening ?? [];

  if (stacked) {
    return (
      <section className="flex h-full min-h-0 touch-manipulation select-none flex-col bg-surface text-ink" data-layout="stacked" aria-label="Learner station" data-testid="station">
        <Workstation
          view={view}
          model={model}
          shelves={shelves}
          running={running}
          stalled={outbox.stalled}
          status={status}
          elapsedSec={elapsedSec}
          unconfirmed={unconfirmed}
          actions={actions}
          opening={
            // A solo run draws its station once the case has started, so there
            // is no waiting card here: the opening is always this one tap away.
            opening.length > 0 && (
              <button type="button" className="btn-secondary min-h-11 px-3.5" aria-haspopup="dialog" aria-expanded={reading} data-testid="opening-open" onClick={() => setReading(true)}>
                Opening
              </button>
            )
          }
          callOut={
            view.statements.length > 0 && (
              <button
                type="button"
                className="btn-secondary min-h-11 px-3.5"
                disabled={!running}
                aria-haspopup="dialog"
                aria-expanded={calling}
                data-testid="call-out"
                onClick={() => setCalling(true)}
              >
                Call out
              </button>
            )
          }
        />
        {calling && running && (
          <SaySheet
            groups={view.statements}
            onClose={closeSheet}
            onSay={(group, topic) => {
              model.say(group, topic);
              setCalling(false);
            }}
          />
        )}
        {reading && opening.length > 0 && (
          <Sheet title="Opening" testId="opening-sheet" onClose={closeOpening}>
            <OpeningLines lines={opening} />
          </Sheet>
        )}
      </section>
    );
  }

  const Root = embedded ? 'section' : 'main';
  const panel = embedded ? PANEL : `${PANEL} ${PANEL_OWN_SCROLL}`;
  return (
    <Root
      className={`flex touch-manipulation select-none flex-col bg-surface text-ink ${embedded ? (fills ? 'lg:h-full lg:min-h-0' : '') : 'min-h-dvh lg:h-dvh'}`}
      aria-label={pad ? 'Enter for the learners' : embedded ? 'Learner station' : undefined}
      data-testid="station"
    >
      <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-panel px-4 py-2">
        <div className="min-w-0">
          <p className="label !mb-0">{pad ? 'Enter for the learners' : embedded ? 'Learner station' : `Learner station · ${code}`}</p>
          <p className="truncate text-sm font-semibold text-ink" data-testid="station-patient">
            {view.patient}
          </p>
        </div>
        <span className="flex-1" />
        <p className="flex items-center gap-2 text-sm text-muted" role="status" data-testid="station-status">
          <span aria-hidden className={`h-2.5 w-2.5 rounded-full ${running && !outbox.stalled ? 'bg-green' : 'bg-warn'}`} />
          {status}
        </p>
        <p className="font-mono text-2xl font-bold tabular-nums text-ink" data-testid="station-clock">
          {formatClock(elapsedSec)}
        </p>
        {opening.length > 0 && !waiting && (
          <button
            type="button"
            className="btn-secondary min-h-11 px-4"
            aria-haspopup="dialog"
            aria-expanded={reading}
            data-testid="opening-open"
            onClick={() => setReading(true)}
          >
            Opening
          </button>
        )}
        {view.statements.length > 0 && (
          <button
            type="button"
            className="btn-secondary min-h-11 px-4"
            disabled={!running}
            aria-haspopup="dialog"
            aria-expanded={calling}
            data-testid="call-out"
            onClick={() => setCalling(true)}
          >
            Call out
          </button>
        )}
        <button
          type="button"
          className="btn min-h-11 bg-red-soft px-4 text-red ring-1 ring-red hover:brightness-110"
          disabled={!running}
          data-testid="call-help"
          onClick={() => model.callHelp()}
        >
          Call for help
        </button>
      </header>

      {pad && (
        <p className="shrink-0 border-b border-line bg-panel px-4 pb-2 text-xs text-muted" data-testid="pad-note">
          What the learners say or do, entered here, counts as theirs
          {judged ? ': the rules judge it as they would a press at a station, and the record shows' : '. The record shows'} you
          entered it.{judged ? '' : ' It marks nothing and changes nothing on the monitor: you do both.'}
        </p>
      )}

      {calling && running && (
        <SaySheet
          groups={view.statements}
          onClose={closeSheet}
          onSay={(group, topic) => {
            model.say(group, topic);
            setCalling(false);
          }}
        />
      )}

      {reading && !waiting && opening.length > 0 && (
        <Sheet title="Opening" testId="opening-sheet" onClose={closeOpening}>
          <OpeningLines lines={opening} />
        </Sheet>
      )}

      {opening.length > 0 && waiting && (
        <section
          className="card mx-3 mt-3 flex shrink-0 flex-col gap-2 !p-4 lg:max-h-[45%] lg:overflow-y-auto"
          aria-label="Opening"
          // On a wide screen a long opening scrolls inside this card, and a keyboard scrolls only what it can focus.
          tabIndex={0}
          data-testid="station-opening"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <h2 className="label !mb-0">Opening</h2>
            <span className="text-xs text-muted">Read this while you wait. Once the case starts it is under Opening, by the clock.</span>
          </div>
          <OpeningLines lines={opening} />
        </section>
      )}

      <div
        // With shelves, a column is as wide as the screen gives it and no
        // wider: a row of tabs too long for it goes on to a second line. And
        // the one column a solo run gives the station is what a long shelf
        // sizes itself by, so its dose panel stays in view (`DrugTray`).
        className={`grid flex-1 gap-3 p-3 ${embedded && !fills ? '' : 'lg:min-h-0 '}${shelves ? 'grid-cols-[minmax(0,1fr)] ' : ''}${
          embedded
            ? `content-start${fills ? ` lg:overflow-y-auto${shelves ? ' lg:[container-type:size]' : ''}` : ''}`
            : trayOnly
              ? 'lg:grid-cols-[minmax(0,48rem)] lg:justify-center'
              : 'lg:grid-cols-[minmax(16.5rem,19rem)_minmax(0,1fr)_minmax(16.5rem,19rem)]'
        }`}
      >
        {/* In one column the tray comes first: it is what a learner reaches for most. */}
        {!trayOnly && (
          <section className={embedded ? `${panel} order-2` : panel} aria-label="Machine">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <h2 className="label !mb-0">Machine</h2>
              {machine.length > 0 && <span className="text-xs text-muted">Drag, tap a mark, or use &minus; and +</span>}
            </div>
            {view.controls.length === 0 && devices.length === 0 && <p className="text-sm text-muted">This case has no controls to set.</p>}
            {view.controls.length > 0 && machine.length === 0 && <p className="text-sm text-muted">This case&rsquo;s controls are on the tray.</p>}
            {flows.length > 0 && (
              <div className="flex flex-wrap justify-center gap-x-6 gap-y-3 border-t border-line pt-2" role="group" aria-label="Flowmeters">
                {flows.map((c) => (
                  <Flowmeter
                    key={c.id}
                    control={c}
                    value={model.value(c)}
                    disabled={!running}
                    onStep={(direction) => model.adjust(c, direction)}
                    onSet={(value, held) => model.setTo(c, value, held)}
                    onHold={() => model.hold(c)}
                    onRelease={() => model.release(c)}
                  />
                ))}
              </div>
            )}
            {/* What goes on the patient stands with the flows: the mask and the
                oxygen are worked together. */}
            {devices.length > 0 && (
              <div className="border-t border-line pt-2">
                <Devices devices={devices} status={(id) => model.device(id)} doubt={(id) => model.inDoubt('device', id)} disabled={!running} onAsk={(device, to, shownRev) => model.askDevice(device, to, shownRev)} />
              </div>
            )}
            {dials.map(dial)}
          </section>
        )}

        {/* On its own page the tray's list scrolls inside the card, and the
            card itself does not. With shelves the shelf in view does the
            same, and the card scrolls only when the tabs and the dose panel
            leave the shelf less than a row. */}
        <section className={embedded ? `${panel} order-1` : shelves ? panel : `${panel} lg:!overflow-hidden`} aria-label="Drugs and fluids">
          {/* With shelves, the tray's row of tabs stands where this heading
              does. The heading is still there for whoever goes through the
              page by its headings, as the other panels' are. */}
          {shelves ? (
            <h2 className="sr-only">Drugs and fluids</h2>
          ) : (
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <h2 className="label !mb-0">Drugs and fluids</h2>
              <span className="text-xs text-muted">Tap one, set an amount, give</span>
            </div>
          )}
          <DrugTray
            drugs={view.drugs}
            fluids={view.fluids}
            countedItems={view.counted}
            shelves={shelves}
            embedded={embedded}
            dial={dial}
            running={running}
            onGiveDrug={(drug, amount) => model.giveDrug(drug, amount)}
            onGiveFluid={(fluid, amount) => model.giveFluid(fluid, amount)}
            onGiveCounted={(item, amount) => model.giveCounted(item, amount)}
          />
        </section>

        {!trayOnly && (
          <section className={embedded ? `${panel} order-3` : panel} aria-label="Steps and checks">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <h2 className="label !mb-0">Steps</h2>
              <span className="text-xs text-muted">Tap when done</span>
            </div>
            {view.steps.length === 0 && <p className="text-sm text-muted">This case has no steps to report.</p>}
            <div className="grid grid-cols-2 gap-2">
              {view.steps.map((s) => {
                const at = model.lastAt('step', s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    className={`${ACT_BUTTON} ${at !== null ? 'bg-brand-soft ring-brand-strong' : 'bg-panel-2 ring-line hover:bg-panel-3'}`}
                    disabled={!running}
                    data-step={s.id}
                    onClick={() => model.perform(s)}
                  >
                    <span className="text-sm font-semibold leading-tight text-ink">{s.label}</span>
                    <span className="text-xs text-muted">{at !== null
                        ? model.inDoubt('step', s.id)
                          ? `Not confirmed (${formatClock(at)}): ask your instructor`
                          : `Recorded at ${formatClock(at)}`
                        : model.since !== null
                          ? `Not recorded here since ${formatClock(model.since)}`
                          : 'Not recorded'}</span>
                  </button>
                );
              })}
            </div>
            {view.findings.length > 0 && (
              <>
                <h2 className="label !mb-0 mt-2">Check</h2>
                <div className="grid grid-cols-2 gap-2">
                  {view.findings.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      className={`${ACT_BUTTON} !min-h-11 bg-panel-2 ring-line hover:bg-panel-3`}
                      disabled={!running}
                      data-finding={f.id}
                      onClick={() => model.ask(f)}
                    >
                      <span className="text-sm font-semibold leading-tight text-ink">{f.label}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </section>
        )}
      </div>

      <Conversation notices={model.notices} />

      <footer className="card mx-3 mb-3 flex shrink-0 flex-wrap items-center gap-2 !p-2" aria-label="Recorded">
        <div className="w-24 shrink-0 pl-1">
          <div className="text-sm font-bold text-ink">Recorded</div>
          <div className="text-[11px] text-muted">newest first</div>
        </div>
        {recent.map((e) => (
          <div key={e.ref} className={`min-w-0 max-w-64 flex-1 basis-40 self-stretch rounded-ctl px-2.5 py-1.5 ${ENTRY_LOOK[e.state]}`} data-entry={e.state}>
            <div className="font-mono text-xs text-muted">
              {formatClock(e.atSec)}
              {ENTRY_NOTE[e.state] && <span> · {e.state === 'waiting' && unconfirmed > 0 ? 'not confirmed' : ENTRY_NOTE[e.state]}</span>}
            </div>
            {/* A recorded line is never cut short: a name can end in its strength
                ("Epinephrine 100 mcg/mL"), and cut off after that the strength
                would stand where the amount given is read. It goes on to another
                line instead. */}
            <div className={`text-sm font-medium leading-snug text-ink [overflow-wrap:anywhere] ${e.state === 'refused' ? 'line-through' : ''}`} title={e.reason} data-entry-text>
              {e.text}
            </div>
          </div>
        ))}
        <span className="flex-1" />
        <button
          type="button"
          className="btn-secondary min-h-11 px-5"
          disabled={!undoable}
          data-testid="undo"
          onClick={() => undoable && model.undo(undoable.ref)}
        >
          Undo
        </button>
        <SafetyLine className="basis-full text-right lg:basis-auto" />
      </footer>
    </Root>
  );
}
