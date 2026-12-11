'use client';

import { useEffect, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { ReorderButtons } from '@/components/ui/ReorderButtons';
import {
  addLevel,
  addRow,
  groupsOf,
  moveLevel,
  moveRow,
  removeLevel,
  removeRow,
  setDescriptor,
  setLevel,
  setRow,
  setScale,
  setTimingEvent,
  setWithin,
} from '@/lib/assessment/edit';
import {
  listInstruments,
  removeInstrument,
  saveInstrument,
  type SavedInstrument,
} from '@/lib/assessment/instrumentStore';
import { BLANK_SCALES } from '@/lib/assessment/shapes';
import type { Assessment, AssessmentRow, Scenario } from '@/lib/engine/types';
import { toast } from '@/lib/store/toastStore';
import { GrowingText } from '../ListEditor';
import { SectionCard, SectionHead } from './SectionHead';

/** One row of the scale: its wording, and behind "Details" its heading, what
 *  each level looks like, its evidence and its timing. */
function RowEditor({
  row,
  index,
  assessment,
  scenario,
  onChange,
}: {
  row: AssessmentRow;
  index: number;
  assessment: Assessment;
  scenario: Scenario;
  onChange: (next: Assessment) => void;
}) {
  const [open, setOpen] = useState(false);
  const name = row.label || `row ${index + 1}`;
  const described = Object.keys(row.descriptors ?? {}).length;
  const groups = groupsOf(assessment);
  const listId = `assessment-groups-${index}`;
  const linked = new Set(row.actionIds ?? []);

  return (
    <li id={`assessment-row-${row.id}`} className="scroll-mt-40 space-y-1.5 rounded-ctl bg-panel-2/60 p-2 ring-1 ring-line">
      <div className="flex items-start gap-1">
        <GrowingText
          value={row.label}
          ariaLabel={`Row ${index + 1}`}
          placeholder="What is rated, for example: Recognizes the change"
          onChange={(label) => onChange(setRow(assessment, index, { label }))}
        />
        <ReorderButtons
          name={name}
          index={index}
          count={assessment.rows.length}
          onMove={(to) => onChange(moveRow(assessment, index, to))}
          onRemove={() => onChange(removeRow(assessment, index))}
        />
      </div>
      <div className="flex flex-wrap items-center gap-1.5 pl-0.5">
        <button type="button" className="chip" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? 'Hide details' : 'Details'}
        </button>
        <span className="text-[11px] text-faint">
          {[
            row.group,
            described > 0 ? `${described} of ${assessment.levels.length} levels described` : null,
            linked.size > 0 ? `${linked.size} action${linked.size === 1 ? '' : 's'} as evidence` : null,
            row.timing ? 'timed' : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </div>

      {open && (
        <div className="space-y-3 rounded-ctl bg-panel/60 p-3 ring-1 ring-line">
          <div>
            <label className="label" htmlFor={`${listId}-input`}>
              Heading
            </label>
            <input
              id={`${listId}-input`}
              className="input"
              list={listId}
              value={row.group ?? ''}
              placeholder="Optional. Rows with the same heading are shown together."
              onChange={(e) => onChange(setRow(assessment, index, { group: e.target.value }))}
            />
            <datalist id={listId}>
              {groups.map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
          </div>

          <div className="space-y-1.5">
            <p className="label !mb-0">What each level looks like</p>
            <p className="text-xs text-faint">Optional. Shown under the level when the row is rated, and on the printed tool.</p>
            {assessment.levels.map((level) => (
              <div key={level.id} className="grid gap-1.5 sm:grid-cols-[9rem_1fr]">
                <span className="pt-1.5 text-xs font-semibold text-ink-2">{level.label || 'Unnamed level'}</span>
                <GrowingText
                  value={row.descriptors?.[level.id] ?? ''}
                  ariaLabel={`${name}: ${level.label || 'level'}`}
                  placeholder="No description"
                  onChange={(text) => onChange(setDescriptor(assessment, index, level.id, text))}
                />
              </div>
            ))}
          </div>

          {scenario.expectedActions.length > 0 && (
            <div className="space-y-1.5">
              <p className="label !mb-0">Evidence</p>
              <p className="text-xs text-faint">
                Optional. Expected actions whose marks are shown beside this row while you rate it.
              </p>
              <div className="flex flex-wrap gap-1.5">
                {scenario.expectedActions.map((action) => {
                  const on = linked.has(action.id);
                  return (
                    <button
                      key={action.id}
                      type="button"
                      className="chip aria-pressed:!bg-brand-soft aria-pressed:!text-brand-strong aria-pressed:ring-1 aria-pressed:ring-brand/40"
                      aria-pressed={on}
                      onClick={() =>
                        onChange(
                          setRow(assessment, index, {
                            actionIds: on
                              ? (row.actionIds ?? []).filter((id) => id !== action.id)
                              : [...(row.actionIds ?? []), action.id],
                          }),
                        )
                      }
                    >
                      {action.label || 'Untitled action'}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {scenario.events.length > 0 && (
            <div className="space-y-1.5">
              <label className="label !mb-0" htmlFor={`${listId}-timing`}>
                Timed from
              </label>
              <p className="text-xs text-faint">
                Optional. The run screen runs a clock from this change, and one tap stamps the time on the row.
              </p>
              <select
                id={`${listId}-timing`}
                className="input"
                value={row.timing?.fromEventId ?? ''}
                onChange={(e) => onChange(setTimingEvent(assessment, index, e.target.value === '' ? undefined : e.target.value))}
              >
                <option value="">Not timed</option>
                {scenario.events.map((event) => (
                  <option key={event.id} value={event.id}>
                    {event.label || 'Untitled change'}
                  </option>
                ))}
              </select>
              {row.timing && (
                <div className="space-y-1">
                  <p className="text-xs text-faint">
                    Optional. A level with a limit is proposed when the stamp comes within it; you still choose.
                  </p>
                  {assessment.levels.map((level) => (
                    <label key={level.id} className="flex items-center gap-2 text-xs text-ink-2">
                      <span className="w-36 shrink-0 font-semibold">{level.label || 'Unnamed level'}</span>
                      within
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        step={1}
                        className="input w-24"
                        aria-label={`${name}: ${level.label || 'level'} within seconds`}
                        value={row.timing?.within?.[level.id] ?? ''}
                        placeholder="no limit"
                        onChange={(e) => {
                          const sec = e.target.value === '' ? undefined : Math.max(0, Math.round(Number(e.target.value)));
                          onChange(setWithin(assessment, index, level.id, sec !== undefined && Number.isFinite(sec) ? sec : undefined));
                        }}
                      />
                      seconds
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * The rating scale the case is assessed on: a program's own tool, typed in
 * here. Start from a blank shape or a scale saved earlier; the scale is
 * copied into the case, so the case stays whole by itself.
 */
export function AssessmentSection({
  scenario,
  update,
  savedId,
}: {
  scenario: Scenario;
  update: (patch: Partial<Scenario>) => void;
  /** The id the case is saved under, for the printable tool; null until saved. */
  savedId: string | null;
}) {
  const assessment = scenario.assessment;
  const [saved, setSaved] = useState<SavedInstrument[]>([]);
  const [draft, setDraft] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  useEffect(() => setSaved(listInstruments()), []);

  const set = (next: Assessment) => update({ assessment: next });

  if (!assessment) {
    return (
      <div className="space-y-4">
        <SectionHead title="Assessment">
          Optional. The scale you rate learners on in this case: a checklist, a rubric with levels, or your
          program&apos;s own tool. You fill it in during the run or at the debrief, and it prints.
        </SectionHead>
        <SectionCard title="Start from a blank scale" hint="A shape to type your own tool into. You can change the levels afterwards.">
          <div className="grid gap-2 sm:grid-cols-3">
            {BLANK_SCALES.map((shape) => (
              <button
                key={shape.id}
                type="button"
                data-blank-scale={shape.id}
                className="rounded-ctl bg-panel-2 p-3 text-left ring-1 ring-line hover:bg-panel-3"
                onClick={() => set(shape.make())}
              >
                <span className="block text-sm font-bold text-ink">{shape.name}</span>
                <span className="mt-0.5 block text-xs text-muted">{shape.about}</span>
              </button>
            ))}
          </div>
        </SectionCard>
        {saved.length > 0 && (
          <SectionCard title="My scales" hint="Scales you saved from other cases, on this device. One is copied in; changing it here changes no other case.">
            <ul className="space-y-1.5">
              {saved.map((entry) => (
                <li key={entry.id} className="flex items-center gap-2 rounded-ctl bg-panel-2 px-3 py-2 ring-1 ring-line">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-ink">{entry.name}</span>
                    <span className="block text-xs text-muted">
                      {entry.assessment.levels.map((l) => l.label).join(' / ')} · {entry.assessment.rows.length} row
                      {entry.assessment.rows.length === 1 ? '' : 's'}
                    </span>
                  </span>
                  <button type="button" className="btn-secondary btn-sm" onClick={() => set(entry.assessment)}>
                    Use
                  </button>
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    aria-label={`Remove ${entry.name} from My scales`}
                    onClick={() => {
                      removeInstrument(entry.id);
                      setSaved(listInstruments());
                    }}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </li>
              ))}
            </ul>
          </SectionCard>
        )}
      </div>
    );
  }

  const addRowFromDraft = () => {
    const label = draft.trim();
    if (!label) return;
    // A new row joins the heading of the last one, so a group is typed once.
    set(addRow(assessment, label, assessment.rows.at(-1)?.group).assessment);
    setDraft('');
  };

  return (
    <div className="space-y-4">
      <SectionHead title="Assessment">
        The scale you rate learners on in this case. Faculty fill it in during the run or at the debrief;
        learners never see it on their screens.
      </SectionHead>

      <SectionCard title="The scale">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="assessment-title">
              Name
            </label>
            <input
              id="assessment-title"
              className="input"
              value={assessment.title ?? ''}
              placeholder="Optional, for example: Assessment tool"
              onChange={(e) => set(setScale(assessment, { title: e.target.value }))}
            />
          </div>
          <div>
            <label className="label" htmlFor="assessment-subject">
              Who is rated
            </label>
            <select
              id="assessment-subject"
              className="input"
              value={assessment.subject ?? 'team'}
              onChange={(e) => set(setScale(assessment, { subject: e.target.value as 'team' | 'learner' }))}
            >
              <option value="team">The team, as one</option>
              <option value="learner">Each learner, by name</option>
            </select>
          </div>
        </div>

        <div className="space-y-1.5">
          <p className="label !mb-0">Levels</p>
          <p className="text-xs text-faint">In the order they are shown. A number is optional, for programs that add ratings up.</p>
          <ul className="space-y-1.5">
            {assessment.levels.map((level, index) => (
              <li key={level.id} className="flex items-center gap-1.5">
                <input
                  className="input min-w-0 flex-1"
                  value={level.label}
                  aria-label={`Level ${index + 1} name`}
                  placeholder="Level name"
                  onChange={(e) => set(setLevel(assessment, index, { label: e.target.value }))}
                />
                <input
                  type="number"
                  className="input w-20"
                  value={level.value ?? ''}
                  aria-label={`Level ${index + 1} number`}
                  placeholder="no."
                  onChange={(e) =>
                    set(setLevel(assessment, index, { value: e.target.value === '' ? undefined : Number(e.target.value) }))
                  }
                />
                <ReorderButtons
                  name={level.label || `level ${index + 1}`}
                  index={index}
                  count={assessment.levels.length}
                  onMove={(to) => set(moveLevel(assessment, index, to))}
                  onRemove={assessment.levels.length > 2 ? () => set(removeLevel(assessment, index)) : undefined}
                />
              </li>
            ))}
          </ul>
          <button type="button" className="btn-secondary btn-sm" onClick={() => set(addLevel(assessment))}>
            <Icon name="plus" size={14} /> Add a level
          </button>
        </div>

        <div>
          <label className="label" htmlFor="assessment-na">
            Answer outside the scale
          </label>
          <input
            id="assessment-na"
            className="input"
            value={assessment.notApplicable ?? ''}
            placeholder="None. For example: Not applicable, or Not observed"
            onChange={(e) => set(setScale(assessment, { notApplicable: e.target.value }))}
          />
          <p className="mt-1 text-xs text-faint">Leave empty if every row must be rated on the scale.</p>
        </div>
      </SectionCard>

      <SectionCard
        title="Rows"
        hint="What is rated: a task, a behaviour, a checklist item. Open a row's details to describe each level, link evidence or time it."
      >
        {assessment.rows.length > 0 && (
          <ul className="space-y-2" data-assessment-rows>
            {assessment.rows.map((row, index) => (
              <RowEditor key={row.id} row={row} index={index} assessment={assessment} scenario={scenario} onChange={set} />
            ))}
          </ul>
        )}
        <div className="flex items-start gap-2">
          <GrowingText
            value={draft}
            ariaLabel="Add a row"
            placeholder="Add a row…"
            onChange={setDraft}
            onEnter={addRowFromDraft}
          />
          <button type="button" className="btn-secondary shrink-0" onClick={addRowFromDraft} disabled={!draft.trim()}>
            Add
          </button>
        </div>
      </SectionCard>

      <SectionCard title="Print, keep or remove">
        <div className="flex flex-wrap items-center gap-2">
          {savedId ? (
            <a className="btn-secondary btn-sm" href={`/assessment/print?id=${encodeURIComponent(savedId)}`} target="_blank" rel="noreferrer">
              <Icon name="print" size={14} /> Print a blank tool
            </a>
          ) : (
            <span className="text-xs text-faint">Save the case to print a blank tool.</span>
          )}
          <button
            type="button"
            className="btn-secondary btn-sm"
            title="Keep this scale on this device to start other cases from. Evidence and timing, which belong to this case, are left out."
            onClick={() => {
              const result = saveInstrument(assessment.title ?? scenario.title, assessment);
              if (result.ok) {
                setSaved(listInstruments());
                toast(result.replaced ? 'Replaced it in My scales' : 'Saved to My scales', 'success');
              } else toast(result.error, 'error');
            }}
          >
            Save to My scales
          </button>
          {confirmRemove ? (
            <>
              <span className="text-xs text-ink-2">Remove the scale and its rows from this case?</span>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => {
                  update({ assessment: undefined });
                  setConfirmRemove(false);
                }}
              >
                Remove
              </button>
              <button type="button" className="btn-ghost btn-sm" onClick={() => setConfirmRemove(false)}>
                Cancel
              </button>
            </>
          ) : (
            <button type="button" className="btn-ghost btn-sm" onClick={() => setConfirmRemove(true)}>
              Remove the scale
            </button>
          )}
        </div>
      </SectionCard>
    </div>
  );
}
