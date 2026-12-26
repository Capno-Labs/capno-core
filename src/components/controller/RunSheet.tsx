'use client';

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { STATUS_GLYPH, STATUS_TEXT, STATUS_WORD } from '@/components/controller/ActionMarkRow';
import { eventTiming } from '@/components/controller/eventTiming';
import { nowViewOf } from '@/components/controller/nextEvent';
import { OptionalTag } from '@/components/controller/OptionalTag';
import { useKeptScroll } from '@/components/controller/useKeptScroll';
import { CATEGORY_DOT } from '@/components/eventCategories';
import { Icon } from '@/components/ui/Icon';
import { useTabPanel } from '@/components/ui/Tabs';
import type { Cue, ExpectedAction } from '@/lib/engine/types';
import { formatClock } from '@/lib/format';
import { describePlanned } from '@/lib/scenarios/progression';
import { runSheet } from '@/lib/scenarios/runSheet';
import { useControllerStore } from '@/lib/store/controllerStore';

const COLUMN = 'text-[10px] font-bold uppercase tracking-wider text-muted';

/** A line of the script, to read. `fires` is said where the line is not with its event. */
function Line({ cue, said, fires }: { cue: Cue; said: boolean; fires?: string }) {
  const who = cue.kind === 'if' ? 'If' : cue.kind === 'sim' ? (cue.text.trim() ? 'When' : 'Then') : (cue.as ?? (cue.kind === 'do' ? 'Do' : 'Say'));
  return (
    <li className={`text-[13px] leading-snug text-ink ${said ? 'opacity-55' : ''}`}>
      <span className="font-bold text-ink-2">{who} </span>
      {cue.kind === 'if' && (
        <>
          {cue.when}: {cue.as && <span className="font-semibold text-ink-2">{cue.as}: </span>}
        </>
      )}
      {cue.text}
      {fires !== undefined && <span className="text-muted"> (fires “{fires}”)</span>}
      {said && <span className="text-muted"> ✓</span>}
    </li>
  );
}

/**
 * The run sheet, under the Now view: the whole case in one list, each event
 * with what is said, what it changes and what to watch for, side by side
 * where there is room. The event that fired last and the next one are open;
 * the others are a line each, and open at a tap.
 *
 * It is for reading, and for reading ahead: nothing on it fires an event,
 * marks an action, ticks a line or moves the case. That is done in the Now
 * view, which stays where it is above it, and in the bar under the panel.
 *
 * It keeps the live rows in view until the instructor moves it or opens a
 * row; from then on it stays where they are reading, whatever fires, and
 * opens and closes nothing by itself, until Back to live.
 */
