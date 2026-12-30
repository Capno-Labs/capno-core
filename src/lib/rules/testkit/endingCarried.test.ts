import { describe, expect, it } from 'vitest';
import type { ArchivedSession } from '../../engine';
import type { BrainOut, InputLogEntry, Suggestion } from '../protocol';
import { BrainSession, STEP_SEC, type Pack } from '../session';
import { suggestionWords } from '../words';
import before from './endingBefore.json';
import { ENDING_PACK, EPHEDRINE, FLUID, SAME_WORD_PACK } from './endingPacks';
import { TEST_ENDED_AT } from './index';

/**
 * A case ends when an ending is carried out, and its rules go on until
 * then. While the rules only suggest, an ending whose "when" holds is
 * offered and the rules go on judging; while they decide nothing, they go
 * on too. A record made before this was so is put back as it was made.
 */
type Move = (s: BrainSession) => void;
type Script = [atSec: number, move: Move][];
const BEFORE_START = -1;

const instructor = (override: unknown): Move => (s) => void s.override([override]);
const learner = (action: unknown): Move => (s) => void s.post([action]);
const level = (to: string) => instructor({ type: 'set_rules', level: to });
const offered = (s: BrainSession, kind: string): Suggestion[] => s.suggestions().filter((x) => x.what.kind === kind);
const ending = (s: BrainSession, nth = 0): Suggestion => {
  const found = offered(s, 'end')[nth];
  if (!found) throw new Error('no such ending is offered');
  return found;
};
const accept = (nth = 0): Move => (s) => void s.override([{ type: 'accept_suggestion', id: ending(s, nth).id }]);
const passOver = (nth = 0): Move => (s) => void s.override([{ type: 'dismiss_suggestion', id: ending(s, nth).id }]);

const stepsAt = (sec: number) => Math.round(sec / STEP_SEC);

/** A session run by a script, which can be looked at on the way. */
function open(pack: Pack, options: { endings?: 'held' } = {}) {
  const session = new BrainSession(pack, { sessionId: 'TEST', mode: 'exam', ...options });
  const outs: BrainOut[] = [];
  let started = false;
  const to = (sec: number) => {
    if (!started) {
      session.start();
      started = true;
    }
    while (session.stepCount < stepsAt(sec) && session.stepOne());
    outs.push(...session.drain());
  };
  const play = (script: Script) => {
    for (const [at, move] of script) {
      if (at !== BEFORE_START) to(at);
      move(session);
    }
  };
  const end = () => {
    const steps = session.stepCount;
    const archive = session.end(TEST_ENDED_AT);
    outs.push(...session.drain());
    const ended = outs.find((o) => o.type === 'ended');
    if (!ended || ended.type !== 'ended') throw new Error('the session did not say it ended');
    return { archive, steps, outcome: ended.outcome, inputLog: ended.inputLog };
  };
  const told = () => outs.flatMap((o) => (o.type === 'told' ? [o.say] : []));
  /** Every mark the rules have offered, to the end. */
  const marksOffered = () => outs.flatMap((o) => (o.type === 'suggested' && o.suggestion.what.kind === 'mark' ? [o.suggestion.what.actionId] : []));
  return { session, to, play, end, told, marksOffered };
}

/** A new session with these inputs put back, a step at a time, as far as `steps`. */
function putBack(pack: Pack, inputLog: readonly InputLogEntry[], steps: number, options: { endings?: 'held' } = {}): BrainSession {
  const session = new BrainSession(pack, { sessionId: 'TEST', mode: 'exam', ...options });
  let next = 0;
  for (; next < inputLog.length; next++) {
    const entry = inputLog[next]!;
    if (!('override' in entry) || entry.beforeStart !== true) break;
    session.replay(entry);
  }
  session.start();
  const due = () => {
    while (next < inputLog.length && inputLog[next]!.step <= session.stepCount) session.replay(inputLog[next++]!);
  };
  while (session.stepCount < steps && session.endOutcome === null) {
    due();
    if (!session.stepOne()) break;
  }
  due();
  return session;
}

