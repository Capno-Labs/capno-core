'use client';

import { useMemo, useState } from 'react';
import { CapnoSymbol } from '@/components/brand/CapnoSymbol';
import { deriveActionOutcomes, type OutcomeStatus } from '@/lib/debrief/actionOutcomes';
import { noteAt, type Amendment } from '@/lib/debrief/amend';
import { recordGapAt } from '@/lib/debrief/recordGap';
import { timeline } from '@/lib/debrief/timeline';
import { deriveTurningPoints, type TurningPoint } from '@/lib/debrief/turningPoints';
import { AssessmentTable } from '@/components/assessment/AssessmentTable';
import { RatingPanel } from '@/components/assessment/RatingPanel';
import { emptyRecord, progress, ratingFor, subjectsToRate } from '@/lib/assessment/rating';
import type {
  ActionStatus,
  ArchivedSession,
  FacultyNote,
  LogEntry,
} from '@/lib/engine/types';

function fmt(t: number): string {
  return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
}

/**
 * Makes one change to the record; when provided, the report is editable.
 * False when it was not made: another tab changed the same thing since it
 * was shown, and the report now shows that, or the session is gone.
 */
export type DebriefAmend = (change: Amendment) => boolean;

const learnersOf = (session: ArchivedSession) => session.learnerNames?.join(', ') ?? '';

const AMENDABLE_STATUSES: ActionStatus[] = ['done', 'delayed', 'incorrect', 'missed'];

/** Status word color in the learner-action grid (pending renders as missed). */
const ACTION_STATUS_CLASS: Record<OutcomeStatus, string> = {
  done: 'text-green',
  delayed: 'text-warn-strong',
  incorrect: 'text-red',
  missed: 'text-muted',
  unknown: 'text-ink-2',
};

const SEVERITY_CLASS: Record<TurningPoint['severity'], string> = {
  info: 'text-ink-2',
  warning: 'text-warn-strong',
  critical: 'text-red',
};

const KIND_LABEL: Record<LogEntry['kind'], string> = {
  session: 'Session',
  phase: 'Phase',
  event: 'Event',
  vital_change: 'Vitals',
  action: 'Action',
  note: 'Note',
  alarm: 'Alarm',
  result: 'Result',
  learner: 'Learners',
};

/**
 * The written debrief record: where faculty check the marks and notes before
 * the walkthrough (DebriefDeck), and what prints. It reports what happened
 * and what was marked — no score and no vitals graph; the walkthrough is
 * where the debrief itself happens.
 *
 * On screen it uses the app theme; the
 * `.print-report` styles in globals.css convert it to a clean black-on-white
 * document for the browser's Print → Save as PDF flow.
 */
