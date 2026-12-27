import { describe, expect, it } from 'vitest';
import { BrainSession, parsePack, STEP_SEC, type Pack } from '../session';
import type { BrainOut, InputLogEntry } from '../protocol';
import { replaySession, SCRIPTED_FIXTURE_PACK, TEST_ENDED_AT } from './index';

/**
 * A rule that waits for one of the scenario's events to have happened,
 * whoever or whatever fired it. A test fixture, not teaching content: the
 * events are the reviewed scenario's own, and the lines written are made
 * up for the test.
 */
const SEEN = 'Made-up line: the response was seen.';
const FELL = 'Made-up line: the fall was seen.';

const raw = (autoEvents: boolean, director: object) => ({ ...SCRIPTED_FIXTURE_PACK, id: 'test-happened', autoEvents, director });

function load(input: unknown): Pack {
  const parsed = parsePack(input, []);
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.pack;
}

const WAITS = {
  rules: [{ id: 'made-up-seen', when: { event: 'phenylephrine-effect' }, do: [{ log: SEEN }] }],
  end: [{ outcome: 'time', when: { fact: 'elapsedSec', gte: 480 } }],
};

type Move = [atSec: number, 'instructor' | 'learner', input: unknown];

function play(pack: Pack, script: Move[], untilSec = 20) {
  const session = new BrainSession(pack, { sessionId: 'TEST', mode: 'exam' });
  const outs: BrainOut[] = [];
  session.start();
  const calls = Math.round(untilSec / STEP_SEC);
  for (let i = 0; i < calls; i++) {
    for (const [atSec, who, input] of script) {
      if (Math.abs(i * STEP_SEC - atSec) < 1e-9) who === 'learner' ? session.post([input]) : session.override([input]);
    }
    session.step(STEP_SEC);
    outs.push(...session.drain());
  }
  const steps = session.stepCount;
  const archive = session.end(TEST_ENDED_AT);
  outs.push(...session.drain());
  const ended = outs.find((o) => o.type === 'ended');
  const inputLog = (ended && ended.type === 'ended' ? ended.inputLog : []) as InputLogEntry[];
  return { archive, steps, inputLog, lines: archive.snapshot.log.filter((l) => l.label === SEEN || l.label === FELL) };
}

