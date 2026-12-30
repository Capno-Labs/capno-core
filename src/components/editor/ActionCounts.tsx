'use client';

import { useState } from 'react';
import type { Scenario } from '@/lib/engine/types';
import {
  ACTION_PARTS,
  actionRule,
  BLANK_HINT,
  criterionFrom,
  describe,
  hintFields,
  hintFrom,
  hintMissing,
  hintPlace,
  hintPlaceAfterRemoval,
  MOST_HINTS,
  MOST_ROWS,
  MOST_SAY,
  PART_LABELS,
  rowLabel,
  rowsOf,
  rowsWith,
  sinceStart,
  withActionRule,
  withHint,
  withoutHint,
  type ActionPart,
  type CaseFile,
  type Choice,
  type Criterion,
  type Draft,
  type Hint,
  type HintFields,
  type Join,
} from '@/lib/rules/case';

/**
 * Everything a case says of one expected action beyond the one thing that
 * counts as done: more than one thing ("and", "or"), from when it is
 * looked for, when it is no longer possible, what makes it wrong, and the
 * prompts the case gives while it waits.
 *
 * It keeps nothing of the case: every edit is one of the case's own
 * (`counts.ts`) and goes up through `onChange`. It writes no criterion,
 * time or line of its own: each row is picked from what the case has or
 * typed by the author, and a new prompt starts with nothing picked. What
 * rows cannot show is said to be written in the case file and is left
 * exactly as it is.
 */

/** What each part asks, under its name. */
const PART_HINTS: Record<ActionPart, string> = {
  done: 'What a learner does that counts as this action.',
  opens: 'Before this, nothing counts for or against the action.',
  deadline: 'From then on the action can no longer be done. With a time, what is done before that second counts, and at it or after does not.',
  incorrect: 'What marks the action as done wrongly.',
};

/** The parts that can take a time counted from the start of the case. */
const TIMED: readonly ActionPart[] = ['opens', 'deadline'];

/** How strong each prompt is, and on which runs it is given. */
const TIERS: Record<Exclude<HintFields['tier'], ''>, string> = {
  '1': '1: a nudge (guided runs)',
  '2': '2: more direct (guided runs)',
  '3': '3: a rescue (guided and practice runs)',
};

export function ActionCounts({
  scenario,
  draft,
  file,
  actionId,
  label,
  offered,
  onChange,
}: {
  scenario: Scenario;
  draft: Draft;
  /** The case whole. Rows are named against it. */
  file: CaseFile | undefined;
  actionId: string;
  /** The action's name, for the names of the controls. */
  label: string;
  /** What a row can be picked from: what a learner does, and the moments the case has a name for. */
  offered: Choice[];
  onChange: (draft: Draft) => void;
}) {
  const rule = actionRule(draft, file, actionId);
  /** The one edit that was refused, said under the part it was made to. */
  const [refused, setRefused] = useState<ActionPart | null>(null);
  if (!file) {
    return (
      <p className="text-xs text-ink-2" data-counts-none>
        The case’s rules do not check out as they stand, so this cannot be shown. “Do they run” says what stops them.
      </p>
    );
  }
  if (rule.parts.done === undefined) {
    return (
      <p className="text-xs text-ink-2" data-counts-none>
        {rule.from === 'case' && !rule.readable
          ? 'What this case writes for the action is written in the case file in a way this form cannot show. Change it there.'
          : 'Pick what counts as the action first. More can then be said of it here.'}
      </p>
    );
  }

  const write = (part: ActionPart, criterion: Criterion | undefined | null) => {
    if (criterion === null) return setRefused(part);
    const next = withActionRule(draft, file, actionId, part, criterion);
    setRefused(next === draft ? part : null);
    if (next !== draft) onChange(next);
  };

  return (
    <div className="space-y-3" data-counts-more>
      {rule.from === 'library' && (
        <p className="text-xs text-ink-2" data-counts-library>
          This comes from the library. A change here makes it this case’s own; “Take back” returns the library’s.
        </p>
      )}
      {!rule.readable && (
        <p className="text-xs text-warn" data-counts-unreadable>
          Part of what this case writes for the action cannot be shown here. It is left as written; change it in the case file.
        </p>
      )}
      {ACTION_PARTS.map((part) => (
        <CriterionRows
          key={part}
          part={part}
          name={PART_LABELS[part]}
          hint={PART_HINTS[part]}
          label={label}
          criterion={rule.parts[part]}
          file={file}
          scenario={scenario}
          offered={offered}
          timed={TIMED.includes(part)}
          refused={
            refused !== part
              ? undefined
              : part !== 'done'
                ? 'That could not be written here. Nothing was changed.'
                : rule.from === 'library'
                  ? 'This is the library’s word for the action, and an action has to say when it is done. Add or pick what counts instead; nothing was changed.'
                  : 'An action has to say when it is done while anything else is written for it. Remove the rest first (a note is removed in the case file), or use “Take back”. Nothing was changed.'
          }
          onWrite={(criterion) => write(part, criterion)}
        />
      ))}
      {rule.note !== undefined && (
        <p className="text-xs text-ink-2" data-counts-note>
          <span className="font-semibold text-ink">Note written with it</span> · {rule.note}{' '}
          <span className="text-muted">
            {rule.from === 'library'
              ? '(The library’s note. A change here brings it into this case, where it can then be changed or removed in the case file.)'
              : '(Kept as written, and may describe what stood here before a change. Change or remove it in the case file.)'}
          </span>
        </p>
      )}
      <Prompts
        label={label}
        hints={rule.hints}
        file={file}
        scenario={scenario}
        onAdd={(hint, index, was) => {
          setRefused(null);
          onChange(withHint(draft, file, actionId, hint, index, was));
        }}
        onRemove={(index) => {
          setRefused(null);
          onChange(withoutHint(draft, file, actionId, index));
        }}
      />
    </div>
  );
}

