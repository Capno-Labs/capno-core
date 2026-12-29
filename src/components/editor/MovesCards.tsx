'use client';

import { useRef, useState } from 'react';
import type { Scenario } from '@/lib/engine/types';
import {
  describe,
  endings,
  MOST_ENDS,
  MOST_MOVES,
  MOST_OUTCOME,
  moves,
  outcomeMissing,
  TIME_OUTCOME,
  withEnd,
  withEndChanged,
  withMove,
  withMoveChanged,
  withoutEnd,
  withoutMove,
  type BroughtMoves,
  type CaseFile,
  type Choice,
  type Criterion,
  type Draft,
  type End,
  type Move,
} from '@/lib/rules/case';
import { CriterionRows } from './ActionCounts';
import { SectionCard } from './sections/SectionHead';

/**
 * The learner-station form's cards for when a case moves from one of the
 * scenario's phases to another, and for when it ends by itself.
 *
 * Both ship empty: no phase is picked, and no criterion, time or word for
 * an ending is written here, in a placeholder or anywhere else. Every edit
 * is one of the functions in `src/lib/rules/case/moves.ts`, made to
 * `draft` and handed to `onChange`. `brought` is what the case's library
 * items bring (`broughtMoves`): shown, and left alone. `file` is the case
 * whole, which a "when" is read out against; while the rules do not check
 * out there is none, and a "when" is then not shown, though the rest of
 * each entry still is.
 */

interface CardProps {
  scenario: Scenario;
  draft: Draft;
  brought: BroughtMoves | undefined;
  file: CaseFile | undefined;
  /** What a row of a "when" can be picked from. */
  offered: Choice[];
  onChange: (draft: Draft) => void;
}

/**
 * An edit that was refused: the place of the entry, the entry as it stood,
 * and why. It is said only while that place still holds that entry, so it
 * never moves to another entry when one is removed or the case is changed
 * from elsewhere.
 */
interface Refusal {
  at: number;
  over: string;
  why: 'empty' | 'same' | 'refused';
}
const refusedHere = (refused: Refusal | null, at: number, entry: unknown) => refused !== null && refused.at === at && refused.over === JSON.stringify(entry);

/**
 * A name for each entry of a list that stays with the entry while the form
 * itself changes the list. Entries have no id of their own, and a row
 * holds what is being typed for it (seconds not yet added, how a second
 * row is to be joined): named by its place, that would pass to the next
 * entry when one above it is removed, and be written into the wrong one.
 *
 * `written` is the list as the case has it now. The form says what it
 * writes (`wrote`) as it writes it; a list that is anything else was
 * changed elsewhere (the case file rewritten, another version opened), and
 * every entry is then named afresh, so nothing typed is carried to an
 * entry it was not typed for, whether or not the list kept its length.
 */
function useEntryKeys(written: string, length: number): { keys: number[]; wrote: (list: unknown, how?: (held: number[], fresh: () => number) => number[]) => void } {
  const next = useRef(0);
  const fresh = () => next.current++;
  const [held, setHeld] = useState(() => ({ keys: Array.from({ length }, fresh), written }));
  let now = held;
  if (held.written !== written || held.keys.length !== length) {
    now = { keys: Array.from({ length }, fresh), written };
    setHeld(now);
  }
  return {
    keys: now.keys,
    wrote: (list, how) => setHeld((was) => ({ keys: how ? how(was.keys, fresh) : was.keys, written: signature(list) })),
  };
}
/** A list as written, to tell one from another by. */
const signature = (list: unknown) => JSON.stringify(list ?? null);
const without = (at: number) => (held: number[]) => held.filter((_, i) => i !== at);
const withOneMore = (held: number[], fresh: () => number) => [...held, fresh()];

const UNREAD = 'Written in the case file in a way this form does not read. It is left exactly as it is.';
const NO_WHEN = 'Its “when” is shown here once the rules check out. “Do they run” says what stops them.';

/** One criterion picked from a list: the first row of a new entry's "when". */
function WhenPick({ label, offered, value, onPick }: { label: string; offered: Choice[]; value: Criterion | null; onPick: (criterion: Criterion | null) => void }) {
  // The pick is held as the criterion itself, so a list that changes under it never turns it into another row's.
  const at = value === null ? -1 : offered.findIndex((choice) => JSON.stringify(choice.criterion) === JSON.stringify(value));
  const groups = [...new Set(offered.map((choice) => choice.group))];
  return (
    <label className="flex min-w-0 flex-col gap-0.5 text-xs text-ink-2">
      When
      <select
        className="input w-auto max-w-[18rem] py-1 text-xs"
        aria-label={label}
        data-field="when"
        value={at < 0 ? '' : String(at)}
        disabled={offered.length === 0}
        onChange={(e) => onPick(e.target.value === '' ? null : (offered[Number(e.target.value)]?.criterion ?? null))}
      >
        <option value="">{offered.length === 0 ? 'Nothing to pick yet' : 'Pick one…'}</option>
        {groups.map((group) => (
          <optgroup key={group} label={group}>
            {offered.map((choice, index) =>
              choice.group === group ? (
                <option key={index} value={index}>
                  {choice.label}
                </option>
              ) : null,
            )}
          </optgroup>
        ))}
      </select>
    </label>
  );
}