/** The same inputs again, to the record they give. */
function again(pack: Pack, inputLog: readonly InputLogEntry[], steps: number, options: { endings?: 'held' } = {}) {
  const session = putBack(pack, inputLog, steps, options);
  const archive = session.end(TEST_ENDED_AT);
  const ended = session.drain().find((o) => o.type === 'ended');
  return { archive, outcome: ended?.type === 'ended' ? ended.outcome : undefined };
}

const statusOf = (archive: ArchivedSession, id: string) => archive.snapshot.actions.find((a) => a.actionId === id)?.status;
const SUGGEST: Script = [[BEFORE_START, level('suggest')]];

describe('while the rules only suggest', () => {
  it('an ending whose "when" holds is offered once, and the rules go on: a mark, a move and a line still come', () => {
    const run = open(ENDING_PACK);
    run.play([...SUGGEST, [1, learner(EPHEDRINE)]]);
    run.to(2);
    expect(offered(run.session, 'end').map((s) => s.what)).toEqual([expect.objectContaining({ kind: 'end', outcome: 'treated' })]);
    expect(run.session.endOutcome).toBeNull();
    run.play([[2, learner(FLUID)]]);
    run.to(4);
    expect(offered(run.session, 'end')).toHaveLength(1);
    expect(offered(run.session, 'mark').map((s) => s.what)).toEqual([expect.objectContaining({ actionId: 'give-fluid-bolus', status: 'done' })]);
    expect(offered(run.session, 'phase').map((s) => s.what)).toEqual([{ kind: 'phase', phaseId: 'induction' }]);
    expect(run.told()).toEqual(['I feel that']);
  });

  it('an ending that is accepted ends the case there: its word, no further step, and nothing done after is judged', () => {
    const run = open(ENDING_PACK);
    run.play([...SUGGEST, [1, learner(EPHEDRINE)], [3, accept()]]);
    // It is taken at the next step, in order with what the learners did.
    run.to(5);
    expect(run.session.endOutcome).toBe('treated');
    expect(run.session.stepOne()).toBe(false);
    run.play([[5, learner(FLUID)]]);
    const { outcome, steps } = run.end();
    expect(outcome).toBe('treated');
    expect(steps).toBe(stepsAt(3) + 1);
    expect(run.marksOffered()).toEqual([]);
  });

  it('what a learner had begun before the ending was accepted, and finished after, is judged', () => {
    const run = open(ENDING_PACK);
    run.play([
      ...SUGGEST,
      [1, learner(EPHEDRINE)],
      [2, learner({ type: 'utterance', id: 'p1', state: 'open' })],
      [3, accept()],
      [3.5, (s) => void s.post([{ ...FLUID, utteranceId: 'p1' }, { type: 'utterance', id: 'p1', state: 'close' }])],
    ]);
    expect(run.session.endOutcome).toBe('treated');
    expect(run.end().outcome).toBe('treated');
    expect(run.marksOffered()).toEqual(['give-fluid-bolus']);
  });

  it('what was done on the same step as the accept counts if it came before it, and not if it came after', () => {
    const before = open(ENDING_PACK);
    before.play([...SUGGEST, [1, learner(EPHEDRINE)], [3, learner(FLUID)], [3, accept()]]);
    before.to(4);
    const first = before.end();
    expect(first.outcome).toBe('treated');
    expect(before.marksOffered()).toEqual(['give-fluid-bolus']);
    expect(again(ENDING_PACK, first.inputLog, first.steps).archive).toEqual(first.archive);

    const after = open(ENDING_PACK);
    after.play([...SUGGEST, [1, learner(EPHEDRINE)], [3, accept()], [3, learner(FLUID)]]);
    after.to(4);
    expect(after.end().outcome).toBe('treated');
    expect(after.marksOffered()).toEqual([]);
  });

  it('an ending answered while the clock is held is answered there, and the inputs give the same record', () => {
    const taken = open(ENDING_PACK);
    taken.play([...SUGGEST, [1, learner(EPHEDRINE)], [3, instructor({ type: 'pause' })], [3, learner(FLUID)], [3, accept()]]);
    expect(taken.session.endOutcome).toBe('treated');
    const first = taken.end();
    // The fluid was entered on the held clock: no step took it before the case ended.
    expect(taken.marksOffered()).toEqual([]);
    expect(again(ENDING_PACK, first.inputLog, first.steps).archive).toEqual(first.archive);

    const passed = open(ENDING_PACK);
    passed.play([...SUGGEST, [1, learner(EPHEDRINE)], [3, instructor({ type: 'pause' })], [3, passOver()], [3, instructor({ type: 'resume' })], [4, learner(FLUID)]]);
    passed.to(6);
    expect(offered(passed.session, 'end')).toEqual([]);
    expect(offered(passed.session, 'mark')).toHaveLength(1);
    const second = passed.end();
    expect(again(ENDING_PACK, second.inputLog, second.steps).archive).toEqual(second.archive);
  });

  it('an ending passed over is not offered again while its "when" holds, the rules go on, and a later ending is offered', () => {
    const run = open(ENDING_PACK);
    run.play([...SUGGEST, [1, learner(EPHEDRINE)], [2, passOver()], [3, learner(FLUID)]]);
    run.to(6);
    expect(offered(run.session, 'end')).toEqual([]);
    expect(offered(run.session, 'mark')).toHaveLength(1);
    expect(run.told()).toEqual(['I feel that']);
    run.to(31);
    expect(offered(run.session, 'end').map((s) => s.what)).toEqual([expect.objectContaining({ kind: 'end', outcome: 'time' })]);
  });

  it('two endings that hold together are both offered, and accepting one ends the case with its word and takes the other away', () => {
    const run = open(ENDING_PACK);
    run.play([...SUGGEST, [29, learner(EPHEDRINE)]]);
    run.to(31);
    expect(offered(run.session, 'end').map((s) => (s.what.kind === 'end' ? s.what.outcome : ''))).toEqual(['treated', 'time']);
    run.play([[31, accept(1)]]);
    run.to(32);
    expect(run.session.endOutcome).toBe('time');
    expect(offered(run.session, 'end')).toEqual([]);
  });

  it('an ending passed over stays passed over when the rules are set to decide by themselves; another still ends the case', () => {
    const run = open(ENDING_PACK);
    run.play([...SUGGEST, [1, learner(EPHEDRINE)], [2, passOver()], [3, level('automatic')]]);
    run.to(10);
    expect(run.session.endOutcome).toBeNull();
    run.play([[10, learner(FLUID)]]);
    run.to(12);
    // The rules are alive and decide: the fluid is marked and the case moved on.
    expect(run.session.engine.snapshot().phaseId).toBe('induction');
    run.to(40);
    expect(run.session.endOutcome).toBe('time');
    expect(run.session.stepCount).toBe(stepsAt(30));
    expect(statusOf(run.end().archive, 'give-fluid-bolus')).toBe('done');
  });
});

