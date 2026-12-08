import { describe, expect, it } from 'vitest';
import { validateArchivedSession } from '../../store/sessionExport';
import { BrainSession, parsePack, STEP_SEC, type Pack } from '../session';
import { PROTOCOL_VERSION, facultyActionSchema, type BrainOut, type InputLogEntry, type Suggestion } from '../protocol';
import { replaySession, SCRIPTED_FIXTURE_PACK, TEST_ENDED_AT } from './index';

/**
 * How much the rules do by themselves: automatic, suggest, manual.
 *
 * The pack is the scripted fixture with a few more rules, so that every
 * kind of thing the rules decide is in it: a mark, an event (once, and
 * each time a learner does something), a phase, the end. A test fixture,
 * not teaching content: everything clinical in it is the app's reviewed
 * induction-hypotension scenario, and the times below are for the tests.
 */
const RAW = {
  ...SCRIPTED_FIXTURE_PACK,
  autoEvents: false,
  director: {
    transitions: [{ from: 'preinduction', to: 'post_induction', when: { fact: 'map', lt: 65 } }],
    detectors: SCRIPTED_FIXTURE_PACK.director.detectors,
    rules: [
      { id: 'fall', when: { fact: 'elapsedSec', gte: 5 }, do: [{ fireEvent: 'post-induction-hypotension' }, { log: 'The fall begins' }] },
    ],
    reactions: [{ id: 'phenylephrine-response', on: { action: 'drug', where: { agent: 'phenylephrine' } }, do: [{ fireEvent: 'phenylephrine-effect' }] }],
    end: [{ outcome: 'time', when: { fact: 'elapsedSec', gte: 300 } }],
  },
};
const pack: Pack = (() => {
  const parsed = parsePack(RAW);
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.pack;
})();

const MARK = 'Instructor override';
const dose = { type: 'give', item: 'phenylephrine', amount: 100, unit: 'mcg' };
const rules = (level: string) => ({ type: 'set_rules', level });
type Move = [atSec: number, who: 'instructor' | 'learner', input: unknown | ((s: BrainSession) => unknown)];

/** Run a session, each move at its second. A move may be worked out from
 *  the session as it stands (to accept the suggestion that is there). */
function play(script: Move[], untilSec = 120) {
  const session = new BrainSession(pack, { sessionId: 'TEST', mode: 'exam' });
  const outs: BrainOut[] = [];
  const send = ([, who, input]: Move) => {
    const made = typeof input === 'function' ? (input as (s: BrainSession) => unknown)(session) : input;
    return who === 'learner' ? session.post([made]) : session.override([made], 'dr-test');
  };
  for (const move of script) if (move[0] < 0) send(move);
  const level = session.rulesLevel;
  session.start();
  for (let i = 0; i < Math.round(untilSec / STEP_SEC) && session.endOutcome === null; i++) {
    const t = Math.round(i * STEP_SEC * 10) / 10;
    for (const move of script) if (move[0] === t) send(move);
    session.step(STEP_SEC);
    outs.push(...session.drain());
  }
  const pending = session.suggestions();
  const steps = session.stepCount;
  const outcome = session.endOutcome;
  const archive = session.end(TEST_ENDED_AT);
  outs.push(...session.drain());
  const ended = outs.find((o) => o.type === 'ended');
  return {
    archive,
    steps,
    outcome,
    pending,
    levelBeforeStart: level,
    labels: archive.snapshot.log.map((l) => l.label),
    at: (label: string) => archive.snapshot.log.find((l) => l.label === label)?.t,
    status: archive.snapshot.actions.find((a) => a.actionId === 'administer-vasopressor')?.status,
    phase: archive.snapshot.phaseId,
    sbp: archive.snapshot.vitals.sbp,
    suggested: outs.flatMap((o) => (o.type === 'suggested' ? [o.suggestion] : [])),
    refused: outs.flatMap((o) => (o.type === 'override_refused' ? [o.reason] : [])),
    inputLog: (ended && ended.type === 'ended' ? ended.inputLog : []) as InputLogEntry[],
  };
}
const about = (s: Suggestion) => `${s.what.kind}: ${s.label}`;
const when = (s: Suggestion) => Math.round(s.atSec);
const accept = (kind: string) => (s: BrainSession) => ({ type: 'accept_suggestion', id: s.suggestions().find((x) => x.what.kind === kind)?.id ?? 'none' });
const passOver = (kind: string) => (s: BrainSession) => ({ type: 'dismiss_suggestion', id: s.suggestions().find((x) => x.what.kind === kind)?.id ?? 'none' });
const FALL = pack.scenario.events.find((e) => e.id === 'post-induction-hypotension')!.label;
const PHASE = `Phase: ${pack.scenario.phases.find((p) => p.id === 'post_induction')!.label}`;
/** The log keeps whole seconds, and an input is taken on the step before its second. */
const near = (got: number | undefined, want: number) => expect(Math.abs((got ?? -99) - want), `${got} is not about ${want}`).toBeLessThanOrEqual(1);
const RESPONSE = pack.scenario.events.find((e) => e.id === 'phenylephrine-effect')!.label;

