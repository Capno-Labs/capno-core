import { describe, expect, it } from 'vitest';
import { validateArchivedSession } from '../../store/sessionExport';
import { BrainSession, parsePack, STEP_SEC, UTTERANCE_HOLD_SEC, type Pack } from '../session';
import { learnerActionSchema, type BrainOut, type LearnerAction } from '../protocol';
import { replaySession, SCRIPTED_FIXTURE_PACK, TEST_ENDED_AT } from './index';

/**
 * A learner who talks. The pack is the scripted fixture with the lists a
 * spoken case needs. A test fixture, not teaching content: the clinical
 * substance is the app's induction-hypotension scenario (its events, and
 * the drugs, the fluid and the mean pressure of 65 its own action labels
 * name). The labels, the answer text and every timing number below are
 * placeholders chosen for the tests.
 */
const SPOKEN = {
  ...SCRIPTED_FIXTURE_PACK,
  id: 'test-spoken-hypotension',
  formulary: {
    ...SCRIPTED_FIXTURE_PACK.formulary,
    crystalloid: { label: 'Crystalloid', class: 'fluid', unit: 'mL', route: 'iv' },
    testunits: { label: 'Test item', class: 'test', unit: 'units' },
  },
  controls: {
    volatile: { label: 'Volatile agent', unit: '%' },
    cuff: { label: 'NIBP interval', unit: 's', effect: 'nibp_interval' },
  },
  topics: {
    hypotension: { label: 'hypotension' },
    cause_a: { label: 'test cause A' },
    cause_b: { label: 'test cause B' },
  },
  questions: { test_question: { label: 'test question' } },
  director: {
    detectors: [
      {
        actionId: 'recognize-hypotension',
        opens: { fact: 'map', lt: 65 },
        done: { action: 'state', where: { kind: 'recognise', topic: 'hypotension' } },
        onTimeSec: 20,
        lateSec: 40,
      },
      {
        actionId: 'administer-vasopressor',
        opens: { fact: 'map', lt: 65 },
        done: { action: 'drug', where: { class: 'vasopressor' } },
      },
      { actionId: 'give-fluid-bolus', done: { action: 'fluid', where: { class: 'fluid', volumeMl: { gte: 250 } } } },
      { actionId: 'reduce-volatile-agent', done: { action: 'set', where: { target: 'volatile', change: 'down' } } },
      {
        actionId: 'consider-causes',
        done: { action: 'state', where: { kind: 'differential' }, count: 2, distinct: 'topic' },
      },
    ],
    reactions: [
      { id: 'phenylephrine', on: { action: 'drug', where: { agent: 'phenylephrine' } }, do: [{ fireEvent: 'phenylephrine-effect' }] },
      { id: 'fluid', on: { action: 'fluid', where: { item: 'crystalloid' } }, do: [{ fireEvent: 'fluid-bolus-effect' }] },
      { id: 'answer', on: { action: 'ask', where: { what: 'test_question' } }, do: [{ tell: 'TEST ANSWER' }] },
    ],
    end: [{ outcome: 'time', when: { fact: 'elapsedSec', gte: 480 } }],
  },
};

function load(raw: unknown = SPOKEN): Pack {
  const parsed = parsePack(raw);
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.pack;
}
const pack = load();
const eventLabel = (id: string) => pack.scenario.events.find((e) => e.id === id)!.label;

/** A session driven by a script of what is posted when. */
function play(script: [atSec: number, action: unknown][], untilSec: number, options: { holdSec?: number } = {}) {
  const session = new BrainSession(pack, { sessionId: 'TEST', mode: 'exam', utteranceHoldSec: options.holdSec });
  const outs: BrainOut[] = [];
  session.start();
  const steps = Math.round(untilSec / STEP_SEC);
  for (let i = 0; i < steps; i++) {
    const t = i * STEP_SEC;
    for (const [at, action] of script) if (Math.abs(at - t) < 1e-9) session.post([action]);
    session.step(STEP_SEC);
    outs.push(...session.drain());
  }
  const facts = session.facts();
  const archive = session.end(TEST_ENDED_AT);
  outs.push(...session.drain());
  const log = archive.snapshot.log;
  const ended = outs.find((o) => o.type === 'ended');
  return {
    archive,
    outs,
    facts,
    labels: log.map((l) => l.label),
    logAt: (label: string) => log.filter((l) => l.label === label).map((l) => l.t),
    refused: outs.filter((o) => o.type === 'refused'),
    marked: (actionId: string) => outs.find((o) => o.type === 'action_marked' && o.actionId === actionId),
    status: (actionId: string) => archive.snapshot.actions.find((a) => a.actionId === actionId)?.status,
    inputLog: ended && ended.type === 'ended' ? ended.inputLog : [],
    steps,
  };
}

