'use client';

import { useState } from 'react';
import { rowsByGroup } from '@/lib/assessment/edit';
import {
  clock,
  evidence,
  progress,
  proposeLevel,
  ratingFor,
  type RatingChange,
} from '@/lib/assessment/rating';
import type {
  ActionRecord,
  Assessment,
  AssessmentRecord,
  AssessmentRow,
  ScenarioEvent,
} from '@/lib/engine/types';

const LEVEL =
  'min-h-9 rounded-ctl px-2.5 py-1.5 text-left text-xs font-semibold ring-1 transition disabled:cursor-default';
const levelClass = (chosen: boolean, proposed: boolean) =>
  `${LEVEL} ${
    chosen
      ? 'bg-brand text-on-brand ring-brand'
      : proposed
        ? 'bg-brand-soft text-brand-strong ring-brand outline-dashed outline-2 outline-offset-1 outline-brand'
        : 'bg-panel-3 text-ink-2 ring-line enabled:hover:bg-line-2'
  }`;

/**
 * A case's rating scale, to fill in: on the run screen while the case runs
 * (`nowSec` given: timed rows run a clock and can be stamped) and on the
 * debrief afterwards (no `nowSec`: the same rows, the stamps as they were
 * made). It shows evidence and proposes a level for a timed row; the level
 * is always faculty's choice. Presentational: the record is the caller's.
 */