describe('the protocol', () => {
  it('is version 8, and lists the three overrides', () => {
    expect(PROTOCOL_VERSION).toBe(8);
    expect(facultyActionSchema.safeParse(rules('suggest')).success).toBe(true);
    expect(facultyActionSchema.safeParse(rules('unattended')).success).toBe(false);
    expect(facultyActionSchema.safeParse({ type: 'accept_suggestion', id: 's1' }).success).toBe(true);
    expect(facultyActionSchema.safeParse({ type: 'dismiss_suggestion' }).success).toBe(false);
  });
});

describe('automatic', () => {
  it('is how a session starts, and the rules do everything, as they always have', () => {
    const run = play([[100, 'learner', dose]]);
    expect(run.levelBeforeStart).toBe('automatic');
    expect(run.at(FALL)).toBe(5);
    expect(run.phase).toBe('post_induction');
    expect(run.at(RESPONSE)).toBe(100);
    expect(run.status).toBe('done');
    expect(run.suggested).toEqual([]);
    expect(run.labels).not.toContain(MARK);
  });

  it('ends the case by itself', () => {
    expect(play([], 400).outcome).toBe('time');
  });
});

describe('manual', () => {
  it('the rules decide nothing: no event, no phase, no mark, no end, and nothing is offered', () => {
    const run = play([[-1, 'instructor', rules('manual')], [60, 'learner', dose]], 400);
    expect(run.levelBeforeStart).toBe('manual');
    expect(run.labels).not.toContain(FALL);
    expect(run.labels).not.toContain(RESPONSE);
    expect(run.phase).toBe('preinduction');
    expect(run.status).not.toBe('done');
    expect(run.outcome).toBeNull();
    expect(run.suggested).toEqual([]);
    expect(run.pending).toEqual([]);
  });

  it('what the learners do is still taken and logged, and what only informs is still written', () => {
    const run = play([[-1, 'instructor', rules('manual')], [60, 'learner', dose]]);
    near(run.at('Phenylephrine 100 mcg'), 60);
    expect(run.at('The fall begins')).toBe(5);
  });

  it('the instructor does it all by hand, as on any session', () => {
    const run = play([
      [-1, 'instructor', rules('manual')],
      [10, 'instructor', { type: 'fire_event', eventId: 'post-induction-hypotension' }],
      [60, 'learner', dose],
      [70, 'instructor', { type: 'mark_action', actionId: 'administer-vasopressor', status: 'done' }],
    ]);
    near(run.at(FALL), 10);
    expect(run.status).toBe('done');
    expect(run.refused).toEqual([]);
  });
});

describe('suggest', () => {
  const start: Move = [-1, 'instructor', rules('suggest')];

  it('offers what the rules would have done, in the scenario’s words, and does none of it', () => {
    const run = play([start, [60, 'learner', dose]]);
    expect(run.suggested.map(about)).toEqual([`event: ${FALL}`, `event: ${RESPONSE}`]);
    expect(run.suggested[0]).toMatchObject({ id: 's1', what: { kind: 'event', eventId: 'post-induction-hypotension' } });
    expect(when(run.suggested[0]!)).toBe(5);
    expect(run.labels).not.toContain(FALL);
    expect(run.labels).not.toContain(RESPONSE);
    expect(run.phase).toBe('preinduction');
    expect(run.pending.map((s) => s.id)).toEqual(['s1', 's2']);
  });

  it('accepted, a suggestion is done as the rules would have done it, and the log says it was accepted', () => {
    const run = play([start, [20, 'instructor', accept('event')]]);
    near(run.at(FALL), 20);
    expect(run.labels[run.labels.indexOf(FALL) - 1]).toBe('Accepted from the rules');
    // The one override in the log is the instructor choosing "suggest".
    expect(run.labels.filter((l) => l === MARK)).toHaveLength(1);
    // The pressure falls, so the rules then offer the phase.
    expect(run.suggested.map(about)).toEqual([`event: ${FALL}`, `phase: ${PHASE.slice('Phase: '.length)}`]);
    expect(run.phase).toBe('preinduction');
  });

  it('a phase and a mark are offered and accepted the same way; the mark says when it was judged', () => {
    const run = play([
      start,
      [20, 'instructor', accept('event')],
      [100, 'instructor', accept('phase')],
      [105, 'learner', dose],
      [112, 'instructor', accept('mark')],
    ]);
    expect(run.phase).toBe('post_induction');
    expect(run.status).toBe('done');
    near(run.at(PHASE), 100);
    const mark = run.suggested.find((s) => s.what.kind === 'mark')!;
    expect(when(mark)).toBe(105);
    expect(mark).toMatchObject({ label: pack.scenario.expectedActions.find((a) => a.id === 'administer-vasopressor')!.label });
    expect(run.pending.map(about)).toEqual([`event: ${RESPONSE}`]);
  });

  it('passed over, a suggestion is gone and nothing is done; a phase is not offered again', () => {
    const run = play([start, [20, 'instructor', accept('event')], [100, 'instructor', passOver('phase')]]);
    expect(run.phase).toBe('preinduction');
    expect(run.pending).toEqual([]);
    expect(run.suggested.filter((s) => s.what.kind === 'phase')).toHaveLength(1);
    expect(run.labels).not.toContain(PHASE);
  });

  it('what happens again is offered again: one response for each dose, and one at a time', () => {
    const run = play([start, [30, 'learner', dose], [32, 'learner', dose], [40, 'instructor', passOver('event')], [41, 'instructor', passOver('event')], [50, 'learner', dose]]);
    // The fall (passed over at 40), then the first dose's response; the second dose's is the same thing still waiting.
    expect(run.suggested.map((s) => [when(s), s.what.kind === 'event' && s.what.eventId])).toEqual([
      [5, 'post-induction-hypotension'],
      [30, 'phenylephrine-effect'],
      [50, 'phenylephrine-effect'],
    ]);
    expect(run.pending).toHaveLength(1);
  });

  it('an instructor’s own mark puts the rules’ suggestion for that action aside', () => {
    const run = play([
      start,
      [20, 'instructor', accept('event')],
      [100, 'learner', dose],
      [110, 'instructor', { type: 'mark_action', actionId: 'administer-vasopressor', status: 'delayed' }],
    ]);
    expect(run.status).toBe('delayed');
    expect(run.pending.some((s) => s.what.kind === 'mark')).toBe(false);
  });

  it('the end is offered, not taken, and once', () => {
    const run = play([start], 400);
    expect(run.outcome).toBeNull();
    expect(run.suggested.filter((s) => s.what.kind === 'end').map((s) => [when(s), s.label])).toEqual([[300, 'time']]);
    const ended = play([start, [310, 'instructor', accept('end')]], 400);
    expect(ended.outcome).toBe('time');
    expect(ended.steps).toBeLessThan(3200);
  });

  it('says so for a suggestion that is not there', () => {
    const run = play([start, [10, 'instructor', { type: 'accept_suggestion', id: 's9' }], [11, 'instructor', { type: 'dismiss_suggestion', id: 's1' }], [12, 'instructor', { type: 'dismiss_suggestion', id: 's1' }]]);
    expect(run.refused).toEqual(['there is no suggestion "s9" to accept', 'there is no suggestion "s1" to pass over']);
  });
});

