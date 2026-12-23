import { describe, expect, it } from 'vitest';
import type { ArchivedSession } from '../../engine';
import { BrainSession, parsePack, STEP_SEC, type Pack } from '../session';
import type { BrainOut } from '../protocol';
import { replaySession, SCRIPTED_FIXTURE_PACK, TEST_ENDED_AT } from './index';

/**
 * What a learner did just before the session ended. It is in the record, so
 * it is judged as it would have been had the case run on: the same mark. But
 * a session that is over only gives marks. It fires no event, says nothing,
 * changes no phase and comes to no outcome of the case's own.
 *
 * A test fixture, not teaching content: the windows and amounts below are
 * for the tests.
 */
const drug = (agent: string, where: object = {}) => ({ action: 'drug', where: { agent, ...where } });
const RAW = {
  ...SCRIPTED_FIXTURE_PACK,
  id: 'test-ending',
  autoEvents: false,
  formulary: {
    ...SCRIPTED_FIXTURE_PACK.formulary,
    crystalloid: { label: 'Crystalloid', class: 'fluid', unit: 'mL' },
    propofol: { label: 'Propofol', class: 'hypnotic', unit: 'mg' },
  },
  director: {
    transitions: [{ from: 'preinduction', to: 'induction', when: { action: 'drug' } }],
    detectors: [
      // Any fluid is it.
      { actionId: 'give-fluid-bolus', done: { action: 'fluid' } },
      // Late after three seconds, too late after five.
      { actionId: 'administer-vasopressor', done: drug('phenylephrine'), onTimeSec: 3, lateSec: 5 },
      // Right in one amount, wrong in another.
      { actionId: 'titrate-induction-dose', done: drug('propofol'), incorrectWhen: drug('propofol', { doseMg: { gte: 200 } }) },
      // Opened by the first ephedrine, done by a second; its opening has an event.
      { actionId: 'reassess-response', opens: drug('ephedrine'), openEventId: 'ephedrine-effect', done: drug('ephedrine') },
      // Only counted against a learner who gave a fluid first.
      { actionId: 'reduce-volatile-agent', done: { action: 'check' }, deadline: { action: 'fluid' }, onDeadline: 'incorrect' },
    ],
    rules: [{ id: 'seen', when: { action: 'drug' }, do: [{ fireEvent: 'vitals-stabilize' }, { log: 'A drug was seen' }, { tell: 'I feel that' }] }],
    reactions: [{ id: 'response', on: { action: 'drug' }, do: [{ fireEvent: 'phenylephrine-effect' }] }],
    end: [{ outcome: 'treated', when: { action: 'drug' } }],
  },
};
const pack: Pack = (() => {
  const parsed = parsePack(RAW);
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.pack;
})();

const give = (item: string, amount: number, unit: string) => ({ type: 'give', item, amount, unit });
const FLUID = give('crystalloid', 250, 'mL');
const PRESSOR = give('phenylephrine', 100, 'mcg');
const EPHEDRINE = give('ephedrine', 5, 'mg');
const mark = (actionId: string, status: string) => ({ type: 'mark_action', actionId, status });

type Moves = (s: BrainSession) => void;
const learner = (...actions: unknown[]) => (s: BrainSession) => void s.post(actions);
const instructor = (...actions: unknown[]) => (s: BrainSession) => void s.override(actions);

/** Run to `sec`, make the moves, and end; or give it `more` steps first. */
function play(sec: number, moves: Moves[], { before = [], more = 0 }: { before?: Moves[]; more?: number } = {}) {
  const session = new BrainSession(pack, { sessionId: 'TEST', mode: 'exam' });
  const outs: BrainOut[] = [];
  for (const move of before) move(session);
  session.start();
  const steps = (n: number) => {
    for (let i = 0; i < n; i++) session.step(STEP_SEC);
  };
  steps(Math.round(sec / STEP_SEC));
  session.drain();
  for (const move of moves) move(session);
  steps(more);
  const totalSteps = session.stepCount;
  const archive = session.end(TEST_ENDED_AT);
  outs.push(...session.drain());
  const ended = outs.find((o) => o.type === 'ended');
  if (!ended || ended.type !== 'ended') throw new Error('the session did not say it ended');
  const again = replaySession({ pack, inputLog: ended.inputLog, totalSteps });
  expect(again.archive, 'the record runs again to the same record').toEqual(archive);
  return { archive, outs, outcome: ended.outcome, status: (id: string) => statusOf(archive, id) };
}
const statusOf = (archive: ArchivedSession, id: string) => archive.snapshot.actions.find((a) => a.actionId === id)?.status;
const marks = (archive: ArchivedSession) => archive.snapshot.actions.map((a) => [a.actionId, a.status]);

/** The ways a session comes to end with something no step has taken. */
const HOW: [string, (did: Moves) => Moves[]][] = [
  ['the session ended on the same tenth', (did) => [did]],
  ['the clock was held, then the session ended', (did) => [did, instructor({ type: 'pause' })]],
  ['it was done while the clock was held, then the session ended', (did) => [instructor({ type: 'pause' }), did]],
];

