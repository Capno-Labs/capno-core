'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatClock } from '@/lib/format';
import type { Entry, Notice } from '@/lib/station/tablet';
import { SafetyLine } from './StationNotice';

/**
 * How an entry stands, in words. `ended`: the case is over and the
 * controller never said it has an entry that was on its way. An entry a
 * reload could not confirm (`unconfirmed`) is never called recorded: this
 * page does not know whether the session has it.
 */
const stands = (e: Entry, ended: boolean): string =>
  e.state === 'held'
    ? 'Undo takes it back'
    : e.state === 'waiting'
      ? ended
        ? 'Not confirmed'
        : 'Sending'
      : e.state === 'unconfirmed'
        ? 'Not confirmed: ask your instructor'
        : e.state === 'refused'
          ? 'Not done'
          : 'Recorded';
const LOOK: Record<Entry['state'], string> = { held: 'bg-warn-soft', waiting: 'bg-warn-soft', sent: 'bg-panel-2', refused: 'bg-red-soft', unconfirmed: 'bg-warn-soft ring-1 ring-warn' };
const SAID_LOOK: Record<Notice['kind'], string> = { told: 'bg-panel-2', refused: 'bg-red-soft ring-1 ring-red', cue: 'bg-warn-soft ring-1 ring-warn' };

/** The most earlier entries the history lists. */
const HISTORY = 30;

const CELL = 'flex h-11 min-w-0 items-center gap-2 rounded-ctl px-2.5 text-left';
const POP = 'absolute bottom-full z-30 mb-1.5 max-h-[min(22rem,60dvh)] w-[min(30rem,calc(100vw-1rem))] overflow-y-auto overscroll-contain rounded-card bg-panel p-2 shadow-pop ring-1 ring-line-2';

/**
 * The foot of a station under a monitor (`Workstation`): one line that
 * keeps its height whatever arrives. On it, from the left: the newest
 * thing the station was told, the newest thing recorded with how it
 * stands, Undo, and the safety line.
 *
 * A line that arrives changes the words in its cell and nothing else: no
 * control above moves under a finger. A long name is kept to two lines
 * there. The whole of it, with everything before it, is one tap away: a
 * tap on either cell opens its list over the controls, and a second tap,
 * a tap elsewhere or Escape puts it away. Nothing in a list can be
 * pressed to do anything to the case.
 *
 * The conversation itself (`told`, the station's `Conversation`) is on the
 * page the whole time, so that it is read out as lines arrive; it is drawn
 * only while its list is open.
 */