describe('changing how much the rules do', () => {
  it('is the instructor’s, is written in the log, and holds from then on', () => {
    const run = play([[30, 'instructor', rules('manual')], [60, 'learner', dose], [80, 'instructor', rules('automatic')], [90, 'learner', dose]]);
    expect(run.at(FALL)).toBe(5);
    near(run.at('Rules: manual'), 30);
    expect(run.labels[run.labels.indexOf('Rules: manual') - 1]).toBe(MARK);
    near(run.at('Rules: automatic'), 80);
    // The dose at 60 was the instructor's to answer; the one at 90 is the rules'.
    expect(run.at(RESPONSE)).toBe(90);
  });

  it('what was waiting stays for the instructor when the rules go back to automatic', () => {
    const run = play([[-1, 'instructor', rules('suggest')], [30, 'instructor', rules('automatic')], [40, 'instructor', accept('event')]]);
    near(run.at(FALL), 40);
    expect(run.phase).toBe('post_induction');
  });

  it('is refused when it changes nothing', () => {
    expect(play([[10, 'instructor', rules('automatic')]]).refused).toEqual(['the rules are already automatic']);
  });

  it('while the clock is held, a suggestion is accepted at once', () => {
    const session = new BrainSession(pack, { sessionId: 'TEST', mode: 'exam' });
    session.override([rules('suggest')], 'dr-test');
    session.start();
    for (let i = 0; i < 100; i++) session.step(STEP_SEC);
    session.override([{ type: 'pause' }], 'dr-test');
    const [first] = session.suggestions();
    session.override([{ type: 'accept_suggestion', id: first!.id }], 'dr-test');
    expect(session.suggestions()).toEqual([]);
    expect(session.snapshot().log.map((l) => l.label)).toContain(FALL);
  });
});

describe('a session the rules only suggested in', () => {
  const script: Move[] = [
    [-1, 'instructor', rules('suggest')],
    [20, 'instructor', accept('event')],
    [100, 'instructor', passOver('phase')],
    [105, 'learner', dose],
    [108, 'instructor', accept('event')],
    [112, 'instructor', accept('mark')],
    [120, 'instructor', rules('manual')],
    [125, 'learner', dose],
    [130, 'instructor', rules('automatic')],
  ];

  it('runs again exactly from its inputs, and the archive code accepts its record', () => {
    const run = play(script, 150);
    expect(run.refused).toEqual([]);
    expect(run.inputLog.filter((e) => 'override' in e)).toHaveLength(7);
    expect(run.inputLog[0]).toMatchObject({ beforeStart: true, override: { type: 'set_rules', level: 'suggest' } });
    const again = replaySession({ pack, inputLog: run.inputLog, totalSteps: run.steps });
    expect(JSON.stringify(again.archive)).toBe(JSON.stringify(run.archive));
    const valid = validateArchivedSession(JSON.parse(JSON.stringify(run.archive)));
    expect(valid.ok, valid.ok ? '' : valid.errors.join('; ')).toBe(true);
  });
});
