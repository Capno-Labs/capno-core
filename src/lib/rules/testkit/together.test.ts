import { describe, expect, it } from 'vitest';
import { BrainSession, parsePack, STEP_SEC, type Pack } from '../session';
import type { BrainOut, InputLogEntry } from '../protocol';
import { replaySession, SCRIPTED_FIXTURE_PACK, TEST_ENDED_AT } from './index';

/**
 * Actions that reach the brain on one step: a recogniser that makes two
 * actions of one sentence posts them together, which hands never do.
 *
 * A test fixture, not teaching content. The scenario is the app's own
 * induction-hypotension, used only as something to run. The question, the
 * topic, the pairing of the two under `reassess-response` and every time
 * below are made up for these tests and say nothing about how that action
 * should be judged.
 */
const TOGETHER = {
  ...SCRIPTED_FIXTURE_PACK,
  id: 'test-actions-together',
  topics: { test_topic: { label: 'test topic' } },
  questions: { test_opening: { label: 'test opening question' } },
  director: {
    detectors: [
      {
        actionId: 'reassess-response',
        opens: { action: 'ask', where: { what: 'test_opening' } },
        done: { action: 'state', where: { kind: 'plan', topic: 'test_topic' } },
      },
    ],
    end: [{ outcome: 'time', when: { fact: 'elapsedSec', gte: 480 } }],
  },
};

const pack: Pack = (() => {
  const parsed = parsePack(TOGETHER);
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.pack;
})();

/** The action that opens the window, and the one that is done inside it. */
const OPENS = { type: 'ask', what: 'test_opening' };
const DONE = { type: 'state', kind: 'plan', topic: 'test_topic' };
const speech = (id: string, state: 'open' | 'close') => ({ type: 'utterance', id, state });
const said = (action: object, utteranceId: string) => ({ ...action, utteranceId });

const UNTIL_SEC = 20;

/** A session driven by a script of what is posted when; actions written for
 *  the same moment are posted on the same step, in the order written. */
function play(script: [atSec: number, action: unknown][]) {
  const session = new BrainSession(pack, { sessionId: 'TEST', mode: 'exam' });
  const outs: BrainOut[] = [];
  session.start();
  const steps = Math.round(UNTIL_SEC / STEP_SEC);
  for (let i = 0; i < steps; i++) {
    const t = i * STEP_SEC;
    for (const [at, action] of script) if (Math.abs(at - t) < 1e-9) session.post([action]);
    session.step(STEP_SEC);
    outs.push(...session.drain());
  }
  const archive = session.end(TEST_ENDED_AT);
  outs.push(...session.drain());
  const ended = outs.find((o) => o.type === 'ended');
  const inputLog: InputLogEntry[] = ended && ended.type === 'ended' ? ended.inputLog : [];
  const mark = outs.find((o) => o.type === 'action_marked' && o.actionId === 'reassess-response');
  return {
    archive,
    inputLog,
    steps,
    status: archive.snapshot.actions.find((a) => a.actionId === 'reassess-response')?.status,
    /** The mark the director made (absent: it made none, and the session's
     *  end turned the pending action into `missed`). */
    mark: mark && mark.type === 'action_marked' ? mark : undefined,
  };
}

describe('an action posted on the same step as the one that opens its window', () => {
  it('counts when it was posted after the opening action', () => {
    const run = play([
      [5, OPENS],
      [5, DONE],
    ]);
    expect(run.inputLog.map((e) => e.step)).toEqual([50, 50]);
    expect(run.status).toBe('done');
    // Marked as the step ends, like anything else done by hand.
    expect(run.mark?.atSec).toBeCloseTo(5 + STEP_SEC, 9);
    expect(run.mark).not.toHaveProperty('countedAtSec');
  });

  it('counts exactly as it does one step later', () => {
    const run = play([
      [5, OPENS],
      [5 + STEP_SEC, DONE],
    ]);
    expect(run.status).toBe('done');
    expect(run.mark?.atSec).toBeCloseTo(5 + 2 * STEP_SEC, 9);
    expect(run.mark).not.toHaveProperty('countedAtSec');
  });

  it('does not count when it was posted before the opening action: the order posted is the order done, whatever step it falls on', () => {
    const sameStep = play([
      [5, DONE],
      [5, OPENS],
    ]);
    expect(sameStep.inputLog.map((e) => e.step)).toEqual([50, 50]);
    expect(sameStep.mark).toBeUndefined();
    expect(sameStep.status).toBe('missed');

    const earlierStep = play([
      [5 - STEP_SEC, DONE],
      [5, OPENS],
    ]);
    expect(earlierStep.mark).toBeUndefined();
    expect(earlierStep.status).toBe('missed');
  });

  it('counts only what follows the opening action when the step carries more', () => {
    const run = play([
      [5, DONE],
      [5, OPENS],
      [5, DONE],
    ]);
    expect(run.status).toBe('done');
  });
});

