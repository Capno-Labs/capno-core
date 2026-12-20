import { describe, expect, it } from 'vitest';
import { map, type EcgMorphology } from '../../engine';
import { validateArchivedSession } from '../../store/sessionExport';
import { BrainSession, parsePack, STEP_SEC, type Pack, type Patient, type PatientKind } from '../session';
import {
  facultyActionSchema,
  learnerActionSchema,
  type BrainOut,
  type InputFrom,
  type InputLogEntry,
} from '../protocol';
import { replaySession, SCRIPTED_FIXTURE_PACK, TEST_ENDED_AT } from './index';

/**
 * A room: learners who press a button for each step of the case, and an
 * instructor who may sit in and overrule the rules. The pack is the scripted
 * fixture with the lists such a case needs. A test fixture, not teaching
 * content: the clinical substance is the app's induction-hypotension
 * scenario (its phases, its events, its expected actions). The step and cast
 * labels and the spoken line are placeholders chosen for the tests.
 */
const ROOM = {
  ...SCRIPTED_FIXTURE_PACK,
  id: 'test-room-hypotension',
  // Nothing on the scenario's own timeline: the tests say when things happen.
  autoEvents: false,
  procedures: {
    preox: { label: 'Test step: preoxygenated' },
    incision_ready: { label: 'Test step: ready for incision' },
  },
  cast: { surgeon: { label: 'Surgeon' } },
  questions: { test_question: { label: 'test question' } },
  director: {
    detectors: [
      { actionId: 'preoxygenate', done: { action: 'perform', where: { what: 'preox' } } },
      { actionId: 'administer-vasopressor', done: { action: 'drug', where: { class: 'vasopressor' } } },
    ],
    reactions: [
      { id: 'incise', on: { action: 'perform', where: { what: 'incision_ready' } }, do: [{ fireEvent: 'surgical-incision' }] },
      { id: 'line', on: { action: 'perform', where: { what: 'incision_ready' } }, do: [{ tell: 'TEST LINE', speaker: 'surgeon' }] },
      { id: 'answer', on: { action: 'ask', where: { what: 'test_question' } }, do: [{ tell: 'TEST ANSWER' }] },
    ],
    end: [{ outcome: 'time', when: { fact: 'elapsedSec', gte: 480 } }],
  },
};

const room = () => JSON.parse(JSON.stringify(ROOM)) as typeof ROOM;

function load(raw: unknown = ROOM, kinds: PatientKind[] = []): Pack {
  const parsed = parsePack(raw, kinds);
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.pack;
}
const errors = (raw: unknown) => {
  const parsed = parsePack(raw);
  return parsed.ok ? '' : parsed.errors.join('; ');
};
const pack = load();
const event = (id: string) => pack.scenario.events.find((e) => e.id === id)!;
const phase = (id: string) => pack.scenario.phases.find((p) => p.id === id)!;
const expected = (id: string) => pack.scenario.expectedActions.find((a) => a.id === id)!;

type Move =
  | [atSec: number, 'learner', action: unknown, from?: InputFrom]
  | [atSec: number, 'instructor', override: unknown, by?: string];

/** A session driven by a script of who sends what when. */
function play(script: Move[], untilSec = 60, using: Pack = pack) {
  const session = new BrainSession(using, { sessionId: 'TEST', mode: 'exam' });
  const outs: BrainOut[] = [];
  const accepted: number[] = [];
  session.start();
  const calls = Math.round(untilSec / STEP_SEC);
  for (let i = 0; i < calls; i++) {
    const t = i * STEP_SEC;
    for (const [at, who, input, from] of script) {
      if (Math.abs(at - t) > 1e-9) continue;
      accepted.push(
        who === 'learner'
          ? session.post([input], from as InputFrom | undefined)
          : session.override([input], from as string | undefined),
      );
    }
    session.step(STEP_SEC);
    outs.push(...session.drain());
  }
  const steps = session.stepCount;
  const elapsedSec = session.facts().elapsedSec as number;
  const archive = session.end(TEST_ENDED_AT);
  outs.push(...session.drain());
  const ended = outs.find((o) => o.type === 'ended');
  const log = archive.snapshot.log;
  return {
    archive,
    outs,
    accepted,
    steps,
    elapsedSec,
    labels: log.map((l) => l.label),
    refused: outs.filter((o) => o.type === 'refused'),
    overrideRefused: outs.filter((o) => o.type === 'override_refused'),
    told: outs.filter((o) => o.type === 'told'),
    marks: (actionId: string) => outs.filter((o) => o.type === 'action_marked' && o.actionId === actionId),
    status: (actionId: string) => archive.snapshot.actions.find((a) => a.actionId === actionId)?.status,
    inputLog: (ended && ended.type === 'ended' ? ended.inputLog : []) as InputLogEntry[],
  };
}

