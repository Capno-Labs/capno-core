import { describe, expect, it } from 'vitest';
import type { Cue, SessionMode } from '../protocol';
import { awaitedEvents, coaches, Director, namedFacts, type DirectorHost, type Facts } from './director';
import { directorSchema, type DirectorSpec } from './schema';

function setup(input: unknown, mode: SessionMode = 'guided') {
  const spec: DirectorSpec = directorSchema.parse(input);
  const marks: [string, string][] = [];
  /** Each mark with the moment it was judged from (undefined: the present). */
  const counted: [string, string, number | undefined][] = [];
  const told: string[] = [];
  const cues: Cue[] = [];
  const logs: string[] = [];
  const events: string[] = [];
  /** The events fired and the marks given, in the order the session was asked for them. */
  const calls: string[] = [];
  /** Events fired by something other than these rules. */
  const happened = new Set<string>();
  let phase = 'a';
  let ended: string | null = null;
  const host: DirectorHost = {
    phaseId: () => phase,
    setPhase: (id) => void (phase = id),
    markAction: (id, status, countedAtSec) => {
      marks.push([id, status]);
      counted.push([id, status, countedAtSec]);
      calls.push(`mark:${id}:${status}`);
    },
    tell: (say) => void told.push(say),
    fireEvent: (id) => {
      events.push(id);
      calls.push(`event:${id}`);
    },
    fired: (id) => happened.has(id) || events.includes(id),
    log: (label) => void logs.push(label),
    cue: (cue) => void cues.push(cue),
    signal: () => undefined,
    end: (outcome) => {
      ended = outcome;
      return true;
    },
  };
  const director = new Director(spec, mode, host);
  /** Evaluate once a second from `from` to `to` inclusive with the same facts. */
  const run = (from: number, to: number, facts: Facts = {}, pendingSinceSec?: number) => {
    for (let t = from; t <= to; t++) director.evaluate(facts, t, pendingSinceSec);
  };
  return { happened, director, run, marks, counted, told, cues, logs, events, calls, phase: () => phase, ended: () => ended };
}

describe('Director detectors', () => {
  it('marks done when the condition holds inside the on-time window', () => {
    const s = setup({ detectors: [{ actionId: 'x', done: { fact: 'v', gt: 80 }, onTimeSec: 60 }] });
    s.run(0, 30, { v: 50 });
    expect(s.marks).toEqual([]);
    s.run(31, 31, { v: 81 });
    expect(s.marks).toEqual([['x', 'done']]);
    // Resolved once: nothing further however long it stays true.
    s.run(32, 200, { v: 99 });
    expect(s.marks).toHaveLength(1);
  });

  it('marks delayed after onTimeSec and missed after lateSec', () => {
    const late = setup({ detectors: [{ actionId: 'x', done: { fact: 'v', gte: 1 }, onTimeSec: 10, lateSec: 30 }] });
    late.run(0, 20, { v: 0 });
    late.run(21, 21, { v: 1 });
    expect(late.marks).toEqual([['x', 'delayed']]);

    const never = setup({ detectors: [{ actionId: 'x', done: { fact: 'v', gte: 1 }, onTimeSec: 10, lateSec: 30 }] });
    never.run(0, 31, { v: 0 });
    expect(never.marks).toEqual([['x', 'missed']]);
    never.run(32, 40, { v: 1 });
    expect(never.marks).toHaveLength(1);
  });

  it('closes on a deadline with the status the detector names', () => {
    const s = setup({
      detectors: [
        { actionId: 'pre', done: { fact: 'o2', gt: 80 }, deadline: { action: 'drug', where: { class: 'hypnotic' } } },
        {
          actionId: 'iv',
          done: { action: 'check', where: { what: 'iv' } },
          deadline: { action: 'drug' },
          onDeadline: 'incorrect',
        },
      ],
    });
    s.run(0, 5, { o2: 40 });
    s.director.observe({ type: 'drug', atSec: 6, class: 'hypnotic' });
    s.run(6, 6, { o2: 40 });
    expect(s.marks).toEqual([
      ['pre', 'missed'],
      ['iv', 'incorrect'],
    ]);
  });

  it('prefers done over a deadline reached in the same step', () => {
    const s = setup({
      detectors: [{ actionId: 'pre', done: { fact: 'o2', gt: 80 }, deadline: { action: 'drug' } }],
    });
    s.director.observe({ type: 'drug', atSec: 3 });
    s.run(3, 3, { o2: 85 });
    expect(s.marks).toEqual([['pre', 'done']]);
  });

  it('latches incorrect while the window is open', () => {
    const s = setup({
      detectors: [
        {
          actionId: 'dose',
          opens: { action: 'drug' },
          done: { all: [{ fact: 'total', lte: 1.5 }, { fact: 'sinceLast', gte: 60 }] },
          incorrectWhen: { fact: 'total', gt: 1.5 },
        },
      ],
    });
    s.run(0, 5, { total: 0 });
    expect(s.marks).toEqual([]);
    s.director.observe({ type: 'drug', atSec: 6 });
    s.run(6, 20, { total: 1.2, sinceLast: 10 });
    expect(s.marks).toEqual([]);
    s.run(21, 21, { total: 2.4, sinceLast: 0 });
    expect(s.marks).toEqual([['dose', 'incorrect']]);
  });

  it('counts only actions after a conditional window opened, and fires its event', () => {
    const s = setup({
      detectors: [
        {
          actionId: 'treat',
          opens: { fact: 'map', lt: 65 },
          openEventId: 'hypotension',
          done: { action: 'drug', where: { class: 'vasopressor' } },
        },
      ],
    });
    s.director.observe({ type: 'drug', atSec: 2, class: 'vasopressor' });
    s.run(2, 10, { map: 80 });
    s.run(11, 15, { map: 60 });
    expect(s.events).toEqual(['hypotension']);
    expect(s.marks).toEqual([]);
    s.director.observe({ type: 'drug', atSec: 16, class: 'vasopressor' });
    s.run(16, 16, { map: 60 });
    expect(s.marks).toEqual([['treat', 'done']]);
  });

  it('credits an action the case never called for only when asked to', () => {
    const s = setup({
      detectors: [
        { actionId: 'a', opens: { fact: 'map', lt: 65 }, done: { action: 'drug' }, ifNeverOpened: 'done' },
        { actionId: 'b', opens: { fact: 'map', lt: 65 }, done: { action: 'drug' } },
      ],
    });
    s.run(0, 60, { map: 90 });
    s.director.finalize();
    expect(s.marks).toEqual([['a', 'done']]);
  });

  it('matches action fields by literal, by comparison and by count', () => {
    const s = setup({
      detectors: [
        { actionId: 'two', done: { action: 'auscultate', count: 2 } },
        { actionId: 'big', done: { action: 'bag_squeeze', where: { vtMl: { gte: 400, lte: 600 } } } },
      ],
    });
    s.director.observe({ type: 'auscultate', atSec: 1, site: 'left' });
    s.director.observe({ type: 'bag_squeeze', atSec: 1, vtMl: 900 });
    s.run(1, 1);
    expect(s.marks).toEqual([]);
    s.director.observe({ type: 'auscultate', atSec: 2, site: 'right' });
    s.director.observe({ type: 'bag_squeeze', atSec: 2, vtMl: 500 });
    s.run(2, 2);
    expect(s.marks).toEqual([
      ['two', 'done'],
      ['big', 'done'],
    ]);
  });
});