export function RecordFoot({
  entries,
  notices,
  unconfirmed,
  canUndo,
  onUndo,
  told,
}: {
  /** The station's record, oldest first. */
  entries: readonly Entry[];
  notices: readonly Notice[];
  /** The case ended with entries the controller never confirmed. */
  unconfirmed: boolean;
  canUndo: boolean;
  onUndo: () => void;
  /** The conversation, drawn in its list. */
  told: ReactNode;
}) {
  const [open, setOpen] = useState<'said' | 'record' | null>(null);
  const foot = useRef<HTMLElement | null>(null);
  const said = useRef<HTMLDivElement | null>(null);
  const latest = entries[entries.length - 1] ?? null;
  const earlier = entries.slice(-1 - HISTORY, -1).reverse();
  const newest = notices[notices.length - 1] ?? null;

  // A tap elsewhere or Escape puts an open list away.
  useEffect(() => {
    if (open === null) return;
    const away = (e: PointerEvent) => {
      if (e.target instanceof Node && !foot.current?.contains(e.target)) setOpen(null);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(null);
      foot.current?.querySelector<HTMLButtonElement>(`[data-foot="${open}"]`)?.focus();
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  // The conversation opens at its newest line.
  useEffect(() => {
    const log = open === 'said' ? said.current?.querySelector('[role="log"]') : null;
    if (log) log.scrollTop = log.scrollHeight;
  }, [open]);

  const line = (e: Entry, whole: boolean) => (
    <>
      <span className="shrink-0 font-mono text-xs text-muted">{formatClock(e.atSec)}</span>
      <span
        className={`min-w-0 flex-1 text-sm font-medium leading-tight text-ink [overflow-wrap:anywhere] ${whole ? '' : 'line-clamp-2'} ${e.state === 'refused' ? 'line-through' : ''}`}
        title={e.reason}
        data-entry-text
      >
        {e.text}
      </span>
      <span className="shrink-0 text-right text-[11px] font-semibold leading-tight text-ink-2" data-entry-stands>
        {stands(e, unconfirmed)}
      </span>
    </>
  );

  return (
    <footer
      ref={foot}
      className="card relative mx-1.5 mb-1.5 grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5 !p-1 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_auto_auto]"
      aria-label="Recorded"
      data-testid="station-foot"
    >
      {/* What the station was told: its newest line, and the rest a tap away. */}
      <button
        type="button"
        className={`${CELL} max-md:col-span-2 ${newest ? SAID_LOOK[newest.kind] : 'bg-panel-2 max-md:hidden'}`}
        aria-expanded={open === 'said'}
        aria-label={newest ? `What you were told, ${notices.length} ${notices.length === 1 ? 'line' : 'lines'}: show all` : 'What you were told: nothing yet'}
        disabled={!newest}
        data-foot="said"
        data-kind={newest?.kind}
        onClick={() => setOpen(open === 'said' ? null : 'said')}
      >
        {newest ? (
          <>
            <span className="shrink-0 font-mono text-xs text-muted">{formatClock(newest.atSec)}</span>
            <span className="line-clamp-2 min-w-0 flex-1 text-sm font-medium leading-tight text-ink [overflow-wrap:anywhere]" data-testid="station-said-newest-line">
              {newest.text}
            </span>
            <span aria-hidden className="shrink-0 text-xs font-semibold text-ink-2">
              {notices.length > 1 ? `${notices.length} ` : ''}▴
            </span>
          </>
        ) : (
          <span className="text-xs text-muted">What you are told is shown here</span>
        )}
      </button>
      {/* The newest entry. Its cell is `data-entry`, first on the page, as
          the newest always was; the earlier ones are in the list. */}
      {latest ? (
        <button
          type="button"
          className={`${CELL} ${LOOK[latest.state]}`}
          aria-expanded={open === 'record'}
          aria-label={`Latest entry: ${latest.text}, ${stands(latest, unconfirmed)}. Show earlier entries`}
          data-foot="record"
          data-entry={latest.state}
          onClick={() => setOpen(open === 'record' ? null : 'record')}
        >
          {line(latest, false)}
          <span aria-hidden className="shrink-0 text-xs font-semibold text-ink-2">
            {entries.length > 1 ? `${entries.length} ` : ''}▴
          </span>
        </button>
      ) : (
        <div className={`${CELL} bg-panel-2 text-xs text-muted`}>Nothing recorded yet</div>
      )}
      <button type="button" className="btn-secondary min-h-11 !rounded-ctl px-4" disabled={!canUndo} data-testid="undo" onClick={onUndo}>
        Undo
      </button>
      <SafetyLine className="max-md:col-span-2 max-md:text-right md:w-[8.25rem] md:leading-tight" />

      <div ref={said} className={open === 'said' ? `${POP} left-0 [&>div]:!m-0` : 'sr-only'} data-testid="station-said-all">
        {told}
      </div>
      {/* On the page while shut, so the entries can be counted; not drawn. */}
      <div className={`${POP} right-0`} hidden={open !== 'record'} role="group" aria-label="Earlier entries, newest first" data-testid="station-history">
        {latest && (
          <div className={`mb-1.5 flex items-center gap-2 rounded-ctl px-2.5 py-1.5 ${LOOK[latest.state]}`} data-history-latest>
            {line(latest, true)}
          </div>
        )}
        {earlier.length === 0 && <p className="px-2.5 py-1 text-xs text-muted">Nothing before this.</p>}
        {earlier.map((e) => (
          <div key={e.ref} className={`mb-1.5 flex items-center gap-2 rounded-ctl px-2.5 py-1.5 last:mb-0 ${LOOK[e.state]}`} data-entry={e.state}>
            {line(e, true)}
          </div>
        ))}
      </div>
    </footer>
  );
}
