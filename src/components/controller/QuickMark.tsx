'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { STATUS_GLYPH, STATUS_META, STATUS_TEXT, STATUS_WORD } from '@/components/controller/ActionMarkRow';
import type { ActionRecord, ActionStatus, ExpectedAction } from '@/lib/engine/types';
import { formatClock } from '@/lib/format';

/** The second tap of a doubled one, by when something else can stand there. */
const DOUBLED_MS = 400;
/** As near as a doubled tap's two land. A press further off was meant for what it hit. */
const SAME_SPOT_PX = 24;

/** A key held down is one press. */
const once = (e: KeyboardEvent) => {
  if (e.repeat) e.preventDefault();
};

/**
 * An expected action in one line, with its mark: a tap marks it observed,
 * and the button at its end opens all four marks in the same place. On an
 * action already marked the line opens them too, so a mark is never changed
 * or cleared by one stray tap; pressing the mark it has clears it.
 *
 * The line is as tall with the marks open as without, and as tall marked as
 * not, so marking moves nothing in the list around it. It marks as
 * `ActionMarkRow` does, in less room. Without `onMark` it is there to read.
 */
export function QuickMark({
  action,
  record,
  onMark,
}: {
  action: ExpectedAction;
  record: ActionRecord | undefined;
  onMark?: (status: ActionStatus) => void;
}) {
  const status = record?.status ?? 'pending';
  const [choosing, setChoosing] = useState(false);
  const pressed = useRef({ at: -Infinity, x: 0, y: 0, key: false });
  const row = useRef<HTMLLIElement | null>(null);
  // Pressed by key: the focus goes along to what took the place of the button.
  const byKey = useRef(false);
  useEffect(() => {
    if (!byKey.current) return;
    byKey.current = false;
    row.current?.querySelector<HTMLElement>(choosing ? '[data-mark]' : '[data-quick]')?.focus();
  }, [choosing]);

  const press = (e: MouseEvent, then: () => void) => {
    const now = { at: performance.now(), x: e.clientX, y: e.clientY, key: e.detail === 0 };
    const was = pressed.current;
    // By key, the focus has been moved for them: a second press is the same
    // one doubled, unless another key came between (below).
    const sameSpot = now.key === was.key && (now.key || Math.hypot(now.x - was.x, now.y - was.y) <= SAME_SPOT_PX);
    if (sameSpot && now.at - was.at < DOUBLED_MS) return;
    pressed.current = now;
    byKey.current = now.key;
    then();
  };

  const words = (
    <>
      <span
        aria-hidden
        className={`w-4 shrink-0 text-center text-sm font-bold ${STATUS_TEXT[status]}`}
      >
        {status === 'pending' ? '☐' : STATUS_GLYPH[status]}
      </span>
      <span className="min-w-0 flex-1 text-[13px] leading-tight text-ink [overflow-wrap:anywhere]">
        {action.critical && (
          <span className="mr-1 text-red" title="critical action">
            ●
          </span>
        )}
        {action.label}
      </span>
      {status !== 'pending' && (
        <span className={`shrink-0 text-right text-[10px] font-semibold leading-tight ${STATUS_TEXT[status]}`}>
          {STATUS_WORD[status]}
          {record?.markedAtSec !== undefined && (
            <span className="block font-mono font-normal tabular-nums text-muted">{formatClock(record.markedAtSec)}</span>
          )}
        </span>
      )}
    </>
  );
  const line = `flex min-h-11 w-full items-center gap-1.5 rounded-ctl px-2 py-1 text-left ring-1 ring-inset ${
    status === 'pending' ? 'bg-panel ring-line-2' : 'bg-panel-2 ring-line'
  }`;

  if (!onMark) {
    return (
      <li data-sheet-action={action.id} className={line}>
        {words}
      </li>
    );
  }
  return (
    <li
      ref={row}
      data-sheet-action={action.id}
      className="flex items-stretch gap-1"
      title={action.description ?? action.label}
      onKeyDownCapture={(e) => {
        // Gone to another mark by key: the next press is meant for it.
        if (e.key !== 'Enter' && e.key !== ' ') pressed.current = { ...pressed.current, at: -Infinity };
      }}
    >
      <div className="grid min-w-0 flex-1">
        <button
          type="button"
          data-quick={action.id}
          aria-label={status === 'pending' ? `${action.label}: Observed` : `Change mark — ${action.label}`}
          onKeyDown={once}
          onClick={(e) => press(e, () => (status === 'pending' ? onMark('done') : setChoosing(true)))}
          className={`${line} [grid-area:1/1] hover:bg-panel-3 ${choosing ? 'invisible' : ''}`}
        >
          {words}
        </button>
        <div className={`grid grid-cols-4 gap-1 [grid-area:1/1] ${choosing ? '' : 'invisible'}`} role="group" aria-label={action.label}>
          {STATUS_META.map((s) => (
            <button
              key={s.status}
              type="button"
              data-mark={`${action.id}:${s.status}`}
              title={s.word}
              aria-label={`${action.label}: ${s.word}`}
              aria-pressed={status === s.status}
              onKeyDown={once}
              onClick={(e) =>
                press(e, () => {
                  onMark(status === s.status ? 'pending' : s.status);
                  setChoosing(false);
                })
              }
              className={`flex min-h-11 min-w-0 flex-col items-center justify-center rounded-ctl text-sm font-bold leading-none ${
                status === s.status ? s.cls : 'bg-panel-3 text-muted hover:bg-line-2 hover:text-ink'
              }`}
            >
              <span>{s.glyph}</span>
              <span className="mt-1 text-[10px] font-semibold">{s.word}</span>
            </button>
          ))}
        </div>
      </div>
      <button
        type="button"
        aria-expanded={choosing}
        aria-label={`${choosing ? 'Close marks' : 'Other marks'}: ${action.label}`}
        onKeyDown={once}
        onClick={(e) => press(e, () => setChoosing(!choosing))}
        className="min-h-11 w-9 shrink-0 rounded-ctl text-sm font-bold text-muted ring-1 ring-inset ring-line hover:bg-panel-3 hover:text-ink"
      >
        {choosing ? '×' : '⋯'}
      </button>
    </li>
  );
}