export function RunSheet({ ticked }: { ticked: ReadonlySet<string> }) {
  const { engine, snapshot } = useControllerStore();
  const [choice, setChoice] = useState<Record<string, boolean>>({});
  /** Set while the instructor reads on their own: the rows that were open by themselves as they began. */
  const [reading, setReading] = useState<readonly (string | undefined)[] | null>(null);
  const { active } = useTabPanel();
  const box = useRef<HTMLDivElement | null>(null);
  const onScroll = useKeptScroll(box);

  const events = engine?.getEvents();
  const parts = useMemo(() => (engine && events ? runSheet(engine.scenario, events) : []), [engine, events]);
  const view = engine && snapshot ? nowViewOf(engine, snapshot) : null;
  const over = snapshot?.status === 'ended';
  const latestId = view?.latest?.id;
  const nextId = over ? undefined : view?.next?.id;

  /** Puts the live rows at the top of the list. The list's own box is moved, never the page. */
  const toLive = useCallback((): HTMLElement | undefined => {
    const el = box.current;
    const row = el?.querySelector<HTMLElement>('[data-sheet-state="last"]') ?? el?.querySelector<HTMLElement>('[data-sheet-state="next"]');
    if (el && row) el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - 4;
    return row ?? undefined;
  }, []);
  useLayoutEffect(() => {
    if (active && !reading) toLive();
  }, [active, reading, latestId, nextId, toLive]);
  // The instructor's own hand on the list: a wheel, a finger, its scroll bar, a key.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => setReading((was) => was ?? [latestId, nextId]);
    const press = (e: PointerEvent) => e.target === el && read();
    el.addEventListener('wheel', read, { passive: true });
    el.addEventListener('touchmove', read, { passive: true });
    el.addEventListener('pointerdown', press);
    // By key, or a press on a row.
    el.addEventListener('focusin', read);
    return () => {
      el.removeEventListener('wheel', read);
      el.removeEventListener('touchmove', read);
      el.removeEventListener('pointerdown', press);
      el.removeEventListener('focusin', read);
    };
  }, [latestId, nextId]);

  if (!engine || !snapshot || !view) return null;
  const optional = engine.getOptionalEventIds();
  const firings = engine.getFirings();
  const fired = new Set(snapshot.firedEventIds);

  /** `under`: the event they are with. A line that names another says which. */
  const lines = (cues: readonly Cue[], under?: string) => {
    const fires = (cue: Cue) => {
      const event = cue.eventId === under ? undefined : events?.find((e) => e.id === cue.eventId);
      return event && (event.label || 'Untitled change');
    };
    const shown = cues.filter((cue) => cue.text.trim() !== '' || cue.kind === 'if' || fires(cue) !== undefined);
    return shown.length === 0 ? null : (
      <ul className="space-y-0.5">
        {shown.map((cue) => (
          <Line key={cue.id} cue={cue} said={ticked.has(cue.id)} fires={fires(cue)} />
        ))}
      </ul>
    );
  };
  const watch = (actions: readonly ExpectedAction[]) => (
    <div className="min-w-0">
      <p className={COLUMN}>Watch for</p>
      {actions.length === 0 ? (
        <p className="text-[13px] text-muted">Nothing linked</p>
      ) : (
        <ul className="space-y-0.5">
          {actions.map((a) => {
            const status = snapshot.actions.find((r) => r.actionId === a.id)?.status ?? 'pending';
            return (
              <li key={a.id} data-sheet-action={a.id} className="flex gap-1.5 text-[13px] leading-snug text-ink">
                <span className={`w-3 shrink-0 text-center font-bold ${STATUS_TEXT[status]}`} title={STATUS_WORD[status]}>
                  <span aria-hidden>{STATUS_GLYPH[status]}</span>
                  <span className="sr-only">{STATUS_WORD[status]}: </span>
                </span>
                <span className="min-w-0">
                  {a.label}
                  {a.critical && <span className="text-red"> (critical)</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
  /** Lines that stand between the rows: always shown, never folded. */
  const between = (cues: readonly Cue[]) => {
    const list = lines(cues);
    return list && <li className="px-2.5 py-1" data-sheet-between>{list}</li>;
  };
  const row = (id: string, state: string, head: ReactNode, openByItself: boolean, body: () => ReactNode) => {
    const open = choice[id] ?? openByItself;
    const live = state === 'last' || state === 'next';
    return (
      <li
        key={id}
        data-sheet-row={id}
        data-sheet-state={state}
        className={`rounded-ctl ring-1 ${state === 'last' ? 'bg-panel-2 ring-ink-2/40' : live ? 'ring-brand' : 'ring-line'}`}
      >
        <button
          type="button"
          aria-expanded={open}
          onClick={() => {
            setReading((was) => was ?? [latestId, nextId]);
            setChoice((c) => ({ ...c, [id]: !open }));
          }}
          className="flex min-h-11 w-full items-center gap-2 rounded-ctl px-2.5 py-1.5 text-left hover:bg-panel-2"
        >
          {head}
          <Icon name="chevron-down" size={13} className={`shrink-0 text-faint transition-transform duration-150 ${open ? '' : '-rotate-90'}`} />
        </button>
        {open && <div className="space-y-1.5 px-2.5 pb-2">{body()}</div>}
      </li>
    );
  };

  return (
    <section aria-label="Run sheet" className="card flex flex-col gap-2 fit:min-h-0 fit:flex-1 fit:p-3" data-run-sheet>
      <div className="flex min-h-9 items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate text-sm font-bold text-ink">
          Run sheet <span className="font-normal text-muted">to read: nothing here fires</span>
        </h2>
        {reading && (latestId ?? nextId) !== undefined && (
          <button
            type="button"
            data-sheet-live
            className="btn-secondary btn-sm shrink-0"
            onClick={() => {
              setChoice({});
              setReading(null);
              // Where the page scrolls and not the list. Once what was opened has closed.
              requestAnimationFrame(() => toLive()?.scrollIntoView({ block: 'nearest' }));
            }}
          >
            Back to live
          </button>
        )}
      </div>
      <div
        ref={box}
        onScroll={onScroll}
        className="relative space-y-3 fit:-m-0.5 fit:min-h-0 fit:flex-1 fit:overflow-y-auto fit:overscroll-contain fit:p-0.5"
        data-sheet-list
      >
        {parts.map(({ phase, rows, lines: rest, actions }) => {
          const key = phase?.id ?? '';
          return (
            <div key={key} className="space-y-1" data-sheet-phase={key}>
              <h3 className={`px-0.5 ${COLUMN}`}>
                {phase?.label ?? 'At any point'}
                {phase !== undefined && phase.id === view.phase?.id && <span className="text-brand-strong"> · the case is here</span>}
              </h3>
              <ul className="space-y-1">
                {rows.map(({ event, before, lines: cues, actions: linked }) => {
                  const has = fired.has(event.id);
                  const state = event.id === latestId ? 'last' : has ? 'fired' : event.id === nextId ? 'next' : 'ahead';
                  const at = has ? firings.findLast((f) => f.eventId === event.id)?.atSec : undefined;
                  const word =
                    state === 'next'
                      ? 'Next'
                      : has
                        ? `${state === 'last' ? 'Last fired' : 'Fired'}${at === undefined ? '' : ` ${formatClock(at)}`}`
                        : over
                          ? 'Not fired'
                          : eventTiming(event, engine.scenario.phases, snapshot).short;
                  const head = (
                    <>
                      <span className={`h-2 w-2 shrink-0 rounded-full ${CATEGORY_DOT[event.category]}`} />
                      <span className={`min-w-0 flex-1 text-[13px] font-semibold leading-snug ${state === 'fired' ? 'text-muted' : 'text-ink'}`}>
                        {event.label || 'Untitled change'}
                      </span>
                      {optional.has(event.id) && <OptionalTag />}
                      {word && (
                        <span className={`shrink-0 text-xs font-semibold tabular-nums ${state === 'next' ? 'text-brand-strong' : 'text-muted'}`}>
                          {word}
                        </span>
                      )}
                    </>
                  );
                  const shown = row(event.id, state, head, (reading ?? [latestId, nextId]).includes(event.id), () => (
                    <>
                      {lines(cues, event.id)}
                      {event.description && <p className="text-xs leading-snug text-muted">{event.description}</p>}
                      <div className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-x-3 gap-y-1.5">
                        <div className="min-w-0">
                          <p className={COLUMN}>Changes</p>
                          <p className="text-[13px] leading-snug text-ink">{describePlanned(event, engine.scenario.results)}</p>
                        </div>
                        {watch(linked)}
                      </div>
                    </>
                  ));
                  return (
                    <Fragment key={event.id}>
                      {between(before)}
                      {shown}
                    </Fragment>
                  );
                })}
                {between(rest)}
                {(actions.length > 0 || phase?.description || phase?.moveOn) &&
                  row(
                    `phase:${key}`,
                    'rest',
                    <span className="min-w-0 flex-1 text-[13px] text-ink-2">{phase === undefined ? 'Actions to watch for' : rows.length > 0 ? 'Also in this phase' : 'In this phase'}</span>,
                    false,
                    () => (
                      <>
                        {phase?.description && <p className="text-xs leading-snug text-muted">{phase.description}</p>}
                        {actions.length > 0 && watch(actions)}
                        {phase?.moveOn && (
                          <p className="text-[13px] leading-snug text-ink">
                            <span className="font-bold text-ink-2">Move on </span>
                            {phase.moveOn}
                          </p>
                        )}
                      </>
                    ),
                  )}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}