describe.each(HOW)('done just before the end: %s', (_how, after) => {
  it('is marked done, once, and scores as it would have a step later', () => {
    const run = play(2, after(learner(FLUID)));
    expect(run.status('give-fluid-bolus')).toBe('done');
    const label = pack.scenario.expectedActions.find((a) => a.id === 'give-fluid-bolus')!.label;
    expect(run.archive.snapshot.log.filter((l) => l.kind === 'action' && l.label === label).map((l) => l.detail)).toEqual(['done']);
    const later = play(2, [learner(FLUID)], { more: 1 });
    expect(marks(run.archive)).toEqual(marks(later.archive));
    expect(run.archive.score).toEqual(later.archive.score);
  });

  it('in time is done, late is delayed, and too late stays missed', () => {
    expect(play(2, after(learner(PRESSOR))).status('administer-vasopressor')).toBe('done');
    expect(play(4, after(learner(PRESSOR))).status('administer-vasopressor')).toBe('delayed');
    const tooLate = play(8, after(learner(PRESSOR)));
    expect(tooLate.status('administer-vasopressor')).toBe('missed');
    expect(tooLate.archive.snapshot.log.filter((l) => l.label.startsWith('Phenylephrine 100 mcg'))).toHaveLength(1);
  });

  it('counts from when it was pressed, as a station’s press does when its two seconds for Undo are up', () => {
    const press = { type: 'utterance', id: 'p1', state: 'open' };
    const counted = learner({ ...PRESSOR, utteranceId: 'p1' }, { type: 'utterance', id: 'p1', state: 'close' });
    const wait = (s: BrainSession) => {
      for (let i = 0; i < 20; i++) s.step(STEP_SEC);
    };
    // Pressed at four seconds and sent at six: too late is after five.
    expect(play(4, [learner(press), wait, ...after(counted)]).status('administer-vasopressor')).toBe('delayed');
    // Pressed at six.
    expect(play(6, [learner(press), wait, ...after(counted)]).status('administer-vasopressor')).toBe('missed');
  });

  it('in the wrong amount is incorrect, not missed', () => {
    expect(play(2, after(learner(give('propofol', 200, 'mg')))).status('titrate-induction-dose')).toBe('incorrect');
    expect(play(2, after(learner(give('propofol', 100, 'mg')))).status('titrate-induction-dose')).toBe('done');
  });

  it('that was the deadline for something else gives that the mark its deadline gives', () => {
    expect(play(2, after(learner(FLUID))).status('reduce-volatile-agent')).toBe('incorrect');
  });

  it('counts for what it opened only if it came after', () => {
    expect(play(2, after(learner(EPHEDRINE))).status('reassess-response')).toBe('missed');
    expect(play(2, after(learner(EPHEDRINE, EPHEDRINE))).status('reassess-response')).toBe('done');
  });

  it('gives marks and nothing else: no event, no line, no phase, no outcome of the case’s own', () => {
    const run = play(2, after(learner(PRESSOR, EPHEDRINE, EPHEDRINE)));
    expect(run.status('administer-vasopressor')).toBe('done');
    expect(run.archive.snapshot.firedEventIds).toEqual([]);
    expect(run.archive.snapshot.phaseId).toBe('preinduction');
    expect(run.archive.snapshot.log.map((l) => l.label)).not.toContain('A drug was seen');
    expect(run.outs.map((o) => o.type)).not.toContain('tell');
    expect(run.outcome).toBe('ended');
  });

  it('is offered and not marked when the rules only suggest, and is nothing to rules that decide nothing', () => {
    const at = (level: string) => play(2, after(learner(FLUID)), { before: [instructor({ type: 'set_rules', level })] });
    const suggest = at('suggest');
    expect(suggest.status('give-fluid-bolus')).toBe('missed');
    expect(suggest.outs.flatMap((o) => (o.type === 'suggested' ? [o.suggestion.what] : []))).toContainEqual(
      expect.objectContaining({ kind: 'mark', actionId: 'give-fluid-bolus', status: 'done' }),
    );
    const manual = at('manual');
    expect(manual.status('give-fluid-bolus')).toBe('missed');
    expect(manual.outs.filter((o) => o.type === 'suggested')).toEqual([]);
  });

  it('leaves the instructor’s mark as they gave it', () => {
    const given = play(2, after(learner(FLUID)), { before: [instructor(mark('give-fluid-bolus', 'delayed'))] });
    expect(given.status('give-fluid-bolus')).toBe('delayed');
  });

  it('is not judged again when the instructor has taken the rules’ own mark back', () => {
    const run = play(
      1,
      [
        learner(FLUID),
        (s) => s.step(STEP_SEC),
        (s) => expect(s.snapshot().actions.find((a) => a.actionId === 'give-fluid-bolus')?.status).toBe('done'),
        instructor({ type: 'clear_mark', actionId: 'give-fluid-bolus' }),
        (s) => s.step(STEP_SEC),
        ...after(learner(FLUID)),
      ],
    );
    expect(run.status('give-fluid-bolus')).toBe('missed');
  });

  it('is judged when the instructor had taken back a mark of their own', () => {
    const run = play(1, [
      instructor(mark('give-fluid-bolus', 'missed')),
      (s) => s.step(STEP_SEC),
      instructor({ type: 'clear_mark', actionId: 'give-fluid-bolus' }),
      (s) => s.step(STEP_SEC),
      ...after(learner(FLUID)),
    ]);
    expect(run.status('give-fluid-bolus')).toBe('done');
  });
});

it('a session ended with nothing waiting is judged no further than its last step', () => {
  // Nothing was given: the late window has not run out, and only the end
  // makes it missed. The log has no mark of the rules' in it.
  const run = play(4, []);
  expect(run.status('administer-vasopressor')).toBe('missed');
  expect(run.archive.snapshot.log.filter((l) => l.kind === 'action')).toEqual([]);
});

it('a case its rules had ended judges nothing done after', () => {
  const run = play(2, [learner(EPHEDRINE), (s) => s.step(STEP_SEC), learner(FLUID)]);
  expect(run.outcome).toBe('treated');
  expect(run.status('give-fluid-bolus')).toBe('missed');
});
