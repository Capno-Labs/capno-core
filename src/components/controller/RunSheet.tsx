'use client';

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { STATUS_GLYPH, STATUS_TEXT, STATUS_WORD } from '@/components/controller/ActionMarkRow';
import { EventHandTag } from '@/components/controller/EventHandTag';
import { eventTiming } from '@/components/controller/eventTiming';
import { fireOnce } from '@/components/controller/fireOnce';
import { nowViewOf } from '@/components/controller/nextEvent';
import { OptionalTag } from '@/components/controller/OptionalTag';
import { QuickMark } from '@/components/controller/QuickMark';
import { useKeptScroll } from '@/components/controller/useKeptScroll';
import { CATEGORY_DOT } from '@/components/eventCategories';
import { Icon } from '@/components/ui/Icon';
import { useTabPanel } from '@/components/ui/Tabs';
import { asPrinted, drawnAs, eventHand, fireWay } from '@/lib/engine/flow';
import type { ActionStatus, Cue, ExpectedAction } from '@/lib/engine/types';
import { formatClock } from '@/lib/format';
import { describePlanned } from '@/lib/scenarios/progression';
import { runSheet, type SheetPart } from '@/lib/scenarios/runSheet';
import { useControllerStore } from '@/lib/store/controllerStore';

/** A tap this soon after what it hits moved by itself was meant for what stood there before. */
const MOVED_MS = 400;
/** A scroll this soon after a hand on the list is that hand's. */
const HAND_MS = 1000;

const COLUMN = 'text-[10px] font-bold uppercase tracking-wider text-muted';
/** The sheet's three columns: the event, what it changes, what learners should do. */
const COLUMNS = 'grid gap-x-3 gap-y-1.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,2.1fr)]';

const NONE: Readonly<Record<string, boolean>> = {};

/** The key of the row for a phase's own actions and notes, beside those of its events. */
const restKey = (part: SheetPart) => `phase:${part.phase?.id ?? ''}`;

/**
 * A line of the script. `fires` is said where the line is not with its
 * event. With `onTick` it is one to say or do about now, and can be ticked
 * off; without, it is there to be read.
 */
function Line({ cue, said, fires, onTick }: { cue: Cue; said: boolean; fires?: string; onTick?: () => void }) {
  const who = cue.kind === 'if' ? 'If' : cue.kind === 'sim' ? (cue.text.trim() ? 'When' : 'Then') : (cue.as ?? (cue.kind === 'do' ? 'Do' : 'Say'));
  const ticks = onTick !== undefined && cue.kind !== 'sim';
  return (
    <li
      data-sheet-line={cue.id}
      className={`flex items-center gap-2 leading-snug ${ticks ? 'rounded-ctl bg-panel pl-2.5 text-sm text-ink ring-1 ring-inset ring-line-2' : 'text-[13px] text-ink-2'}`}
    >
      <span className={`min-w-0 flex-1 ${said ? 'opacity-55' : ''}`}>
        <span className={`font-bold ${ticks ? 'text-brand-strong' : ''}`}>{who} </span>
        {cue.kind === 'if' && (
          <>
            {cue.when}: {cue.as && <span className="font-semibold">{cue.as}: </span>}
          </>
        )}
        {cue.text}
        {fires !== undefined && <span className="text-muted"> (fires “{fires}”)</span>}
      </span>
      {ticks ? (
        <button
          type="button"
          aria-pressed={said}
          aria-label={`${cue.kind === 'do' ? 'Done' : 'Said'}: ${cue.text}`}
          onClick={onTick}
          className="min-h-11 shrink-0 rounded-ctl px-3 text-xs font-bold text-brand-strong hover:bg-panel-2"
        >
          {said ? '✓ ' : ''}
          {cue.kind === 'do' ? 'Done' : 'Said'}
        </button>
      ) : (
        said && <span className="text-muted">✓</span>
      )}
    </li>
  );
}