/**
 * The pressure falls below a mean of 65 some way into the scenario's timed
 * event: `opened` is that moment, when the fixture's windows open.
 */
const opened = (() => {
  const session = new BrainSession(pack, { sessionId: 'TEST', mode: 'exam' });
  session.start();
  while (Number(session.facts().map) >= 65) session.step(STEP_SEC);
  return Math.round(session.facts().elapsedSec as number);
})();

describe('the spoken actions in the protocol', () => {
  it('parse, and anything malformed is dropped', () => {
    const good: unknown[] = [
      { type: 'give', item: 'phenylephrine', amount: 100, unit: 'mcg' },
      { type: 'give', item: 'crystalloid', amount: 0.5, unit: 'L', route: 'iv', utteranceId: 'u1', text: 'half a litre' },
      { type: 'set', target: 'volatile', change: 'down' },
      { type: 'state', kind: 'recognise', topic: 'hypotension' },
      { type: 'ask', what: 'test_question' },
      { type: 'utterance', id: 'u1', state: 'open' },
    ];
    for (const a of good) expect(learnerActionSchema.safeParse(a).success, JSON.stringify(a)).toBe(true);
    const bad: unknown[] = [
      { type: 'give', item: 'phenylephrine', amount: -1, unit: 'mcg' },
      { type: 'give', item: 'phenylephrine', amount: 100, unit: 'spoonfuls' },
      { type: 'state', kind: 'shout', topic: 'hypotension' },
      { type: 'ask' },
      { type: 'utterance', id: 'u1', state: 'maybe' },
    ];
    for (const a of bad) expect(learnerActionSchema.safeParse(a).success, JSON.stringify(a)).toBe(false);
  });
});

describe('giving a drug or a fluid by saying so', () => {
  const run = play(
    [
      [opened + 5, { type: 'give', item: 'phenylephrine', amount: 100, unit: 'mcg' }],
      [opened + 65, { type: 'give', item: 'phenylephrine', amount: 0.1, unit: 'mg', route: 'iv' }],
      [opened + 75, { type: 'give', item: 'crystalloid', amount: 0.5, unit: 'L' }],
      [opened + 85, { type: 'give', item: 'testunits', amount: 3, unit: 'units' }],
    ],
    opened + 100,
  );

  it('is written in the item’s own unit, with the route when one is known', () => {
    expect(run.labels).toContain('Phenylephrine 100 mcg');
    expect(run.labels).toContain('Phenylephrine 100 mcg IV');
    expect(run.labels).toContain('Crystalloid 500 mL IV');
    expect(run.labels).toContain('Test item 3 units');
  });

  it('is kept in the ledger whatever unit it was said in', () => {
    expect(run.facts['phenylephrine.totalMg']).toBeCloseTo(0.2, 9);
    expect(run.facts['phenylephrine.doses']).toBe(2);
    expect(run.facts['crystalloid.totalMl']).toBe(500);
    expect(run.facts['crystalloid.totalMlPerKg']).toBeCloseTo(500 / pack.scenario.patient.weightKg, 9);
    expect(run.facts['testunits.totalUnits']).toBe(3);
  });

  it('is to the rules what the same thing given by hand is', () => {
    expect(run.status('administer-vasopressor')).toBe('done');
    expect(run.status('give-fluid-bolus')).toBe('done');
  });

  it('gets the scenario’s authored response every time, not only the first', () => {
    expect(run.logAt(eventLabel('phenylephrine-effect'))).toHaveLength(2);
    expect(run.logAt(eventLabel('fluid-bolus-effect'))).toHaveLength(1);
  });
});

describe('what the brain refuses', () => {
  const run = play(
    [
      [5, { type: 'give', item: 'not-in-this-case', amount: 1, unit: 'mg' }],
      [6, { type: 'give', item: 'crystalloid', amount: 500, unit: 'mg' }],
      [7, { type: 'give', item: 'constructor', amount: 1, unit: 'mg' }],
      [8, { type: 'state', kind: 'recognise', topic: 'not-a-topic' }],
      [9, { type: 'ask', what: 'toString' }],
      [10, { type: 'set', target: 'volatile' }],
      [11, { type: 'set', target: 'not-a-control', value: 1 }],
    ],
    20,
  );

  it('comes back with a reason and changes nothing', () => {
    expect(run.refused.map((r) => r.type === 'refused' && r.reason)).toEqual([
      'this case has no "not-in-this-case" to give',
      'Crystalloid is given in mL, not mg',
      'this case has no "constructor" to give',
      'this case has no topic "not-a-topic"',
      'this case has no answer for "toString"',
      'a control needs a value or a direction',
      'this case has no control "not-a-control"',
    ]);
    expect(run.labels).toEqual(play([], 20).labels);
    expect(run.facts['crystalloid.doses']).toBe(0);
  });
});

