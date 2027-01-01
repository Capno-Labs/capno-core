'use client';

import { useId, useMemo, useState } from 'react';
import { formatClock } from '@/lib/format';
import type { Entry, EntryKind, Named } from '@/lib/station/tablet';

type Group = 'actions' | 'checks';

/** One thing to press: its name on the left, how it stands on the right. */
const ACT =
  'flex min-h-11 w-full shrink-0 items-center justify-between gap-1.5 rounded-ctl px-2.5 py-1 text-left ring-1 transition duration-150 ease-brand disabled:cursor-not-allowed disabled:opacity-40';

/** In the order of their names, not the case's: the order a case lists its
 *  steps in is often the order they are done in, and a learner working by
 *  themselves is not to read the next step off the screen. */
const byName = <T extends Named>(list: readonly T[]): T[] => [...list].sort((a, b) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' }));

/** How the newest entry of a thing stands, or null when it has none. */
function standing(entries: readonly Entry[], kind: EntryKind, key: string): Entry | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.kind === kind && e.key === key) return e;
  }
  return null;
}

/**
 * What a learner does and what a learner checks, for a station under a
 * monitor (`Workstation`): two groups, Actions (the case's steps) and
 * Checks (what can be looked at or asked), one in view at a time where the
 * case has both, so the panel keeps its height and neither list pushes the
 * other away. Both stay on the page; the one not in view is hidden.
 *
 * Each is a button, in the order of its name. It says nothing until it is
 * pressed: no "Not recorded" on every line, which reads as a list to be
 * ticked off. Pressed, it is marked and tinted, and says how that stands
 * in words to whoever cannot see the mark (and under a pointer): that
 * Undo still takes it back, that it is being sent, the time it was
 * recorded at, or that it was not done. The same words are at the foot,
 * on the record. A step can be recorded again, as before.
 *
 * Nothing here decides anything: a press calls the same model the buttons
 * always called, with the same step or check.
 */
export function Acts({
  steps,
  findings,
  entries,
  unconfirmed = false,
  disabled,
  onPerform,
  onAsk,
}: {
  steps: readonly Named[];
  findings: readonly Named[];
  /** The station's record, oldest first: what each button's state is read from. */
  entries: readonly Entry[];
  /** The case ended with entries the controller never confirmed. */
  unconfirmed?: boolean;
  disabled: boolean;
  onPerform: (step: Named) => void;
  onAsk: (finding: Named) => void;
}) {
  const [group, setGroup] = useState<Group>('actions');
  const panels = useId();
  const actions = useMemo(() => byName(steps), [steps]);
  const checks = useMemo(() => byName(findings), [findings]);
  const both = steps.length > 0 && findings.length > 0;
  const shown: Group = both ? group : findings.length > 0 ? 'checks' : 'actions';

  const button = (kind: 'step' | 'ask', thing: Named) => {
    const last = standing(entries, kind, thing.id);
    const state = last?.state ?? null;
    const done = state === 'sent';
    // In words, for whoever does not see the mark; the mark is one
    // character in a place kept for it, so a press never rewraps the name.
    // An entry a reload could not confirm, or one still on its way when the
    // case ended: this page does not know whether the session has it. It is
    // not called recorded, and not called undone.
    const doubt = state === 'unconfirmed' || (state === 'waiting' && unconfirmed);
    const note =
      state === null
        ? null
        : doubt
          ? `Not confirmed (${formatClock(last!.atSec)}): ask your instructor`
          : state === 'held'
            ? 'Undo takes it back'
            : state === 'waiting'
              ? 'Sending'
              : state === 'refused'
                ? 'Not done'
                : `${kind === 'step' ? 'Recorded' : 'Asked'} at ${formatClock(last!.atSec)}`;
    const mark = state === null ? '' : doubt ? '?' : done ? '✓' : state === 'refused' ? '✕' : '…';
    return (
      <button
        key={thing.id}
        type="button"
        className={`${ACT} ${done ? 'bg-brand-soft ring-brand-strong' : state === 'refused' ? 'bg-red-soft ring-red' : state ? 'bg-warn-soft ring-warn' : 'bg-panel-2 ring-line hover:bg-panel-3'}`}
        disabled={disabled}
        title={note ?? undefined}
        {...(kind === 'step' ? { 'data-step': thing.id } : { 'data-finding': thing.id })}
        data-act-state={state ?? undefined}
        aria-label={doubt ? `${thing.label}. ${note}` : undefined}
        onClick={() => (kind === 'step' ? onPerform(thing) : onAsk(thing))}
      >
        <span className="min-w-0 text-sm font-semibold leading-tight text-ink [overflow-wrap:anywhere]">{thing.label}</span>
        <span className="w-4 shrink-0 text-center text-sm font-bold text-ink" aria-hidden>
          {mark}
        </span>
        {note && (
          <span className="sr-only" data-act-note>
            {note}
          </span>
        )}
      </button>
    );
  };

  if (steps.length === 0 && findings.length === 0) return <p className="text-sm text-muted">This case has no steps to report.</p>;

  const list = 'flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto overscroll-contain p-0.5';
  const pick = (id: Group, label: string, count: number) => (
    <button
      type="button"
      className={`min-h-11 min-w-0 flex-1 truncate rounded-ctl px-2.5 text-sm font-semibold transition duration-150 ease-brand focus-visible:-outline-offset-2 ${
        shown === id ? 'bg-brand text-on-brand' : 'bg-panel-2 text-ink ring-1 ring-inset ring-line hover:bg-panel-3'
      }`}
      aria-pressed={shown === id}
      aria-controls={`${panels}-${id}`}
      data-acts={id}
      onClick={() => setGroup(id)}
    >
      {label} <span className="font-normal opacity-80">{count}</span>
    </button>
  );
  return (
    <>
      {/* Two buttons and not a row of tabs: the tray's shelves are the
          station's one row of tabs, and are found by that. */}
      {both ? (
        <div className="flex shrink-0 gap-1.5" role="group" aria-label="Actions or checks">
          {pick('actions', 'Actions', steps.length)}
          {pick('checks', 'Checks', findings.length)}
        </div>
      ) : (
        <h2 className="label !mb-0 shrink-0">{shown === 'actions' ? 'Actions' : 'Checks'}</h2>
      )}
      {steps.length > 0 && (
        <div id={`${panels}-actions`} role="group" aria-label="Actions" hidden={shown !== 'actions'} className={shown === 'actions' ? list : undefined}>
          {actions.map((s) => button('step', s))}
        </div>
      )}
      {findings.length > 0 && (
        <div id={`${panels}-checks`} role="group" aria-label="Checks" hidden={shown !== 'checks'} className={shown === 'checks' ? list : undefined}>
          {checks.map((f) => button('ask', f))}
        </div>
      )}
    </>
  );
}