describe('while the rules decide nothing', () => {
  it('an ending whose "when" holds is not offered, a line still comes, and set to decide by themselves the rules end the case at the next step', () => {
    const run = open(ENDING_PACK);
    run.play([[BEFORE_START, level('manual')], [1, learner(EPHEDRINE)], [2, learner(FLUID)]]);
    run.to(4);
    expect(run.session.suggestions()).toEqual([]);
    expect(run.told()).toEqual(['I feel that']);
    expect(run.session.endOutcome).toBeNull();
    run.play([[4, level('automatic')]]);
    run.to(6);
    expect(run.session.endOutcome).toBe('treated');
    expect(run.session.stepCount).toBe(stepsAt(4) + 1);
  });

  it('set to suggest after the "when" held, the ending is offered then', () => {
    const run = open(ENDING_PACK);
    run.play([[BEFORE_START, level('manual')], [1, learner(EPHEDRINE)], [3, level('suggest')]]);
    run.to(4);
    expect(offered(run.session, 'end').map((s) => Math.round(s.atSec * 10))).toEqual([31]);
  });
});

describe('while the rules decide by themselves', () => {
  it('the case ends the moment an ending holds, as it always has, and nothing done after is judged', () => {
    const run = open(ENDING_PACK);
    run.play([[1, learner(EPHEDRINE)]]);
    run.to(3);
    expect(run.session.endOutcome).toBe('treated');
    expect(run.session.stepCount).toBe(stepsAt(1) + 1);
    run.play([[3, learner(FLUID)]]);
    expect(statusOf(run.end().archive, 'give-fluid-bolus')).toBe('missed');
  });
});