describe('saying, asking and setting', () => {
  const run = play(
    [
      [10, { type: 'state', kind: 'differential', topic: 'cause_a' }],
      [12, { type: 'state', kind: 'differential', topic: 'cause_a' }],
      [20, { type: 'ask', what: 'test_question' }],
      [30, { type: 'set', target: 'volatile', change: 'down' }],
      [40, { type: 'set', target: 'volatile', value: 1.2 }],
      [50, { type: 'state', kind: 'differential', topic: 'cause_b' }],
    ],
    60,
  );

  it('go in the session log as what they were', () => {
    expect(run.labels).toEqual(
      expect.arrayContaining([
        'Considered: test cause A',
        'Asked: test question',
        'Told: TEST ANSWER',
        'Volatile agent turned down',
        'Volatile agent set to 1.2 %',
      ]),
    );
  });

  it('answer a question through the director, for the client to pass on', () => {
    const told = run.outs.filter((o) => o.type === 'told');
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ say: 'TEST ANSWER' });
  });

  it('count a cause once however often it is said', () => {
    const marked = run.marked('consider-causes');
    expect(marked).toMatchObject({ status: 'done' });
    expect(marked && marked.type === 'action_marked' && marked.atSec).toBeGreaterThan(50);
  });

  it('keep what a control was set to', () => {
    expect(run.status('reduce-volatile-agent')).toBe('done');
    expect(run.facts).toMatchObject({ 'set.volatile.value': 1.2, 'set.volatile.changes': 2 });
    expect(run.facts['set.volatile.change']).toBeUndefined();
    expect(run.facts['set.cuff.changes']).toBe(0);
  });
});

describe('setting the cuff interval', () => {
  const readings = (run: ReturnType<typeof play>) =>
    run.archive.snapshot.log.filter((l) => /^NIBP \d/.test(l.label)).map((l) => l.t);

  it('makes the cuff cycle that often from then on', () => {
    const run = play([[10, { type: 'set', target: 'cuff', value: 60 }]], 200);
    expect(run.labels).toContain('NIBP interval set to 60 s');
    expect(readings(run)).toEqual([70, 130, 190]);
  });

  it('has a floor, so a mis-heard number cannot fill the log', () => {
    const run = play([[10, { type: 'set', target: 'cuff', value: 0.5 }]], 100);
    expect(readings(run)).toEqual([40, 70]);
  });
});