describe('Director open windows', () => {
  const spec = {
    detectors: [
      { actionId: 'always', done: { fact: 'a', gte: 1 } },
      { actionId: 'later', opens: { fact: 'low', eq: true }, done: { fact: 'b', gte: 1 }, lateSec: 20 },
    ],
  };

  it('is empty before the rules have looked once', () => {
    expect(setup(spec).director.openWindows()).toEqual([]);
  });

  it('lists a window with no opening condition from the start, and one with a condition from when it came true', () => {
    const s = setup(spec);
    s.run(0, 5, { a: 0, b: 0, low: false });
    expect(s.director.openWindows()).toEqual([{ actionId: 'always', sinceSec: 0 }]);
    s.run(6, 8, { a: 0, b: 0, low: true });
    expect(s.director.openWindows()).toEqual([
      { actionId: 'always', sinceSec: 0 },
      { actionId: 'later', sinceSec: 6 },
    ]);
  });

  it('drops a window once it is marked: done, missed, or by an instructor', () => {
    const s = setup(spec);
    s.run(0, 3, { a: 0, b: 0, low: true });
    s.run(4, 4, { a: 1, b: 0, low: true });
    expect(s.director.openWindows()).toEqual([{ actionId: 'later', sinceSec: 0 }]);
    s.run(5, 21, { a: 1, b: 0, low: true });
    expect(s.marks).toContainEqual(['later', 'missed']);
    expect(s.director.openWindows()).toEqual([]);

    const o = setup(spec);
    o.run(0, 3, { a: 0, b: 0, low: true });
    o.director.overrule('always', 'done');
    expect(o.director.openWindows()).toEqual([{ actionId: 'later', sinceSec: 0 }]);
  });

  it('reading it changes nothing', () => {
    const read = setup(spec);
    const unread = setup(spec);
    for (let t = 0; t <= 30; t++) {
      const facts = { a: t > 12 ? 1 : 0, b: 0, low: t > 4 };
      read.run(t, t, facts);
      read.director.openWindows();
      unread.run(t, t, facts);
    }
    expect(read.marks).toEqual(unread.marks);
  });
});

describe('Director conditions', () => {
  it('requires a forSec condition to hold without a break', () => {
    const s = setup({ rules: [{ id: 'desat', when: { fact: 'spo2', lt: 92, forSec: 5 }, do: [{ log: 'Desaturation' }] }] });
    s.run(0, 3, { spo2: 90 });
    s.run(4, 4, { spo2: 95 });
    s.run(5, 9, { spo2: 90 });
    expect(s.logs).toEqual([]);
    s.run(10, 10, { spo2: 90 });
    expect(s.logs).toEqual(['Desaturation']);
  });

  it('treats a missing fact as not satisfying anything', () => {
    const s = setup({ rules: [{ id: 'r', when: { not: { fact: 'missing', gt: 0 } }, do: [{ log: 'ok' }] }] });
    s.run(0, 0);
    expect(s.logs).toEqual(['ok']);
  });

  it('supports any and equality on strings and booleans', () => {
    const s = setup({
      rules: [
        { id: 'r', when: { any: [{ fact: 'tube', eq: 'esophagus' }, { fact: 'sealed', eq: true }] }, do: [{ log: 'hit' }] },
      ],
    });
    s.run(0, 0, { tube: 'trachea', sealed: false });
    expect(s.logs).toEqual([]);
    s.run(1, 1, { tube: 'trachea', sealed: true });
    expect(s.logs).toEqual(['hit']);
  });
});