export function RatingPanel({
  assessment,
  record,
  events,
  firedAtSec,
  actions,
  nowSec,
  readOnly = false,
  onRate,
  onSubjects,
  onRatedBy,
}: {
  assessment: Assessment;
  record: AssessmentRecord;
  /** The session's events: a timed row names the one it counts from. */
  events: readonly ScenarioEvent[];
  /** When an event first fired, while the session is live: a timed row counts from it. */
  firedAtSec?: (eventId: string) => number | undefined;
  /** The session's marks on expected actions, for the rows' evidence. */
  actions: readonly ActionRecord[];
  /** Elapsed scenario seconds, while the session is live. */
  nowSec?: number;
  readOnly?: boolean;
  onRate: (rowId: string, subject: string | undefined, change: RatingChange) => void;
  /** `from`: what the box had as typing began. False: not taken, for it was
   *  changed elsewhere since. What was typed stays in the box. */
  onSubjects: (subjects: string[], from: string[]) => boolean | void;
  onRatedBy: (name: string, from: string) => boolean | void;
}) {
  const byLearner = assessment.subject === 'learner';
  const [picked, setPicked] = useState<string | null>(null);
  // Rated rows fold to one line; a row opened by hand stays open.
  const [opened, setOpened] = useState<Set<string>>(new Set());
  // What is typed and not yet taken, and what the record had as it began.
  // Null once it was refused: from then it goes over what the record has only
  // when Enter says so, or more is typed, not by leaving the box.
  const [names, setNames] = useState<{ text: string; from: string[] | null } | null>(null);
  const [rater, setRater] = useState<{ text: string; from: string | null } | null>(null);

  const subject = byLearner ? (picked && record.subjects.includes(picked) ? picked : record.subjects[0]) : undefined;
  const canRate = !readOnly && (!byLearner || subject !== undefined);
  const done = progress(assessment, record, subject);
  const live = nowSec !== undefined;

  const commitNames = (meant = false) => {
    if (names === null || (names.from === null && !meant)) return;
    const taken = onSubjects(byLearner ? names.text.split(',') : [names.text], names.from ?? record.subjects);
    setNames(taken === false ? { text: names.text, from: null } : null);
  };
  const commitRater = (meant = false) => {
    if (rater === null || (rater.from === null && !meant)) return;
    const taken = onRatedBy(rater.text, rater.from ?? record.ratedBy ?? '');
    setRater(taken === false ? { text: rater.text, from: null } : null);
  };

  const row = (r: AssessmentRow) => {
    const rating = ratingFor(record, r.id, subject);
    const seen = evidence(r, actions);
    const firedAt = r.timing ? firedAtSec?.(r.timing.fromEventId) : undefined;
    const timedFrom = r.timing ? events.find((e) => e.id === r.timing!.fromEventId) : undefined;
    const since = rating?.sinceEventSec ?? (live && firedAt !== undefined ? nowSec - firedAt : undefined);
    const proposed =
      rating?.levelId === undefined && !rating?.notApplicable && rating?.sinceEventSec !== undefined
        ? proposeLevel(r, rating.sinceEventSec)
        : undefined;
    const rated = rating?.levelId !== undefined || rating?.notApplicable === true;
    const key = `${subject ?? ''}\n${r.id}`;
    const open = !rated || opened.has(key);
    const described = Object.keys(r.descriptors ?? {}).length > 0;
    const chosenLabel = rating?.notApplicable
      ? assessment.notApplicable
      : assessment.levels.find((l) => l.id === rating?.levelId)?.label;

    const choose = (change: RatingChange) => {
      if (!canRate) return;
      onRate(r.id, subject, { ...change, ...(live ? { atSec: nowSec } : {}) });
      setOpened((prev) => new Set(prev).add(key));
    };

    if (!open) {
      return (
        <li key={r.id} data-rating-row={r.id}>
          <button
            type="button"
            className="flex min-h-9 w-full items-center gap-2 rounded-ctl bg-panel-2 px-2 py-1.5 text-left hover:bg-panel-3"
            aria-expanded={false}
            aria-label={`Change rating: ${r.label}`}
            onClick={() => setOpened((prev) => new Set(prev).add(key))}
          >
            <span className="min-w-0 flex-1 truncate text-xs text-ink-2">{r.label}</span>
            {rating?.sinceEventSec !== undefined && (
              <span className="shrink-0 font-mono text-[10px] tabular-nums text-faint">{clock(rating.sinceEventSec)}</span>
            )}
            <span className="shrink-0 text-[10px] font-bold uppercase text-brand-strong">{chosenLabel}</span>
          </button>
        </li>
      );
    }

    return (
      <li key={r.id} data-rating-row={r.id} className="space-y-1.5 rounded-ctl bg-panel-2 px-2 py-2">
        <p className="text-[13px] font-semibold leading-snug text-ink">{r.label}</p>
        {(seen || r.timing) && (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
            {seen && (
              <span title="Expected actions linked to this row that were marked observed or delayed">
                {seen.observed} of {seen.total} observed
              </span>
            )}
            {r.timing && (
              <span className="flex items-center gap-1.5" data-rating-clock>
                {rating?.sinceEventSec !== undefined ? (
                  <span>
                    stamped <span className="font-mono font-semibold tabular-nums text-ink">{clock(rating.sinceEventSec)}</span>{' '}
                    after {timedFrom?.label ?? 'its change'}
                  </span>
                ) : since !== undefined ? (
                  <span>
                    <span className="font-mono font-semibold tabular-nums text-ink">{clock(since)}</span> since{' '}
                    {timedFrom?.label ?? 'its change'}
                  </span>
                ) : (
                  <span>clock starts with {timedFrom?.label ?? 'its change'}</span>
                )}
                {live && canRate && firedAt !== undefined && (
                  <button
                    type="button"
                    className="min-h-9 rounded-ctl bg-panel-3 px-3 py-1 text-xs font-bold text-ink-2 hover:bg-line-2"
                    data-rating-stamp
                    title="Record the time now. A level is proposed if the row sets limits; you still choose."
                    onClick={() => onRate(r.id, subject, { sinceEventSec: Math.max(0, nowSec - firedAt), atSec: nowSec })}
                  >
                    {rating?.sinceEventSec !== undefined ? 'Stamp again' : 'Stamp'}
                  </button>
                )}
              </span>
            )}
          </p>
        )}
        <div className={described ? 'grid gap-1' : 'flex flex-wrap gap-1'} role="group" aria-label={`Rate: ${r.label}`}>
          {assessment.levels.map((level) => {
            const chosen = rating?.levelId === level.id;
            return (
              <button
                key={level.id}
                type="button"
                disabled={!canRate}
                aria-pressed={chosen}
                data-rating-level={level.id}
                className={levelClass(chosen, proposed === level.id)}
                onClick={() => choose({ levelId: chosen ? undefined : level.id })}
              >
                <span className="block">
                  {level.label}
                  {proposed === level.id && <span className="ml-1.5 font-normal">proposed by the time</span>}
                </span>
                {described && r.descriptors?.[level.id] && (
                  <span className={`mt-0.5 block font-normal leading-snug ${chosen ? 'text-on-brand' : 'text-muted'}`}>
                    {r.descriptors[level.id]}
                  </span>
                )}
              </button>
            );
          })}
          {assessment.notApplicable && (
            <button
              type="button"
              disabled={!canRate}
              aria-pressed={rating?.notApplicable === true}
              data-rating-level="n/a"
              className={levelClass(rating?.notApplicable === true, false)}
              onClick={() => choose({ notApplicable: !rating?.notApplicable, ...(rating?.notApplicable ? {} : { levelId: undefined }) })}
            >
              {assessment.notApplicable}
            </button>
          )}
        </div>
      </li>
    );
  };

  return (
    <div className="space-y-3" data-rating-panel>
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <label className="min-w-0 flex-1 basis-40 text-[11px] font-semibold uppercase tracking-wider text-faint">
            {byLearner ? 'Learners' : 'Team'}
            <input
              className="input mt-0.5 !normal-case"
              disabled={readOnly}
              value={names?.text ?? (byLearner ? record.subjects.join(', ') : (record.subjects[0] ?? ''))}
              placeholder={byLearner ? 'Names, separated by commas' : 'Team or names (optional)'}
              onChange={(e) => setNames({ text: e.target.value, from: names?.from ?? record.subjects })}
              onBlur={() => commitNames()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && names?.from === null) commitNames(true);
                else if (e.key === 'Enter') e.currentTarget.blur();
                if (e.key === 'Escape') setNames(null);
              }}
            />
          </label>
          <label className="min-w-0 flex-1 basis-32 text-[11px] font-semibold uppercase tracking-wider text-faint">
            Rated by
            <input
              className="input mt-0.5 !normal-case"
              disabled={readOnly}
              value={rater?.text ?? record.ratedBy ?? ''}
              placeholder="Your name (optional)"
              onChange={(e) => setRater({ text: e.target.value, from: rater?.from ?? record.ratedBy ?? '' })}
              onBlur={() => commitRater()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && rater?.from === null) commitRater(true);
                else if (e.key === 'Enter') e.currentTarget.blur();
                if (e.key === 'Escape') setRater(null);
              }}
            />
          </label>
        </div>
        {byLearner && record.subjects.length > 0 && (
          <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Learner being rated">
            {record.subjects.map((name) => {
              const p = progress(assessment, record, name);
              return (
                <button
                  key={name}
                  type="button"
                  role="radio"
                  aria-checked={name === subject}
                  onClick={() => setPicked(name)}
                  className={`min-h-9 rounded-ctl px-3 py-1 text-xs font-semibold ${
                    name === subject ? 'bg-brand text-on-brand' : 'bg-panel-2 text-muted hover:bg-panel-3'
                  }`}
                >
                  {name}
                  <span className="ml-1 font-normal tabular-nums">
                    {p.rated}/{p.total}
                  </span>
                </button>
              );
            })}
          </div>
        )}
        {byLearner && record.subjects.length === 0 && (
          <p className="text-xs text-muted">Type the learners&apos; names to rate each one.</p>
        )}
        <p className="text-[11px] tabular-nums text-faint" data-rating-progress>
          {done.rated} of {done.total} rated{byLearner && subject ? ` for ${subject}` : ''}
        </p>
      </div>

      {assessment.rows.length === 0 && (
        <p className="text-xs text-muted">This scale has no rows yet. Add them in the case editor, under Assessment.</p>
      )}
      {rowsByGroup(assessment).map(({ group, rows }) => (
        <div key={group} className="space-y-1.5">
          {group && <h4 className="px-0.5 text-[10px] font-bold uppercase tracking-wider text-faint">{group}</h4>}
          <ul className="space-y-1.5">{rows.map(({ row: r }) => row(r))}</ul>
        </div>
      ))}
    </div>
  );
}