describe('a step of the case reported with one press', () => {
  it('parses, and anything malformed is dropped', () => {
    expect(learnerActionSchema.safeParse({ type: 'perform', what: 'preox' }).success).toBe(true);
    expect(learnerActionSchema.safeParse({ type: 'perform' }).success).toBe(false);
    expect(learnerActionSchema.safeParse({ type: 'perform', what: '' }).success).toBe(false);
  });

  it('goes in the session log under the pack’s name for it, and the rules see it', () => {
    const run = play([[5, 'learner', { type: 'perform', what: 'preox' }]]);
    expect(run.labels).toContain('Test step: preoxygenated');
    expect(run.status('preoxygenate')).toBe('done');
  });

  it('gets the scenario’s authored response when a rule answers it', () => {
    const run = play([[5, 'learner', { type: 'perform', what: 'incision_ready' }]]);
    expect(run.labels).toContain(event('surgical-incision').label);
  });

  it('is refused with a reason when the pack has no such step, and nothing is logged', () => {
    const quiet = play([]);
    const run = play([[5, 'learner', { type: 'perform', what: 'constructor' }]]);
    expect(run.refused).toHaveLength(1);
    expect(run.refused[0]).toMatchObject({ reason: 'this case has no step "constructor"' });
    expect(run.labels).toEqual(quiet.labels);
  });

  it('may not be looked for by a rule unless the pack lists it', () => {
    const raw = room();
    raw.director.detectors[0].done.where.what = 'unlisted';
    expect(errors(raw)).toMatch(/a rule looks for perform "unlisted", which is not in the pack's procedures/);
  });
});

describe('what the session is waiting for', () => {
  it('is told to a host that asks: each expected action not yet marked, and since when', () => {
    const session = new BrainSession(pack, { sessionId: 'TEST', mode: 'exam' });
    session.start();
    expect(session.openWindows()).toEqual([]);
    for (let i = 0; i < 20; i++) session.step(STEP_SEC);
    expect(session.openWindows().map((w) => w.actionId)).toEqual(['preoxygenate', 'administer-vasopressor']);
    session.post([{ type: 'perform', what: 'preox' }]);
    for (let i = 0; i < 20; i++) session.step(STEP_SEC);
    expect(session.openWindows().map((w) => w.actionId)).toEqual(['administer-vasopressor']);
    session.override([{ type: 'mark_action', actionId: 'administer-vasopressor', status: 'missed' }]);
    for (let i = 0; i < 5; i++) session.step(STEP_SEC);
    expect(session.openWindows()).toEqual([]);
  });
});

describe('where an input came from', () => {
  const press = { type: 'perform', what: 'preox' };

  it('is kept in the input log beside the action', () => {
    const run = play([[5, 'learner', press, { via: 'touch', by: 'tablet-1' }]]);
    expect(run.inputLog).toEqual([{ step: 50, action: press, via: 'touch', by: 'tablet-1' }]);
  });

  it('is left out of the log when the host does not say, so a log reads as it did before', () => {
    const run = play([[5, 'learner', press]]);
    expect(run.inputLog).toEqual([{ step: 50, action: press }]);
  });

  it('is dropped when it does not fit, and the action still counts', () => {
    const run = play([[5, 'learner', press, { via: 'telepathy' } as unknown as InputFrom]]);
    expect(run.inputLog).toEqual([{ step: 50, action: press }]);
    expect(run.status('preoxygenate')).toBe('done');
  });

  it('decides nothing: the record is the same whoever sent it', () => {
    const plain = play([[5, 'learner', press]]);
    const touched = play([[5, 'learner', press, { via: 'touch', by: 'tablet-1' }]]);
    expect(JSON.stringify(touched.archive)).toBe(JSON.stringify(plain.archive));
  });
});

describe('a line the director gives to one of the cast', () => {
  it('names who said it, to the client and in the session log', () => {
    const run = play([[5, 'learner', { type: 'perform', what: 'incision_ready' }]]);
    expect(run.told).toEqual([expect.objectContaining({ say: 'TEST LINE', speaker: 'surgeon' })]);
    expect(run.labels).toContain('Surgeon: TEST LINE');
  });

  it('leaves an answer nobody is named for as it was', () => {
    const run = play([[5, 'learner', { type: 'ask', what: 'test_question' }]]);
    expect(run.told).toHaveLength(1);
    expect(run.told[0]).not.toHaveProperty('speaker');
    expect(run.labels).toContain('Told: TEST ANSWER');
  });

  it('names who gave an answer the same way, when the pack gives the answer to one of the cast', () => {
    const raw = room();
    raw.director.reactions[2].do = [{ tell: 'TEST ANSWER', speaker: 'surgeon' }];
    const run = play([[5, 'learner', { type: 'ask', what: 'test_question' }]], 60, load(raw));
    expect(run.told).toEqual([expect.objectContaining({ say: 'TEST ANSWER', speaker: 'surgeon' })]);
    expect(run.labels).toContain('Surgeon: TEST ANSWER');
    expect(run.labels).not.toContain('Told: TEST ANSWER');
    // The question is logged as it always was; only whose answer it is has changed.
    expect(run.labels[run.labels.indexOf('Surgeon: TEST ANSWER') - 1]).toBe('Asked: test question');
  });

  it('may not go to someone the pack’s cast does not list', () => {
    const raw = room();
    raw.director.reactions[1].do = [{ tell: 'TEST LINE', speaker: 'anesthetist' }];
    expect(errors(raw)).toMatch(/a rule gives a line to "anesthetist", who is not in the pack's cast/);
  });
});

describe('what an instructor can overrule', () => {
  it('parses, and anything malformed is dropped', () => {
    expect(facultyActionSchema.safeParse({ type: 'fire_event', eventId: 'x' }).success).toBe(true);
    expect(facultyActionSchema.safeParse({ type: 'mark_action', actionId: 'x', status: 'pending' }).success).toBe(false);
    expect(facultyActionSchema.safeParse({ type: 'set_vital', key: 'hr', value: 0 }).success).toBe(false);
    expect(play([[5, 'instructor', { type: 'set_vital', key: 'hr', value: 0 }]]).accepted).toEqual([0]);
  });

  it('is never accepted where a learner’s action is', () => {
    const run = play([[5, 'learner', { type: 'fire_event', eventId: 'worsening-hypotension' }]]);
    expect(run.accepted).toEqual([0]);
    expect(run.labels).not.toContain(event('worsening-hypotension').label);
    expect(run.inputLog).toEqual([]);
  });

  it('fires one of the scenario’s authored events, and the record says an instructor did', () => {
    const fall = event('post-induction-hypotension');
    const rampSec = Math.max(...fall.effects.map((e) => (e.afterSec ?? 0) + (e.overSec ?? 0)));
    const run = play([[5, 'instructor', { type: 'fire_event', eventId: fall.id }, 'dr-test']], 5 + rampSec + 5);
    const at = run.labels.indexOf('Instructor override');
    expect(at).toBeGreaterThan(-1);
    expect(run.labels[at + 1]).toBe(fall.label);
    // The scenario's own targets, once its own ramp has run.
    expect(run.archive.snapshot.vitals).toMatchObject(fall.effects[0].vitals!);
    expect(map(run.archive.snapshot.vitals)).toBeLessThan(65);
    expect(run.inputLog).toEqual([{ step: 50, override: { type: 'fire_event', eventId: fall.id }, by: 'dr-test' }]);
  });

  it('moves the case to a phase', () => {
    const run = play([[5, 'instructor', { type: 'set_phase', phaseId: 'maintenance' }]]);
    expect(run.archive.snapshot.phaseId).toBe('maintenance');
    expect(run.labels).toContain(`Phase: ${phase('maintenance').label}`);
  });

  it('is refused with a reason for something the scenario does not have, or a phase the case is in', () => {
    const quiet = play([]);
    const run = play([
      [5, 'instructor', { type: 'fire_event', eventId: 'no-such-event' }],
      [6, 'instructor', { type: 'set_phase', phaseId: 'no-such-phase' }],
      [7, 'instructor', { type: 'set_phase', phaseId: pack.scenario.phases[0].id }],
      [8, 'instructor', { type: 'mark_action', actionId: 'no-such-action', status: 'done' }],
    ]);
    expect(run.overrideRefused.map((o) => o.type === 'override_refused' && o.reason)).toEqual([
      'this case has no event "no-such-event"',
      'this case has no phase "no-such-phase"',
      `the case is already in "${pack.scenario.phases[0].label}"`,
      'this case has no expected action "no-such-action"',
    ]);
    expect(run.labels).toEqual(quiet.labels);
  });
});

describe('an instructor’s mark', () => {
  const vasopressor = { type: 'drug', agent: 'phenylephrine', doseMg: 0.1 };

  it('goes in the record as the engine writes a mark, and is reported', () => {
    const run = play([[5, 'instructor', { type: 'mark_action', actionId: 'administer-vasopressor', status: 'delayed' }]]);
    expect(run.status('administer-vasopressor')).toBe('delayed');
    const marks = run.marks('administer-vasopressor');
    expect(marks).toEqual([expect.objectContaining({ status: 'delayed' })]);
    expect(marks[0].type === 'action_marked' && marks[0].atSec).toBeCloseTo(5, 6);
    expect(run.labels).toContain(expected('administer-vasopressor').label);
  });

  it('stands: the rules do not mark the action again', () => {
    const run = play([
      [5, 'instructor', { type: 'mark_action', actionId: 'administer-vasopressor', status: 'missed' }],
      [10, 'learner', vasopressor],
    ]);
    expect(run.status('administer-vasopressor')).toBe('missed');
    expect(run.marks('administer-vasopressor')).toHaveLength(1);
  });

  it('replaces a mark the rules already gave', () => {
    const run = play([
      [5, 'learner', vasopressor],
      [10, 'instructor', { type: 'mark_action', actionId: 'administer-vasopressor', status: 'incorrect' }],
    ]);
    expect(run.marks('administer-vasopressor').map((m) => m.type === 'action_marked' && m.status)).toEqual([
      'done',
      'incorrect',
    ]);
    expect(run.status('administer-vasopressor')).toBe('incorrect');
  });
});

describe('an instructor taking a mark back', () => {
  const vasopressor = { type: 'drug', agent: 'phenylephrine', doseMg: 0.1 };
  const ACTION = 'administer-vasopressor';
  const mark = (status: string) => ({ type: 'mark_action', actionId: ACTION, status });
  const clear = { type: 'clear_mark', actionId: ACTION };
  const label = expected(ACTION).label;
  const statuses = (run: ReturnType<typeof play>) => run.marks(ACTION).map((m) => m.type === 'action_marked' && m.status);
  /** The log's lines about the action, each as the engine wrote it. */
  const lines = (run: ReturnType<typeof play>) =>
    run.archive.snapshot.log.filter((l) => l.kind === 'action' && l.label === label).map((l) => l.detail);
  const reasons = (run: ReturnType<typeof play>) => run.overrideRefused.map((o) => o.type === 'override_refused' && o.reason);

  it('parses as an action of its own; a mark of "pending" still does not, and a learner cannot send it', () => {
    expect(facultyActionSchema.safeParse(clear).success).toBe(true);
    expect(facultyActionSchema.safeParse({ type: 'clear_mark' }).success).toBe(false);
    expect(facultyActionSchema.safeParse({ type: 'clear_mark', actionId: '' }).success).toBe(false);
    expect(facultyActionSchema.safeParse({ type: 'mark_action', actionId: ACTION, status: 'pending' }).success).toBe(false);
    expect(learnerActionSchema.safeParse(clear).success).toBe(false);
    expect(play([[5, 'learner', clear]]).accepted).toEqual([0]);
  });

  it('the rules’ own mark, cleared, stays cleared: they do not mark the action again, and it ends missed', () => {
    const run = play([
      [5, 'learner', vasopressor],
      [10, 'instructor', clear, 'dr-test'],
      [15, 'learner', vasopressor],
    ]);
    expect(statuses(run)).toEqual(['done', 'pending']);
    expect(run.status(ACTION)).toBe('missed');
    // In the log: an instructor did it, then a line of the mark's own kind.
    expect(lines(run)).toEqual(['done', 'mark cleared (was done)']);
    const at = run.archive.snapshot.log.findIndex((l) => l.detail === 'mark cleared (was done)');
    expect(run.archive.snapshot.log[at - 1].label).toBe('Instructor override');
    expect(run.archive.snapshot.log[at].t).toBe(run.archive.snapshot.log[at - 1].t);
    expect(run.inputLog[1]).toEqual({ step: 100, override: clear, by: 'dr-test' });
    // Nothing is taken from the score for it that a missed action does not lose.
    const never = play([]);
    expect(run.archive.score).toEqual(never.archive.score);
  });

  it('the instructor’s own mark, cleared before the learners act, goes back to the rules, which mark it when they do', () => {
    const run = play([
      [5, 'instructor', mark('missed')],
      [8, 'instructor', clear],
      [12, 'learner', vasopressor],
    ]);
    expect(statuses(run)).toEqual(['missed', 'pending', 'done']);
    expect(run.status(ACTION)).toBe('done');
    expect(lines(run)).toEqual(['missed', 'mark cleared (was missed)', 'done']);
  });

  it('the instructor’s own mark, cleared after the learners acted, brings the verdict the rules reached meanwhile, once', () => {
    const run = play([
      [5, 'instructor', mark('missed')],
      [8, 'learner', vasopressor],
      [12, 'instructor', clear],
      [20, 'learner', vasopressor],
    ]);
    expect(statuses(run)).toEqual(['missed', 'pending', 'done']);
    expect(run.status(ACTION)).toBe('done');
    // The clearing first, then the rules' mark, on the same step.
    expect(lines(run)).toEqual(['missed', 'mark cleared (was missed)', 'done']);
    const [, cleared, handedOver] = run.marks(ACTION);
    expect(cleared.type === 'action_marked' && cleared.atSec).toBeCloseTo(12, 6);
    expect(handedOver.type === 'action_marked' && handedOver.atSec).toBeCloseTo(12, 6);
    // Judged when the learners acted, not when the mark was cleared.
    expect(handedOver.type === 'action_marked' && handedOver.countedAtSec).toBeCloseTo(8.1, 6);
  });

  it('the instructor’s mark over a mark of the rules’, cleared, leaves the action unmarked: the rules had judged it', () => {
    const run = play([
      [5, 'learner', vasopressor],
      [8, 'instructor', mark('incorrect')],
      [10, 'instructor', clear],
      [15, 'learner', vasopressor],
    ]);
    expect(statuses(run)).toEqual(['done', 'incorrect', 'pending']);
    expect(run.status(ACTION)).toBe('missed');
    expect(lines(run)).toEqual(['done', 'incorrect', 'mark cleared (was incorrect)']);
  });

  it('says whether the rules have judged an action, for a host to tell an instructor what a clearing will do', () => {
    const session = new BrainSession(pack, { sessionId: 'TEST', mode: 'exam' });
    const steps = (n: number) => {
      for (let i = 0; i < n; i++) session.step(STEP_SEC);
    };
    session.start();
    steps(10);
    expect(session.judged(ACTION)).toBe(false);
    session.override([mark('missed')]);
    session.post([vasopressor]);
    steps(10);
    // Reached under the instructor's mark, and not handed over.
    expect(session.judged(ACTION)).toBe(false);
    session.override([clear]);
    steps(1);
    expect(session.judged(ACTION)).toBe(true);
    expect(session.judged('no-such-action')).toBe(false);
  });

  it('is refused with nothing written for an action the case does not have, and for one that is not marked', () => {
    const quiet = play([]);
    const run = play([
      [5, 'instructor', { type: 'clear_mark', actionId: 'no-such-action' }],
      [6, 'instructor', clear],
    ]);
    expect(reasons(run)).toEqual(['this case has no expected action "no-such-action"', `"${label}" is not marked`]);
    expect(run.labels).toEqual(quiet.labels);
    expect(run.marks(ACTION)).toEqual([]);
    // Refused, and still in the record: it is refused again when the record is run again.
    expect(run.inputLog.map((e) => e.step)).toEqual([50, 60]);

    const twice = play([
      [5, 'instructor', mark('done')],
      [8, 'instructor', clear],
      [9, 'instructor', clear],
    ]);
    expect(reasons(twice)).toEqual([`"${label}" is not marked`]);
    expect(lines(twice)).toEqual(['done', 'mark cleared (was done)']);
  });

  it('is carried out at once while the clock is held, and the clock stays held', () => {
    const session = new BrainSession(pack, { sessionId: 'TEST', mode: 'exam' });
    session.start();
    session.post([vasopressor]);
    for (let i = 0; i < 50; i++) session.step(STEP_SEC);
    session.override([{ type: 'pause' }]);
    session.drain();
    session.override([clear], 'dr-test');
    const outs = session.drain();
    expect(outs).toEqual([
      expect.objectContaining({ type: 'action_marked', actionId: ACTION, status: 'pending' }),
      expect.objectContaining({ type: 'snapshot' }),
    ]);
    const told = outs[1].type === 'snapshot' ? outs[1].snapshot : undefined;
    expect(told?.status).toBe('paused');
    expect(told?.actions.find((a) => a.actionId === ACTION)?.status).toBe('pending');
    expect(session.inputs().at(-1)).toEqual({ step: 50, override: clear, by: 'dr-test' });
  });

  it('before the start there is nothing to clear: it is refused, the case is not started, and the record says it was sent then', () => {
    const session = new BrainSession(pack, { sessionId: 'TEST', mode: 'exam' });
    session.override([clear]);
    const outs = session.drain();
    expect(outs[0]).toMatchObject({ type: 'override_refused', reason: `"${label}" is not marked` });
    expect(session.snapshot().status).toBe('idle');
    expect(session.inputs()).toEqual([{ step: 0, override: clear, beforeStart: true }]);
    expect(session.snapshot().log.map((l) => l.label)).not.toContain('Instructor override');
  });

  it('is refused once the session has ended', () => {
    const session = new BrainSession(pack, { sessionId: 'TEST', mode: 'exam' });
    session.start();
    session.override([mark('done')]);
    session.step(STEP_SEC);
    session.end(TEST_ENDED_AT);
    session.drain();
    session.override([clear]);
    expect(session.drain()).toEqual([expect.objectContaining({ type: 'override_refused', reason: 'the session has ended' })]);
    expect(session.snapshot().actions.find((a) => a.actionId === ACTION)?.status).toBe('done');
  });

  it('while the rules only suggest: a verdict reached under the mark is offered once, and marks when it is accepted', () => {
    const script: Move[] = [
      [0, 'instructor', { type: 'set_rules', level: 'suggest' }],
      [5, 'instructor', mark('missed')],
      [8, 'learner', vasopressor],
      [12, 'instructor', clear],
      [20, 'learner', vasopressor],
    ];
    const offered = play(script);
    const suggestions = offered.outs.flatMap((o) => (o.type === 'suggested' ? [o.suggestion] : []));
    expect(suggestions.map((s) => s.what)).toEqual([{ kind: 'mark', actionId: ACTION, status: 'done', countedAtSec: expect.closeTo(8.1, 6) }]);
    expect(suggestions[0].atSec).toBeCloseTo(12, 6);
    expect(statuses(offered)).toEqual(['missed', 'pending']);
    expect(offered.status(ACTION)).toBe('missed');

    const accepted = play([...script, [25, 'instructor', { type: 'accept_suggestion', id: suggestions[0].id }]]);
    expect(statuses(accepted)).toEqual(['missed', 'pending', 'done']);
    expect(accepted.status(ACTION)).toBe('done');
  });

  it('while the rules only suggest: a suggestion passed over is not offered again when a later mark is cleared', () => {
    const first = play([
      [0, 'instructor', { type: 'set_rules', level: 'suggest' }],
      [5, 'learner', vasopressor],
    ]);
    const [suggestion] = first.outs.flatMap((o) => (o.type === 'suggested' ? [o.suggestion] : []));
    expect(suggestion.what).toMatchObject({ kind: 'mark', actionId: ACTION, status: 'done' });
    const run = play([
      [0, 'instructor', { type: 'set_rules', level: 'suggest' }],
      [5, 'learner', vasopressor],
      [7, 'instructor', { type: 'dismiss_suggestion', id: suggestion.id }],
      [9, 'instructor', mark('missed')],
      [12, 'instructor', clear],
      [15, 'learner', vasopressor],
    ]);
    expect(run.outs.filter((o) => o.type === 'suggested')).toHaveLength(1);
    expect(statuses(run)).toEqual(['missed', 'pending']);
    expect(run.status(ACTION)).toBe('missed');
  });

  it('while the rules are manual, nothing is marked by them before the clearing or after', () => {
    const run = play([
      [0, 'instructor', { type: 'set_rules', level: 'manual' }],
      [5, 'instructor', mark('missed')],
      [8, 'learner', vasopressor],
      [12, 'instructor', clear],
      [20, 'learner', vasopressor],
    ]);
    expect(statuses(run)).toEqual(['missed', 'pending']);
    expect(run.outs.filter((o) => o.type === 'suggested')).toEqual([]);
    expect(run.status(ACTION)).toBe('missed');
  });

  it('a session with marks taken back in it is reproduced exactly from its input log', () => {
    const script: Move[] = [
      // The rules' mark, cleared while the clock runs.
      [3, 'learner', { type: 'perform', what: 'preox' }, { via: 'touch', by: 'tablet-1' }],
      [6, 'instructor', { type: 'clear_mark', actionId: 'preoxygenate' }, 'dr-test'],
      // The instructor's, cleared while the clock is held: the rules' verdict comes then.
      [8, 'instructor', mark('incorrect'), 'dr-test'],
      [10, 'learner', vasopressor, { via: 'touch', by: 'tablet-2' }],
      [20, 'instructor', { type: 'pause' }, 'dr-test'],
      [25, 'instructor', clear, 'dr-test'],
      // Refused: nothing is marked on it; and one the case does not have.
      [27, 'instructor', { type: 'clear_mark', actionId: 'reassess-response' }],
      [30, 'instructor', { type: 'resume' }, 'dr-test'],
      [35, 'instructor', { type: 'clear_mark', actionId: 'no-such-action' }],
      [40, 'learner', { type: 'perform', what: 'preox' }],
    ];
    const run = play(script, 60);
    expect(run.status('preoxygenate')).toBe('missed');
    expect(run.status(ACTION)).toBe('done');
    expect(reasons(run)).toHaveLength(2);
    expect(run.inputLog.filter((e) => 'override' in e && e.override.type === 'clear_mark')).toHaveLength(4);
    const again = replaySession({ pack, inputLog: run.inputLog, totalSteps: run.steps });
    expect(JSON.stringify(again.archive)).toBe(JSON.stringify(run.archive));
    expect(again.inputLog).toEqual(run.inputLog);
    const uneven = replaySession({
      pack,
      inputLog: run.inputLog,
      totalSteps: run.steps,
      hostDt: (call) => (call % 3 === 0 ? STEP_SEC : STEP_SEC / 2),
    });
    expect(JSON.stringify(uneven.archive)).toBe(JSON.stringify(run.archive));
    const valid = validateArchivedSession(JSON.parse(JSON.stringify(run.archive)));
    expect(valid.ok, valid.ok ? '' : valid.errors.join('; ')).toBe(true);
  });
});

describe('holding the clock', () => {
  it('stops the case where it stands and lets it run on from there', () => {
    const run = play(
      [
        [10, 'instructor', { type: 'pause' }],
        [30, 'instructor', { type: 'resume' }],
      ],
      60,
    );
    // Sixty seconds of the host's time, twenty of them held.
    expect(run.elapsedSec).toBeCloseTo(40, 6);
    expect(run.labels).toEqual(expect.arrayContaining(['Scenario paused', 'Scenario resumed']));
    expect(run.inputLog).toEqual([
      { step: 100, override: { type: 'pause' } },
      { step: 100, override: { type: 'resume' } },
    ]);
  });

  it('tells the monitor at once, since no step is taken while it is held', () => {
    const session = new BrainSession(pack, { sessionId: 'TEST', mode: 'exam' });
    session.start();
    session.step(STEP_SEC);
    session.drain();
    session.override([{ type: 'pause' }]);
    const outs = session.drain();
    expect(outs).toEqual([expect.objectContaining({ type: 'snapshot' })]);
    expect(outs[0].type === 'snapshot' && outs[0].snapshot.status).toBe('paused');
  });

  it('keeps what the learner does meanwhile for when it runs again', () => {
    const run = play([
      [10, 'instructor', { type: 'pause' }],
      [20, 'learner', { type: 'perform', what: 'preox' }],
      [30, 'instructor', { type: 'resume' }],
    ]);
    expect(run.status('preoxygenate')).toBe('done');
    expect(run.inputLog.map((e) => e.step)).toEqual([100, 100, 100]);
  });

  it('is refused when there is nothing to hold or to let go', () => {
    const run = play([
      [5, 'instructor', { type: 'resume' }],
      [10, 'instructor', { type: 'pause' }],
      [11, 'instructor', { type: 'pause' }],
      [12, 'instructor', { type: 'resume' }],
    ]);
    expect(run.overrideRefused.map((o) => o.type === 'override_refused' && o.reason)).toEqual([
      'the session is not paused',
      'the session is not running',
    ]);
    expect(run.inputLog).toHaveLength(2);
  });
});

describe('a session an instructor steered', () => {
  const script: Move[] = [
    [3, 'learner', { type: 'perform', what: 'preox' }, { via: 'touch', by: 'tablet-1' }],
    [5, 'instructor', { type: 'fire_event', eventId: 'post-induction-hypotension' }, 'dr-test'],
    [20, 'instructor', { type: 'pause' }, 'dr-test'],
    [25, 'learner', { type: 'drug', agent: 'phenylephrine', doseMg: 0.1 }, { via: 'touch', by: 'tablet-2' }],
    [40, 'instructor', { type: 'resume' }, 'dr-test'],
    [45, 'instructor', { type: 'set_phase', phaseId: 'maintenance' }],
    [46, 'instructor', { type: 'mark_action', actionId: 'reassess-response', status: 'done' }],
    [47, 'instructor', { type: 'fire_event', eventId: 'no-such-event' }],
    [50, 'learner', { type: 'perform', what: 'incision_ready' }],
  ];

  it('is reproduced exactly from its input log, whatever the frame times', () => {
    const run = play(script, 90);
    const again = replaySession({ pack, inputLog: run.inputLog, totalSteps: run.steps });
    expect(JSON.stringify(again.archive)).toBe(JSON.stringify(run.archive));
    expect(again.inputLog).toEqual(run.inputLog);
    const uneven = replaySession({
      pack,
      inputLog: run.inputLog,
      totalSteps: run.steps,
      hostDt: (call) => (call % 3 === 0 ? STEP_SEC : STEP_SEC / 2),
    });
    expect(JSON.stringify(uneven.archive)).toBe(JSON.stringify(run.archive));
  });

  it('produces a record the app’s own archive code accepts', () => {
    const run = play(script, 90);
    const valid = validateArchivedSession(JSON.parse(JSON.stringify(run.archive)));
    expect(valid.ok, valid.ok ? '' : valid.errors.join('; ')).toBe(true);
  });
});

describe('an instructor and a patient that computes its own vitals', () => {
  /** A stand-in for a physiology model: it owns the systolic pressure. */
  const owning: PatientKind = {
    id: 'owning',
    ownedVitals: ['sbp'],
    usesFormulary: false,
    parseSpec: (raw) => ({ ok: true, spec: raw }),
    create: (): Patient => ({
      apply: () => ({}),
      step: () => undefined,
      project: () => ({ vitals: { sbp: 120 } }),
      facts: () => ({}),
      traceSample: () => ({}),
      glotticExposure: () => 0,
    }),
  };

  it('may not fire an authored event that writes one of them: it would be gone on the next step', () => {
    const { formulary: _none, ...rest } = room();
    const model = load({ ...rest, patient: 'owning', director: { end: rest.director.end } }, [owning]);
    const run = play([[5, 'instructor', { type: 'fire_event', eventId: 'post-induction-hypotension' }]], 30, model);
    expect(run.overrideRefused).toEqual([
      expect.objectContaining({ reason: expect.stringMatching(/sets sbp, which the owning patient computes/) }),
    ]);
    expect(run.labels).not.toContain('Instructor override');
  });
});

/**
 * A stand-in for a patient that can be told things: it owns the heart rate,
 * adds a made-up amount to it for each "nudge", shows a rhythm of its
 * own when it is told "collapse" and "recover", a capnogram shape of
 * its own when it is told "leak" and "sealed", and an ECG shape of its
 * own when it is told "ischemic" (an ST depression in both leads, at once
 * or over the seconds given), "peaked" (the T wave) and "settled" (not
 * physiology).
 */
function telltalePatient(): PatientKind {
  return {
    id: 'telltale',
    ownedVitals: ['hr'],
    usesFormulary: false,
    parseSpec: (raw) => ({ ok: true, spec: raw }),
    signalNames: () => ['nudge', 'collapse', 'recover', 'leak', 'sealed', 'ischemic', 'peaked', 'settled'],
    create: (): Patient => {
      let nudged = 0;
      let rhythm: 'pea' | 'sinus' | undefined;
      let capnoShape: 'leak' | 'normal' | undefined;
      let ecg: { ecg: EcgMorphology; ecgOverSec?: number } | undefined;
      return {
        apply: () => ({}),
        step: () => undefined,
        project: () => {
          const shown = rhythm;
          const shape = capnoShape;
          // Given on the step it changes, and not again.
          rhythm = undefined;
          capnoShape = undefined;
          const complexes = ecg;
          ecg = undefined;
          return { vitals: { hr: 60 + nudged }, ...(shown ? { rhythm: shown } : {}), ...(shape ? { capnoShape: shape } : {}), ...(complexes ?? {}) };
        },
        facts: () => ({ nudged }),
        traceSample: () => ({ nudged }),
        glotticExposure: () => 0,
        signal: (name, value) => {
          if (name === 'nudge') nudged += value ?? 10;
          else if (name === 'leak' || name === 'sealed') capnoShape = name === 'leak' ? 'leak' : 'normal';
          else if (name === 'ischemic') ecg = { ecg: { stMm: -2, stV5Mm: -2 }, ...(value ? { ecgOverSec: value } : {}) };
          else if (name === 'peaked') ecg = { ecg: { tWave: 'peaked' } };
          else if (name === 'settled') ecg = { ecg: { stMm: 0, stV5Mm: 0, tWave: 'normal' } };
          else rhythm = name === 'collapse' ? 'pea' : 'sinus';
        },
      };
    },
  };
}

describe('an instructor telling the patient something has happened', () => {
  const { formulary: _none, ...rest } = room();
  const told = load({ ...rest, id: 'test-room-telltale', patient: 'telltale', director: { end: rest.director.end } }, [telltalePatient()]);
  const rhythmLines = (labels: string[]) => labels.filter((l) => l.startsWith('Rhythm'));
  const shapeLines = (labels: string[]) => labels.filter((l) => l.startsWith('CO₂ waveform'));
  const ecgLines = (labels: string[]) => labels.filter((l) => l.startsWith('ST ') || l.startsWith('T wave'));

  it('parses with a name, and a value when there is one', () => {
    expect(facultyActionSchema.safeParse({ type: 'signal', name: 'nudge' }).success).toBe(true);
    expect(facultyActionSchema.safeParse({ type: 'signal', name: 'nudge', value: 25 }).success).toBe(true);
    expect(facultyActionSchema.safeParse({ type: 'signal' }).success).toBe(false);
    expect(facultyActionSchema.safeParse({ type: 'signal', name: 'nudge', value: Number.NaN }).success).toBe(false);
    // Never a learner action.
    expect(learnerActionSchema.safeParse({ type: 'signal', name: 'nudge' }).success).toBe(false);
  });

  it('reaches the patient, which answers, and the log says an instructor did it', () => {
    const run = play(
      [
        [5, 'instructor', { type: 'signal', name: 'nudge' }, 'dr-test'],
        [8, 'instructor', { type: 'signal', name: 'nudge', value: 25 }],
      ],
      20,
      told,
    );
    expect(run.accepted).toEqual([1, 1]);
    expect(run.archive.snapshot.vitals.hr).toBe(95);
    const at = run.labels.indexOf('Instructor override');
    expect(run.labels[at + 1]).toBe('Patient: nudge');
    expect(run.inputLog).toEqual([
      { step: 50, override: { type: 'signal', name: 'nudge' }, by: 'dr-test' },
      { step: 80, override: { type: 'signal', name: 'nudge', value: 25 } },
    ]);
  });

  it('is refused for a name the patient does not take, and for a patient that takes none', () => {
    const quiet = play([], 20, told);
    const run = play([[5, 'instructor', { type: 'signal', name: 'prod' }]], 20, told);
    expect(run.overrideRefused.map((o) => o.type === 'override_refused' && o.reason)).toEqual([`this case's telltale patient does not take "prod"`]);
    expect(run.labels).toEqual(quiet.labels);
    const scripted = play([[5, 'instructor', { type: 'signal', name: 'nudge' }]]);
    expect(scripted.overrideRefused.map((o) => o.type === 'override_refused' && o.reason)).toEqual(['a scripted patient takes no signals']);
    expect(scripted.labels).not.toContain('Instructor override');
  });

  it('is reproduced exactly from the input log', () => {
    const run = play(
      [
        [5, 'instructor', { type: 'signal', name: 'nudge', value: 7 }],
        [9, 'instructor', { type: 'signal', name: 'collapse' }],
      ],
      20,
      told,
    );
    const again = replaySession({ pack: told, inputLog: run.inputLog, totalSteps: run.steps });
    expect(JSON.stringify(again.archive)).toBe(JSON.stringify(run.archive));
  });

  it('a patient shows a rhythm on the step it changes it, once, and no rate comes with it', () => {
    const before = play([], 20, told);
    expect(rhythmLines(before.labels)).toEqual([]);
    const down = play([[5, 'instructor', { type: 'signal', name: 'collapse' }]], 20, told);
    expect(down.archive.snapshot.vitals.rhythm).toBe('pea');
    expect(rhythmLines(down.labels)).toHaveLength(1);
    // The heart rate is still the patient's own.
    expect(down.archive.snapshot.vitals.hr).toBe(60);
    const back = play(
      [
        [5, 'instructor', { type: 'signal', name: 'collapse' }],
        [12, 'instructor', { type: 'signal', name: 'recover' }],
      ],
      20,
      told,
    );
    expect(back.archive.snapshot.vitals.rhythm).toBe('sinus');
    expect(rhythmLines(back.labels)).toHaveLength(2);
  });

  it('a patient that says nothing about the rhythm leaves it to the scenario', () => {
    const run = play([[5, 'instructor', { type: 'signal', name: 'nudge' }]], 20, told);
    expect(run.archive.snapshot.vitals.rhythm).toBe(play([], 20, told).archive.snapshot.vitals.rhythm);
    expect(rhythmLines(run.labels)).toEqual([]);
  });

  it('a patient shows a capnogram shape on the step it changes it, once, and nothing else moves', () => {
    const before = play([], 20, told);
    expect(shapeLines(before.labels)).toEqual([]);
    const leaking = play([[5, 'instructor', { type: 'signal', name: 'leak' }]], 20, told);
    expect(leaking.archive.snapshot.vitals.capnoShape).toBe('leak');
    expect(shapeLines(leaking.labels)).toEqual(['CO₂ waveform → Cuff / circuit leak']);
    // The rhythm and the numbers are as they were.
    expect(leaking.archive.snapshot.vitals.rhythm).toBe(before.archive.snapshot.vitals.rhythm);
    expect(leaking.archive.snapshot.vitals.hr).toBe(60);
    expect(leaking.archive.snapshot.vitals.etco2).toBe(before.archive.snapshot.vitals.etco2);
    const back = play(
      [
        [5, 'instructor', { type: 'signal', name: 'leak' }],
        [12, 'instructor', { type: 'signal', name: 'sealed' }],
      ],
      20,
      told,
    );
    expect(back.archive.snapshot.vitals.capnoShape ?? 'normal').toBe('normal');
    expect(shapeLines(back.labels)).toHaveLength(2);
  });

  it('a patient that shows the shape the monitor already has writes nothing', () => {
    // "sealed" asks for the normal shape, which is what the scenario starts with.
    const run = play([[5, 'instructor', { type: 'signal', name: 'sealed' }]], 20, told);
    expect(shapeLines(run.labels)).toEqual([]);
  });

  it('an instructor who changes the shape afterwards is not overruled: the patient says it once', () => {
    const run = play(
      [
        [5, 'instructor', { type: 'signal', name: 'leak' }],
        [9, 'instructor', { type: 'command', command: { name: 'set_capno_shape', shape: 'cardiogenic' } }],
      ],
      20,
      told,
    );
    expect(run.archive.snapshot.vitals.capnoShape).toBe('cardiogenic');
  });

  it('a shape the patient showed is reproduced exactly from the input log', () => {
    const run = play(
      [
        [5, 'instructor', { type: 'signal', name: 'leak' }],
        [12, 'instructor', { type: 'signal', name: 'sealed' }],
      ],
      20,
      told,
    );
    const again = replaySession({ pack: told, inputLog: run.inputLog, totalSteps: run.steps });
    expect(JSON.stringify(again.archive)).toBe(JSON.stringify(run.archive));
  });

  it('a patient shows an ECG shape on the step it changes it, once, and nothing else moves', () => {
    const before = play([], 20, told);
    expect(ecgLines(before.labels)).toEqual([]);
    expect(before.archive.snapshot.vitals.ecg).toMatchObject({ stMm: 0, stV5Mm: 0, tWave: 'normal' });
    const ischemic = play([[5, 'instructor', { type: 'signal', name: 'ischemic' }]], 20, told);
    expect(ischemic.archive.snapshot.vitals.ecg).toMatchObject({ stMm: -2, stV5Mm: -2, tWave: 'normal' });
    // One line a lead, on the step it changed, and none after.
    expect(ecgLines(ischemic.labels)).toEqual(['ST II → −2.0 mm', 'ST V5 → −2.0 mm']);
    // The rhythm, the capnogram and the numbers are as they were.
    expect(ischemic.archive.snapshot.vitals.rhythm).toBe(before.archive.snapshot.vitals.rhythm);
    expect(ischemic.archive.snapshot.vitals.capnoShape).toBe(before.archive.snapshot.vitals.capnoShape);
    expect(ischemic.archive.snapshot.vitals.hr).toBe(60);
    const back = play(
      [
        [5, 'instructor', { type: 'signal', name: 'ischemic' }],
        [12, 'instructor', { type: 'signal', name: 'settled' }],
      ],
      20,
      told,
    );
    expect(back.archive.snapshot.vitals.ecg).toMatchObject({ stMm: 0, stV5Mm: 0 });
    expect(ecgLines(back.labels)).toHaveLength(4);
  });

  it('only the fields a patient gives change: the T wave by itself leaves the ST segment alone', () => {
    const run = play(
      [
        [5, 'instructor', { type: 'signal', name: 'ischemic' }],
        [9, 'instructor', { type: 'signal', name: 'peaked' }],
      ],
      20,
      told,
    );
    expect(run.archive.snapshot.vitals.ecg).toMatchObject({ stMm: -2, stV5Mm: -2, tWave: 'peaked' });
    expect(ecgLines(run.labels)).toEqual(['ST II → −2.0 mm', 'ST V5 → −2.0 mm', 'T wave → Peaked']);
  });

  it('given a time, the ST level moves there over it', () => {
    const run = play([[5, 'instructor', { type: 'signal', name: 'ischemic', value: 20 }]], 15, told);
    // Ten of the twenty seconds have passed: half way.
    expect(run.archive.snapshot.vitals.ecg?.stMm).toBeCloseTo(-1, 1);
    expect(play([[5, 'instructor', { type: 'signal', name: 'ischemic', value: 20 }]], 30, told).archive.snapshot.vitals.ecg?.stMm).toBe(-2);
  });

  it('a patient that shows the ECG shape the monitor already has writes nothing', () => {
    // "settled" asks for the normal shape, which is what the scenario starts with.
    expect(ecgLines(play([[5, 'instructor', { type: 'signal', name: 'settled' }]], 20, told).labels)).toEqual([]);
  });

  it('an instructor who changes the ECG afterwards is not overruled: the patient says it once', () => {
    const run = play(
      [
        [5, 'instructor', { type: 'signal', name: 'ischemic' }],
        [9, 'instructor', { type: 'command', command: { name: 'set_ecg', patch: { stMm: 1 } } }],
      ],
      20,
      told,
    );
    expect(run.archive.snapshot.vitals.ecg).toMatchObject({ stMm: 1, stV5Mm: -2 });
  });

  it('an ECG shape the patient showed is reproduced exactly from the input log', () => {
    const run = play(
      [
        [5, 'instructor', { type: 'signal', name: 'ischemic', value: 8 }],
        [14, 'instructor', { type: 'signal', name: 'settled' }],
      ],
      20,
      told,
    );
    const again = replaySession({ pack: told, inputLog: run.inputLog, totalSteps: run.steps });
    expect(JSON.stringify(again.archive)).toBe(JSON.stringify(run.archive));
  });
});
