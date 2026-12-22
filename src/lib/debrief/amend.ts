import { rate, ratingFor, setSubjects, emptyRecord, type RatingChange } from '../assessment/rating';
import { scoreSession } from '../engine/scoring';
import type { ActionStatus, ArchivedSession, FacultyNote } from '../engine/types';

/**
 * A change made at the debrief, as what it changes and not as a whole new
 * record: the same debrief can be open in two tabs, and what is saved is
 * the change on top of what the archive has by then. `from` is what the
 * instructor saw as they made it. If that has become something else, the
 * change is not made: the newer version is shown first.
 */
export type Amendment =
  | { kind: 'action'; actionId: string; from: ActionStatus | undefined; to: ActionStatus }
  | { kind: 'learners'; from: readonly string[]; to: string[] }
  | { kind: 'add-note'; note: FacultyNote }
  | { kind: 'edit-note'; at: number; from: FacultyNote; to: string }
  | { kind: 'delete-note'; at: number; from: FacultyNote }
  | { kind: 'rate'; rowId: string; subject: string | undefined; from: ReturnType<typeof ratingFor>; to: RatingChange }
  | { kind: 'subjects'; from: readonly string[]; to: string[] }
  | { kind: 'rated-by'; from: string; to: string };

/** Plain values, whatever the order of their fields. */
const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
};

/** Where a note is now: another tab may have added or deleted some before
 *  it. -1 when it is not there as it was. */
export function noteAt(notes: readonly FacultyNote[], note: FacultyNote, at: number): number {
  return notes[at] && same(notes[at], note) ? at : notes.findIndex((n) => same(n, note));
}

/** What a note seen among `seen` was changed to, if that is plain: the one
 *  note of its time that was not there then. */
export function newerNote(notes: readonly FacultyNote[], note: FacultyNote, seen: readonly FacultyNote[]): FacultyNote | undefined {
  const since = notes.filter((n) => n.t === note.t && n.postHoc === note.postHoc && !seen.some((s) => same(s, n)));
  return since.length === 1 ? since[0] : undefined;
}

/** What the change makes of the session as it is now, or null: what it was
 *  to change is no longer what the instructor saw. */
export function amendment(current: ArchivedSession, change: Amendment): Partial<ArchivedSession> | null {
  const { snapshot, scenario } = current;
  const record = current.assessment ?? emptyRecord();
  const notes = (next: FacultyNote[]) => ({ snapshot: { ...snapshot, notes: next } });
  switch (change.kind) {
    case 'action': {
      const now = snapshot.actions.find((a) => a.actionId === change.actionId)?.status;
      if (now !== change.from && now !== change.to) return null;
      const actions = snapshot.actions.map((a) => (a.actionId === change.actionId ? { ...a, status: change.to } : a));
      // The score is no longer shown in the app. It is still worked out from
      // the marks saved with it, so that the record (JSON export, institution
      // archive, cohort analytics) stays true to them.
      return { snapshot: { ...snapshot, actions }, score: scoreSession(scenario, actions) };
    }
    case 'learners': {
      const now = current.learnerNames ?? [];
      return same(now, change.from) || same(now, change.to) ? { learnerNames: change.to } : null;
    }
    case 'add-note':
      return notes([...snapshot.notes, change.note]);
    case 'edit-note':
    case 'delete-note': {
      const at = noteAt(snapshot.notes, change.from, change.at);
      if (at === -1) return null;
      return notes(
        change.kind === 'delete-note'
          ? snapshot.notes.filter((_, i) => i !== at)
          : snapshot.notes.map((n, i) => (i === at ? { ...n, text: change.to } : n)),
      );
    }
    case 'rate': {
      const assessment = rate(record, change.rowId, change.subject, change.to);
      const now = ratingFor(record, change.rowId, change.subject);
      const wanted = ratingFor(assessment, change.rowId, change.subject);
      return same(now, change.from) || same(now, wanted) ? { assessment } : null;
    }
    case 'subjects': {
      const assessment = setSubjects(record, change.to);
      return same(record.subjects, change.from) || same(record.subjects, assessment.subjects) ? { assessment } : null;
    }
    case 'rated-by': {
      const { ratedBy: now = '', ...rest } = record;
      const to = change.to.trim();
      return now === change.from || now === to ? { assessment: to ? { ...rest, ratedBy: to } : rest } : null;
    }
  }
}