describe('Director rules, transitions, hints and endings', () => {
  it('fires a once rule a single time and a repeating rule on each rising edge', () => {
    const s = setup({
      rules: [
        { id: 'once', when: { fact: 'v', gt: 0 }, do: [{ log: 'once' }] },
        { id: 'again', once: false, when: { fact: 'v', gt: 0 }, do: [{ log: 'again' }] },
      ],
    });
    s.run(0, 2, { v: 1 });
    s.run(3, 3, { v: 0 });
    s.run(4, 5, { v: 1 });
    expect(s.logs).toEqual(['once', 'again', 'again']);
  });

  it('moves the phase when a transition from the current phase is satisfied', () => {
    const s = setup({
      transitions: [
        { from: 'a', to: 'b', when: { action: 'drug' } },
        { from: 'x', to: 'y', when: { fact: 'v', gt: 0 } },
      ],
    });
    s.run(0, 1, { v: 1 });
    expect(s.phase()).toBe('a');
    s.director.observe({ type: 'drug', atSec: 2 });
    s.run(2, 2, { v: 1 });
    expect(s.phase()).toBe('b');
  });

  it('shows every hint when guided, only rescue hints in practice, none in an exam', () => {
    const spec = {
      detectors: [
        {
          actionId: 'x',
          done: { fact: 'v', gt: 0 },
          hints: [
            { tier: 1, afterSec: 10, say: 'nudge' },
            { tier: 3, afterSec: 20, say: 'rescue' },
          ],
        },
      ],
    };
    const guided = setup(spec, 'guided');
    guided.run(0, 30, { v: 0 });
    expect(guided.cues.map((c) => c.say)).toEqual(['nudge', 'rescue']);
    expect(guided.cues[0].actionId).toBe('x');

    const practice = setup(spec, 'practice');
    practice.run(0, 30, { v: 0 });
    expect(practice.cues.map((c) => c.say)).toEqual(['rescue']);

    const exam = setup(spec, 'exam');
    exam.run(0, 30, { v: 0 });
    expect(exam.cues).toEqual([]);
  });

  it('keeps a hint that is for one situation until it has waited in it, and starts the wait again when it comes back', () => {
    const spec = {
      detectors: [
        {
          actionId: 'x',
          done: { fact: 'v', gt: 0 },
          hints: [
            { tier: 3, afterSec: 10, say: 'still in', when: { fact: 'in', eq: true } },
            { tier: 3, afterSec: 10, say: 'now out', when: { fact: 'in', eq: false } },
            { tier: 3, afterSec: 25, say: 'either way' },
          ],
        },
      ],
    };
    const s = setup(spec, 'practice');
    const said = () => s.cues.map((c) => c.say);
    // In for 6 s, out for 7, in again: neither has waited 10 s in its own situation.
    s.run(0, 5, { v: 0, in: true });
    s.run(6, 12, { v: 0, in: false });
    s.run(13, 22, { v: 0, in: true });
    expect(said()).toEqual([]);
    // In since 13: said at 23, not at 10 by the window's own clock.
    s.run(23, 23, { v: 0, in: true });
    expect(said()).toEqual(['still in']);
    // A hint with no situation goes by how long the window has been open, as before.
    s.run(24, 25, { v: 0, in: true });
    expect(said()).toEqual(['still in', 'either way']);
    // Out from 26: its hint at 36, and each is said once however often its situation returns.
    s.run(26, 35, { v: 0, in: false });
    expect(said()).toEqual(['still in', 'either way']);
    s.run(36, 36, { v: 0, in: false });
    s.run(37, 80, { v: 0, in: true });
    expect(said()).toEqual(['still in', 'either way', 'now out']);
    expect(s.cues.every((c) => c.actionId === 'x')).toBe(true);

    // Never in its situation, never said; and an exam shows none of them.
    const never = setup(spec, 'practice');
    never.run(0, 80, { v: 0, in: true });
    expect(never.cues.map((c) => c.say)).toEqual(['still in', 'either way']);
    const exam = setup(spec, 'exam');
    exam.run(0, 80, { v: 0, in: true });
    expect(exam.cues).toEqual([]);

    // The fact it reads is one of the rule set's facts, so a pack that cannot supply it is refused.
    expect(namedFacts(directorSchema.parse(spec))).toEqual(['v', 'in']);
    // A rule's own `coach` is said when the rule fires: it has `when` on the rule, not on the hint.
    expect(() => directorSchema.parse({ rules: [{ id: 'r', when: { fact: 'v', gt: 0 }, do: [{ coach: { tier: 1, say: 'x', when: { fact: 'in', eq: true } } }] }] })).toThrow();
  });

  it('ends the session once and then stops evaluating', () => {
    const s = setup({
      end: [{ outcome: 'timeout', when: { fact: 'elapsedSec', gte: 5 } }],
      rules: [{ id: 'late', when: { fact: 'elapsedSec', gte: 6 }, do: [{ log: 'late' }] }],
    });
    for (let t = 0; t <= 10; t++) s.director.evaluate({ elapsedSec: t }, t);
    expect(s.ended()).toBe('timeout');
    expect(s.logs).toEqual([]);
  });

  it('rejects unknown keys and expression strings in a spec', () => {
    expect(directorSchema.safeParse({ detectors: [{ actionId: 'x', done: 'spo2 < 90' }] }).success).toBe(false);
    expect(directorSchema.safeParse({ detectors: [{ actionId: 'x', done: { fact: 'v', gt: 1 }, typo: 1 }] }).success).toBe(false);
  });
});

describe('Director reactions', () => {
  const spec = {
    reactions: [
      { id: 'answer', on: { action: 'drug', where: { class: 'pressor' } }, do: [{ fireEvent: 'response' }] },
      { id: 'guarded', on: { action: 'ask', where: { what: 'q' } }, when: { fact: 'v', gt: 5 }, do: [{ tell: 'high' }] },
      { id: 'coached', on: { action: 'ask' }, modes: ['guided'], do: [{ log: 'asked' }] },
    ],
  };

  it('run once for every action of the kind they name, and not for others', () => {
    const s = setup(spec);
    s.director.observe({ type: 'drug', atSec: 1, class: 'pressor' });
    s.run(1, 5);
    expect(s.events).toEqual(['response']);
    // A rule would stay silent here: its condition is already true.
    s.director.observe({ type: 'drug', atSec: 6, class: 'pressor' });
    s.director.observe({ type: 'drug', atSec: 6, class: 'hypnotic' });
    s.run(6, 10);
    expect(s.events).toEqual(['response', 'response']);
  });

  it('test their further condition as the action is seen, not later', () => {
    const s = setup(spec, 'exam');
    s.director.observe({ type: 'ask', atSec: 1, what: 'q' });
    s.run(1, 1, { v: 0 });
    s.run(2, 5, { v: 9 });
    expect(s.told).toEqual([]);
    s.director.observe({ type: 'ask', atSec: 6, what: 'q' });
    s.run(6, 6, { v: 9 });
    expect(s.told).toEqual(['high']);
  });

  it('keep to the modes they name', () => {
    const guided = setup(spec, 'guided');
    guided.director.observe({ type: 'ask', atSec: 1, what: 'other' });
    guided.run(1, 1);
    expect(guided.logs).toEqual(['asked']);
    const exam = setup(spec, 'exam');
    exam.director.observe({ type: 'ask', atSec: 1, what: 'other' });
    exam.run(1, 1);
    expect(exam.logs).toEqual([]);
  });
});

describe('Director counts', () => {
  it('can ask for actions that differ in a field', () => {
    const s = setup({
      detectors: [{ actionId: 'x', done: { action: 'state', where: { kind: 'differential' }, count: 2, distinct: 'topic' } }],
    });
    s.director.observe({ type: 'state', atSec: 1, kind: 'differential', topic: 'a' });
    s.director.observe({ type: 'state', atSec: 2, kind: 'differential', topic: 'a' });
    s.run(1, 5);
    expect(s.marks).toEqual([]);
    s.director.observe({ type: 'state', atSec: 6, kind: 'differential', topic: 'b' });
    s.run(6, 6);
    expect(s.marks).toEqual([['x', 'done']]);
  });
});

/**
 * Speech reaches the director late: the learner begins to speak, and only
 * some seconds on does a recogniser say what the action was. The numbers
 * here are arbitrary test values, not teaching windows.
 */
