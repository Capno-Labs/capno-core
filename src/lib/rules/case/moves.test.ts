import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../engine';
import scenarioJson from '../../../scenarios/induction-hypotension.json';
import { at, learner, runSession } from '../testkit';
import { blankCase, describe as say, eventName, standing, type Draft } from './author';
import { assembleCase, compileCase } from './compile';
import { moments, sinceStart } from './counts';
import { loadCase } from './load';
import { broughtMoves, endings, MOST_ENDS, MOST_MOVES, MOST_OUTCOME, moves, outcomeMissing, withEnd, withEndChanged, withMove, withMoveChanged, withoutEnd, withoutMove } from './moves';
import type { Criterion } from './schema';

/**
 * EVERYTHING BELOW IS MADE UP FOR THE TEST, NOT TEACHING CONTENT.
 *
 * The criteria, times and words here are arbitrary values chosen to be
 * easy to tell apart in a test. None of them says when a real case should
 * move on or end.
 *
 * Simulation only — not for clinical use.
 */
const scenario = scenarioJson as unknown as Scenario;
const blank = blankCase(scenario);
const [FIRST, SECOND, THIRD] = scenario.phases.map((p) => p.id);
const TIMED = scenario.events.find((e) => e.autoAtSec !== undefined)!;

const help: Criterion = { calledForHelp: true };
const end: Criterion = { atScenarioEnd: true };

const errors = (draft: Draft, library: Record<string, unknown> = {}) => standing(draft, scenario, library).errors;
const pack = (draft: Draft) => {
  const compiled = compileCase(draft, scenario);
  if (!compiled.ok) throw new Error(compiled.errors.join('; '));
  const loaded = loadCase(JSON.parse(JSON.stringify(compiled.case)));
  if (!loaded.ok) throw new Error(loaded.errors.join('; '));
  return loaded.loaded.pack;
};

