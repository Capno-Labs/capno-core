import { describe, expect, it } from 'vitest';
import { assessmentSchema, validateScenario } from '../engine/schema';
import type { Assessment, AssessmentRecord, LogEntry, Scenario } from '../engine/types';
import { removeAction, removeEvent, setActionLabel, setEventLabel } from '../scenarios/progression';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import {
  addLevel,
  addRow,
  asInstrument,
  groupsOf,
  moveLevel,
  moveRow,
  removeLevel,
  removeRow,
  rowsByGroup,
  setDescriptor,
  setLevel,
  setRow,
  setScale,
  setTimingEvent,
  setWithin,
} from './edit';
import {
  clock,
  emptyRecord,
  evidence,
  progress,
  proposeLevel,
  rate,
  ratingFor,
  setSubjects,
  subjectsToRate, stillStands } from './rating';
import { BLANK_SCALES } from './shapes';

const base = () => JSON.parse(JSON.stringify(BUILT_IN_SCENARIOS.find((s) => s.id === 'anaphylaxis'))) as Scenario;
const apply = (s: Scenario, patch: Partial<Scenario>): Scenario => ({ ...s, ...patch });
const three = (): Assessment => BLANK_SCALES.find((b) => b.id === 'three')!.make();

/** A case with a scale that names an action and an event. */
function assessed(): Scenario {
  const s = base();
  let a = three();
  a = addRow(a, 'Recognizes the change', 'Crisis').assessment;
  a = addRow(a, 'Communicates', 'Crisis').assessment;
  a = setRow(a, 0, { actionIds: [s.expectedActions[0].id, s.expectedActions[1].id] });
  a = setTimingEvent(a, 0, s.events[0].id);
  a = setWithin(a, 0, 'met', 30);
  a = setWithin(a, 0, 'partly', 60);
  a = setDescriptor(a, 0, 'met', 'Says what changed');
  return { ...s, assessment: a };
}

describe('blank scales', () => {
  it('are valid, have no rows, and carry no instrument of anyone\'s', () => {
    for (const shape of BLANK_SCALES) {
      const scale = shape.make();
      expect(assessmentSchema.safeParse(scale).success, shape.id).toBe(true);
      expect(scale.rows, shape.id).toEqual([]);
      expect(scale.levels.length, shape.id).toBeGreaterThanOrEqual(2);
    }
  });

  it('no bundled case has a scale', () => {
    for (const s of BUILT_IN_SCENARIOS) expect(s.assessment, s.id).toBeUndefined();
  });
});

describe('the scale in a case', () => {
  it('validates, and says what a row names that is not there', () => {
    expect(validateScenario(assessed()).ok).toBe(true);
    const broken: [string, (s: Scenario) => void, RegExp][] = [
      ['an unknown action as evidence', (s) => (s.assessment!.rows[0].actionIds = ['nope']), /unknown action "nope"/],
      ['an unknown event to time from', (s) => (s.assessment!.rows[0].timing!.fromEventId = 'nope'), /timed from unknown event "nope"/],
      ['a description of a level the scale has not got', (s) => (s.assessment!.rows[0].descriptors = { nope: 'x' }), /unknown level "nope"/],
      ['a time limit for a level the scale has not got', (s) => (s.assessment!.rows[0].timing!.within = { nope: 5 }), /unknown level "nope"/],
      ['two rows with one id', (s) => (s.assessment!.rows[1].id = s.assessment!.rows[0].id), /duplicate row id/],
      ['two levels with one id', (s) => (s.assessment!.levels[1].id = s.assessment!.levels[0].id), /duplicate level id/],
      ['a scale of one level', (s) => (s.assessment!.levels = s.assessment!.levels.slice(0, 1)), /assessment\.levels/],
    ];
    for (const [what, breakIt, message] of broken) {
      const s = assessed();
      breakIt(s);
      const result = validateScenario(s);
      expect(result.ok, what).toBe(false);
      if (!result.ok) expect(result.errors.join('\n'), what).toMatch(message);
    }
  });

  it('follows an action and an event when they are renamed, and lets go of them when they are removed', () => {
    const s = assessed();
    const renamed = apply(s, setActionLabel(s, 0, 'A new action name', true));
    expect(renamed.assessment!.rows[0].actionIds![0]).toBe('a-new-action-name');
    const moved = apply(renamed, setEventLabel(renamed, 0, 'A new event name', true));
    expect(moved.assessment!.rows[0].timing!.fromEventId).toBe('a-new-event-name');
    expect(validateScenario(moved).ok).toBe(true);

    const fewer = apply(moved, removeAction(moved, 0));
    expect(fewer.assessment!.rows[0].actionIds).toEqual([s.expectedActions[1].id]);
    const untimed = apply(fewer, removeEvent(fewer, 0));
    expect(untimed.assessment!.rows[0].timing).toBeUndefined();
    expect(validateScenario(untimed).ok).toBe(true);
    // A case with no scale is left alone.
    expect(removeEvent(base(), 0).assessment).toBeUndefined();
    expect('assessment' in removeEvent(base(), 0)).toBe(false);
  });
});