describe('Director and spoken actions', () => {
  const timed = { detectors: [{ actionId: 'x', done: { action: 'say' }, onTimeSec: 10, lateSec: 30 }] };

  it('counts a spoken action from when the learner began to say it', () => {
    const s = setup(timed);
    s.run(0, 12, {}, 8);
    // Said at 8 (on time), understood at 13 (which would have been delayed).
    s.director.observe({ type: 'say', atSec: 13, saidAtSec: 8 });
    s.run(13, 13);
    expect(s.counted).toEqual([['x', 'done', 8]]);
  });

  it('judges something done by hand from the present, as before', () => {
    const s = setup(timed);
    s.run(0, 12);
    s.director.observe({ type: 'say', atSec: 13 });
    s.run(13, 13);
    expect(s.counted).toEqual([['x', 'delayed', undefined]]);
  });

  it('does not call an action missed while speech from before the cut-off is still being worked out', () => {
    const s = setup(timed);
    s.run(0, 28);
    // Speech began at 29; the window's limit is 30.
    s.run(29, 34, {}, 29);
    expect(s.marks).toEqual([]);
    s.director.observe({ type: 'say', atSec: 35, saidAtSec: 29 });
    s.run(35, 35);
    expect(s.counted).toEqual([['x', 'delayed', 29]]);
  });

  it('calls it missed when that speech turns out to be nothing, or something else', () => {
    const nothing = setup(timed);
    nothing.run(0, 28);
    nothing.run(29, 34, {}, 29);
    nothing.run(35, 35);
    expect(nothing.marks).toEqual([['x', 'missed']]);

    const other = setup(timed);
    other.run(0, 28);
    other.run(29, 34, {}, 29);
    other.director.observe({ type: 'cough', atSec: 35, saidAtSec: 29 });
    other.run(35, 35);
    expect(other.marks).toEqual([['x', 'missed']]);
  });

  it('does not wait on speech that began after the cut-off, nor count what was said then', () => {
    const s = setup(timed);
    s.run(0, 30);
    s.run(31, 31, {}, 31);
    expect(s.marks).toEqual([['x', 'missed']]);

    // Held open for speech from 29, but the action was in later speech.
    const late = setup(timed);
    late.run(0, 28);
    late.run(29, 34, {}, 29);
    late.director.observe({ type: 'say', atSec: 35, saidAtSec: 32 });
    late.run(35, 35);
    expect(late.marks).toEqual([['x', 'missed']]);
  });

  it('does not count something that only became true while a shut window was being held', () => {
    const s = setup({ detectors: [{ actionId: 'x', done: { fact: 'v', gt: 0 }, lateSec: 30 }] });
    s.run(0, 28, { v: 0 });
    s.run(29, 33, { v: 0 }, 29);
    s.run(34, 34, { v: 1 }, 29);
    s.run(35, 35, { v: 1 });
    expect(s.marks).toEqual([['x', 'missed']]);
  });

  it('orders a spoken action and a spoken deadline by when each was said', () => {
    const spec = {
      detectors: [{ actionId: 'x', done: { action: 'say' }, deadline: { action: 'stop' }, onDeadline: 'incorrect' }],
    };
    // Said before the deadline was, though understood after it.
    const before = setup(spec);
    before.run(0, 9);
    before.director.observe({ type: 'stop', atSec: 12, saidAtSec: 11 });
    before.run(12, 13, {}, 10);
    expect(before.marks).toEqual([]);
    before.director.observe({ type: 'say', atSec: 14, saidAtSec: 10 });
    before.run(14, 14);
    expect(before.counted).toEqual([['x', 'done', 10]]);

    // Said after it.
    const after = setup(spec);
    after.run(0, 9);
    after.director.observe({ type: 'stop', atSec: 12, saidAtSec: 10 });
    after.director.observe({ type: 'say', atSec: 12, saidAtSec: 11 });
    after.run(12, 12);
    expect(after.marks).toEqual([['x', 'incorrect']]);
  });

  it('opens a window only on what was said after it opened', () => {
    const s = setup({ detectors: [{ actionId: 'x', opens: { fact: 'v', gt: 0 }, done: { action: 'say' } }] });
    s.run(0, 4, { v: 0 });
    s.run(5, 6, { v: 1 });
    // Understood after the window opened at 5, but said before it.
    s.director.observe({ type: 'say', atSec: 7, saidAtSec: 3 });
    s.run(7, 7, { v: 1 });
    expect(s.marks).toEqual([]);
    s.director.observe({ type: 'say', atSec: 8, saidAtSec: 6 });
    s.run(8, 8, { v: 1 });
    expect(s.counted).toEqual([['x', 'done', 6]]);
  });
});

/**
 * Several actions on one simulation step. The session stamps every action
 * of a step with the time the step began and evaluates at the time it ends,
 * which these tests imitate (seen at 5, evaluated at 5.1). The action names
 * and the times are arbitrary test values.
 */