describe('when a case moves on', () => {
  it('a blank case writes none, and a move is written after the last with nothing else changed', () => {
    expect(moves(blank)).toEqual({ readable: true, entries: [] });
    const one = withMove(blank, { from: FIRST, to: SECOND, when: help });
    expect(one).toEqual({ ...blank, phases: [{ from: FIRST, to: SECOND, when: help }] });
    const two = withMove(one, { from: SECOND, to: THIRD, when: end });
    expect(moves(two).entries).toEqual([
      { from: FIRST, to: SECOND, when: help },
      { from: SECOND, to: THIRD, when: end },
    ]);
    expect(errors(two)).toEqual([]);
    // The draft handed in is not changed.
    expect(blank.phases).toBeUndefined();
  });

  it('refuses a move to the same phase, a phase with no id, and one more than a case holds', () => {
    expect(withMove(blank, { from: FIRST, to: FIRST, when: help })).toBe(blank);
    expect(withMove(blank, { from: '', to: SECOND, when: help })).toBe(blank);
    const full: Draft = { ...blank, phases: Array.from({ length: MOST_MOVES }, () => ({ from: FIRST, to: SECOND, when: help })) };
    expect(withMove(full, { from: SECOND, to: THIRD, when: help })).toBe(full);
  });

  it('changes one part of a move and keeps its note and the other moves', () => {
    const draft: Draft = { ...blank, phases: [{ from: FIRST, to: SECOND, when: help, note: 'Made up for the test.' }, { from: SECOND, to: THIRD, when: end }] };
    const changed = withMoveChanged(draft, 0, { when: { any: [help, end] } });
    expect(changed.phases).toEqual([{ from: FIRST, to: SECOND, when: { any: [help, end] }, note: 'Made up for the test.' }, { from: SECOND, to: THIRD, when: end }]);
    expect(moves(changed).entries[0]?.note).toBe('Made up for the test.');
    expect(withMoveChanged(draft, 1, { to: FIRST }).phases).toEqual([(draft.phases as unknown[])[0], { from: SECOND, to: FIRST, when: end }]);
    // A change that would leave it going nowhere, or a place that is not a move, writes nothing.
    expect(withMoveChanged(draft, 0, { to: FIRST })).toBe(draft);
    expect(withMoveChanged(draft, 0, { from: SECOND })).toBe(draft);
    // A move written in the case file from a phase to the same phase can still have its “when” changed, and be mended.
    const nowhere: Draft = { ...blank, phases: [{ from: FIRST, to: FIRST, when: help }] };
    expect(withMoveChanged(nowhere, 0, { when: end }).phases).toEqual([{ from: FIRST, to: FIRST, when: end }]);
    expect(withMoveChanged(nowhere, 0, { to: SECOND }).phases).toEqual([{ from: FIRST, to: SECOND, when: help }]);
    // A change that names nothing leaves every part as it was.
    expect(withMoveChanged(draft, 0, { when: undefined }).phases).toEqual(draft.phases);
    expect(withMoveChanged(draft, 2, { to: FIRST })).toBe(draft);
    expect(withMoveChanged(draft, -1, { to: THIRD })).toBe(draft);
  });

  it('shows an entry it cannot read as such, edits none of it, and can take it away', () => {
    const odd = [{ from: FIRST, to: SECOND }, 'text', { from: FIRST, to: SECOND, when: help, extra: 1 }, { from: FIRST, to: SECOND, when: { 'made-up': true } }];
    const draft: Draft = { ...blank, phases: [...odd, { from: FIRST, to: SECOND, when: help }] };
    expect(moves(draft).entries).toEqual([null, null, null, null, { from: FIRST, to: SECOND, when: help }]);
    for (const index of [0, 1, 2, 3]) expect(withMoveChanged(draft, index, { to: THIRD })).toBe(draft);
    expect(withoutMove(draft, 1).phases).toEqual([odd[0], odd[2], odd[3], { from: FIRST, to: SECOND, when: help }]);
    // Moves that are not a list are not read and not written over.
    const record: Draft = { ...blank, phases: { from: FIRST } };
    expect(moves(record)).toEqual({ readable: false, entries: [] });
    expect(withMove(record, { from: FIRST, to: SECOND, when: help })).toBe(record);
    expect(withoutMove(record, 0)).toBe(record);
  });

  it('with the last one removed the case writes no moves at all', () => {
    const one = withMove(blank, { from: FIRST, to: SECOND, when: help });
    expect(withoutMove(one, 0)).toEqual(blank);
    expect('phases' in withoutMove(one, 0)).toBe(false);
    expect(withoutMove(one, 1)).toBe(one);
  });

  it('a move written here moves the case when its criterion is met, and not before', () => {
    const draft = withMove(blank, { from: FIRST, to: SECOND, when: help });
    const phaseWhenHelpCalledAt = (sec: number | null) =>
      runSession({ pack: pack(draft), learner: learner(...(sec === null ? [] : [at(sec, { type: 'call_help' })]))(), maxSec: 20 }).archive.snapshot.phaseId;
    expect(phaseWhenHelpCalledAt(null)).toBe(FIRST);
    expect(phaseWhenHelpCalledAt(5)).toBe(SECOND);
  });

  it('a move can wait for one of the scenario’s events to have happened', () => {
    const happened: Criterion = { happened: TIMED.id };
    const draft = withMove(blank, { from: FIRST, to: SECOND, when: happened });
    expect(errors(draft)).toEqual([]);
    const phaseAfter = (sec: number) => runSession({ pack: pack(draft), learner: learner()(), maxSec: sec }).archive.snapshot.phaseId;
    // The blank case fires the event at the scenario's own time for it.
    expect(phaseAfter(TIMED.autoAtSec! - 5)).toBe(FIRST);
    expect(phaseAfter(TIMED.autoAtSec! + 5)).toBe(SECOND);
  });
});

