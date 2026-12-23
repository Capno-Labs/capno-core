import { describe, expect, it } from 'vitest';
import { learnerViewSchema } from '../rules/case/view';
import { learnerActionSchema } from '../rules/protocol';
import { Outbox, OUTBOX_LIMIT, RESEND_MS, STALLED_AFTER, type StationInput } from './outbox';
import { HOLD_MS, SETTLE_MS, StationTablet } from './tablet';
import { MAX_ACTIONS_PER_MESSAGE, stationMessageSchema } from './wire';

const help = [{ type: 'call_help' }];

/** An outbox with the test's own clock and a line that only records. */
function outbox(
  options: { device?: string; startAt?: number; send?: (message: StationInput) => void; waiting?: StationInput[] } = {},
) {
  let nowMs = 0;
  const timers: { at: number; run: () => void; live: boolean }[] = [];
  const sent: StationInput[] = [];
  const numbers: number[] = [];
  const keeps: number[][] = [];
  let changes = 0;
  const box = new Outbox({
    device: options.device ?? 'station-one',
    startAt: options.startAt,
    send: (message) => {
      // What goes on the line is what the controller's end parses.
      sent.push(stationMessageSchema.parse(JSON.parse(JSON.stringify(message))) as StationInput);
      options.send?.(message);
    },
    setTimer: (run, ms) => {
      const timer = { at: nowMs + ms, run, live: true };
      timers.push(timer);
      return timer;
    },
    clearTimer: (timer) => void ((timer as { live: boolean }).live = false),
    changed: () => void (changes += 1),
    numbered: (next) => void numbers.push(next),
    waiting: options.waiting,
    kept: (waiting) => void keeps.push(waiting.map((m) => m.seq)),
  });
  /** Let `ms` pass, a tenth of a second at a time. */
  const run = (ms: number) => {
    for (let i = 0; i < Math.round(ms / 100); i++) {
      nowMs += 100;
      for (const timer of timers.filter((t) => t.live && t.at <= nowMs)) {
        timer.live = false;
        timer.run();
      }
    }
  };
  return { box, sent, run, numbers, keeps, changes: () => changes, pending: () => timers.filter((t) => t.live).length };
}

const seqs = (sent: StationInput[]) => sent.map((m) => m.seq);