describe('Director and actions that arrive together', () => {
  const STEP = 0.1;
  const opensOn = (opens: unknown, done: unknown = { action: 'b' }) => ({ detectors: [{ actionId: 'x', opens, done }] });
  /** Show the director a step's actions, in order, then evaluate as the step ends. */
  const step = (s: ReturnType<typeof setup>, atSec: number, types: string[], facts: Facts = {}) => {
    for (const type of types) s.director.observe({ type, atSec });
    s.director.evaluate(facts, atSec + STEP);
  };

  it('counts what was posted after the action that opened the window, on the same step', () => {
    const s = setup(opensOn({ action: 'a' }));
    step(s, 5, ['a', 'b']);
    expect(s.counted).toEqual([['x', 'done', undefined]]);
  });

  it('does not count what was posted before it, on the same step or an earlier one', () => {
    const same = setup(opensOn({ action: 'a' }));
    step(same, 5, ['b', 'a']);
    expect(same.marks).toEqual([]);
    // The window is open all the same, and the next one counts.
    step(same, 5 + STEP, ['b']);
    expect(same.marks).toEqual([['x', 'done']]);

    const earlier = setup(opensOn({ action: 'a' }));
    step(earlier, 5 - STEP, ['b']);
    step(earlier, 5, ['a']);
    expect(earlier.marks).toEqual([]);
  });

  it('does not count the opening action itself towards what the window asks for', () => {
    const s = setup(opensOn({ action: 'a' }, { action: 'a' }));
    step(s, 5, ['a']);
    expect(s.marks).toEqual([]);
    step(s, 6, ['a']);
    expect(s.marks).toEqual([['x', 'done']]);
  });

  it('opens on the action that completes a count, and judges from there', () => {
    const one = setup(opensOn({ action: 'a', count: 2 }));
    step(one, 5, ['a', 'b', 'a', 'b']);
    expect(one.marks).toEqual([['x', 'done']]);

    const two = setup(opensOn({ action: 'a', count: 2 }, { action: 'b', count: 2 }));
    step(two, 5, ['a', 'b', 'a', 'b']);
    expect(two.marks).toEqual([]);
    step(two, 5 + STEP, ['b']);
    expect(two.marks).toEqual([['x', 'done']]);
  });

  it('applies the same order to what makes the action incorrect', () => {
    const spec = { detectors: [{ actionId: 'x', opens: { action: 'a' }, done: { action: 'b' }, incorrectWhen: { action: 'c' } }] };
    const after = setup(spec);
    step(after, 5, ['a', 'c', 'b']);
    expect(after.marks).toEqual([['x', 'incorrect']]);
    const before = setup(spec);
    step(before, 5, ['c', 'a', 'b']);
    expect(before.marks).toEqual([['x', 'done']]);
  });

  it('still judges a window the facts opened only from the next step on', () => {
    const s = setup(opensOn({ fact: 'v', gt: 0 }));
    step(s, 4, [], { v: 0 });
    // Posted on the step at whose end the fact is first seen true.
    step(s, 5, ['b'], { v: 1 });
    expect(s.marks).toEqual([]);
    step(s, 5 + STEP, ['b'], { v: 1 });
    expect(s.marks).toEqual([['x', 'done']]);
  });

  it('treats a window as opened by the facts when its action was seen on an earlier step', () => {
    const s = setup(opensOn({ all: [{ action: 'a' }, { fact: 'v', gt: 0 }] }));
    step(s, 3, ['a'], { v: 0 });
    step(s, 4, ['b'], { v: 0 });
    step(s, 5, ['b'], { v: 1 });
    expect(s.marks).toEqual([]);
    step(s, 5 + STEP, ['b'], { v: 1 });
    expect(s.marks).toEqual([['x', 'done']]);
  });

  it('treats a window as opened by its action when the facts were already there', () => {
    const s = setup(opensOn({ all: [{ action: 'a' }, { fact: 'v', gt: 0 }] }));
    step(s, 4, ['b'], { v: 1 });
    step(s, 5, ['b', 'a', 'b'], { v: 1 });
    expect(s.marks).toEqual([['x', 'done']]);
  });

  it('opens a spoken window from when it was said, and a counted one from the action that completed the count', () => {
    // Said at 3 and understood at 5; the hands did `b` at 4.
    const said = setup(opensOn({ action: 'a' }));
    step(said, 4, ['b']);
    said.director.observe({ type: 'a', atSec: 5, saidAtSec: 3 });
    said.director.evaluate({}, 5 + STEP);
    expect(said.counted).toEqual([['x', 'done', undefined]]);

    // Two are needed: one said at 1 (understood at 5), one done by hand at
    // 3. The second to happen is the one at 3, so `b` at 2 came before the
    // window and `b` at 4 after it.
    const early = setup(opensOn({ action: 'a', count: 2 }));
    step(early, 2, ['b']);
    step(early, 3, ['a']);
    early.director.observe({ type: 'a', atSec: 5, saidAtSec: 1 });
    early.director.evaluate({}, 5 + STEP);
    expect(early.marks).toEqual([]);

    const late = setup(opensOn({ action: 'a', count: 2 }));
    step(late, 3, ['a']);
    step(late, 4, ['b']);
    late.director.observe({ type: 'a', atSec: 5, saidAtSec: 1 });
    late.director.evaluate({}, 5 + STEP);
    expect(late.marks).toEqual([['x', 'done']]);
  });
});

describe('whether how much a session coaches changes anything in a case', () => {
  const detector = { actionId: 'x', opens: { fact: 'ready', eq: true }, done: { action: 'call_help' } };
  const rule = { id: 'r', when: { fact: 'ready', eq: true }, do: [{ log: 'Ready' }] };
  const reaction = { id: 'a', on: { action: 'call_help' }, do: [{ log: 'Help called' }] };
  const of = (input: unknown) => coaches(directorSchema.parse(input));

  it('does not in a case with no hint and no rule for one level', () => {
    expect(of({})).toBe(false);
    expect(of({ detectors: [detector], rules: [rule], reactions: [reaction] })).toBe(false);
    expect(of({ detectors: [{ ...detector, hints: [] }] })).toBe(false);
  });

  it('does with a hint, or a rule or a reaction that is for some levels only', () => {
    expect(of({ detectors: [{ ...detector, hints: [{ tier: 1, afterSec: 5, say: 'Look again.' }] }] })).toBe(true);
    expect(of({ rules: [{ ...rule, modes: ['guided'] }] })).toBe(true);
    expect(of({ reactions: [{ ...reaction, modes: ['guided', 'practice'] }] })).toBe(true);
  });
});

/**
 * An instructor's mark on an expected action, and the mark taken back. The
 * action names, the facts and the times are arbitrary test values.
 */