describe('when a case ends', () => {
  it('reads the ending a blank case starts with, and writes one after it', () => {
    expect(endings(blank)).toEqual({ readable: true, entries: [{ outcome: 'time', when: end }] });
    const two = withEnd(blank, { outcome: '  made-up-ending ', when: help });
    expect(two.ends).toEqual([{ outcome: 'time', when: end }, { outcome: 'made-up-ending', when: help }]);
    expect(errors(two)).toEqual([]);
  });

  it('says what the word for an ending still needs, and refuses to write one without it', () => {
    expect(outcomeMissing('made-up')).toBeUndefined();
    expect(outcomeMissing('  ')).toBe('a word for this ending');
    expect(outcomeMissing('x'.repeat(MOST_OUTCOME + 1))).toBe(`a word of at most ${MOST_OUTCOME} characters`);
    expect(withEnd(blank, { outcome: ' ', when: help })).toBe(blank);
    const full: Draft = { ...blank, ends: Array.from({ length: MOST_ENDS }, () => ({ outcome: 'made-up', when: help })) };
    expect(withEnd(full, { outcome: 'made-up-more', when: help })).toBe(full);
  });

  it('keeps a word as typed, an emptied one included, which stops the rules until it is typed again', () => {
    const emptied = withEndChanged(blank, 0, { outcome: '' });
    expect(endings(emptied).entries).toEqual([{ outcome: '', when: end }]);
    expect(errors(emptied).length).toBeGreaterThan(0);
    // The case whole cannot be read meanwhile, which is why a form does not show a “when” then.
    expect(standing(emptied, scenario, {}).file).toBeUndefined();
    const again = withEndChanged(emptied, 0, { outcome: 'made-up' });
    expect(again.ends).toEqual([{ outcome: 'made-up', when: end }]);
    expect(errors(again)).toEqual([]);
    expect(withEndChanged(blank, 0, { outcome: 'x'.repeat(MOST_OUTCOME + 1) })).toBe(blank);
    expect(withEndChanged(blank, 0, { when: help }).ends).toEqual([{ outcome: 'time', when: help }]);
    expect(withEndChanged(blank, 1, { when: help })).toBe(blank);
    // Spaces before the word are not kept, so a word of spaces is an empty one and the check says so.
    expect(withEndChanged(blank, 0, { outcome: '  ' }).ends).toEqual([{ outcome: '', when: end }]);
    expect(withEndChanged(blank, 0, { outcome: ' made-up ' }).ends).toEqual([{ outcome: 'made-up ', when: end }]);
    expect(withEndChanged(blank, 0, { when: undefined }).ends).toEqual(blank.ends);
  });

  it('shows an entry it cannot read as such, and takes any entry away', () => {
    const draft: Draft = { ...blank, ends: [{ outcome: 'made-up' }, { outcome: 'time', when: end }, 3] };
    expect(endings(draft).entries).toEqual([null, { outcome: 'time', when: end }, null]);
    expect(withEndChanged(draft, 2, { when: help })).toBe(draft);
    // One with a part the format does not have is not read, and not written into either.
    const extra: Draft = { ...blank, ends: [{ outcome: 'made-up', when: help, extra: 1 }, { outcome: 7, when: help }] };
    expect(endings(extra).entries).toEqual([null, null]);
    expect(withEndChanged(extra, 0, { outcome: 'made-up-other' })).toBe(extra);
    expect(withEndChanged(extra, 1, { when: end })).toBe(extra);
    expect(withoutEnd(draft, 0).ends).toEqual([{ outcome: 'time', when: end }, 3]);
    expect('ends' in withoutEnd(blank, 0)).toBe(false);
    const record: Draft = { ...blank, ends: 'text' };
    expect(endings(record)).toEqual({ readable: false, entries: [] });
    expect(withEnd(record, { outcome: 'made-up', when: help })).toBe(record);
  });

  it('an ending written here ends the case under its word when its criterion is met', () => {
    const draft = withEnd(blank, { outcome: 'made-up-ending', when: help });
    const run = (calls: boolean) => runSession({ pack: pack(draft), learner: learner(...(calls ? [at(5, { type: 'call_help' })] : []))(), maxSec: 20 });
    expect(run(true).outcome).toBe('made-up-ending');
    expect(run(true).archive.snapshot.elapsedSec).toBeLessThan(6);
    expect(run(false).outcome).not.toBe('made-up-ending');
  });

  it('an ending can be a time counted from the start', () => {
    const draft = withEndChanged(blank, 0, { outcome: 'made-up-time', when: sinceStart('12')! });
    const run = runSession({ pack: pack(draft), learner: learner()(), maxSec: 30 });
    expect(run.outcome).toBe('made-up-time');
    expect(Math.round(run.archive.snapshot.elapsedSec)).toBe(12);
  });
});