/** The on-time and late limits here (20 s and 40 s) are test numbers. */
describe('when something said counts from', () => {
  const quiet = play([], 300);
  const recognise = { type: 'state', kind: 'recognise', topic: 'hypotension' };

  it('is the present, for a client that reports no utterance', () => {
    expect(quiet.status('recognize-hypotension')).toBe('missed');
    const run = play([[opened + 25, recognise]], 300);
    expect(run.marked('recognize-hypotension')).toMatchObject({ status: 'delayed' });
    expect(run.marked('recognize-hypotension')).not.toHaveProperty('countedAtSec');
  });

  it('is when the learner began to speak, when the client says when that was', () => {
    // Began on time; understood five seconds past the on-time limit.
    const run = play(
      [
        [opened + 18, { type: 'utterance', id: 'u1', state: 'open' }],
        [opened + 25, { ...recognise, utteranceId: 'u1' }],
        [opened + 25, { type: 'utterance', id: 'u1', state: 'close' }],
      ],
      300,
    );
    const marked = run.marked('recognize-hypotension');
    expect(marked).toMatchObject({ status: 'done' });
    expect(marked && marked.type === 'action_marked' && marked.countedAtSec).toBeCloseTo(opened + 18, 5);
    expect(marked && marked.type === 'action_marked' && marked.atSec).toBeGreaterThan(opened + 25);
  });

  it('holds a closing window for speech that began before it closed', () => {
    const run = play(
      [
        [opened + 38, { type: 'utterance', id: 'u1', state: 'open' }],
        [opened + 44, { ...recognise, utteranceId: 'u1' }],
        [opened + 44, { type: 'utterance', id: 'u1', state: 'close' }],
      ],
      300,
    );
    expect(run.marked('recognize-hypotension')).toMatchObject({ status: 'delayed' });
  });

  it('stops holding once the client says the speech was nothing', () => {
    const run = play(
      [
        [opened + 38, { type: 'utterance', id: 'u1', state: 'open' }],
        [opened + 43, { type: 'utterance', id: 'u1', state: 'close' }],
      ],
      300,
    );
    const marked = run.marked('recognize-hypotension');
    expect(marked).toMatchObject({ status: 'missed' });
    expect(marked && marked.type === 'action_marked' && marked.atSec).toBeCloseTo(opened + 43.1, 1);
  });

  it('stops holding by itself if the client never does', () => {
    const run = play([[opened + 38, { type: 'utterance', id: 'u1', state: 'open' }]], 300);
    const marked = run.marked('recognize-hypotension');
    expect(marked).toMatchObject({ status: 'missed' });
    expect(marked && marked.type === 'action_marked' && marked.atSec).toBeCloseTo(opened + 38 + UTTERANCE_HOLD_SEC, 0);
    // An action that turns up after that counts from when it arrives.
    const tardy = play(
      [
        [opened + 5, { type: 'utterance', id: 'u1', state: 'open' }],
        [opened + 30, { ...recognise, utteranceId: 'u1' }],
      ],
      300,
      { holdSec: 4 },
    );
    expect(tardy.marked('recognize-hypotension')).toMatchObject({ status: 'delayed' });
    expect(tardy.marked('recognize-hypotension')).not.toHaveProperty('countedAtSec');
  });

  it('is reproduced exactly from the input log, utterances included', () => {
    const script: [number, unknown][] = [
      [opened + 18, { type: 'utterance', id: 'u1', state: 'open' }],
      [opened + 25, { ...recognise, utteranceId: 'u1', text: 'pressure is low' }],
      [opened + 25, { type: 'give', item: 'phenylephrine', amount: 100, unit: 'mcg', utteranceId: 'u1' }],
      [opened + 25, { type: 'utterance', id: 'u1', state: 'close' }],
    ];
    const run = play(script, 300);
    expect(run.inputLog.map((e) => ('action' in e ? e.action.type : e.override.type))).toEqual(['utterance', 'state', 'give', 'utterance']);
    const again = replaySession({ pack, inputLog: run.inputLog, totalSteps: run.steps });
    expect(JSON.stringify(again.archive)).toBe(JSON.stringify(run.archive));
    const valid = validateArchivedSession(JSON.parse(JSON.stringify(run.archive)));
    expect(valid.ok, valid.ok ? '' : valid.errors.join('; ')).toBe(true);
  });
});

describe('the pack lint for a spoken case', () => {
  const errors = (edit: (raw: typeof SPOKEN) => void) => {
    const raw = JSON.parse(JSON.stringify(SPOKEN));
    edit(raw);
    const parsed = parsePack(raw);
    return parsed.ok ? '' : parsed.errors.join('; ');
  };
  const rule = (when: unknown) => ({ id: 'r', when, do: [{ log: 'x' }] });

  it('accepts the fixture', () => {
    expect(errors(() => {})).toBe('');
  });

  it('refuses a rule that looks for something the pack’s lists do not have', () => {
    const cases: [unknown, RegExp][] = [
      [{ action: 'state', where: { topic: 'hypotention' } }, /state "hypotention".*topics/],
      [{ action: 'ask', where: { what: 'nope' } }, /ask "nope".*questions/],
      [{ action: 'set', where: { target: 'nope' } }, /set "nope".*controls/],
      [{ action: 'drug', where: { agent: 'nope' } }, /drug "nope".*formulary/],
      [{ action: 'fluid', where: { item: 'nope' } }, /fluid "nope".*formulary/],
    ];
    for (const [when, message] of cases) {
      expect(errors((raw) => void ((raw.director as { rules?: unknown[] }).rules = [rule(when)]))).toMatch(message);
    }
    expect(
      errors((raw) => void raw.director.reactions.push({ id: 'z', on: { action: 'ask', where: { what: 'nope' } }, do: [{ tell: 'x' }] })),
    ).toMatch(/ask "nope"/);
  });

  it('knows the facts a control and a fluid have', () => {
    const ok = { all: [{ fact: 'set.volatile.changes', gt: 0 }, { fact: 'crystalloid.totalMl', gte: 250 }] };
    expect(errors((raw) => void ((raw.director as { rules?: unknown[] }).rules = [rule(ok)]))).toBe('');
    const bad = { fact: 'crystalloid.totalMg', gt: 0 };
    expect(errors((raw) => void ((raw.director as { rules?: unknown[] }).rules = [rule(bad)]))).toMatch(/"crystalloid.totalMg"/);
  });
});