describe('Director as the session ends', () => {
  const spec = {
    transitions: [{ from: 'a', to: 'b', when: { action: 'drug' } }],
    detectors: [
      { actionId: 'given', done: { action: 'drug' }, hints: [{ tier: 1, afterSec: 5, say: 'nudge' }] },
      { actionId: 'opened', opens: { action: 'drug' }, openEventId: 'ev', done: { action: 'drug' }, hints: [{ tier: 1, afterSec: 0, say: 'now' }] },
      { actionId: 'waiting', done: { action: 'check' }, hints: [{ tier: 1, afterSec: 5, say: 'look' }] },
    ],
    rules: [{ id: 'r', when: { action: 'drug' }, do: [{ fireEvent: 'rule' }, { log: 'seen' }] }],
    reactions: [{ id: 'x', on: { action: 'drug' }, do: [{ fireEvent: 'reaction' }, { tell: 'felt' }] }],
    end: [{ outcome: 'over', when: { action: 'drug' } }],
  };

  it('reaches its verdicts on what was done since the last evaluation, and does nothing else', () => {
    const s = setup(spec);
    s.run(0, 4);
    s.director.observe({ type: 'drug', atSec: 5 });
    s.director.judgeLast({}, 5);
    expect(s.marks).toEqual([['given', 'done']]);
    expect([s.events, s.logs, s.told, s.cues, s.phase(), s.ended()]).toEqual([[], [], [], [], 'a', null]);
    // One evaluation more does all of it.
    const on = setup(spec);
    on.run(0, 4);
    on.director.observe({ type: 'drug', atSec: 5 });
    on.run(5, 5);
    expect(on.marks).toEqual(s.marks);
    expect([on.events, on.logs, on.told, on.phase(), on.ended()]).toEqual([['ev', 'reaction', 'rule'], ['seen'], ['felt'], 'b', 'over']);
    expect(on.cues.map((c) => c.say)).toEqual(['now', 'look']);
  });

  it('has nothing to judge when nothing was done, or when the case had ended', () => {
    const idle = setup({ detectors: [{ actionId: 'x', done: { fact: 'v', gt: 0 }, lateSec: 3 }] });
    idle.run(0, 2, { v: 0 });
    idle.director.judgeLast({ v: 1 }, 9);
    expect(idle.marks).toEqual([]);
    const over = setup({ detectors: [{ actionId: 'x', done: { action: 'drug' } }], end: [{ outcome: 'over', when: { fact: 'elapsedSec', gte: 2 } }] });
    over.run(0, 2, { elapsedSec: 2 });
    over.director.observe({ type: 'drug', atSec: 5 });
    over.director.judgeLast({ elapsedSec: 2 }, 2);
    expect(over.marks).toEqual([]);
  });
});