describe('editing a scale', () => {
  it('levels: add, rename, number, move; removing one removes what rows said about it; two are kept', () => {
    let a = assessed().assessment!;
    a = addLevel(a, 'Exceeds');
    expect(a.levels.map((l) => l.id)).toEqual(['met', 'partly', 'not-met', 'level']);
    a = moveLevel(a, 3, 0);
    a = setLevel(a, 0, { value: 4 });
    expect(a.levels[0]).toEqual({ id: 'level', label: 'Exceeds', value: 4 });
    a = setLevel(a, 0, { value: undefined });
    expect('value' in a.levels[0]).toBe(false);
    a = removeLevel(a, a.levels.findIndex((l) => l.id === 'met'));
    expect(a.rows[0].descriptors).toBeUndefined();
    expect(a.rows[0].timing).toEqual({ fromEventId: assessed().events[0].id, within: { partly: 60 } });
    a = removeLevel(a, 0);
    expect(a.levels).toHaveLength(2);
    expect(removeLevel(a, 0)).toBe(a);
    expect(assessmentSchema.safeParse(a).success).toBe(true);
  });

  it('rows: add, change, group, move, remove; emptied fields are absent', () => {
    let a = three();
    a = addRow(a, 'One').assessment;
    a = addRow(a, 'Two', 'Skills').assessment;
    a = addRow(a, 'Three', 'Skills').assessment;
    expect(a.rows.map((r) => r.id)).toEqual(['row', 'row-2', 'row-3']);
    expect(groupsOf(a)).toEqual(['Skills']);
    expect(rowsByGroup(a).map((g) => [g.group, g.rows.map((r) => r.index)])).toEqual([
      ['', [0]],
      ['Skills', [1, 2]],
    ]);
    a = setRow(a, 1, { group: '' });
    expect('group' in a.rows[1]).toBe(false);
    a = setDescriptor(a, 0, 'met', 'Does it');
    a = setDescriptor(a, 0, 'met', '');
    expect('descriptors' in a.rows[0]).toBe(false);
    a = setRow(a, 0, { actionIds: [] });
    expect('actionIds' in a.rows[0]).toBe(false);
    a = moveRow(a, 2, 0);
    expect(a.rows.map((r) => r.label)).toEqual(['Three', 'One', 'Two']);
    a = removeRow(a, 1);
    expect(a.rows.map((r) => r.label)).toEqual(['Three', 'Two']);
  });

  it('timing: a row is timed from an event, limits come and go, and untiming drops them', () => {
    let a = addRow(three(), 'Row').assessment;
    expect(setWithin(a, 0, 'met', 20)).toBe(a);
    a = setTimingEvent(a, 0, 'onset');
    a = setWithin(a, 0, 'met', 20);
    expect(a.rows[0].timing).toEqual({ fromEventId: 'onset', within: { met: 20 } });
    a = setWithin(a, 0, 'met', undefined);
    expect(a.rows[0].timing).toEqual({ fromEventId: 'onset' });
    a = setTimingEvent(a, 0, undefined);
    expect('timing' in a.rows[0]).toBe(false);
  });

  it('the scale as a whole: the team is the default and is not written', () => {
    let a = setScale(three(), { title: 'Tool', subject: 'learner', notApplicable: 'N/A' });
    expect(a).toMatchObject({ title: 'Tool', subject: 'learner', notApplicable: 'N/A' });
    a = setScale(a, { title: '', subject: 'team', notApplicable: '' });
    expect('title' in a || 'subject' in a || 'notApplicable' in a).toBe(false);
  });

  it('as a saved instrument it keeps the tool and drops what ties it to one case', () => {
    const a = assessed().assessment!;
    const saved = asInstrument(a);
    expect(saved.levels).toEqual(a.levels);
    expect(saved.rows[0]).toEqual({ id: 'row', label: 'Recognizes the change', group: 'Crisis', descriptors: { met: 'Says what changed' } });
    // Usable in a case that has neither that action nor that event.
    const other = BUILT_IN_SCENARIOS.find((s) => s.id === 'hypoxemia')!;
    expect(validateScenario({ ...JSON.parse(JSON.stringify(other)), assessment: saved }).ok).toBe(true);
  });

  it('never mutates what it is given', () => {
    const a = assessed().assessment!;
    const frozen = JSON.stringify(a);
    addLevel(a);
    removeLevel(a, 0);
    setRow(a, 0, { label: 'x' });
    setDescriptor(a, 0, 'met', 'y');
    setWithin(a, 0, 'met', 5);
    moveRow(a, 1, 0);
    asInstrument(a);
    expect(JSON.stringify(a)).toBe(frozen);
  });
});