export function DebriefReport({
  session,
  amend,
  ratings = 'here',
}: {
  session: ArchivedSession;
  amend?: DebriefAmend;
  /** `here-only`: the session also goes to an institution's archive, which
   *  does not take ratings. `not-in-archive`: this copy is from there, so
   *  whether anyone was rated is not known. */
  ratings?: 'here' | 'here-only' | 'not-in-archive';
}) {
  const { scenario, snapshot } = session;
  // `from`: the names as the instructor began to change them.
  const [learnersDraft, setLearnersDraft] = useState<{ text: string; from: string } | null>(null);
  // Note editing: the note as it was when editing began and where it was
  // ('new' = adding), with the draft text.
  const [noteDraft, setNoteDraft] = useState<{ note: FacultyNote | 'new'; at: number; text: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ note: FacultyNote; at: number } | null>(null);

  const edited = noteDraft && noteDraft.note !== 'new' ? { ...noteDraft, note: noteDraft.note } : null;
  const editedAt = edited ? noteAt(snapshot.notes, edited.note, edited.at) : -1;
  // Another tab changed or deleted the note under the draft. Which of those
  // there now it became cannot be told (all that are added at the debrief
  // have one time), so none is written over: Save adds the draft beside them.
  const overtaken = edited !== null && editedAt === -1;
  const learnersOvertaken = learnersDraft !== null && learnersDraft.from !== learnersOf(session);
  const confirmAt = confirmDelete ? noteAt(snapshot.notes, confirmDelete.note, confirmDelete.at) : -1;

  const saveNoteDraft = () => {
    if (!amend || noteDraft === null) return;
    const text = noteDraft.text.trim();
    const kept =
      !text ||
      amend(
        edited && !overtaken
          ? { kind: 'edit-note', at: editedAt, from: edited.note, to: text }
          : { kind: 'add-note', note: edited ? { ...edited.note, text } : { t: snapshot.elapsedSec, text, postHoc: true } },
      );
    // What was typed stays when it was not taken.
    if (kept) setNoteDraft(null);
  };
  const noteEditor = (
    <div className="no-print space-y-1">
      <div className="flex max-w-md gap-2">
        <input
          className="input"
          value={noteDraft?.text ?? ''}
          onChange={(e) => noteDraft && setNoteDraft({ ...noteDraft, text: e.target.value })}
          onKeyDown={(e) => e.key === 'Enter' && saveNoteDraft()}
          autoFocus
          {...(edited ? { 'aria-label': 'Edit note text' } : { placeholder: 'Add a debrief note' })}
        />
        <button className="btn-secondary shrink-0" onClick={saveNoteDraft}>
          Save
        </button>
        <button className="shrink-0 text-xs text-faint hover:text-ink-2" onClick={() => setNoteDraft(null)}>
          cancel
        </button>
      </div>
      {overtaken && (
        <p className="max-w-md text-xs text-warn-strong" role="status" data-overtaken="note">
          Another tab changed or deleted this note. Save adds yours as a note of its own; cancel lets it go.
        </p>
      )}
    </div>
  );
  const rows = useMemo(() => timeline(snapshot.log), [snapshot.log]);
  const turningPoints = useMemo(() => deriveTurningPoints(session), [session]);
  const outcomes = useMemo(() => deriveActionOutcomes(session), [session]);

  // No points anywhere ⇒ an imported checklist: its rows carry the program's
  // own rubric descriptors, which the action table shows in place of nothing.
  const importedRubric = scenario.expectedActions.every((a) => a.points === 0);
  const gapAt = recordGapAt(snapshot);
  const statusCount = (status: OutcomeStatus) => outcomes.filter((o) => o.status === status).length;
  const doneCount = statusCount('done');
  const delayedCount = statusCount('delayed');
  const incorrectCount = statusCount('incorrect');
  const notDoneCount = statusCount('missed');
  const unknownCount = statusCount('unknown');
  const criticalDone = outcomes.filter((o) => o.action.critical && o.status === 'done');
  const criticalMissed = outcomes.filter((o) => o.action.critical && o.status !== 'done');

  return (
    <article className="print-report card space-y-8 !p-6 md:!p-8">
      {/* Header */}
      <header className="border-b border-line pb-4">
        <p className="flex items-center gap-2 text-xs uppercase tracking-widest text-faint">
          <CapnoSymbol className="h-4 w-4 shrink-0" />
          CAPNO Core debrief report · simulation only — not a clinical record
        </p>
        <h1 className="mt-1 text-2xl font-bold">{scenario.title}</h1>
        <p className="mt-1 text-sm text-muted">
          Session {session.sessionId} · {new Date(session.endedAtIso).toLocaleString()} · duration{' '}
          {fmt(snapshot.elapsedSec)} · {scenario.patient.name}, {scenario.patient.age}
          {scenario.patient.sex === 'male' ? 'M' : 'F'}, ASA {scenario.patient.asa}
        </p>
        <p className="mt-1 text-sm text-ink-2">
          <span className="font-semibold">Learners:</span>{' '}
          {session.learnerNames?.length ? session.learnerNames.join(', ') : '—'}
          {amend && learnersDraft === null && (
            <button
              className="no-print ml-2 text-xs text-brand-strong hover:underline"
              onClick={() => setLearnersDraft({ text: learnersOf(session), from: learnersOf(session) })}
            >
              edit
            </button>
          )}
        </p>
        {amend && learnersDraft !== null && (
          <div className="no-print mt-2 flex max-w-md gap-2">
            <input
              className="input"
              placeholder="Comma-separated learner names"
              value={learnersDraft.text}
              onChange={(e) => setLearnersDraft({ ...learnersDraft, text: e.target.value })}
              autoFocus
            />
            <button
              className="btn-secondary shrink-0"
              onClick={() => {
                // Once the report has said they were changed, it is those
                // that yours replace.
                const kept = amend({
                  kind: 'learners',
                  from: session.learnerNames ?? [],
                  to: learnersDraft.text
                    .split(',')
                    .map((n) => n.trim())
                    .filter(Boolean),
                });
                if (kept) setLearnersDraft(null);
              }}
            >
              Save
            </button>
            {learnersOvertaken && (
              <button className="shrink-0 text-xs text-faint hover:text-ink-2" onClick={() => setLearnersDraft(null)}>
                cancel
              </button>
            )}
          </div>
        )}
        {learnersOvertaken && (
          <p className="no-print mt-1 max-w-md text-xs text-warn-strong" role="status" data-overtaken="learners">
            Another tab changed these names to “{learnersOf(session) || 'none'}”. Save puts yours in their place;
            cancel leaves them.
          </p>
        )}
      </header>

      {/* What is not in the record is no word on the learner. */}
      {gapAt !== null && (
        <p role="note" className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn-strong ring-1 ring-warn/40" data-record-gap>
          <strong>This record is incomplete.</strong> The page was reloaded at {fmt(gapAt)}, when the browser had no room
          left to keep the last of what was done before it. An action shown as not recorded may have been done. Do not
          use this record on its own to assess the learners; you can set each action yourself below.
        </p>
      )}

      {/* What the case set out to teach — the frame for everything below. */}
      {scenario.learningObjectives.length > 0 && (
        <section>
          <h2 className="mb-2 text-lg font-bold">Learning objectives</h2>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {scenario.learningObjectives.map((o, i) => (
              <li key={i}>{o}</li>
            ))}
          </ul>
        </section>
      )}

      {/* What happened: the timeline */}
      <section>
        <h2 className="mb-2 text-lg font-bold">What happened</h2>
        <h3 className="label mb-1">Timeline</h3>
        <table className="w-full text-sm">
          <tbody>
            {rows.map(({ entry: e, from }, i) => {
              const note = e.detail ?? from;
              return (
                <tr key={i} className="border-b border-line align-top">
                  <td className="w-14 py-1 font-mono tabular-nums text-faint">{fmt(e.t)}</td>
                  <td className="w-20 py-1 text-xs uppercase text-faint">{KIND_LABEL[from ? 'learner' : e.kind]}</td>
                  <td className="py-1">
                    {e.label}
                    {note && <span className="text-faint"> — {note}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {/* Key clinical turning points */}
      {turningPoints.length > 0 && (
        <section>
          <h2 className="mb-2 text-lg font-bold">Key clinical turning points</h2>
          <ul className="space-y-1 text-sm">
            {turningPoints.map((p, i) => (
              <li key={i} className="flex gap-3">
                <span className="w-14 shrink-0 font-mono tabular-nums text-faint">
                  {fmt(p.t)}
                </span>
                <span className={SEVERITY_CLASS[p.severity]}>
                  {p.label}
                  {p.detail && <span className="text-faint"> — {p.detail}</span>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Actions taken */}
      <section>
        <h2 className="mb-2 text-lg font-bold">What the learner did</h2>
        <p className="mb-2 text-sm text-ink-2" data-action-counts>
          {doneCount} of {scenario.expectedActions.length} expected actions done
          {delayedCount > 0 ? `, ${delayedCount} delayed` : ''}
          {incorrectCount > 0 ? `, ${incorrectCount} incorrect` : ''}
          {notDoneCount > 0 ? `, ${notDoneCount} not done` : ''}
          {unknownCount > 0 ? `, ${unknownCount} not recorded` : ''}.
        </p>
        {amend && (
          <p className="no-print mb-2 text-xs text-faint">
            Live marking is hard mid-scenario — amend any status below; changes save immediately
            and carry into the walkthrough.
          </p>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs uppercase tracking-wider text-faint">
                <th className="py-1.5 pr-3 font-semibold">Action</th>
                <th className="py-1.5 pr-3 font-semibold">Phase</th>
                <th className="py-1.5 pr-3 font-semibold">Marked</th>
                <th className="py-1.5 pr-3 font-semibold">Status</th>
                {importedRubric && <th className="py-1.5 font-semibold">Rubric descriptors</th>}
              </tr>
            </thead>
            <tbody>
              {outcomes.map(({ action: a, status: shown, markedAtSec, phaseLabel }) => {
                return (
                  <tr key={a.id} className="border-b border-line align-top">
                    <td className="py-1.5 pr-3" title={a.description}>
                      {a.critical && (
                        <span className="mr-1 text-red" title="critical action">
                          ●
                        </span>
                      )}
                      {a.label}
                    </td>
                    <td className="py-1.5 pr-3 text-xs text-faint">
                      {phaseLabel ?? '—'}
                    </td>
                    <td className="py-1.5 pr-3 font-mono tabular-nums text-faint">
                      {markedAtSec !== undefined ? fmt(markedAtSec) : '—'}
                    </td>
                    <td className="py-1.5 pr-3">
                      <span className={`font-semibold uppercase ${ACTION_STATUS_CLASS[shown]}`}>
                        {shown === 'unknown' ? 'not recorded' : shown}
                      </span>
                      {amend && (
                        <select
                          className="no-print ml-2 rounded-ctl bg-panel-2 px-1 py-0.5 text-xs text-ink-2 ring-1 ring-line"
                          value={shown}
                          onChange={(e) =>
                            amend({
                              kind: 'action',
                              actionId: a.id,
                              from: snapshot.actions.find((m) => m.actionId === a.id)?.status,
                              to: e.target.value as ActionStatus,
                            })
                          }
                          aria-label={`Amend status for ${a.label}`}
                        >
                          {shown === 'unknown' && (
                            <option value="unknown" disabled>
                              not recorded
                            </option>
                          )}
                          {AMENDABLE_STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    {importedRubric && (
                      <td className="max-w-md whitespace-pre-wrap py-1.5 text-xs text-ink-2">
                        {a.description ?? '—'}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* The case's rating scale: filled in on screen, a ticked table on paper. */}
      {scenario.assessment &&
        (() => {
          const scale = scenario.assessment;
          const record = session.assessment ?? emptyRecord();
          const rated = subjectsToRate(scale, record);
          return (
            <section data-debrief-assessment>
              <h2 className="mb-2 text-lg font-bold">{scale.title?.trim() || 'Assessment'}</h2>
              {ratings === 'not-in-archive' ? (
                <p role="note" className="text-sm text-ink-2" data-ratings-not-here>
                  The institution archive does not store ratings, so this copy cannot say whether the learners were
                  rated. Any ratings are in the debrief on the device that ran the session.
                </p>
              ) : (
              <>
              {ratings === 'here-only' && (
                <p className="mb-2 text-sm text-ink-2" data-ratings-here-only>
                  Ratings are kept on this device only: the institution archive does not store them. Export JSON keeps
                  a copy.
                </p>
              )}
              <p className="mb-2 text-sm text-ink-2">
                {scale.subject === 'learner'
                  ? record.subjects.length > 0
                    ? record.subjects
                        .map((name) => {
                          const p = progress(scale, record, name);
                          return `${name}: ${p.rated} of ${p.total} rated`;
                        })
                        .join(' · ')
                    : 'No learners named yet.'
                  : `${record.subjects[0] ? `${record.subjects[0]}: ` : ''}${progress(scale, record).rated} of ${scale.rows.length} rated`}
                {record.ratedBy ? ` · rated by ${record.ratedBy}` : ''}
              </p>
              <div className="no-print">
                <RatingPanel
                  assessment={scale}
                  record={record}
                  events={scenario.events}
                  actions={snapshot.actions}
                  readOnly={!amend}
                  onRate={(rowId, subject, to) =>
                    amend?.({ kind: 'rate', rowId, subject, from: ratingFor(record, rowId, subject), to })
                  }
                  onSubjects={(to, from) => amend?.({ kind: 'subjects', from, to })}
                  onRatedBy={(to, from) => amend?.({ kind: 'rated-by', from, to })}
                />
              </div>
              <div className="hidden space-y-4 print:block">
                {rated.map((subject) => (
                  <div key={subject ?? ''} className="space-y-1">
                    {subject && <p className="text-sm font-bold">{subject}</p>}
                    <AssessmentTable assessment={scale} record={record} subject={subject} />
                  </div>
                ))}
                {rated.length === 0 && <AssessmentTable assessment={scale} />}
              </div>
              </>
              )}
            </section>
          );
        })()}

      {/* Critical actions, promoted (an imported checklist with no critical
          rows has nothing to promote — and "all 0 completed" would mislead). */}
      {criticalDone.length + criticalMissed.length > 0 && (
      <section>
        <h2 className="mb-2 text-lg font-bold">Missed or delayed critical actions</h2>
        {criticalMissed.length > 0 ? (
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {criticalMissed.map(({ action: a, status }) => (
              <li key={a.id} className={status === 'unknown' ? 'text-ink-2' : 'text-red'}>
                <strong>
                  {status === 'delayed' ? 'Delayed' : status === 'unknown' ? 'Not recorded' : 'Not completed'}:
                </strong> {a.label}
              </li>
            ))}
            {criticalDone.map(({ action: a }) => (
              <li key={a.id} className="text-green">
                Completed: {a.label}
              </li>
            ))}
          </ul>
        ) : (
          <p
            className="keep-badge-bg inline-block rounded-lg bg-green-soft px-3 py-1.5 text-sm text-green ring-1 ring-green/40"
          >
            All {criticalDone.length} critical actions completed. ✓
          </p>
        )}
      </section>
      )}

      {/* Faculty notes */}
      {(snapshot.notes.length > 0 || amend) && (
        <section className={snapshot.notes.length === 0 ? 'no-print' : undefined}>
          <h2 className="mb-2 text-lg font-bold">Faculty notes</h2>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {snapshot.notes.map((n, i) =>
              i === editedAt ? (
                <li key={i}>{noteEditor}</li>
              ) : (
                <li key={i}>
                  <span className="font-mono text-faint">{fmt(n.t)}</span> — {n.text}
                  {n.postHoc && (
                    <span className="keep-badge-bg ml-2 rounded-ctl bg-panel-2 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted ring-1 ring-line">
                      added at debrief
                    </span>
                  )}
                  {amend && (
                    <span className="no-print ml-2 space-x-2 text-xs">
                      <button
                        className="text-brand-strong hover:underline"
                        onClick={() => {
                          setConfirmDelete(null);
                          setNoteDraft({ note: n, at: i, text: n.text });
                        }}
                      >
                        edit
                      </button>
                      <button
                        className="text-red hover:text-red"
                        onClick={() => {
                          if (confirmAt === i) {
                            setConfirmDelete(null);
                            amend({ kind: 'delete-note', at: i, from: n });
                          } else {
                            setConfirmDelete({ note: n, at: i });
                          }
                        }}
                      >
                        {confirmAt === i ? 'confirm delete?' : 'delete'}
                      </button>
                    </span>
                  )}
                </li>
              ),
            )}
            {snapshot.notes.length === 0 && <li className="text-faint">none yet</li>}
          </ul>
          {amend &&
            (noteDraft !== null && (noteDraft.note === 'new' || overtaken) ? (
              <div className="mt-2">{noteEditor}</div>
            ) : (
              <button
                className="no-print mt-2 text-xs text-brand-strong hover:underline"
                onClick={() => setNoteDraft({ note: 'new', at: -1, text: '' })}
              >
                + Add note
              </button>
            ))}
        </section>
      )}

      {/* Debrief guide */}
      <section>
        <h2 className="mb-2 text-lg font-bold">Debrief guide</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <h3 className="label">Key discussion points</h3>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {scenario.debrief.points.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="label">Suggested questions</h3>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {scenario.debrief.questions.map((q, i) => (
                <li key={i}>{q}</li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Reference: expected progression, correct management & common errors */}
      <section>
        <h2 className="mb-2 text-lg font-bold">Reference</h2>
        {scenario.expectedProgression.length > 0 && (
          <div className="mb-4">
            <h3 className="label">Expected progression</h3>
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              {scenario.expectedProgression.map((m, i) => (
                <li key={i}>{m}</li>
              ))}
            </ol>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <h3 className="label">Correct management</h3>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {scenario.correctManagement.map((m, i) => (
                <li key={i}>{m}</li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="label">Common errors</h3>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {scenario.commonErrors.map((m, i) => (
                <li key={i}>{m}</li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    </article>
  );
}