describe('Director under an instructor’s mark', () => {
  /** A hint as a rule set writes one: how strong it is (1 a nudge, 3 a rescue), how long it waits, what it says. */
  const hint = (tier: 1 | 2 | 3, afterSec: number, say: string, when?: object) => ({ tier, afterSec, say, ...(when ? { when } : {}) });
  /** A window that opens on a fact, fires an event as it opens, hints, and is done by a fact. */
  const windowed = {
    actionId: 'x',
    opens: { fact: 'low', eq: true },
    openEventId: 'ev',
    done: { fact: 'v', gt: 0 },
    hints: [hint(1, 5, 'nudge')],
  };
  const credited = { actionId: 'never', opens: { fact: 'never', eq: true }, done: { action: 'b' }, ifNeverOpened: 'done' };

  it('still silences the rules: no mark, no hint, no opening event, not among the open windows, not credited at the end', () => {
    const story = (s: ReturnType<typeof setup>) => {
      s.run(0, 1, { low: false, v: 0 });
      s.run(2, 20, { low: true, v: 0 });
      s.run(21, 25, { low: true, v: 1 });
      s.director.finalize();
    };
    // With nobody marking, the rules do all of it.
    const free = setup({ detectors: [windowed, credited] });
    free.run(0, 3, { low: true, v: 0 });
    expect(free.director.openWindows()).toEqual([{ actionId: 'x', sinceSec: 0 }]);
    const plain = setup({ detectors: [windowed, credited] });
    story(plain);
    expect(plain.events).toEqual(['ev']);
    expect(plain.cues.map((c) => c.say)).toEqual(['nudge']);
    expect(plain.marks).toEqual([
      ['x', 'done'],
      ['never', 'done'],
    ]);

    const s = setup({ detectors: [windowed, credited] });
    s.director.overrule('x', 'missed');
    s.director.overrule('never', 'missed');
    s.run(0, 1, { low: false, v: 0 });
    s.run(2, 20, { low: true, v: 0 });
    expect(s.director.openWindows()).toEqual([]);
    s.run(21, 25, { low: true, v: 1 });
    expect(s.director.openWindows()).toEqual([]);
    s.director.finalize();
    expect(s.marks).toEqual([]);
    expect(s.cues).toEqual([]);
    expect(s.events).toEqual([]);
    expect(s.director.judged('x')).toBe(false);
  });

  it('is, to the session, as if its detector were not in the rule set: everything else goes on as it did', () => {
    const others = {
      transitions: [{ from: 'a', to: 'b', when: { action: 'go' } }],
      rules: [{ id: 'r', once: false, when: { fact: 'v', gt: 0 }, do: [{ log: 'rose' }, { fireEvent: 'by-rule' }] }],
      reactions: [{ id: 'x', on: { action: 'go' }, do: [{ tell: 'gone' }, { signal: 'went' }] }],
      end: [{ outcome: 'time', when: { fact: 'elapsedSec', gte: 40 } }],
    };
    const other = { actionId: 'y', done: { action: 'go' }, hints: [hint(1, 3, 'for y')] };
    const story = (s: ReturnType<typeof setup>) => {
      for (let t = 0; t <= 45; t++) {
        if (t === 12) s.director.observe({ type: 'go', atSec: t });
        s.director.evaluate({ low: t > 4, v: t > 8 && t < 20 ? 1 : t > 30 ? 1 : 0, elapsedSec: t }, t);
      }
      s.director.finalize();
      return { marks: s.marks, counted: s.counted, told: s.told, cues: s.cues, logs: s.logs, events: s.events, phase: s.phase(), ended: s.ended() };
    };
    const without = setup({ ...others, detectors: [other] });
    const marked = setup({ ...others, detectors: [windowed, other, credited] });
    marked.director.overrule('x', 'done');
    marked.director.overrule('never', 'incorrect');
    expect(story(marked)).toEqual(story(without));
    expect(without.marks).toEqual([['y', 'done']]);
    expect(without.ended()).toBe('time');
  });

  describe('handed back, an action the rules had not judged is judged as if the mark had never been there', () => {
    it('something done by hand while the mark stood counts at the step it was done, not at the clearing', () => {
      const timed = { detectors: [{ actionId: 'x', done: { action: 'set' }, onTimeSec: 10 }] };
      const s = setup(timed);
      s.run(0, 2);
      s.director.overrule('x', 'missed');
      s.run(3, 4);
      // On time, at 5.
      s.director.observe({ type: 'set', atSec: 5 });
      s.run(5, 29);
      expect(s.marks).toEqual([]);
      s.director.handBack('x');
      // Judged at the clearing it would read late: thirty seconds in.
      expect(s.counted).toEqual([['x', 'done', 5]]);
      s.run(30, 40);
      expect(s.marks).toHaveLength(1);
    });

    it('a deadline that passed while the mark stood gives missed for something done after it', () => {
      // The mistaken tap: a first step marked done by an instructor, the
      // step that is its deadline taken, the first step done only then,
      // and the mark taken back.
      const spec = { detectors: [{ actionId: 'first', done: { action: 'set' }, deadline: { action: 'give' } }] };
      const slip = setup(spec);
      slip.run(0, 4);
      slip.director.overrule('first', 'done');
      slip.run(5, 19);
      slip.director.observe({ type: 'give', atSec: 20 });
      slip.run(20, 29);
      slip.director.observe({ type: 'set', atSec: 30 });
      slip.run(30, 39);
      expect(slip.marks).toEqual([]);
      slip.director.handBack('first');
      expect(slip.counted).toEqual([['first', 'missed', 20]]);
      slip.run(40, 60);
      expect(slip.marks).toHaveLength(1);

      // Without the slip the rules say the same, at the deadline.
      const none = setup(spec);
      none.run(0, 19);
      none.director.observe({ type: 'give', atSec: 20 });
      none.run(20, 29);
      none.director.observe({ type: 'set', atSec: 30 });
      none.run(30, 60);
      expect(none.marks).toEqual([['first', 'missed']]);

      // And done before the deadline, under the mark, is done.
      const inTime = setup(spec);
      inTime.director.overrule('first', 'missed');
      inTime.run(0, 9);
      inTime.director.observe({ type: 'set', atSec: 10 });
      inTime.run(10, 19);
      inTime.director.observe({ type: 'give', atSec: 20 });
      inTime.run(20, 39);
      inTime.director.handBack('first');
      expect(inTime.counted).toEqual([['first', 'done', 10]]);
    });

    it('a time limit that ran out while the mark stood gives missed, and a window that should have opened then is open from then', () => {
      const limited = setup({ detectors: [{ actionId: 'x', done: { fact: 'v', gt: 0 }, lateSec: 10 }] });
      limited.director.overrule('x', 'done');
      limited.run(0, 20, { v: 0 });
      limited.run(21, 25, { v: 1 });
      limited.director.handBack('x');
      expect(limited.marks).toEqual([['x', 'missed']]);

      const opened = setup({ detectors: [{ actionId: 'x', opens: { fact: 'low', eq: true }, done: { action: 'set' }, onTimeSec: 10 }] });
      opened.director.overrule('x', 'missed');
      opened.run(0, 4, { low: false });
      opened.run(5, 29, { low: true });
      opened.director.handBack('x');
      expect(opened.director.openWindows()).toEqual([{ actionId: 'x', sinceSec: 5 }]);
      // Done at 30, twenty-five seconds after the window opened: late.
      opened.director.observe({ type: 'set', atSec: 30 });
      opened.run(30, 30, { low: true });
      expect(opened.marks).toEqual([['x', 'delayed']]);
    });

    it('a fact that must hold for a time is timed across the mark', () => {
      const held = { detectors: [{ actionId: 'x', done: { fact: 'v', gt: 0, forSec: 10 } }] };
      // Holding since 3: the mark comes and goes, and it is done at 13.
      const through = setup(held);
      through.run(0, 2, { v: 0 });
      through.run(3, 5, { v: 1 });
      through.director.overrule('x', 'missed');
      through.run(6, 8, { v: 1 });
      through.director.handBack('x');
      through.run(9, 12, { v: 1 });
      expect(through.marks).toEqual([]);
      through.run(13, 13, { v: 1 });
      expect(through.marks).toEqual([['x', 'done']]);

      // It stopped holding while the mark stood: timed afresh from when it came back.
      const broken = setup(held);
      broken.run(0, 2, { v: 0 });
      broken.run(3, 5, { v: 1 });
      broken.director.overrule('x', 'missed');
      broken.run(6, 7, { v: 0 });
      broken.run(8, 8, { v: 1 });
      broken.director.handBack('x');
      broken.run(9, 17, { v: 1 });
      expect(broken.marks).toEqual([]);
      broken.run(18, 18, { v: 1 });
      expect(broken.marks).toEqual([['x', 'done']]);
    });

    it('carries on where the rules had reached nothing', () => {
      const s = setup({ detectors: [{ actionId: 'x', done: { action: 'set' } }] });
      s.run(0, 2);
      s.director.overrule('x', 'done');
      s.run(3, 5);
      s.director.handBack('x');
      expect(s.marks).toEqual([]);
      expect(s.director.judged('x')).toBe(false);
      expect(s.director.openWindows()).toEqual([{ actionId: 'x', sinceSec: 0 }]);
      s.director.observe({ type: 'set', atSec: 8 });
      s.run(6, 8);
      expect(s.counted).toEqual([['x', 'done', undefined]]);
      expect(s.director.judged('x')).toBe(true);
    });

    it('is credited at the end like any other when its window never opened', () => {
      const s = setup({ detectors: [credited] });
      s.director.overrule('never', 'missed');
      s.run(0, 10, { never: false });
      s.director.handBack('never');
      s.run(11, 20, { never: false });
      s.director.finalize();
      expect(s.marks).toEqual([['never', 'done']]);
    });
  });

  it('hands over a verdict reached while the mark stood once, at the hand-back, and never one it handed over before', () => {
    const spec = { detectors: [{ actionId: 'x', done: { fact: 'v', gt: 0 } }] };
    const quiet = setup(spec);
    quiet.run(0, 2, { v: 0 });
    quiet.director.overrule('x', 'missed');
    quiet.run(3, 9, { v: 1 });
    expect(quiet.marks).toEqual([]);
    // Reached, and not handed over: the action is still the rules' to mark.
    expect(quiet.director.judged('x')).toBe(false);
    quiet.director.handBack('x');
    expect(quiet.counted).toEqual([['x', 'done', 3]]);
    expect(quiet.director.judged('x')).toBe(true);
    quiet.director.handBack('x');
    quiet.run(10, 20, { v: 1 });
    expect(quiet.marks).toHaveLength(1);

    // The rules' own verdict first, then an instructor's mark over it.
    const over = setup(spec);
    over.run(0, 3, { v: 1 });
    expect(over.marks).toEqual([['x', 'done']]);
    expect(over.director.judged('x')).toBe(true);
    over.director.overrule('x', 'missed');
    over.run(4, 8, { v: 1 });
    over.director.handBack('x');
    over.run(9, 20, { v: 1 });
    expect(over.marks).toEqual([['x', 'done']]);
    expect(over.director.judged('x')).toBe(true);

    // Taking back a mark that is not there does nothing.
    const none = setup(spec);
    none.run(0, 2, { v: 0 });
    none.director.handBack('x');
    none.director.handBack('no-such-action');
    expect(none.marks).toEqual([]);
    expect(none.director.judged('no-such-action')).toBe(false);
  });

  it('gives the moment something said counted from, when a verdict reached under the mark was for speech', () => {
    const s = setup({ detectors: [{ actionId: 'x', done: { action: 'say' } }] });
    s.director.overrule('x', 'missed');
    s.run(0, 12, {}, 8);
    s.director.observe({ type: 'say', atSec: 13, saidAtSec: 8 });
    s.run(13, 20);
    s.director.handBack('x');
    expect(s.counted).toEqual([['x', 'done', 8]]);
  });

  it('does not say afterwards the hints that fell due while the mark stood; later ones are said', () => {
    const spec = {
      detectors: [
        {
          actionId: 'x',
          done: { fact: 'v', gt: 0 },
          hints: [hint(1, 5, 'early'), hint(2, 8, 'in its place', { fact: 'in', eq: true }), hint(3, 20, 'later')],
        },
      ],
    };
    const s = setup(spec);
    s.run(0, 1, { v: 0, in: true });
    s.director.overrule('x', 'missed');
    s.run(2, 12, { v: 0, in: true });
    s.director.handBack('x');
    expect(s.cues).toEqual([]);
    s.run(13, 19, { v: 0, in: true });
    expect(s.cues).toEqual([]);
    s.run(20, 30, { v: 0, in: true });
    expect(s.cues.map((c) => c.say)).toEqual(['later']);
  });

  it('fires the opening event of a window that opened while the mark stood at the hand-back, once', () => {
    const s = setup({ detectors: [windowed] });
    s.run(0, 2, { low: false, v: 0 });
    s.director.overrule('x', 'missed');
    s.run(3, 4, { low: false, v: 0 });
    s.run(5, 8, { low: true, v: 0 });
    expect(s.events).toEqual([]);
    s.director.handBack('x');
    expect(s.events).toEqual(['ev']);
    expect(s.director.openWindows()).toEqual([{ actionId: 'x', sinceSec: 5 }]);
    s.director.handBack('x');
    s.run(9, 30, { low: true, v: 0 });
    expect(s.events).toEqual(['ev']);

    // A window that had opened before the mark has fired its event already.
    const before = setup({ detectors: [windowed] });
    before.run(0, 3, { low: true, v: 0 });
    before.director.overrule('x', 'missed');
    before.run(4, 6, { low: true, v: 0 });
    before.director.handBack('x');
    expect(before.events).toEqual(['ev']);

    // Opened and judged under the mark: the event, then the verdict.
    const both = setup({ detectors: [windowed] });
    both.director.overrule('x', 'missed');
    both.run(0, 3, { low: true, v: 0 });
    both.run(4, 6, { low: true, v: 1 });
    both.director.handBack('x');
    expect(both.events).toEqual(['ev']);
    expect(both.counted).toEqual([['x', 'done', 4]]);
    // In that order: what a record replays to holds the event's line
    // before the mark's, and under Suggest the two offers in that order.
    expect(both.calls).toEqual(['event:ev', 'mark:x:done']);
  });

  it('marked again after being taken back, it is silent again', () => {
    const s = setup({ detectors: [{ actionId: 'x', done: { fact: 'v', gt: 0 } }] });
    s.director.overrule('x', 'missed');
    s.run(0, 3, { v: 0 });
    s.director.handBack('x');
    s.director.overrule('x', 'done');
    s.run(4, 9, { v: 1 });
    expect(s.marks).toEqual([]);
    s.director.handBack('x');
    expect(s.counted).toEqual([['x', 'done', 4]]);
  });
});