describe('a station’s outbox', () => {
  it('numbers what is pressed from 1 and sends the first at once', () => {
    const { box, sent } = outbox();
    expect(box.enqueue(help)).toBe(true);
    expect(sent).toEqual([{ t: 'input', device: 'station-one', seq: 1, actions: help }]);
    expect(box.waiting).toBe(1);
  });

  it('sends one at a time, in order: the next goes when the one before is acknowledged', () => {
    const { box, sent } = outbox();
    box.enqueue([{ type: 'perform', what: 'a' }]);
    box.enqueue([{ type: 'perform', what: 'b' }]);
    box.enqueue([{ type: 'perform', what: 'c' }]);
    expect(seqs(sent)).toEqual([1]);
    expect(box.waiting).toBe(3);
    expect(box.acknowledge('station-one', 1)).toBe(true);
    expect(seqs(sent)).toEqual([1, 2]);
    expect(box.acknowledge('station-one', 2)).toBe(true);
    expect(box.acknowledge('station-one', 3)).toBe(true);
    expect(sent.map((m) => m.actions)).toEqual([[{ type: 'perform', what: 'a' }], [{ type: 'perform', what: 'b' }], [{ type: 'perform', what: 'c' }]]);
    expect(box.waiting).toBe(0);
  });

  it('sends a message again about once a second until it is acknowledged, and then no more', () => {
    const { box, sent, run, pending } = outbox();
    box.enqueue(help);
    run(RESEND_MS - 100);
    expect(seqs(sent)).toEqual([1]);
    run(100);
    expect(seqs(sent)).toEqual([1, 1]);
    run(RESEND_MS * 3);
    expect(seqs(sent)).toEqual([1, 1, 1, 1, 1]);
    // Every copy is the same message: the controller takes it once.
    expect(new Set(sent.map((m) => JSON.stringify(m))).size).toBe(1);
    box.acknowledge('station-one', 1);
    expect(pending()).toBe(0);
    run(RESEND_MS * 5);
    expect(sent).toHaveLength(5);
  });

  it('through a silence keeps everything, and sends nothing later before what came first', () => {
    const { box, sent, run } = outbox();
    for (let i = 0; i < 5; i++) box.enqueue([{ type: 'perform', what: `step_${i}` }]);
    run(RESEND_MS * 10);
    expect(new Set(seqs(sent))).toEqual(new Set([1]));
    expect(box.waiting).toBe(5);
    // The controller is back and answers each as it arrives.
    for (let seq = 1; seq <= 5; seq++) box.acknowledge('station-one', seq);
    expect(seqs(sent).slice(-4)).toEqual([2, 3, 4, 5]);
    expect(box.waiting).toBe(0);
  });

  it('starts the wait afresh for each message', () => {
    const { box, sent, run } = outbox();
    box.enqueue(help);
    box.enqueue(help);
    run(RESEND_MS - 100);
    box.acknowledge('station-one', 1);
    expect(seqs(sent)).toEqual([1, 2]);
    run(RESEND_MS - 100);
    expect(seqs(sent)).toEqual([1, 2]);
    run(100);
    expect(seqs(sent)).toEqual([1, 2, 2]);
  });

  it('takes no notice of an acknowledgement for another station, or for a number that is not waiting', () => {
    const { box, sent, run } = outbox();
    box.enqueue(help);
    box.enqueue(help);
    expect(box.acknowledge('station-two', 1)).toBe(false);
    expect(box.acknowledge('station-one', 2)).toBe(false);
    expect(box.acknowledge('station-one', 7)).toBe(false);
    expect(box.waiting).toBe(2);
    run(RESEND_MS);
    expect(seqs(sent)).toEqual([1, 1]);
  });

  it('is not put out by an acknowledgement that arrives twice', () => {
    const { box, sent } = outbox();
    box.enqueue(help);
    box.enqueue(help);
    expect(box.acknowledge('station-one', 1)).toBe(true);
    expect(box.acknowledge('station-one', 1)).toBe(false);
    expect(box.waiting).toBe(1);
    expect(seqs(sent)).toEqual([1, 2]);
  });

  it('says when the controller has not answered for a while, and stops saying so when it does', () => {
    const { box, run } = outbox();
    expect(box.stalled).toBe(false);
    box.enqueue(help);
    run(RESEND_MS * (STALLED_AFTER - 1) - 100);
    expect(box.stalled).toBe(false);
    run(100);
    expect(box.stalled).toBe(true);
    box.acknowledge('station-one', 1);
    expect(box.stalled).toBe(false);
  });

  it('treats a send that throws as not sent: it goes again', () => {
    let down = true;
    const { box, sent, run } = outbox({
      send: () => {
        if (down) throw new Error('line closed');
      },
    });
    expect(box.enqueue(help)).toBe(true);
    run(RESEND_MS);
    down = false;
    run(RESEND_MS);
    expect(seqs(sent)).toEqual([1, 1, 1]);
    expect(box.waiting).toBe(1);
  });

  it('keeps one timer when the acknowledgement arrives during the send', () => {
    const made = outbox({ send: (message) => made.box.acknowledge(message.device, message.seq) });
    made.box.enqueue(help);
    made.box.enqueue(help);
    expect(seqs(made.sent)).toEqual([1, 2]);
    expect(made.box.waiting).toBe(0);
    expect(made.pending()).toBe(0);
    made.run(RESEND_MS * 3);
    expect(made.sent).toHaveLength(2);
  });

  it('goes on from the number it is given, and says which number is next, so a reload reuses none', () => {
    const first = outbox();
    first.box.enqueue(help);
    first.box.enqueue(help);
    expect(first.numbers).toEqual([2, 3]);
    // The page is reloaded: the queue is gone, the numbering is not.
    const second = outbox({ startAt: first.numbers[first.numbers.length - 1] });
    second.box.enqueue(help);
    expect(seqs(second.sent)).toEqual([3]);
  });

  it('counts from 1 when the number it is given is not one', () => {
    for (const startAt of [0, -3, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const { box, sent } = outbox({ startAt });
      box.enqueue(help);
      expect(seqs(sent)).toEqual([1]);
    }
  });

  it('does not take a message the line would not carry', () => {
    const { box, sent } = outbox();
    expect(box.enqueue([])).toBe(false);
    expect(box.enqueue(Array.from({ length: MAX_ACTIONS_PER_MESSAGE + 1 }, () => ({ type: 'call_help' })))).toBe(false);
    expect(sent).toEqual([]);
    expect(box.enqueue(Array.from({ length: MAX_ACTIONS_PER_MESSAGE }, () => ({ type: 'call_help' })))).toBe(true);
    expect(seqs(sent)).toEqual([1]);
  });

  it('stops taking more when it is full, and says so', () => {
    const { box } = outbox();
    for (let i = 0; i < OUTBOX_LIMIT; i++) expect(box.enqueue(help)).toBe(true);
    expect(box.enqueue(help)).toBe(false);
    expect(box.waiting).toBe(OUTBOX_LIMIT);
  });

  it('sends nothing more once closed', () => {
    const { box, sent, run, pending } = outbox();
    box.enqueue(help);
    box.close();
    expect(pending()).toBe(0);
    run(RESEND_MS * 3);
    expect(box.enqueue(help)).toBe(false);
    expect(box.acknowledge('station-one', 1)).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it('tells the screen when what is waiting changes', () => {
    const { box, changes } = outbox();
    box.enqueue(help);
    expect(changes()).toBe(1);
    box.acknowledge('station-one', 1);
    expect(changes()).toBe(2);
  });
});

/**
 * A station's model and its outbox on a line that loses messages, to a
 * controller that takes each number once and acknowledges every copy.
 */
describe('what a station presses, over a line that loses messages', () => {
  const view = learnerViewSchema.parse({
    patient: 'Test Patient, 40 y, 70 kg',
    drugs: [{ id: 'drug_a', label: 'Drug A', unit: 'mg', perMl: 10, presets: [50, 100], step: 10, color: '#ffe36e' }],
    fluids: [],
    controls: [{ id: 'flow', label: 'Gas flow', unit: 'L/min', min: 0, max: 15, step: 0.5, initial: 0 }],
    steps: [{ id: 'step_a', label: 'Step A done' }],
    findings: [],
    statements: [],
  });

  it('reaches the controller once each, in the order it was pressed', () => {
    let nowMs = 0;
    const timers: { at: number; run: () => void; live: boolean }[] = [];
    const setTimer = (run: () => void, ms: number) => {
      const timer = { at: nowMs + ms, run, live: true };
      timers.push(timer);
      return timer;
    };
    const clearTimer = (timer: unknown) => void ((timer as { live: boolean }).live = false);

    const taken: unknown[] = [];
    const seen = new Set<number>();
    let arrivals = 0;
    const box: Outbox = new Outbox({
      device: 'station-one',
      setTimer,
      clearTimer,
      changed: () => undefined,
      send: (message) => {
        arrivals += 1;
        // Two of every three sends are lost on the way, or their answer is.
        if (arrivals % 3 !== 0) return;
        if (!seen.has(message.seq)) {
          seen.add(message.seq);
          taken.push(...message.actions.map((action) => learnerActionSchema.parse(action)));
        }
        // The answer comes back a moment later, as it does on a real line.
        setTimer(() => box.acknowledge(message.device, message.seq), 100);
      },
    });
    const model = new StationTablet({
      device: 'station-one',
      send: (actions) => box.enqueue(actions),
      setTimer,
      clearTimer,
      changed: () => undefined,
    });
    const run = (ms: number) => {
      for (let i = 0; i < Math.round(ms / 100); i++) {
        nowMs += 100;
        for (const timer of timers.filter((t) => t.live && t.at <= nowMs)) {
          timer.live = false;
          timer.run();
        }
      }
    };

    const step = model.perform(view.steps[0]);
    run(300);
    const drug = model.giveDrug(view.drugs[0], 100);
    model.adjust(view.controls[0], 1);
    run(HOLD_MS + SETTLE_MS + 30000);

    expect(box.waiting).toBe(0);
    expect(taken).toEqual([
      { type: 'utterance', id: step, state: 'open' },
      { type: 'utterance', id: drug, state: 'open' },
      { type: 'utterance', id: 'station-one-3-turn', state: 'open' },
      { type: 'set', target: 'flow', value: 0.5, change: 'on', utteranceId: 'station-one-3' },
      { type: 'utterance', id: 'station-one-3-turn', state: 'close' },
      { type: 'perform', what: 'step_a', utteranceId: step },
      { type: 'utterance', id: step, state: 'close' },
      { type: 'give', item: 'drug_a', amount: 100, unit: 'mg', utteranceId: drug },
      { type: 'utterance', id: drug, state: 'close' },
    ]);
  });
});

describe('an outbox on a page that was reloaded', () => {
  const was = (seq: number, device = 'station-one'): StationInput => ({ t: 'input', device, seq, actions: help });

  it('tells its host what is waiting each time that changes, for the host to keep', () => {
    const { box, keeps } = outbox();
    box.enqueue(help);
    box.enqueue(help);
    box.acknowledge('station-one', 1);
    box.acknowledge('station-one', 2);
    expect(keeps).toEqual([[1], [1, 2], [2], []]);
  });

  it('sends again what was waiting, oldest first, and goes on counting after it', () => {
    const { box, sent, run } = outbox({ startAt: 5, waiting: [was(3), was(4)] });
    expect(sent.map((m) => m.seq)).toEqual([3]);
    run(RESEND_MS);
    expect(sent.map((m) => m.seq)).toEqual([3, 3]);
    box.acknowledge('station-one', 3);
    box.enqueue(help);
    box.acknowledge('station-one', 4);
    expect(sent.map((m) => m.seq)).toEqual([3, 3, 4, 5]);
    expect(box.waiting).toBe(1);
  });

  it('takes back only its own device’s messages, numbered below its next and rising', () => {
    const { box, sent } = outbox({
      startAt: 5,
      waiting: [was(2, 'another-station'), was(3), was(3), was(2), was(5), was(9), was(4)],
    });
    expect(box.waiting).toBe(2);
    box.acknowledge('station-one', 3);
    expect(sent.map((m) => m.seq)).toEqual([3, 4]);
  });
});