export function MovesCard({ scenario, draft, brought, file, offered, onChange }: CardProps) {
  const { readable, entries } = moves(draft);
  const named = useEntryKeys(signature(draft.phases), entries.length);
  /** Every edit this card makes: what it writes is told to the names first, so they stay with their entries. */
  const write = (next: Draft, how?: Parameters<typeof named.wrote>[1]) => {
    named.wrote(next.phases, how);
    onChange(next);
  };
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [when, setWhen] = useState<Criterion | null>(null);
  /** The move an edit to was refused, as it stood then, and which edit: said under it while it stands so. */
  const [refused, setRefused] = useState<Refusal | null>(null);
  const phase = (id: string) => scenario.phases.find((p) => p.id === id)?.label ?? id;
  const picked = when === null ? undefined : offered.find((choice) => JSON.stringify(choice.criterion) === JSON.stringify(when));
  const full = entries.length >= MOST_MOVES;
  const can = readable && !full && from !== '' && to !== '' && from !== to && picked !== undefined;

  /** One change to a move, and what is said under it where the change is refused. */
  const changeMove = (at: number, move: Move, change: Parameters<typeof withMoveChanged>[2], why: Refusal['why']) => {
    const next = withMoveChanged(draft, at, change);
    setRefused(next === draft ? { at, over: JSON.stringify(move), why } : null);
    if (next !== draft) write(next);
  };

  const phaseSelect = (value: string, label: string, onPick: (id: string) => void, field: string, blank: boolean) => (
    <select className="input w-auto max-w-[14rem] py-1 text-xs" aria-label={label} data-field={field} value={value} onChange={(e) => onPick(e.target.value)}>
      {blank && <option value="">Pick a phase…</option>}
      {!blank && !scenario.phases.some((p) => p.id === value) && <option value={value}>{value} (not a phase of this scenario)</option>}
      {scenario.phases.map((p) => (
        <option key={p.id} value={p.id}>
          {p.label}
        </option>
      ))}
    </select>
  );

  return (
    <SectionCard
      title="When the case moves on"
      hint="When the case goes from one phase to another by itself. Each is tried while the case is in the phase it starts from. With none, here or from the library, the instructor moves the case."
    >
      {!readable && (
        <p className="text-sm text-warn" role="status" data-moves-unreadable>
          This case’s moves are written in the case file in a way this form does not read. They are left exactly as they are; change
          them under “Advanced: the case file”.
        </p>
      )}
      {(brought?.phases.length ?? 0) > 0 && (
        <ul className="space-y-2" data-testid="moves-brought">
          {brought!.phases.map((move, at) => (
            <li key={at} className="rounded-ctl bg-panel-2 p-3 text-sm text-ink-2" data-move-brought>
              From <span className="font-semibold text-ink">{phase(move.from)}</span> to <span className="font-semibold text-ink">{phase(move.to)}</span>
              {file && <> when {describe(move.when, file, scenario)}</>}
              <span className="block text-xs text-muted">From the library</span>
            </li>
          ))}
        </ul>
      )}
      {readable && entries.length === 0 ? (
        <p className="text-sm text-ink-2" data-testid="no-moves">
          This case writes no moves of its own.
        </p>
      ) : (
        <ul className="space-y-2" data-testid="moves">
          {entries.map((move, at) => {
            const name = `move ${at + 1}`;
            return (
              <li key={named.keys[at]} className="space-y-2 rounded-ctl bg-panel-2 p-3" data-move={at}>
                {move === null ? (
                  <div className="flex flex-wrap items-start gap-2">
                    <p className="min-w-0 flex-1 text-sm text-ink-2" data-move-written>
                      {UNREAD}
                    </p>
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      aria-label={`Remove ${name}`}
                      onClick={() => {
                        setRefused(null);
                        write(withoutMove(draft, at), without(at));
                      }}
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
                      From
                      {phaseSelect(move.from, `Where ${name} is from`, (id) => changeMove(at, move, { from: id }, 'same'), 'from', false)}
                      to
                      {phaseSelect(move.to, `Where ${name} goes`, (id) => changeMove(at, move, { to: id }, 'same'), 'to', false)}
                      <span className="flex-1" />
                      <button
                        type="button"
                        className="btn-ghost btn-sm"
                        aria-label={`Remove ${name}: from ${phase(move.from)} to ${phase(move.to)}`}
                        onClick={() => {
                          setRefused(null);
                          write(withoutMove(draft, at), without(at));
                        }}
                      >
                        Remove
                      </button>
                    </div>
                    {file ? (
                      <CriterionRows
                        part="when"
                        name="When"
                        label={name}
                        criterion={move.when}
                        file={file}
                        scenario={scenario}
                        offered={offered}
                        timed
                        refused={
                          !refusedHere(refused, at, move) || refused?.why === 'same'
                            ? undefined
                            : refused?.why === 'empty'
                              ? 'A move has to say when. Remove the move instead; nothing was changed.'
                              : 'That could not be written here. Nothing was changed.'
                        }
                        onWrite={(criterion) => {
                          if (criterion === undefined) return setRefused({ at, over: JSON.stringify(move), why: 'empty' });
                          if (criterion === null) return setRefused({ at, over: JSON.stringify(move), why: 'refused' });
                          changeMove(at, move, { when: criterion }, 'refused');
                        }}
                      />
                    ) : (
                      <p className="text-xs text-ink-2" data-when-waits>
                        {NO_WHEN}
                      </p>
                    )}
                    {refusedHere(refused, at, move) && refused?.why === 'same' && (
                      <p className="text-xs text-warn" role="status" data-move-same>
                        A move goes to another phase. Nothing was changed.
                      </p>
                    )}
                    {move.note !== undefined && (
                      <p className="text-xs text-ink-2" data-move-note>
                        <span className="font-semibold text-ink">Note written with it</span> · {move.note}{' '}
                        <span className="text-muted">(Kept as written. Change or remove it in the case file.)</span>
                      </p>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {scenario.phases.length < 2 ? (
        <p className="text-xs text-muted" data-moves-one-phase>
          A case moves between the scenario’s phases, and this scenario has fewer than two.
        </p>
      ) : (
        readable && (
          <div className="flex flex-wrap items-end gap-2" data-testid="add-move">
            <label className="flex flex-col gap-0.5 text-xs text-ink-2">
              From
              {phaseSelect(from, 'The phase a new move is from', setFrom, 'from', true)}
            </label>
            <label className="flex flex-col gap-0.5 text-xs text-ink-2">
              To
              {phaseSelect(to, 'The phase a new move goes to', setTo, 'to', true)}
            </label>
            <WhenPick label="When a new move happens" offered={offered} value={when} onPick={setWhen} />
            <button
              type="button"
              className="btn-secondary btn-sm"
              disabled={!can}
              onClick={() => {
                if (!can || picked === undefined) return;
                write(withMove(draft, { from, to, when: picked.criterion }), withOneMore);
                setFrom('');
                setTo('');
                setWhen(null);
                setRefused(null);
              }}
            >
              Add the move
            </button>
            {from !== '' && from === to && (
              <p className="w-full text-xs text-warn" role="status" data-new-move-same>
                A move goes to another phase.
              </p>
            )}
            {full && (
              <p className="w-full text-xs text-muted" data-moves-full>
                A case holds {MOST_MOVES} moves. Remove one to add another.
              </p>
            )}
          </div>
        )
      )}
    </SectionCard>
  );
}

export function EndsCard({ scenario, draft, brought, file, offered, onChange }: CardProps) {
  const { readable, entries } = endings(draft);
  const named = useEntryKeys(signature(draft.ends), entries.length);
  const write = (next: Draft, how?: Parameters<typeof named.wrote>[1]) => {
    named.wrote(next.ends, how);
    onChange(next);
  };
  const [outcome, setOutcome] = useState('');
  const [when, setWhen] = useState<Criterion | null>(null);
  const [refused, setRefused] = useState<Refusal | null>(null);
  const picked = when === null ? undefined : offered.find((choice) => JSON.stringify(choice.criterion) === JSON.stringify(when));
  const full = entries.length >= MOST_ENDS;
  const changeEnd = (at: number, end: End, change: Partial<End>) => {
    const next = withEndChanged(draft, at, change);
    setRefused(next === draft ? { at, over: JSON.stringify(end), why: 'refused' } : null);
    if (next !== draft) write(next);
  };
  const can = readable && !full && outcomeMissing(outcome) === undefined && picked !== undefined;
  const reads = (word: string) => (word === TIME_OUTCOME ? 'its time has run' : word);

  return (
    <SectionCard
      title="When the case ends"
      hint="When the case ends by itself, and a short word for each ending, which an instructor is shown when the ending is offered. The first that holds ends it. With none, here or from the library, the instructor ends the case."
    >
      {!readable && (
        <p className="text-sm text-warn" role="status" data-ends-unreadable>
          This case’s endings are written in the case file in a way this form does not read. They are left exactly as they are;
          change them under “Advanced: the case file”.
        </p>
      )}
      {(brought?.ends.length ?? 0) > 0 && (
        <ul className="space-y-2" data-testid="ends-brought">
          {brought!.ends.map((end, at) => (
            <li key={at} className="rounded-ctl bg-panel-2 p-3 text-sm text-ink-2" data-end-brought>
              Ends (<span className="font-semibold text-ink">{reads(end.outcome)}</span>){file && <> when {describe(end.when, file, scenario)}</>}
              <span className="block text-xs text-muted">From the library</span>
            </li>
          ))}
        </ul>
      )}
      {readable && entries.length === 0 ? (
        <p className="text-sm text-ink-2" data-testid="no-ends">
          This case writes no endings of its own.
        </p>
      ) : (
        <ul className="space-y-2" data-testid="ends">
          {entries.map((end, at) => {
            const name = `ending ${at + 1}`;
            return (
              <li key={named.keys[at]} className="space-y-2 rounded-ctl bg-panel-2 p-3" data-end={at}>
                {end === null ? (
                  <div className="flex flex-wrap items-start gap-2">
                    <p className="min-w-0 flex-1 text-sm text-ink-2" data-end-written>
                      {UNREAD}
                    </p>
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      aria-label={`Remove ${name}`}
                      onClick={() => {
                        setRefused(null);
                        write(withoutEnd(draft, at), without(at));
                      }}
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-end gap-2">
                      <label className="block min-w-0 flex-1 text-xs text-ink-2">
                        The word for this ending
                        <input
                          className="input mt-1"
                          data-field="outcome"
                          value={end.outcome}
                          maxLength={MOST_OUTCOME}
                          aria-invalid={end.outcome.trim() === ''}
                          aria-label={`The word for ${name}`}
                          onChange={(e) => changeEnd(at, end, { outcome: e.target.value })}
                          onBlur={(e) => {
                            // Spaces after the word are let stand while it is typed, and go when the field is left.
                            if (e.target.value !== e.target.value.trim()) changeEnd(at, end, { outcome: e.target.value.trim() });
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        className="btn-ghost btn-sm"
                        aria-label={`Remove ${name}: ${reads(end.outcome)}`}
                        onClick={() => {
                          setRefused(null);
                          write(withoutEnd(draft, at), without(at));
                        }}
                      >
                        Remove
                      </button>
                    </div>
                    {end.outcome.trim() === '' && (
                      <span className="block text-xs text-warn" data-needs-words>
                        The ending needs its word before the rules can run.
                      </span>
                    )}
                    {file ? (
                      <CriterionRows
                        part="when"
                        name="When"
                        label={name}
                        criterion={end.when}
                        file={file}
                        scenario={scenario}
                        offered={offered}
                        timed
                        refused={
                          !refusedHere(refused, at, end)
                            ? undefined
                            : refused?.why === 'empty'
                              ? 'An ending has to say when. Remove the ending instead; nothing was changed.'
                              : 'That could not be written here. Nothing was changed.'
                        }
                        onWrite={(criterion: Criterion | undefined | null) => {
                          if (criterion === undefined) return setRefused({ at, over: JSON.stringify(end), why: 'empty' });
                          if (criterion === null) return setRefused({ at, over: JSON.stringify(end), why: 'refused' });
                          changeEnd(at, end, { when: criterion });
                        }}
                      />
                    ) : (
                      <p className="text-xs text-ink-2" data-when-waits>
                        {NO_WHEN}
                      </p>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {readable && (
        <div className="flex flex-wrap items-end gap-2" data-testid="add-end">
          <label className="flex min-w-[12rem] flex-1 flex-col gap-0.5 text-xs text-ink-2">
            The word for it
            <input
              className="input py-1 text-xs"
              data-field="outcome"
              value={outcome}
              maxLength={MOST_OUTCOME}
              aria-label="The word for a new ending"
              onChange={(e) => setOutcome(e.target.value)}
            />
          </label>
          <WhenPick label="When a new ending happens" offered={offered} value={when} onPick={setWhen} />
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={!can}
            onClick={() => {
              if (!can || picked === undefined) return;
              write(withEnd(draft, { outcome, when: picked.criterion }), withOneMore);
              setOutcome('');
              setWhen(null);
              setRefused(null);
            }}
          >
            Add the ending
          </button>
          {full && (
            <p className="w-full text-xs text-muted" data-ends-full>
              A case holds {MOST_ENDS} endings. Remove one to add another.
            </p>
          )}
        </div>
      )}
    </SectionCard>
  );
}