describe('a rule that waits for an event to have happened', () => {
  it('does nothing while the event has not fired', () => {
    expect(play(load(raw(false, WAITS)), []).lines).toEqual([]);
  });

  it('goes once an instructor fires the event by hand, and once only', () => {
    const run = play(load(raw(false, WAITS)), [
      [5, 'instructor', { type: 'fire_event', eventId: 'phenylephrine-effect' }],
      [9, 'instructor', { type: 'fire_event', eventId: 'phenylephrine-effect' }],
    ]);
    expect(run.lines.map((l) => l.label)).toEqual([SEEN]);
    // On the step that took the instructor's press, not before it.
    expect(run.lines[0].t).toBeGreaterThanOrEqual(5);
    expect(run.lines[0].t).toBeLessThanOrEqual(5 + 2 * STEP_SEC);
  });

  it('goes when the scenario’s own time fires the event', () => {
    const pack = load(
      raw(true, { rules: [{ id: 'made-up-fell', when: { event: 'post-induction-hypotension' }, do: [{ log: FELL }] }], end: WAITS.end }),
    );
    const at = pack.scenario.events.find((e) => e.id === 'post-induction-hypotension')!.autoAtSec!;
    const run = play(pack, [], at + 10);
    expect(run.lines.map((l) => l.label)).toEqual([FELL]);
    expect(run.lines[0].t).toBeGreaterThanOrEqual(at);
    expect(run.lines[0].t).toBeLessThanOrEqual(at + 2 * STEP_SEC);
  });

  it('goes when another rule fires the event', () => {
    const pack = load(
      raw(false, {
        rules: [
          { id: 'made-up-response', when: { action: 'drug', where: { agent: 'phenylephrine' } }, do: [{ fireEvent: 'phenylephrine-effect' }] },
          ...WAITS.rules,
        ],
        end: WAITS.end,
      }),
    );
    expect(play(pack, []).lines).toEqual([]);
    expect(play(pack, [[4, 'learner', { type: 'drug', agent: 'phenylephrine', doseMg: 0.1 }]]).lines.map((l) => l.label)).toEqual([SEEN]);
  });

  it('opens an expected action’s window, and "not" holds until then', () => {
    const pack = load(
      raw(false, {
        detectors: [
          {
            actionId: 'administer-vasopressor',
            opens: { event: 'post-induction-hypotension' },
            done: { action: 'drug', where: { class: 'vasopressor' } },
            ifNeverOpened: 'done',
          },
        ],
        rules: [{ id: 'made-up-before', when: { all: [{ not: { event: 'post-induction-hypotension' } }, { fact: 'elapsedSec', gte: 2 }] }, do: [{ log: FELL }] }],
        end: WAITS.end,
      }),
    );
    const mark = (script: Move[]) => play(pack, script).archive.snapshot.actions.find((a) => a.actionId === 'administer-vasopressor')?.status;
    const drug = (at: number): Move => [at, 'learner', { type: 'drug', agent: 'phenylephrine', doseMg: 0.1 }];
    const fire = (at: number): Move => [at, 'instructor', { type: 'fire_event', eventId: 'post-induction-hypotension' }];
    // Given after the event: done. Given only before it: the window opened later and nothing was done in it.
    expect(mark([fire(4), drug(8)])).toBe('done');
    expect(mark([drug(3), fire(6)])).toBe('missed');
    expect(play(pack, [fire(6)]).lines.map((l) => l.label)).toEqual([FELL]);
    expect(play(pack, [fire(1)]).lines).toEqual([]);
  });

  /**
   * The event is read as a fact is: a window it opens judges what comes
   * from the next step on. A step is a tenth of a second, and an entry
   * taken on a step is stamped before that step's clock moves, so what a
   * learner entered on the very step the instructor fired the event on is
   * before the window, whichever of the two was pressed first. One step
   * later it counts. Nothing here is new: it is how a window opened by any
   * fact has always judged.
   */
  it('a window it opens judges from the step after the event: the same step is before it in either order, the next step counts', () => {
    const pack = load(
      raw(false, {
        detectors: [
          {
            actionId: 'administer-vasopressor',
            opens: { event: 'post-induction-hypotension' },
            done: { action: 'drug', where: { class: 'vasopressor' } },
          },
        ],
        end: WAITS.end,
      }),
    );
    const drug = (at: number): Move => [at, 'learner', { type: 'drug', agent: 'phenylephrine', doseMg: 0.1 }];
    const fire = (at: number): Move => [at, 'instructor', { type: 'fire_event', eventId: 'post-induction-hypotension' }];
    const judged = (script: Move[]) => {
      const run = play(pack, script);
      const again = replaySession({ pack, inputLog: run.inputLog, totalSteps: run.steps });
      expect(again.archive).toEqual(run.archive);
      const mark = run.archive.snapshot.actions.find((a) => a.actionId === 'administer-vasopressor')!;
      return mark.status;
    };
    expect(judged([fire(5), drug(5)])).toBe('missed');
    expect(judged([drug(5), fire(5)])).toBe('missed');
    expect(judged([fire(5), drug(5 + STEP_SEC)])).toBe('done');
    // The entry is in the record either way: only the mark differs.
    const same = play(pack, [fire(5), drug(5)]);
    expect(same.archive.snapshot.log.some((l) => /phenylephrine/i.test(l.label))).toBe(true);
  });

  it('an event the rules only offer an instructor has not happened', () => {
    const pack = load(
      raw(false, {
        rules: [
          { id: 'made-up-response', when: { action: 'drug', where: { agent: 'phenylephrine' } }, do: [{ fireEvent: 'phenylephrine-effect' }] },
          ...WAITS.rules,
        ],
        end: WAITS.end,
      }),
    );
    const offered = play(pack, [
      [0, 'instructor', { type: 'set_rules', level: 'suggest' }],
      [4, 'learner', { type: 'drug', agent: 'phenylephrine', doseMg: 0.1 }],
    ]);
    expect(offered.archive.snapshot.firedEventIds).not.toContain('phenylephrine-effect');
    expect(offered.lines).toEqual([]);
  });

  it('replays to the same record from the inputs alone', () => {
    const pack = load(raw(false, WAITS));
    const run = play(pack, [[5, 'instructor', { type: 'fire_event', eventId: 'phenylephrine-effect' }]]);
    const again = replaySession({ pack, inputLog: run.inputLog, totalSteps: run.steps });
    expect(again.archive).toEqual(run.archive);
  });

  it('a pack that waits for an event the scenario does not have is refused', () => {
    const parsed = parsePack(raw(false, { rules: [{ id: 'made-up', when: { any: [{ not: { event: 'made-up-event' } }] }, do: [{ log: SEEN }] }] }), []);
    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? [] : parsed.errors).toEqual(['a condition waits for unknown event "made-up-event"']);
  });
});