describe('two actions a recogniser made of one utterance', () => {
  it('both count from when the learner began to speak, posted together', () => {
    const run = play([
      [3, speech('u1', 'open')],
      [5, said(OPENS, 'u1')],
      [5, said(DONE, 'u1')],
      [5, speech('u1', 'close')],
    ]);
    expect(run.status).toBe('done');
    expect(run.mark?.atSec).toBeCloseTo(5 + STEP_SEC, 9);
    expect(run.mark?.countedAtSec).toBeCloseTo(3, 9);
  });

  it('both count when the second arrives on a later step', () => {
    const run = play([
      [3, speech('u1', 'open')],
      [5, said(OPENS, 'u1')],
      [5.5, said(DONE, 'u1')],
      [5.5, speech('u1', 'close')],
    ]);
    expect(run.status).toBe('done');
    expect(run.mark?.countedAtSec).toBeCloseTo(3, 9);
  });

  it('do not count in the other order: what was said first was done first', () => {
    const run = play([
      [3, speech('u1', 'open')],
      [5, said(DONE, 'u1')],
      [5, said(OPENS, 'u1')],
      [5, speech('u1', 'close')],
    ]);
    expect(run.mark).toBeUndefined();
    expect(run.status).toBe('missed');
  });
});

describe('a window opened by something said', () => {
  it('opens from when the learner began to say it, so what the hands did meanwhile counts', () => {
    const run = play([
      [3, speech('u1', 'open')],
      [4, DONE],
      [5, said(OPENS, 'u1')],
      [5, speech('u1', 'close')],
    ]);
    expect(run.status).toBe('done');
    // Done by hand, so judged in the present: as the window is seen to open.
    expect(run.mark?.atSec).toBeCloseTo(5 + STEP_SEC, 9);
    expect(run.mark).not.toHaveProperty('countedAtSec');
  });

  it('does not count what the hands did before the learner began to say it', () => {
    const run = play([
      [2, DONE],
      [3, speech('u1', 'open')],
      [5, said(OPENS, 'u1')],
      [5, speech('u1', 'close')],
    ]);
    expect(run.status).toBe('missed');
  });
});

describe('a window opened by hand', () => {
  it('does not count speech that began before it, though it was understood after', () => {
    const run = play([
      [3, speech('u1', 'open')],
      [4, OPENS],
      [5, said(DONE, 'u1')],
      [5, speech('u1', 'close')],
    ]);
    expect(run.mark).toBeUndefined();
    expect(run.status).toBe('missed');
  });

  it('counts speech that began after it', () => {
    const run = play([
      [4, OPENS],
      [4.5, speech('u1', 'open')],
      [6, said(DONE, 'u1')],
      [6, speech('u1', 'close')],
    ]);
    expect(run.status).toBe('done');
    expect(run.mark?.countedAtSec).toBeCloseTo(4.5, 9);
  });
});

describe('a session with actions posted together', () => {
  it('is reproduced exactly from its input log', () => {
    const run = play([
      [3, speech('u1', 'open')],
      [5, said(OPENS, 'u1')],
      [5, said(DONE, 'u1')],
      [5, speech('u1', 'close')],
    ]);
    const again = replaySession({ pack, inputLog: run.inputLog, totalSteps: run.steps });
    expect(JSON.stringify(again.archive)).toBe(JSON.stringify(run.archive));
    // Uneven frame times must not move an action to another step.
    const uneven = replaySession({
      pack,
      inputLog: run.inputLog,
      totalSteps: run.steps,
      hostDt: (call) => (call % 3 === 0 ? STEP_SEC : STEP_SEC / 2),
    });
    expect(JSON.stringify(uneven.archive)).toBe(JSON.stringify(run.archive));
  });
});