/**
 * One criterion as rows joined by "and" or "or": each row picked from what
 * the case has, or a time typed by the author where `timed`. It is what
 * every part of an action is written with, and what a form elsewhere uses
 * for a "when" of its own (a move to another phase, an ending). A
 * criterion rows cannot show is said to be written in the case file and
 * left as it is.
 */
export function CriterionRows({
  part,
  name,
  hint,
  label,
  criterion,
  file,
  scenario,
  offered,
  timed,
  refused,
  onWrite,
}: {
  /** What the rows are of, for a test or a "Show me" to find them by. */
  part: string;
  /** How the form names them ("Done when"). */
  name: string;
  /** What they ask, said beside the name. */
  hint?: string;
  /** What they belong to (an action, a move), for the names of the controls. */
  label: string;
  criterion: Criterion | undefined;
  file: CaseFile;
  scenario: Scenario;
  offered: Choice[];
  /** Whether a time counted from the start of the case can be a row. */
  timed: boolean;
  /** Why the last edit was refused, said under the rows. */
  refused?: string;
  /** Null is what cannot be written (more rows than a part holds); undefined is no rows left. */
  onWrite: (criterion: Criterion | undefined | null) => void;
}) {
  const [typed, setTyped] = useState('');
  /** How a second row is to be joined to the first: picked by the author before it is added, never assumed. */
  const [picked, setPicked] = useState<{ join: Join; over: string } | null>(null);
  // The pick is for the one row it was made over, and for one use. It is forgotten as soon as
  // that row changes or goes (taken back, picked again above, rewritten in the case file) and
  // once a row has been added with it, so that it can never come back for a later row.
  const over = JSON.stringify(criterion ?? null);
  if (picked !== null && picked.over !== over) setPicked(null);
  const joinPick: '' | Join = picked !== null && picked.over === over ? picked.join : '';
  const shown = criterion === undefined ? { join: 'all' as Join, rows: [] } : rowsOf(criterion);
  const groups = [...new Set(offered.map((choice) => choice.group))];
  const time = sinceStart(typed);
  const second = shown !== null && shown.rows.length === 1;
  const waits = second && joinPick === '';
  const add = (row: Criterion) => {
    if (shown === null) return;
    const next = rowsWith(shown, row, joinPick === '' ? undefined : joinPick);
    if (next === null) return;
    onWrite(criterionFrom(next));
    setPicked(null);
  };

  return (
    <div className="space-y-1.5" data-part={part}>
      <p className="text-xs font-semibold text-ink">
        {name}
        {hint !== undefined && <span className="ml-2 font-normal text-muted">{hint}</span>}
      </p>
      {shown === null ? (
        <p className="text-xs text-ink-2" data-part-written>
          Written in the case file: {describe(criterion!, file, scenario)}. It is left as written; change it there.
        </p>
      ) : (
        <>
          {shown.rows.length === 0 ? (
            <p className="text-xs text-muted" data-part-empty>
              Nothing written.
            </p>
          ) : (
            <ul className="space-y-1">
              {shown.rows.map((row, at) => {
                const words = rowLabel(row, file, scenario);
                return (
                  <li key={at} className="flex flex-wrap items-center gap-2 text-xs text-ink-2" data-row>
                    <span className="min-w-0 flex-1">{words}</span>
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      aria-label={`Remove from “${name}” of ${label}: ${words}`}
                      onClick={() => onWrite(criterionFrom({ join: shown.join, rows: shown.rows.filter((_, i) => i !== at) }))}
                    >
                      Remove
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {shown.rows.length > 1 && (
            <label className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
              These count when
              <select
                className="input w-auto py-1 text-xs"
                aria-label={`How the rows of “${name}” of ${label} are joined`}
                value={shown.join}
                onChange={(e) => onWrite(criterionFrom({ join: e.target.value as Join, rows: shown.rows }))}
              >
                <option value="all">all of them hold (and)</option>
                <option value="any">any one of them holds (or)</option>
              </select>
            </label>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {second && (
              <label className="flex items-center gap-1 text-xs text-ink-2">
                A second row is joined by
                <select
                  className="input w-auto py-1 text-xs"
                  aria-label={`How a second row of “${name}” of ${label} is joined to the first`}
                  value={joinPick}
                  onChange={(e) => setPicked(e.target.value === '' ? null : { join: e.target.value as Join, over })}
                  data-field="join"
                >
                  <option value="">Pick: and, or…</option>
                  <option value="all">and: both must hold</option>
                  <option value="any">or: either is enough</option>
                </select>
              </label>
            )}
            <select
              className="input w-auto max-w-[16rem] py-1 text-xs"
              aria-label={`Add to “${name}” of ${label}`}
              value=""
              disabled={offered.length === 0 || shown.rows.length >= MOST_ROWS || waits}
              onChange={(e) => {
                const picked = offered[Number(e.target.value)];
                if (e.target.value !== '' && picked) add(picked.criterion);
              }}
            >
              <option value="">{offered.length === 0 ? 'Nothing to pick yet' : 'Add a row…'}</option>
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
            {timed && (
              <>
                <label className="flex items-center gap-1 text-xs text-ink-2">
                  Seconds since the start
                  <input
                    className="input w-20 py-1 text-xs"
                    inputMode="decimal"
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    aria-label={`Seconds since the start, for “${name}” of ${label}`}
                    data-field="seconds"
                  />
                </label>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  disabled={time === null || shown.rows.length >= MOST_ROWS || waits}
                  aria-label={`Add this time to “${name}” of ${label}`}
                  onClick={() => {
                    if (time === null || waits) return;
                    add(time);
                    setTyped('');
                  }}
                >
                  Add this time
                </button>
              </>
            )}
          </div>
        </>
      )}
      {refused !== undefined && (
        <p className="text-xs text-warn" role="status" data-part-refused>
          {refused}
        </p>
      )}
    </div>
  );
}

function Prompts({
  label,
  hints,
  file,
  scenario,
  onAdd,
  onRemove,
}: {
  label: string;
  hints: (Hint | null)[];
  file: CaseFile;
  scenario: Scenario;
  /** With an index, in place of the prompt there, which was `was` when it was taken up. */
  onAdd: (hint: Hint, index?: number, was?: Hint) => void;
  onRemove: (index: number) => void;
}) {
  const [fields, setFields] = useState<HintFields>(BLANK_HINT);
  /** The prompt being changed: its place, and the prompt as it was when taken up. Its situation is kept. */
  const [editing, setEditing] = useState<{ at: number; was: Hint } | null>(null);
  const [asked, setAsked] = useState(false);
  const missing = hintMissing(fields);
  const set = (change: Partial<HintFields>) => setFields((now) => ({ ...now, ...change }));
  const clear = () => {
    setFields(BLANK_HINT);
    setEditing(null);
    setAsked(false);
  };
  // The list can change under an open edit. When this form removes another prompt it knows
  // which row went, and moves the edit with its prompt (see Remove). Any other change (the list
  // rewritten in the case file, the case's word taken back) is not followed: unless the place
  // still holds the prompt taken up, the edit is stale. It saves nothing, keeps what was typed,
  // and is not turned into a new prompt either.
  const target = editing === null ? null : hintPlace(hints, editing.at, editing.was) ?? null;
  const stale = editing !== null && target === null;
  const full = hints.length >= MOST_HINTS && target === null;

  return (
    <div className="space-y-1.5" data-prompts>
      <p className="text-xs font-semibold text-ink">
        Prompts
        <span className="ml-2 font-normal text-muted">What the case says to learners while it waits for the action.</span>
      </p>
      {hints.length === 0 ? (
        <p className="text-xs text-muted" data-prompts-empty>
          None written.
        </p>
      ) : (
        <ul className="space-y-1">
          {hints.map((hint, at) => (
            <li key={at} className="flex flex-wrap items-start gap-2 text-xs text-ink-2" data-prompt={at}>
              <span className="min-w-0 flex-1">
                {hint === null ? (
                  'Written in the case file in a way this form cannot show. It is left as written.'
                ) : (
                  <>
                    After {hint.afterSec} s, level {hint.tier}: “{hint.say}”
                    {hint.when !== undefined && <span className="text-muted"> · only while {describe(hint.when, file, scenario)} (written in the case file)</span>}
                  </>
                )}
              </span>
              {hint !== null && (
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  aria-label={`Change prompt ${at + 1} of ${label}`}
                  onClick={() => {
                    setFields(hintFields(hint));
                    setEditing({ at, was: hint });
                    setAsked(false);
                  }}
                >
                  Change
                </button>
              )}
              <button
                type="button"
                className="btn-ghost btn-sm"
                aria-label={`Remove prompt ${at + 1} of ${label}`}
                onClick={() => {
                  // What is being typed is kept, unless it was a change to this very prompt; an
                  // edit to a later prompt moves up with it, by the row removed and not by its words.
                  if (editing !== null && hints[at] !== undefined) {
                    const next = hintPlaceAfterRemoval(editing.at, at);
                    if (next === undefined) clear();
                    else if (next !== editing.at) setEditing({ at: next, was: editing.was });
                  }
                  onRemove(at);
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-end gap-2" data-prompt-form>
        <label className="flex flex-col gap-0.5 text-xs text-ink-2">
          Level
          <select className="input w-auto py-1 text-xs" value={fields.tier} onChange={(e) => set({ tier: e.target.value as HintFields['tier'] })} data-field="tier" aria-label={`Level of a prompt for ${label}`}>
            <option value="">Pick one…</option>
            {(Object.keys(TIERS) as (keyof typeof TIERS)[]).map((tier) => (
              <option key={tier} value={tier}>
                {TIERS[tier]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-0.5 text-xs text-ink-2">
          Seconds waited first
          <input
            className="input w-20 py-1 text-xs"
            inputMode="decimal"
            value={fields.afterSec}
            onChange={(e) => set({ afterSec: e.target.value })}
            data-field="afterSec"
            aria-label={`Seconds waited before a prompt for ${label}`}
          />
        </label>
        <label className="flex min-w-[12rem] flex-1 flex-col gap-0.5 text-xs text-ink-2">
          What it says
          <input
            className="input py-1 text-xs"
            value={fields.say}
            maxLength={MOST_SAY}
            onChange={(e) => set({ say: e.target.value })}
            data-field="say"
            aria-label={`What a prompt for ${label} says`}
          />
        </label>
        <button
          type="button"
          className="btn-ghost btn-sm"
          disabled={full || stale}
          aria-label={editing === null ? `Add prompt for ${label}` : `Save prompt ${(target ?? editing.at) + 1} of ${label}`}
          onClick={() => {
            if (stale) return;
            const hint = hintFrom(fields, editing?.was.when);
            if (hint === null) return setAsked(true);
            if (editing === null) onAdd(hint);
            else if (target !== null) onAdd(hint, target, editing.was);
            clear();
          }}
        >
          {editing === null ? 'Add prompt' : `Save prompt ${(target ?? editing.at) + 1}`}
        </button>
        {editing !== null && (
          <button type="button" className="btn-ghost btn-sm" onClick={clear} aria-label={`Cancel the change to a prompt of ${label}`}>
            Cancel
          </button>
        )}
      </div>
      {stale && (
        <p className="text-xs text-warn" role="status" data-prompt-stale>
          The prompt you were changing is no longer the one in that place. Nothing was saved. Cancel, then pick the prompt again.
        </p>
      )}
      {asked && missing.length > 0 && (
        <p className="text-xs text-warn" role="status" data-prompt-missing>
          Still needed: {missing.join('; ')}.
        </p>
      )}
      {full && (
        <p className="text-xs text-muted" data-prompts-full>
          An action holds {MOST_HINTS} prompts. Remove one to add another.
        </p>
      )}
    </div>
  );
}