describe('what library items bring of moves and endings', () => {
  const LIBRARY: Record<string, unknown> = {
    'made-up/moves': { phases: [{ from: FIRST, to: SECOND, when: help }], ends: [{ outcome: 'made-up-library', when: help }] },
  };

  it('is read apart from what the case writes, which runs on after it', () => {
    const using: Draft = { ...withMove(blank, { from: SECOND, to: THIRD, when: end }), use: ['made-up/moves'] };
    expect(broughtMoves(using, LIBRARY)).toEqual({ phases: [{ from: FIRST, to: SECOND, when: help }], ends: [{ outcome: 'made-up-library', when: help }] });
    expect(moves(using).entries).toEqual([{ from: SECOND, to: THIRD, when: end }]);
    const whole = assembleCase(using, LIBRARY);
    if (!whole.ok) throw new Error(whole.errors.join('; '));
    expect(whole.file.phases.map((p) => p.from)).toEqual([FIRST, SECOND]);
    expect(broughtMoves(blank, LIBRARY)).toEqual({ phases: [], ends: [] });
    expect(broughtMoves({ ...blank, use: ['made-up/none'] }, LIBRARY)).toBeUndefined();
  });
});

describe('an event having happened, as something to pick', () => {
  const file = (() => {
    const made = assembleCase(blank, {});
    if (!made.ok) throw new Error(made.errors.join('; '));
    return made.file;
  })();

  it('is offered once for each of the scenario’s events, by its label', () => {
    const offered = moments(file, scenario).filter((m) => typeof m.criterion === 'object' && 'happened' in m.criterion);
    expect(offered.map((m) => m.criterion)).toEqual(scenario.events.map((e) => ({ happened: e.id })));
    expect(offered.every((m) => m.group === 'An event has happened')).toBe(true);
    expect(offered[0].label).toBe(`“${scenario.events[0].label}” has happened`);
    expect(new Set(moments(file, scenario).map((m) => m.label)).size).toBe(moments(file, scenario).length);
  });

  it('tells two events with one label apart by their place, in the list and in a saved criterion', () => {
    const [a, b, c] = scenario.events;
    const twice: Scenario = { ...scenario, events: [{ ...a, label: 'Made-up label' }, b, { ...c, label: 'Made-up label' }, ...scenario.events.slice(3)] };
    expect(eventName(twice, a.id)).toBe('the first “Made-up label”');
    expect(eventName(twice, c.id)).toBe('the second “Made-up label”');
    expect(eventName(twice, b.id)).toBe(`“${b.label}”`);
    expect(eventName(twice, 'made-up-event')).toBe('“made-up-event”');
    expect(say({ happened: c.id }, file, twice)).toBe('the second “Made-up label” has happened');
    const many: Scenario = { ...scenario, events: Array.from({ length: 23 }, (_, i) => ({ ...a, id: `made-up-${i + 1}`, label: 'Made-up label' })) };
    expect([10, 11, 12, 13, 21, 22, 23].map((n) => eventName(many, `made-up-${n}`))).toEqual(
      ['tenth', '11th', '12th', '13th', '21st', '22nd', '23rd'].map((place) => `the ${place} “Made-up label”`),
    );
    const labels = moments(file, twice).map((m) => m.label);
    expect(new Set(labels).size).toBe(labels.length);
  });
});