/**
 * The run sheet: the whole case in one list, in place of the Now view when
 * the instructor asks for it (the screen then gives it most of its width:
 * `RunCockpit`). Each row is an event, with what it changes and what the
 * learners should do side by side. The live row, the event that fired last
 * (the next one before any has), is open: its line to say, and its actions
 * to mark where they stand. Where it asks nothing of the learners the next
 * one is open too, since many events are the answer to what they do. Every
 * other row is a line, and opens at a tap.
 *
 * Nothing on it fires an event or moves the case: that is the bar under the
 * panel, the same on every tab. A line ticked as said is a place-marker and
 * no mark.
 *
 * It keeps the live row at its top until the instructor scrolls it or opens
 * a row other than the live one and the next; from then on it stays where they are reading, whatever fires, and
 * opens and closes nothing by itself, until Back to live. Marking and
 * ticking are not reading: it goes on following. A tap on something that
 * came or moved by itself an instant before is not taken; on what stayed
 * where it was, it is.
 */
export function RunSheet({
  ticked,
  onTick,
  aside,
}: {
  /** Ids of the script's lines ticked off, held by the rail. */
  ticked: ReadonlySet<string>;
  onTick: (cueId: string) => void;
  /** At the end of its first line. */
  aside?: ReactNode;
}) {
  const { engine, snapshot, rules, markAction } = useControllerStore();
  /** The rows opened or closed by hand, and the moment of the case that was in. */
  const [choice, setChoice] = useState<{ at: string; rows: Readonly<Record<string, boolean>> }>({ at: '', rows: NONE });
  /** Set while the instructor reads on their own: the rows that were open by themselves as they began. */
  const [reading, setReading] = useState<readonly string[] | null>(null);
  const { active } = useTabPanel();
  const box = useRef<HTMLDivElement | null>(null);
  const keepPlace = useKeptScroll(box);

  const events = engine?.getEvents();
  // Where the patient will not take an event and the case has its own
  // version of it, the two are one row (`drawnAs`).
  const linkedBy = rules && !rules.byHand ? rules.events : undefined;
  const drawnKey = linkedBy ? `${linkedBy.refused.join(',')}|${JSON.stringify(linkedBy.copies)}` : '';
  const parts = useMemo(
    () => (engine && events ? runSheet(engine.scenario, events, drawnAs(events, linkedBy)) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `linkedBy` is a new object each time the store tells; what it says of rows is in `drawnKey`
    [engine, events, drawnKey],
  );
  const view = engine && snapshot ? nowViewOf(engine, snapshot, rules?.events) : null;
  const over = snapshot?.status === 'ended';
  const latestId = view?.latest?.id;
  const nextId = over ? undefined : view?.next?.id;
  const leadId = latestId ?? nextId;
  // The last time it fired: an event can be fired again.
  const firings = engine?.getFirings() ?? [];
  const firedAt = (id: string | undefined) => firings.findLast((f) => f.eventId === id)?.atSec;
  const live = `${latestId ?? ''}@${firedAt(latestId) ?? ''}>${nextId ?? ''}`;

  /** The rows that are open by themselves. */
  const byItself: string[] = [];
  if (leadId !== undefined) {
    byItself.push(leadId);
    const asks = parts.some((p) => p.rows.some((r) => r.event.id === leadId && r.actions.length > 0));
    if (!asks && nextId !== undefined) byItself.push(nextId);
    // What the phase asks for and no event is linked to.
    for (const p of parts) if (p.actions.length > 0 && p.phase && p.phase.id === view?.phase?.id) byItself.push(restKey(p));
  }
  // Following, a row opened by hand folds again as the case goes on.
  // Reading, it stays as it was left.
  const byHand = reading !== null || choice.at === live ? choice.rows : NONE;
  const read = () => {
    if (reading !== null) return;
    setChoice({ at: live, rows: byHand });
    setReading(byItself);
  };
  const isOpen = (key: string) => byHand[key] ?? (reading ?? byItself).includes(key);

  /** Where each button stands on the page, and when it last came there by itself. */
  const stands = useRef(new WeakMap<Element, { x: number; y: number; movedAt: number }>());
  const look = useCallback((byItselfNow: boolean) => {
    const el = box.current;
    // Hidden: nothing stands anywhere.
    if (!el || el.offsetParent === null) return;
    for (const button of el.querySelectorAll('button')) {
      const r = button.getBoundingClientRect();
      const [x, y] = [r.left + window.scrollX, r.top + window.scrollY];
      const was = stands.current.get(button);
      const moved = !was || Math.abs(was.x - x) > 1 || Math.abs(was.y - y) > 1;
      stands.current.set(button, { x, y, movedAt: byItselfNow && moved ? performance.now() : (was?.movedAt ?? -Infinity) });
    }
  }, []);
  /** Where the list was last put, or seen to be. */
  const place = useRef(0);
  const handAt = useRef(-Infinity);
  /** Puts the live row at the top of the list. The list's own box is moved, never the page. */
  const toLive = useCallback((): HTMLElement | undefined => {
    const el = box.current;
    const row = el?.querySelector<HTMLElement>('[data-sheet-lead]') ?? undefined;
    if (el && row) {
      el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - 2;
      place.current = el.scrollTop;
    }
    return row;
  }, []);
  // The row being read, and where it stood: what fires can add a line to a
  // row above it. It is the one last opened by hand while any of it is seen,
  // and otherwise the one at the top of what is seen.
  const opened = useRef<string | null>(null);
  const readRow = useRef<{ row: HTMLElement; at: number } | null>(null);
  const seeRow = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const seen = [...el.querySelectorAll<HTMLElement>('[data-sheet-row]')].filter(
      (r) => r.offsetTop + r.offsetHeight > el.scrollTop && r.offsetTop < el.scrollTop + el.clientHeight,
    );
    const row = seen.find((r) => r.dataset.sheetRow === opened.current) ?? seen.at(0);
    readRow.current = row ? { row, at: row.offsetTop } : null;
  }, []);
  // What moves rows without a hand on them: what fires, what is next, the phase.
  const moment = `${live}|${view?.phase?.id ?? ''}|${snapshot?.phaseId ?? ''}`;
  const shownFor = useRef(moment);
  useLayoutEffect(() => {
    const was = readRow.current;
    const happened = shownFor.current !== moment;
    if (happened && active && reading !== null && was && box.current) box.current.scrollTop += was.row.offsetTop - was.at;
    shownFor.current = moment;
    if (!active) return;
    if (reading === null) toLive();
    seeRow();
    look(happened);
  }, [active, reading, moment, choice, toLive, seeRow, look]);
  // Whatever else moved a button was no event of the case.
  useLayoutEffect(() => look(false));
  // A row folds into another button: someone working by key goes with it.
  const byKey = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (byKey.current === null) return;
    const row = [...(box.current?.querySelectorAll<HTMLElement>('[data-sheet-row]') ?? [])].find((el) => el.dataset.sheetRow === byKey.current);
    byKey.current = null;
    row?.querySelector<HTMLElement>('[aria-expanded]')?.focus({ preventScroll: true });
  }, [choice]);

  const hand = () => {
    handAt.current = performance.now();
  };
  const onScroll = () => {
    keepPlace();
    seeRow();
    look(false);
    const at = box.current?.scrollTop ?? 0;
    if (performance.now() - handAt.current > HAND_MS) place.current = at;
    else if (Math.abs(at - place.current) > 8) read();
  };
  // A key goes to what has the focus, wherever that has moved to: only a finger or a mouse can miss.
  const notWhatItWas = (e: MouseEvent) => {
    const button = (e.target as Element).closest('button');
    const movedAt = (button && stands.current.get(button)?.movedAt) ?? -Infinity;
    if (e.detail === 0 || performance.now() - movedAt >= MOVED_MS) return;
    e.preventDefault();
    e.stopPropagation();
  };

  if (!engine || !snapshot || !view) return null;
  const optional = engine.getOptionalEventIds();
  // On a run with rules each row says whose its event is (`eventHand`).
  const standing = rules && !rules.byHand ? rules.events : undefined;
  const fired = new Set(snapshot.firedEventIds);
  const recordOf = (id: string) => snapshot.actions.find((r) => r.actionId === id);
  const statusOf = (id: string): ActionStatus => recordOf(id)?.status ?? 'pending';

  // What was passed over and has no mark: where it is, for the button that goes there.
  const missing = over ? [] : view.earlier.filter((a) => statusOf(a.id) === 'pending');
  const missingIn = parts.flatMap((p) => [
    ...p.rows.filter((r) => r.actions.some((a) => missing.includes(a))).map((r) => r.event.id),
    ...(p.actions.some((a) => missing.includes(a)) ? [restKey(p)] : []),
  ]);
  const toMissing = () => {
    if (reading === null) setReading(byItself);
    opened.current = missingIn[0] ?? null;
    setChoice({ at: live, rows: { ...byHand, ...Object.fromEntries(missingIn.map((key) => [key, true])) } });
    requestAnimationFrame(() => {
      const row = [...(box.current?.querySelectorAll<HTMLElement>('[data-sheet-row]') ?? [])].find((el) => el.dataset.sheetRow === missingIn[0]);
      row?.scrollIntoView({ block: 'nearest' });
      look(true);
    });
  };

  /** `under`: the event they are with. A line that names another says which. `due`: they are for about now. */
  const lines = (cues: readonly Cue[], due: boolean, under?: string, also?: string) => {
    const fires = (cue: Cue) => {
      const event = cue.eventId === under || (also !== undefined && cue.eventId === also) ? undefined : events?.find((e) => e.id === cue.eventId);
      return event && (event.label || 'Untitled change');
    };
    const shown = cues.filter((cue) => cue.text.trim() !== '' || cue.kind === 'if' || fires(cue) !== undefined);
    return shown.length === 0 ? null : (
      <ul className="space-y-1" data-sheet-lines={due ? 'due' : 'later'}>
        {shown.map((cue) => (
          <Line key={cue.id} cue={cue} said={ticked.has(cue.id)} fires={fires(cue)} onTick={due && !over ? () => onTick(cue.id) : undefined} />
        ))}
      </ul>
    );
  };
  /** Lines that stand between the rows: always shown, never folded. */
  const between = (cues: readonly Cue[], due: boolean) => {
    const list = lines(cues, due);
    return list && <li className="px-2.5 py-1" data-sheet-between>{list}</li>;
  };
  const marks = (actions: readonly ExpectedAction[], wide = false) => (
    <ul className={wide ? 'grid gap-1 sm:grid-cols-2' : 'space-y-1'}>
      {actions.map((a) => (
        <QuickMark
          key={a.id}
          action={a}
          record={recordOf(a.id)}
          onMark={over || snapshot.status === 'idle' ? undefined : (status) => markAction(a.id, status)}
        />
      ))}
    </ul>
  );
  /** The actions of a row that is folded, with their marks, to read. */
  const names = (actions: readonly ExpectedAction[]) =>
    actions.map((a, i) => (
      <span key={a.id}>
        {i > 0 && ' · '}
        <span className={STATUS_TEXT[statusOf(a.id)]} aria-hidden>
          {STATUS_GLYPH[statusOf(a.id)]}
        </span>
        <span className="sr-only">{STATUS_WORD[statusOf(a.id)]}:</span> {a.label}
      </span>
    ));
  const fold = (key: string, e: MouseEvent) => {
    if (e.detail === 0) byKey.current = key;
    // What is live and what is next are not reading ahead: it goes on following.
    if (reading === null && key !== nextId && !byItself.includes(key)) setReading(byItself);
    if (!isOpen(key)) opened.current = key;
    else if (opened.current === key) opened.current = null;
    setChoice({ at: live, rows: { ...byHand, [key]: !isOpen(key) } });
  };
  const chevron = (open: boolean) => (
    <Icon name="chevron-down" size={13} className={`shrink-0 text-faint transition-transform duration-150 ${open ? '' : '-rotate-90'}`} />
  );

  const eventRow = ({ event, lines: cues, actions, standsFor }: SheetPart['rows'][number]) => {
    const has = fired.has(event.id);
    const lead = event.id === leadId;
    const state = event.id === latestId ? 'last' : has ? 'fired' : event.id === nextId ? 'next' : 'ahead';
    const at = has ? firedAt(event.id) : undefined;
    const when = at === undefined ? '' : ` ${formatClock(at)}`;
    const way = fireWay(event.id, standing);
    // A change the patient works out itself is never fired: it has no time
    // to be due at, and is not "not fired" at the end.
    const word =
      way === 'none' && !has
        ? ''
        : state === 'last'
        ? `${over ? 'Last fired' : 'Live · fired'}${when}`
        : state === 'fired'
          ? `Fired${when}`
          : over
            ? 'Not fired'
            : state === 'next'
              ? 'Next'
              : eventTiming(event, engine.scenario.phases, snapshot).short;
    const open = isOpen(event.id);
    const name = (
      <span className="flex min-w-0 items-start gap-2">
        <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${CATEGORY_DOT[event.category]}`} />
        <span className="min-w-0 flex-1">
          <span className={`block text-[13px] font-bold leading-snug [overflow-wrap:anywhere] ${state === 'fired' ? 'text-muted' : 'text-ink'}`}>
            {event.label || 'Untitled change'}
          </span>
          {(word || optional.has(event.id) || standing) && (
            <span className="flex flex-wrap items-center gap-1">
              {word && (
                <span className={`text-[11px] font-semibold tabular-nums ${lead || state === 'next' ? 'text-brand-strong' : 'text-muted'}`}>{word}</span>
              )}
              {optional.has(event.id) && <OptionalTag />}
              {standing && <EventHandTag hand={eventHand(event.id, standing)} />}
            </span>
          )}
        </span>
        {open && chevron(true)}
      </span>
    );
    // The line that leads up to what is next, named as still to come.
    const toSay = state === 'next' ? cues.find((c) => (c.kind === 'say' || c.kind === 'do') && !ticked.has(c.id)) : undefined;
    // What the monitor will show of it: nothing for a change the patient
    // works out itself, and never a number this patient computes.
    const changes = way === 'none' ? '' : describePlanned(asPrinted(event, standing), engine.scenario.results);
    return (
      <li
        data-sheet-row={event.id}
        data-sheet-state={state}
        data-sheet-lead={lead ? '' : undefined}
        className={`rounded-ctl ring-1 ring-inset ${lead ? 'bg-brand-soft ring-brand' : state === 'next' ? 'ring-brand/50' : 'ring-line'}`}
      >
        {open ? (
          <div className="space-y-1.5 p-2">
            <div className={COLUMNS}>
              <button type="button" aria-expanded onClick={(e) => fold(event.id, e)} className="min-h-11 self-start rounded-ctl text-left">
                {name}
              </button>
              <div className="min-w-0">
                <p className={`${COLUMN} sm:sr-only`}>Monitor</p>
                <p className="text-[13px] font-semibold leading-snug text-ink" data-sheet-changes>
                  {changes}
                </p>
              </div>
              <div className="min-w-0">
                <p className={`${COLUMN} sm:sr-only`}>Expected actions</p>
                {actions.length > 0 ? marks(actions) : <p className="text-[13px] text-muted">None linked</p>}
              </div>
            </div>
            {lines(cues, lead || state === 'next', event.id, standsFor)}
            {event.description && !lead && way !== 'none' && <p className="text-xs leading-snug text-muted">{event.description}</p>}
            {!has && !over && snapshot.status !== 'idle' && way === 'now' && (
              <div className="flex justify-end">
                <button
                  type="button"
                  data-fire-now={event.id}
                  className="btn-secondary btn-sm min-h-11"
                  title={`Fire “${event.label || 'Untitled change'}” now, before the case does`}
                  onClick={() => fireOnce(event.id)}
                >
                  Fire now
                </button>
              </div>
            )}
            {!has && !over && way === 'offer' && (
              <p className="text-xs text-muted" data-offered={event.id}>
                The case is offering this. Accept it or pass it over where it is offered.
              </p>
            )}
          </div>
        ) : (
          <button
            type="button"
            aria-expanded={false}
            onClick={(e) => fold(event.id, e)}
            className="flex min-h-11 w-full items-center gap-2 rounded-ctl px-2 py-1 text-left hover:bg-panel-2"
          >
            <span className="min-w-0 flex-1">
              <span className={`${COLUMNS} items-center`}>
                {name}
                <span className="hidden text-xs leading-snug text-ink-2 sm:line-clamp-2">{changes}</span>
                <span className="hidden text-xs leading-snug text-ink-2 sm:line-clamp-2">{names(actions)}</span>
              </span>
              {toSay && (
                <span className="block truncate text-xs text-muted" data-sheet-upcoming>
                  <span className="font-semibold">Before it · {toSay.as ?? (toSay.kind === 'do' ? 'Do' : 'Say')}: </span>
                  {toSay.text}
                </span>
              )}
            </span>
            {chevron(false)}
          </button>
        )}
      </li>
    );
  };
  /** What a phase has besides its events: actions none is linked to, what it is, when to move on. */
  const restRow = (part: SheetPart) => {
    const { phase, actions, rows } = part;
    if (actions.length === 0 && !phase?.description && !phase?.moveOn) return null;
    const key = restKey(part);
    const open = isOpen(key);
    return (
      <li data-sheet-row={key} data-sheet-state="rest" className="rounded-ctl ring-1 ring-inset ring-line">
        <button
          type="button"
          aria-expanded={open}
          onClick={(e) => fold(key, e)}
          className="flex min-h-11 w-full items-center gap-2 rounded-ctl px-2 py-1 text-left hover:bg-panel-2"
        >
          <span className="shrink-0 text-[13px] font-semibold text-ink-2">
            {phase === undefined ? 'Expected actions' : rows.length > 0 ? 'Also in this phase' : 'In this phase'}
          </span>
          <span className="line-clamp-2 min-w-0 flex-1 text-xs leading-snug text-ink-2">{!open && names(actions)}</span>
          {chevron(open)}
        </button>
        {open && (
          <div className="space-y-1.5 px-2 pb-2">
            {actions.length > 0 && marks(actions, true)}
            {phase?.description && <p className="text-xs leading-snug text-muted">{phase.description}</p>}
            {phase?.moveOn && (
              <p className="text-[13px] leading-snug text-ink">
                <span className="font-bold text-ink-2">Move on </span>
                {phase.moveOn}
              </p>
            )}
          </div>
        )}
      </li>
    );
  };

  return (
    <section aria-label="Run sheet" className="card flex flex-col gap-2 fit:h-full fit:min-h-0 fit:p-3" data-run-sheet>
      <div className="flex min-h-9 items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate text-sm font-bold text-ink">
          Run sheet{' '}
          <span className="font-normal text-muted">
            {(events ?? []).filter((e) => fired.has(e.id)).length} of {events?.length ?? 0} fired
          </span>
        </h2>
        {missing.length > 0 && (
          <button type="button" data-sheet-missing className="btn-secondary btn-sm shrink-0" onClick={toMissing}>
            {missing.length} earlier to mark
          </button>
        )}
        {reading !== null && leadId !== undefined && (
          <button
            type="button"
            data-sheet-back
            className="btn-secondary btn-sm shrink-0"
            onClick={() => {
              handAt.current = -Infinity;
              opened.current = null;
              setChoice({ at: live, rows: NONE });
              setReading(null);
              // Where the page scrolls and not the list. Once what was opened has closed.
              requestAnimationFrame(() => toLive()?.scrollIntoView({ block: 'nearest' }));
            }}
          >
            Back to live
          </button>
        )}
        {aside}
      </div>
      <div className={`${COLUMNS} hidden px-2 sm:grid`} aria-hidden>
        <span className={COLUMN}>Event</span>
        <span className={COLUMN}>Monitor</span>
        <span className={COLUMN}>Expected actions</span>
      </div>
      <div
        ref={box}
        onScroll={onScroll}
        onWheel={hand}
        onTouchMove={hand}
        onKeyDown={hand}
        onPointerDown={(e) => e.target === e.currentTarget && hand()}
        onFocus={(e) => {
          // Gone to by key, somewhere that is not open by itself.
          const key = e.target.closest<HTMLElement>('[data-sheet-row]')?.dataset.sheetRow;
          if (e.target.matches(':focus-visible') && !(key && (key === nextId || byItself.includes(key)))) read();
        }}
        onClickCapture={notWhatItWas}
        className="relative space-y-1.5 [overflow-anchor:none] fit:min-h-0 fit:flex-1 fit:overflow-y-auto fit:overscroll-contain"
        data-sheet-list
      >
        {parts.map((part) => {
          const { phase, rows, lines: rest } = part;
          const key = phase?.id ?? '';
          const reached = phase !== undefined && phase.id === view.phase?.id;
          const chosen = phase !== undefined && phase.id === snapshot.phaseId;
          // A phase of one event of its own name needs no second line to say so.
          const same =
            rows.length === 1 && rows[0].event.label.trim() === phase?.label.trim() && (!chosen || rows[0].event.id === leadId);
          return (
            <div key={key} className="space-y-1" data-sheet-phase={key}>
              <h3 className={same ? 'sr-only' : `px-0.5 ${COLUMN}`}>
                {phase?.label ?? 'At any point'}
                {chosen && <span className="text-brand-strong"> · phase selected</span>}
              </h3>
              <ul className="space-y-1">
                {rows.map((row) => (
                  <Fragment key={row.event.id}>
                    {between(row.before, reached)}
                    {eventRow(row)}
                  </Fragment>
                ))}
                {between(rest, reached || phase === undefined)}
                {restRow(part)}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}
