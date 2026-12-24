import { describe, expect, it } from 'vitest';
import { scoreSession } from '../engine/scoring';
import type { ActionStatus, ArchivedSession, FacultyNote } from '../engine/types';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import { amendment, noteAt, type Amendment } from './amend';
import { GAP_NOTE } from './recordGap';

const scenario = BUILT_IN_SCENARIOS.find((s) => s.expectedActions.filter((a) => a.points > 0).length > 1)!;
const [first, second] = scenario.expectedActions.map((a) => a.id);
const live: FacultyNote = { t: 12, text: 'Called early' };
const added = (text: string): FacultyNote => ({ t: 300, text, postHoc: true });

const session = (): ArchivedSession => {
  const actions = scenario.expectedActions.map((a) => ({ actionId: a.id, status: 'missed' as ActionStatus }));
  return {
    sessionId: 'AB12',
    scenario,
    endedAtIso: '2026-01-01T00:00:00.000Z',
    snapshot: { elapsedSec: 300, log: [], actions, notes: [live] },
    score: scoreSession(scenario, actions),
  } as unknown as ArchivedSession;
};
/** The session after each change in turn; every one has to be made. */
const after = (...changes: Amendment[]) =>
  changes.reduce((now, change) => {
    const patch = amendment(now, change);
    expect(patch, change.kind).not.toBeNull();
    return { ...now, ...patch };
  }, session());

const mark: Amendment = { kind: 'action', actionId: first, from: 'missed', to: 'done' };
const addNote: Amendment = { kind: 'add-note', note: added('Kept') };

describe('changes made to one debrief in two tabs', () => {
  it('are all in the record, in either order, with the score of the marks saved', () => {
    const others: Amendment[] = [
      { kind: 'learners', from: [], to: ['Sam'] },
      { kind: 'rate', rowId: 'r1', subject: undefined, from: undefined, to: { levelId: 'good' } },
      { kind: 'rate', rowId: 'r2', subject: undefined, from: undefined, to: { levelId: 'poor' } },
      { kind: 'subjects', from: [], to: ['Team 1'] },
      { kind: 'rated-by', from: '', to: 'R. Rater' },
      { kind: 'action', actionId: second, from: 'missed', to: 'done' },
    ];
    for (const changes of [[mark, addNote, ...others], [...others, addNote, mark]]) {
      const now = after(...changes);
      expect(now.snapshot.actions.filter((a) => a.status === 'done').map((a) => a.actionId).sort()).toEqual([first, second].sort());
      expect(now.score).toEqual(scoreSession(scenario, now.snapshot.actions));
      expect(now.score.earned).toBeGreaterThan(session().score.earned);
      expect(now.snapshot.notes).toEqual([live, added('Kept')]);
      expect(now.learnerNames).toEqual(['Sam']);
      expect(now.assessment).toMatchObject({ subjects: ['Team 1'], ratedBy: 'R. Rater' });
      expect(now.assessment?.ratings).toHaveLength(2);
    }
  });

  it('of the same thing are not made over a version the instructor has not seen', () => {
    const rated = { kind: 'rate', rowId: 'r1', subject: undefined, from: undefined } as const;
    const pairs: [Amendment, Amendment][] = [
      [mark, { ...mark, to: 'delayed' } as Amendment],
      [{ kind: 'learners', from: [], to: ['Sam'] }, { kind: 'learners', from: [], to: ['Alex'] }],
      [{ kind: 'edit-note', at: 0, from: live, to: 'One' }, { kind: 'edit-note', at: 0, from: live, to: 'Two' }],
      [{ kind: 'edit-note', at: 0, from: live, to: 'One' }, { kind: 'delete-note', at: 0, from: live }],
      [{ kind: 'delete-note', at: 0, from: live }, { kind: 'edit-note', at: 0, from: live, to: 'Two' }],
      [{ ...rated, to: { levelId: 'good' } }, { ...rated, to: { levelId: 'poor' } }],
      [{ kind: 'subjects', from: [], to: ['Sam'] }, { kind: 'subjects', from: [], to: ['Alex'] }],
      [{ kind: 'rated-by', from: '', to: 'One' }, { kind: 'rated-by', from: '', to: 'Two' }],
    ];
    for (const [one, other] of pairs) expect(amendment(after(one), other), other.kind).toBeNull();
  });

  it('that say the same are no conflict', () => {
    after(mark, mark);
    after({ kind: 'learners', from: [], to: ['Sam'] }, { kind: 'learners', from: [], to: ['Sam'] });
    after({ kind: 'rated-by', from: '', to: 'One' }, { kind: 'rated-by', from: '', to: ' One ' });
  });

  it('are made to the note they were meant for when another was added or deleted before it', () => {
    const now = after(
      { kind: 'add-note', note: added('A') },
      { kind: 'add-note', note: added('B') },
      { kind: 'delete-note', at: 0, from: live },
      { kind: 'edit-note', at: 2, from: added('B'), to: 'B2' },
      { kind: 'delete-note', at: 1, from: added('A') },
    );
    expect(now.snapshot.notes).toEqual([added('B2')]);
  });
});

describe('a note changed elsewhere', () => {
  const seen = [live, added('A'), added('B')];
  it('is found by what it was', () => {
    expect(noteAt(seen, added('B'), 0)).toBe(2);
    expect(noteAt(seen, added('C'), 0)).toBe(-1);
  });
});

it('on a record that lacks part of what was done, a mark is told from one never made', () => {
  const gap = { t: 60, kind: 'note' as const, label: GAP_NOTE };
  const whole = after({ ...mark, to: 'missed' });
  expect(whole.snapshot.actions[0]).toEqual({ actionId: first, status: 'missed' });
  const lacking = { ...session(), snapshot: { ...session().snapshot, log: [gap] } };
  const patch = amendment(lacking, { ...mark, to: 'missed' });
  expect(patch?.snapshot?.actions.slice(0, 2)).toEqual([
    { actionId: first, status: 'missed', judged: true },
    { actionId: second, status: 'missed' },
  ]);
});