describe('Director: an event that has happened', () => {
  it('holds from when the event has fired, and never before', () => {
    const s = setup({ rules: [{ id: 'r', when: { event: 'e' }, do: [{ log: 'seen' }] }] });
    s.run(0, 5);
    expect(s.logs).toEqual([]);
    s.happened.add('e');
    s.run(6, 20);
    expect(s.logs).toEqual(['seen']);
  });

  it('sees an event an earlier rule fired on the same step', () => {
    const s = setup({
      rules: [
        { id: 'first', when: { fact: 'v', gt: 0 }, do: [{ fireEvent: 'e' }] },
        { id: 'second', when: { event: 'e' }, do: [{ log: 'seen' }] },
      ],
    });
    s.run(0, 0, { v: 1 });
    expect(s.logs).toEqual(['seen']);
  });

  it('opens a window from then: what was done before it does not count', () => {
    const spec = { detectors: [{ actionId: 'x', opens: { event: 'e' }, done: { action: 'drug' }, lateSec: 10 }] };
    const early = setup(spec);
    early.director.observe({ type: 'drug', atSec: 0 });
    early.run(0, 2);
    early.happened.add('e');
    early.run(3, 14);
    expect(early.marks).toEqual([['x', 'missed']]);
    const after = setup(spec);
    after.happened.add('e');
    after.run(0, 1);
    after.director.observe({ type: 'drug', atSec: 2 });
    after.run(2, 2);
    expect(after.marks).toEqual([['x', 'done']]);
  });

  it('lists every event a condition waits for, wherever the condition is', () => {
    const spec = directorSchema.parse({
      transitions: [{ from: 'a', to: 'b', when: { event: 't' } }],
      detectors: [
        {
          actionId: 'x',
          opens: { all: [{ event: 'o' }] },
          done: { any: [{ action: 'drug' }, { event: 'd' }] },
          deadline: { not: { event: 'dl' } },
          incorrectWhen: { event: 'i' },
          hints: [{ tier: 1, afterSec: 1, when: { event: 'h' }, say: 'made-up' }],
        },
      ],
      rules: [{ id: 'r', when: { event: 'o' }, do: [{ log: 'x' }] }],
      reactions: [{ id: 'q', on: { action: 'drug' }, when: { event: 'rx' }, do: [{ log: 'x' }] }],
      end: [{ outcome: 'over', when: { event: 'end' } }],
    });
    expect(awaitedEvents(spec)).toEqual(['t', 'o', 'd', 'dl', 'i', 'h', 'rx', 'end']);
  });

  it('is its own shape: nothing else may be written with it', () => {
    expect(directorSchema.safeParse({ rules: [{ id: 'r', when: { event: 'e', forSec: 5 }, do: [{ log: 'x' }] }] }).success).toBe(false);
    expect(directorSchema.safeParse({ rules: [{ id: 'r', when: { event: '' }, do: [{ log: 'x' }] }] }).success).toBe(false);
  });
});