describe('two endings under one word', () => {
  it('each keeps its own count of seconds', () => {
    const run = open(SAME_WORD_PACK);
    run.to(20);
    // The first: true from two seconds, for five. Under one count for both,
    // the second's "when" set the first's back until past eleven seconds.
    expect(run.session.endOutcome).toBe('stable');
    expect(run.session.stepCount).toBe(stepsAt(7) + 1);
  });

  it('are each offered, read differently, and one passed over leaves the other', () => {
    const run = open(SAME_WORD_PACK);
    run.play(SUGGEST);
    run.to(12);
    const both = offered(run.session, 'end');
    expect(both.map((s) => Math.round(s.atSec * 10))).toEqual([71, 112]);
    const read = both.map(suggestionWords);
    expect(read).toEqual(['End the case (stable, ending 1)', 'End the case (stable, ending 2)']);
    run.play([[12, passOver(0)]]);
    run.to(14);
    expect(offered(run.session, 'end').map((s) => s.id)).toEqual([both[1]!.id]);
    run.play([[14, level('automatic')]]);
    run.to(16);
    // The second was not passed over: it ends the case.
    expect(run.session.endOutcome).toBe('stable');
  });

  it('an ending whose word no other has reads as it did', () => {
    const run = open(ENDING_PACK);
    run.play([...SUGGEST, [29, learner(EPHEDRINE)]]);
    run.to(31);
    expect(offered(run.session, 'end').map(suggestionWords)).toEqual(['End the case (treated)', 'End the case: its time has run']);
  });
});

describe('the inputs give the same record again', () => {
  const script: Script = [...SUGGEST, [1, learner(EPHEDRINE)], [2, learner(FLUID)], [4, accept()]];

  it('for a run that went on past an ending and then took it', () => {
    const run = open(ENDING_PACK);
    run.play(script);
    const first = run.end();
    expect(first.outcome).toBe('treated');
    const second = again(ENDING_PACK, first.inputLog, first.steps);
    expect(second.outcome).toBe('treated');
    expect(second.archive).toEqual(first.archive);
  });

  it.each([
    ['before the ending is offered', 0.5],
    ['between the offer and its answer', 3],
    ['after it is accepted', 4.5],
  ])('put back %s, it goes on to the same record', (_, atSec) => {
    const whole = open(ENDING_PACK);
    whole.play(script);
    const want = whole.end();
    // To the place it is put back at, by its inputs so far...
    const part = open(ENDING_PACK);
    part.play(script.filter(([at]) => at <= atSec));
    part.to(atSec);
    const back = putBack(ENDING_PACK, part.session.inputs(), part.session.stepCount);
    // ...and on from there with the rest.
    for (const [at, move] of script.filter(([t]) => t > atSec)) {
      while (back.stepCount < stepsAt(at) && back.stepOne());
      move(back);
    }
    expect(back.end(TEST_ENDED_AT)).toEqual(want.archive);
  });
});

describe('a record made before an ending had to be carried out', () => {
  const made = before as unknown as Record<string, { steps: number; outcome: string; inputLog: InputLogEntry[]; archive: Omit<ArchivedSession, 'scenario'> }>;
  const CASES: [string, Pack][] = [
    ['passedOver', ENDING_PACK],
    ['accepted', ENDING_PACK],
    ['manual', ENDING_PACK],
    ['sameWord', SAME_WORD_PACK],
  ];

  it.each(CASES)('is put back as it was made (%s)', (name, pack) => {
    const was = made[name]!;
    const now = again(pack, was.inputLog, was.steps, { endings: 'held' });
    const { scenario: _scenario, ...rest } = now.archive;
    expect(now.outcome).toBe(was.outcome);
    expect(JSON.parse(JSON.stringify(rest))).toEqual(was.archive);
  });

  it('would not be the same under the rule new runs have (so the old one is kept for it)', () => {
    const was = made.passedOver!;
    const now = again(ENDING_PACK, was.inputLog, was.steps);
    // Its rules had stopped at the ending; under the new rule they go on, and move the case.
    expect(was.archive.snapshot.phaseId).toBe('preinduction');
    expect(now.archive.snapshot.phaseId).toBe('induction');
  });
});