describe('rating a session', () => {
  const scale = () => assessed().assessment!;

  it('a level is chosen, changed, cleared; "not applicable" and a level exclude each other', () => {
    let r = emptyRecord();
    r = rate(r, 'row', undefined, { levelId: 'met', atSec: 40 });
    expect(ratingFor(r, 'row')).toEqual({ rowId: 'row', levelId: 'met', atSec: 40 });
    r = rate(r, 'row', undefined, { notApplicable: true });
    expect(ratingFor(r, 'row')).toEqual({ rowId: 'row', notApplicable: true, atSec: 40 });
    r = rate(r, 'row', undefined, { levelId: 'partly' });
    expect(ratingFor(r, 'row')).toEqual({ rowId: 'row', levelId: 'partly', atSec: 40 });
    r = rate(r, 'row', undefined, { levelId: undefined, atSec: undefined });
    expect(r.ratings).toEqual([]);
  });

  it('a stamp is kept by itself, and proposes the level with the tightest limit that holds', () => {
    const row = scale().rows[0];
    expect(proposeLevel(row, 12)).toBe('met');
    expect(proposeLevel(row, 30)).toBe('met');
    expect(proposeLevel(row, 31)).toBe('partly');
    expect(proposeLevel(row, 61)).toBeUndefined();
    expect(proposeLevel(scale().rows[1], 5)).toBeUndefined();
    const r = rate(emptyRecord(), 'row', undefined, { sinceEventSec: 31, atSec: 95 });
    expect(ratingFor(r, 'row')).toEqual({ rowId: 'row', sinceEventSec: 31, atSec: 95 });
    // Stamped is not rated.
    expect(progress(scale(), r)).toEqual({ rated: 0, total: 2 });
  });

  it('each learner has their own ratings, and the team its own', () => {
    let r = setSubjects(emptyRecord(), [' Ana ', 'Ben', 'Ana', '']);
    expect(r.subjects).toEqual(['Ana', 'Ben']);
    r = rate(r, 'row', 'Ana', { levelId: 'met' });
    r = rate(r, 'row', 'Ben', { levelId: 'not-met' });
    r = rate(r, 'row-2', 'Ana', { notApplicable: true });
    expect(ratingFor(r, 'row', 'Ana')?.levelId).toBe('met');
    expect(ratingFor(r, 'row', 'Ben')?.levelId).toBe('not-met');
    expect(ratingFor(r, 'row')).toBeUndefined();
    const byLearner = { ...scale(), subject: 'learner' as const };
    expect(progress(byLearner, r, 'Ana')).toEqual({ rated: 2, total: 2 });
    expect(progress(byLearner, r, 'Ben')).toEqual({ rated: 1, total: 2 });
    expect(subjectsToRate(byLearner, r)).toEqual(['Ana', 'Ben']);
    expect(subjectsToRate(scale(), r)).toEqual([undefined]);
    // A name taken off the list hides its ratings; putting it back shows them.
    const fewer = setSubjects(r, ['Ana']);
    expect(ratingFor(setSubjects(fewer, ['Ana', 'Ben']), 'row', 'Ben')?.levelId).toBe('not-met');
  });

  it('counts a row\'s evidence', () => {
    const s = assessed();
    const [a, b] = s.expectedActions;
    expect(
      evidence(s.assessment!.rows[0], [
        { actionId: a.id, status: 'delayed' },
        { actionId: b.id, status: 'missed' },
      ]),
    ).toEqual({ observed: 1, total: 2 });
    expect(evidence(s.assessment!.rows[1], [])).toBeUndefined();
  });

  it('writes seconds as a clock', () => {
    expect([clock(0), clock(34), clock(60), clock(125.4)]).toEqual(['0:00', '0:34', '1:00', '2:05']);
  });

  it('a record never changes under an operation', () => {
    const r: AssessmentRecord = rate(emptyRecord(), 'row', undefined, { levelId: 'met' });
    const frozen = JSON.stringify(r);
    rate(r, 'row', undefined, { levelId: 'partly' });
    setSubjects(r, ['x']);
    expect(JSON.stringify(r)).toBe(frozen);
  });
});

describe('what still stands of ratings kept earlier', () => {
  it('leaves out what was changed or taken back, and puts nothing new in', () => {
    const earlier = {
      subjects: ['A', 'B'],
      ratedBy: 'R. One',
      ratings: [
        { rowId: 'r1', subject: 'A', levelId: 'met' },
        { rowId: 'r2', subject: 'A', levelId: 'met', note: 'As it was' },
        { rowId: 'r3', subject: 'A', levelId: 'met' },
      ],
    };
    const now = {
      subjects: ['A', 'C'],
      ratedBy: 'R. Two',
      ratings: [
        { rowId: 'r1', subject: 'A', levelId: 'not-met' },
        { note: 'As it was', levelId: 'met', subject: 'A', rowId: 'r2' },
        { rowId: 'r4', subject: 'A', levelId: 'met' },
      ],
    };
    expect(stillStands(earlier, now)).toEqual({ subjects: ['A'], ratings: [earlier.ratings[1]] });
    expect(stillStands(earlier, earlier)).toEqual(earlier);
  });

  it('keeps one learner’s when another’s for the same row was changed', () => {
    const [a, b] = ['A', 'B'].map((subject) => ({ rowId: 'r1', subject, levelId: 'met' }));
    const earlier = { subjects: ['A', 'B'], ratings: [a, b] };
    expect(stillStands(earlier, rate(earlier, 'r1', 'A', { levelId: 'not-met' }))).toEqual({ subjects: ['A', 'B'], ratings: [b] });
  });
});
