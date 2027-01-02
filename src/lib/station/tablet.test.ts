import { describe, expect, it } from 'vitest';
import { learnerViewSchema } from '../rules/case/view';
import { learnerActionSchema, type LearnerAction } from '../rules/protocol';
import {
  changeOf,
  counted,
  drawn,
  drawnUp,
  givable,
  HOLD_MS,
  isFlowmeter,
  MAX_AMOUNT,
  reading,
  NOTICES_KEPT,
  SETTLE_MS,
  setting,
  startingAmount,
  StationTablet,
  stepAmount,
  strength,
  tidy,
} from './tablet';
import { forStation, MAX_ACTIONS_PER_MESSAGE, stationMessageSchema } from './wire';

/** A view as a controller sends one: made up for these tests, and parsed
 *  the way a station parses what arrives. */
const view = learnerViewSchema.parse({
  patient: 'Test Patient, 40 y, 70 kg',
  drugs: [
    { id: 'drug_a', label: 'Drug A', unit: 'mg', perMl: 10, presets: [50, 100, 150], step: 10, color: '#ffe36e' },
    { id: 'drug_b', label: 'Drug B', unit: 'mcg', perMl: 100, presets: [], step: 50, color: '#c8a2e8' },
    { id: 'inhaler', label: 'Inhaler', unit: 'mcg', perMl: 100, per: 'puff', presets: [200], step: 100, color: '#9fd4de' },
    { id: 'drug_u', label: 'Drug U', unit: 'units', perMl: 1, presets: [1, 2], step: 1, color: '#ffffff' },
  ],
  fluids: [{ id: 'fluid_a', label: 'Fluid A', unit: 'mL', presets: [250, 500], step: 250 }],
  // Counted one at a time and not drawn up or hung: made up, like the rest.
  counted: [
    { id: 'counted_a', label: 'Counted A', unit: 'mg', presets: [], step: 7, strength: 'fixture words' },
    { id: 'counted_u', label: 'Counted U', unit: 'units', presets: [], step: 1 },
  ],
  controls: [
    { id: 'flow', label: 'Gas flow', unit: 'L/min', min: 0, max: 15, step: 0.5, initial: 0, dot: '#1d9a52' },
    { id: 'agent', label: 'Agent', unit: '%', min: 0, max: 8, step: 0.1, initial: 2 },
    { id: 'cuff', label: 'Cuff interval', unit: 'min', min: 1, max: 10, step: 1, initial: null },
  ],
  steps: [{ id: 'step_a', label: 'Step A done' }],
  findings: [{ id: 'finding_a', label: 'Look at finding A' }],
  statements: [
    { kind: 'recognise', heading: 'The problem is', topics: [{ id: 'topic_a', label: 'topic A' }] },
    { kind: 'differential', heading: 'It could be', topics: [{ id: 'topic_a', label: 'topic A' }, { id: 'topic_b', label: 'topic B' }] },
  ],
});
const [drugA, drugB, inhaler, drugU] = view.drugs;
const [fluidA] = view.fluids;
const [countedA, countedU] = view.counted!;
const [flow, agent, cuff] = view.controls;
const [stepA] = view.steps;
const [findingA] = view.findings;
const [recognise, differential] = view.statements;

/**
 * A station's model with the test's own clock. Every message it hands on
 * is checked the way the controller checks it: as a message on the line,
 * and action by action against the protocol's list. `turns` has what says
 * that a control is being moved, apart from what is entered (`sent`). The
 * controller says at once that it has each message, unless it does not answer.
 */
function station(device = 'station-one', { answers = true, room = true, firstPress }: { answers?: boolean; room?: boolean; firstPress?: number } = {}) {
  let nowMs = 0;
  const timers: { at: number; run: () => void; live: boolean }[] = [];
  const sent: LearnerAction[][] = [];
  const turns: string[] = [];
  let changes = 0;
  const model: StationTablet = new StationTablet({
    device,
    ...(firstPress === undefined ? {} : { firstPress }),
    send: (actions) => {
      if (!room) return false;
      const message = stationMessageSchema.parse(JSON.parse(JSON.stringify({ t: 'input', device, seq: sent.length + 1, actions })));
      if (message.t !== 'input') throw new Error('not an input');
      expect(message.actions.length).toBeLessThanOrEqual(MAX_ACTIONS_PER_MESSAGE);
      const read = message.actions.map((action) => learnerActionSchema.parse(action));
      // Nothing is lost to the parse: what was sent is what the protocol reads.
      expect(read).toEqual(actions);
      const entered = read.filter((a) => a.type !== 'utterance' || !a.id.endsWith('-turn'));
      for (const a of read) if (a.type === 'utterance' && !entered.includes(a)) turns.push(`${a.state} ${a.id}`);
      if (entered.length > 0) sent.push(entered);
      if (answers) model.delivered(message.actions);
      return true;
    },
    setTimer: (run, ms) => {
      const timer = { at: nowMs + ms, run, live: true };
      timers.push(timer);
      return timer;
    },
    clearTimer: (timer) => void ((timer as { live: boolean }).live = false),
    changed: () => void (changes += 1),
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
  return { model, sent, turns, run, changes: () => changes, pending: () => timers.filter((t) => t.live).length };
}

describe('a press on the station', () => {
  it('is held, then sent: the session is told at once that something is coming', () => {
    const { model, sent, run } = station();
    model.setClock(5);
    const ref = model.giveDrug(drugA, 100);
    expect(ref).toBe('station-one-1');
    expect(model.entries).toEqual([
      { ref, kind: 'drug', key: 'drug_a', text: 'Drug A 100 mg (10 mL)', atSec: 5, state: 'held' },
    ]);
    expect(sent).toEqual([[{ type: 'utterance', id: ref, state: 'open' }]]);
    run(HOLD_MS - 100);
    expect(sent).toHaveLength(1);
    run(100);
    expect(model.entries.map((e) => e.state)).toEqual(['sent']);
    expect(sent[1]).toEqual([
      { type: 'give', item: 'drug_a', amount: 100, unit: 'mg', utteranceId: ref },
      { type: 'utterance', id: ref, state: 'close' },
    ]);
    expect(sent).toHaveLength(2);
  });

  it('counts from when it was pressed: its opening goes before a later press, whatever is sent first after', () => {
    const { model, sent, run } = station();
    const first = model.perform(stepA);
    run(500);
    const second = model.giveDrug(drugA, 100);
    run(HOLD_MS + 500);
    expect(sent.map((actions) => actions.map((a) => (a.type === 'utterance' ? `${a.state} ${a.id}` : a.type)))).toEqual([
      [`open ${first}`],
      [`open ${second}`],
      ['perform', `close ${first}`],
      ['give', `close ${second}`],
    ]);
  });

  it('taken back within the hold never happened', () => {
    const { model, sent, run } = station();
    const ref = model.giveDrug(drugA, 150);
    if (!ref) throw new Error('not pressed');
    run(1000);
    expect(model.undoable?.ref).toBe(ref);
    expect(model.undo(ref)).toBe(true);
    expect(model.entries).toEqual([]);
    run(HOLD_MS * 2);
    expect(sent).toEqual([[{ type: 'utterance', id: ref, state: 'open' }], [{ type: 'utterance', id: ref, state: 'close' }]]);
  });

  it('cannot be taken back once it has been sent', () => {
    const { model, sent, run } = station();
    const ref = model.callHelp();
    run(HOLD_MS + 200);
    expect(model.undoable).toBeUndefined();
    expect(model.undo(ref)).toBe(false);
    expect(sent[1][0]).toEqual({ type: 'call_help', utteranceId: ref });
    expect(model.entries).toEqual([expect.objectContaining({ kind: 'help', text: 'Called for help', state: 'sent' })]);
  });

  it('Undo takes back the newest press still held', () => {
    const { model, run } = station();
    const older = model.perform(stepA);
    run(1500);
    const newer = model.ask(findingA);
    expect(model.undoable?.ref).toBe(newer);
    run(600);
    // The older one has gone; the newer is still held.
    expect(model.entries.find((e) => e.ref === older)?.state).toBe('sent');
    expect(model.undoable?.ref).toBe(newer);
    run(HOLD_MS);
    expect(model.undoable).toBeUndefined();
  });

  it('is recorded at the session time the controller last gave', () => {
    const { model } = station();
    model.setClock(12.4);
    model.perform(stepA);
    model.setClock(30);
    model.ask(findingA);
    expect(model.entries.map((e) => e.atSec)).toEqual([12.4, 30]);
  });

  it('sends nothing more once the page is closing', () => {
    const { model, sent, run, pending } = station();
    model.giveDrug(drugA, 100);
    model.adjust(flow, 1);
    model.close();
    expect(pending()).toBe(0);
    run(HOLD_MS * 2);
    expect(sent).toHaveLength(1);
  });

  it('tells the screen each time what it shows has changed', () => {
    const { model, run, changes } = station();
    model.perform(stepA);
    const pressed = changes();
    expect(pressed).toBeGreaterThan(0);
    run(HOLD_MS);
    expect(changes()).toBeGreaterThan(pressed);
  });
});

describe('what each button sends', () => {
  const sentBy = (press: (model: StationTablet) => unknown) => {
    const { model, sent, run } = station();
    press(model);
    run(HOLD_MS);
    return { action: sent[1]?.[0], entry: model.entries[0] };
  };

  it('a syringe: the drug, the amount and its unit, recorded with the volume drawn', () => {
    const { action, entry } = sentBy((m) => m.giveDrug(drugB, 150));
    expect(action).toEqual({ type: 'give', item: 'drug_b', amount: 150, unit: 'mcg', utteranceId: 'station-one-1' });
    expect(entry).toEqual(expect.objectContaining({ kind: 'drug', key: 'drug_b', text: 'Drug B 150 mcg (1.5 mL)' }));
  });

  it('what is not drawn up in a syringe: recorded in what it is given by', () => {
    expect(sentBy((m) => m.giveDrug(inhaler, 200)).entry.text).toBe('Inhaler 200 mcg (2 puffs)');
    expect(sentBy((m) => m.giveDrug(inhaler, 100)).entry.text).toBe('Inhaler 100 mcg (1 puff)');
  });

  it('a bag: the fluid, the volume and its unit', () => {
    const { action, entry } = sentBy((m) => m.giveFluid(fluidA, 500));
    expect(action).toEqual({ type: 'give', item: 'fluid_a', amount: 500, unit: 'mL', utteranceId: 'station-one-1' });
    expect(entry).toEqual(expect.objectContaining({ kind: 'fluid', key: 'fluid_a', text: 'Fluid A 500 mL' }));
  });

  it('something counted one at a time: the item, the amount and its unit, with no route and no volume drawn', () => {
    const { action, entry } = sentBy((m) => m.giveCounted(countedA, 14));
    // Exactly this: a give like any other, and no key more.
    expect(action).toEqual({ type: 'give', item: 'counted_a', amount: 14, unit: 'mg', utteranceId: 'station-one-1' });
    expect(entry).toEqual(expect.objectContaining({ kind: 'drug', key: 'counted_a', text: 'Counted A 14 mg' }));
    // One of what is counted in units is read as one unit, and two as two.
    const one = sentBy((m) => m.giveCounted(countedU, 1));
    expect(one.action).toEqual({ type: 'give', item: 'counted_u', amount: 1, unit: 'units', utteranceId: 'station-one-1' });
    expect(one.entry.text).toBe('Counted U 1 unit');
    expect(sentBy((m) => m.giveCounted(countedU, 2)).entry.text).toBe('Counted U 2 units');
  });

  it('something counted one at a time is counted from nothing, one of it a press', () => {
    expect(startingAmount(countedA.presets)).toBeNull();
    const one = stepAmount(null, countedA.step, 1);
    expect(one).toBe(7);
    expect(stepAmount(one, countedA.step, 1)).toBe(14);
    // Never below one of them, and from nothing − leaves nothing.
    expect(stepAmount(one, countedA.step, -1)).toBe(7);
    expect(stepAmount(null, countedA.step, -1)).toBeNull();
  });

  it('a step: that it was done', () => {
    const { action, entry } = sentBy((m) => m.perform(stepA));
    expect(action).toEqual({ type: 'perform', what: 'step_a', utteranceId: 'station-one-1' });
    expect(entry).toEqual(expect.objectContaining({ kind: 'step', key: 'step_a', text: 'Step A done' }));
  });

  it('a finding: the question', () => {
    const { action, entry } = sentBy((m) => m.ask(findingA));
    expect(action).toEqual({ type: 'ask', what: 'finding_a', utteranceId: 'station-one-1' });
    expect(entry).toEqual(expect.objectContaining({ kind: 'ask', key: 'finding_a', text: 'Look at finding A' }));
  });

  it('something called out: a statement of its kind, under its heading', () => {
    const { action, entry } = sentBy((m) => m.say(differential, differential.topics[1]));
    expect(action).toEqual({ type: 'state', kind: 'differential', topic: 'topic_b', utteranceId: 'station-one-1' });
    expect(entry).toEqual(expect.objectContaining({ kind: 'say', key: 'differential:topic_b', text: 'It could be: topic B' }));
  });

  it('a topic offered under two kinds is recorded as the one that was said', () => {
    const { model } = station();
    model.say(recognise, recognise.topics[0]);
    model.say(differential, differential.topics[0]);
    expect(model.entries.map((e) => e.key)).toEqual(['recognise:topic_a', 'differential:topic_a']);
  });

  it('something called out can be taken back like any press', () => {
    const { model, sent, run } = station();
    const slip = model.say(recognise, recognise.topics[0]);
    run(500);
    model.undo(slip);
    model.say(differential, differential.topics[1]);
    run(HOLD_MS + 500);
    expect(sent.flat().filter((a) => a.type === 'state')).toEqual([expect.objectContaining({ kind: 'differential', topic: 'topic_b' })]);
  });

  it('an amount that cannot be given presses nothing', () => {
    const { model, sent } = station();
    for (const amount of [null, 0, -5, Number.NaN, Number.POSITIVE_INFINITY, MAX_AMOUNT + 1]) {
      expect(model.giveDrug(drugA, amount)).toBeNull();
      expect(model.giveFluid(fluidA, amount)).toBeNull();
      expect(model.giveCounted(countedA, amount)).toBeNull();
    }
    expect(sent).toEqual([]);
    expect(model.entries).toEqual([]);
  });

  it('only actions from the list a station may send', () => {
    const { model, sent, run } = station();
    model.giveDrug(drugA, 50);
    model.giveFluid(fluidA, 250);
    model.giveCounted(countedA, 7);
    model.perform(stepA);
    model.ask(findingA);
    model.say(recognise, recognise.topics[0]);
    model.callHelp();
    model.adjust(flow, 1);
    run(HOLD_MS + SETTLE_MS);
    const types = new Set(sent.flat().map((a) => a.type));
    expect([...types].sort()).toEqual(['ask', 'call_help', 'give', 'perform', 'set', 'state', 'utterance']);
    // A station has no vital, mark or score to send, and sends no key for one.
    expect(JSON.stringify(sent)).not.toMatch(/vital|mark|score|status|snapshot|event|phase/i);
  });
});

describe('a dose on its stepper', () => {
  it('opens on nothing, whatever amounts the case offers: the learner chooses', () => {
    expect(startingAmount(drugA.presets)).toBeNull();
    expect(startingAmount(inhaler.presets)).toBeNull();
    expect(startingAmount(fluidA.presets)).toBeNull();
  });

  it('opens on nothing when the case offers no amounts: none is suggested', () => {
    expect(startingAmount(drugB.presets)).toBeNull();
    expect(givable(startingAmount(drugB.presets))).toBe(false);
    expect(stepAmount(null, drugB.step, -1)).toBeNull();
    expect(stepAmount(null, drugB.step, 1)).toBe(50);
    expect(givable(50)).toBe(true);
  });

  it('moves a step at a time, never below one step and never above what can be sent', () => {
    expect(stepAmount(100, 10, 1)).toBe(110);
    expect(stepAmount(100, 10, -1)).toBe(90);
    expect(stepAmount(10, 10, -1)).toBe(10);
    expect(stepAmount(0.1, 0.1, 1)).toBe(0.2);
    expect(stepAmount(0.2, 0.1, 1)).toBe(0.3);
    expect(stepAmount(MAX_AMOUNT, 1000, 1)).toBe(MAX_AMOUNT);
  });

  it('drawn up on a plunger is a whole number of steps, and nothing at the tip', () => {
    expect(drawnUp(0, 10)).toBeNull();
    expect(drawnUp(4, 10)).toBeNull();
    expect(drawnUp(5, 10)).toBe(10);
    expect(drawnUp(163, 10)).toBe(160);
    expect(drawnUp(0.26, 0.1)).toBe(0.3);
    expect(drawnUp(MAX_AMOUNT * 2, 1000)).toBe(MAX_AMOUNT);
    // What a plunger reads is something + and − also reach.
    let stepped: number | null = null;
    for (let i = 0; i < 16; i++) stepped = stepAmount(stepped, 10, 1);
    expect(drawnUp(163, 10)).toBe(stepped);
    expect(givable(drawnUp(163, 10))).toBe(true);
  });

  it('reads as it is said', () => {
    expect(counted(50, 'mcg')).toBe('50 mcg');
    expect(counted(1, 'units')).toBe('1 unit');
    expect(counted(2, 'units')).toBe('2 units');
    expect(counted(0.1 + 0.2, 'mg')).toBe('0.3 mg');
    expect(tidy(0.1 + 0.2)).toBe(0.3);
    expect(strength(drugA)).toBe('10 mg/mL');
    expect(strength(inhaler)).toBe('100 mcg/puff');
    expect(strength(drugU)).toBe('1 unit/mL');
    expect(drawn(drugA, 100)).toBe('10 mL');
    expect(drawn(drugB, 50)).toBe('0.5 mL');
  });
});

describe('a control on the station', () => {
  it('is sent once, as one setting, when it has been still', () => {
    const { model, sent, run } = station();
    model.setClock(2);
    for (let i = 0; i < 20; i++) {
      model.adjust(flow, 1);
      run(100);
    }
    expect(model.value(flow)).toBe(10);
    expect(model.entries).toEqual([expect.objectContaining({ kind: 'set', key: 'flow', text: 'Gas flow 10 L/min', atSec: 2, state: 'held' })]);
    expect(sent).toEqual([]);
    run(SETTLE_MS);
    expect(sent).toEqual([[{ type: 'set', target: 'flow', value: 10, change: 'on', utteranceId: 'station-one-1' }]]);
    expect(model.entries.map((e) => e.state)).toEqual(['sent']);
  });

  it('turned and turned back sends nothing', () => {
    const { model, sent, run } = station();
    model.adjust(agent, 1);
    model.adjust(agent, -1);
    expect(model.entries).toHaveLength(1);
    run(SETTLE_MS + 500);
    expect(model.entries).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('says how it moved since the controller was last told', () => {
    const { model, sent, run } = station();
    model.adjust(agent, 1);
    model.adjust(agent, 1);
    run(SETTLE_MS);
    model.adjust(agent, -1);
    run(SETTLE_MS);
    for (let i = 0; i < 30; i++) model.adjust(agent, -1);
    run(SETTLE_MS);
    model.adjust(agent, 1);
    run(SETTLE_MS);
    expect(sent.flat()).toEqual([
      expect.objectContaining({ target: 'agent', value: 2.2, change: 'up' }),
      expect.objectContaining({ target: 'agent', value: 2.1, change: 'down' }),
      expect.objectContaining({ target: 'agent', value: 0, change: 'off' }),
      expect.objectContaining({ target: 'agent', value: 0.1, change: 'on' }),
    ]);
    // Each change is its own line of the record.
    expect(model.entries.map((e) => e.text)).toEqual(['Agent 2.2 %', 'Agent 2.1 %', 'Agent 0 %', 'Agent 0.1 %']);
  });

  it('stops at the ends of its range', () => {
    const { model } = station();
    model.adjust(flow, -1);
    expect(model.value(flow)).toBe(0);
    expect(model.entries).toEqual([]);
    for (let i = 0; i < 100; i++) model.adjust(flow, 1);
    expect(model.value(flow)).toBe(flow.max);
  });

  it('that reads nothing yet starts from the end it is moved away from, and is sent with no direction', () => {
    const up = station();
    expect(up.model.value(cuff)).toBeNull();
    up.model.adjust(cuff, 1);
    expect(up.model.value(cuff)).toBe(cuff.min);
    up.run(SETTLE_MS);
    expect(up.sent).toEqual([[{ type: 'set', target: 'cuff', value: 1, utteranceId: 'station-one-1' }]]);

    const down = station();
    down.model.adjust(cuff, -1);
    expect(down.model.value(cuff)).toBe(cuff.max);
  });

  it('two controls settle apart', () => {
    const { model, sent, run } = station();
    model.adjust(flow, 1);
    run(500);
    model.adjust(agent, 1);
    run(500);
    expect(sent.flat()).toEqual([expect.objectContaining({ target: 'flow' })]);
    run(500);
    expect(sent.flat().map((a) => (a.type === 'set' ? a.target : a.type))).toEqual(['flow', 'agent']);
  });

  it('dragged is shown as it goes and sent once, when the finger has lifted and it has been still', () => {
    const { model, sent, run } = station();
    model.setClock(3);
    model.hold(flow);
    expect(model.entries).toEqual([]);
    // A long, slow drag: a hundred moves over ten seconds.
    for (let i = 1; i <= 100; i++) {
      model.setTo(flow, i * 0.06, true);
      run(100);
    }
    expect(model.value(flow)).toBe(6);
    expect(model.entries).toEqual([expect.objectContaining({ kind: 'set', key: 'flow', text: 'Gas flow 6 L/min', atSec: 3, state: 'held' })]);
    // Held still for as long as you like, nothing is sent.
    run(SETTLE_MS * 5);
    expect(sent).toEqual([]);
    model.release(flow);
    run(SETTLE_MS - 100);
    expect(sent).toEqual([]);
    run(100);
    expect(sent).toEqual([[{ type: 'set', target: 'flow', value: 6, change: 'on', utteranceId: 'station-one-1' }]]);
    expect(model.entries.map((e) => e.state)).toEqual(['sent']);
  });

  it('put somewhere sends exactly what + and − to the same place send', () => {
    const pressed = station();
    for (let i = 0; i < 12; i++) pressed.model.adjust(flow, 1);
    pressed.run(SETTLE_MS);
    pressed.model.adjust(agent, 1);
    pressed.model.adjust(agent, 1);
    pressed.run(SETTLE_MS);
    for (let i = 0; i < 12; i++) pressed.model.adjust(flow, -1);
    pressed.run(SETTLE_MS);

    const put = station();
    put.model.setTo(flow, 6);
    put.run(SETTLE_MS);
    put.model.setTo(agent, 2.2);
    put.run(SETTLE_MS);
    put.model.setTo(flow, 0);
    put.run(SETTLE_MS);

    expect(put.sent).toEqual(pressed.sent);
    expect(put.model.entries).toEqual(pressed.model.entries);
  });

  it('put between two stops goes to the nearer, and never outside its range', () => {
    const { model, sent, run } = station();
    model.setTo(flow, 6.2);
    expect(model.value(flow)).toBe(6);
    model.setTo(flow, 6.3);
    expect(model.value(flow)).toBe(6.5);
    model.setTo(flow, 400);
    expect(model.value(flow)).toBe(flow.max);
    model.setTo(flow, -1);
    expect(model.value(flow)).toBe(flow.min);
    model.setTo(flow, Number.NaN);
    expect(model.value(flow)).toBe(flow.min);
    // Back where the controller last heard it: nothing was set.
    run(SETTLE_MS);
    expect(sent).toEqual([]);
    expect(model.entries).toEqual([]);
  });

  it('dragged away and back sends nothing, and a touch that moves nothing leaves no line', () => {
    const { model, sent, run, pending } = station();
    model.hold(agent);
    model.release(agent);
    expect(model.entries).toEqual([]);
    expect(pending()).toBe(0);
    model.hold(agent);
    model.setTo(agent, 5, true);
    model.setTo(agent, 2, true);
    model.release(agent);
    run(SETTLE_MS);
    expect(sent).toEqual([]);
    expect(model.entries).toEqual([]);
  });

  it('pressed while a finger holds it still waits for the finger, and a second release is nothing', () => {
    const { model, sent, run } = station();
    model.setTo(cuff, 4, true);
    run(SETTLE_MS * 2);
    expect(sent).toEqual([]);
    model.release(cuff);
    model.release(cuff);
    run(SETTLE_MS);
    expect(sent).toEqual([[{ type: 'set', target: 'cuff', value: 4, utteranceId: 'station-one-1' }]]);
    // A release with nothing held does not start anything.
    model.release(flow);
    run(SETTLE_MS);
    expect(sent).toHaveLength(1);
  });

  it('held when the page goes is not sent', () => {
    const { model, sent, run } = station();
    model.setTo(flow, 3, true);
    model.close();
    model.release(flow);
    run(SETTLE_MS * 2);
    expect(sent).toEqual([]);
  });

  it('reads as it is said: a time in seconds as minutes', () => {
    expect(setting(flow, 2.5)).toBe('2.5 L/min');
    expect(setting({}, 3)).toBe('3');
    expect(setting({ unit: 's' }, 150)).toBe('2:30 min');
    expect(reading({ unit: 's' }, 150)).toEqual({ text: '2:30', unit: 'min' });
    expect(reading(agent, 0.5)).toEqual({ text: '0.5', unit: '%' });
    expect(reading({}, 3)).toEqual({ text: '3' });
    // A gas flow is told by its unit.
    expect([flow, agent, cuff].map(isFlowmeter)).toEqual([true, false, false]);
    const { model } = station();
    model.setTo({ ...cuff, unit: 's', min: 30, max: 300, step: 30 }, 90);
    expect(model.entries[0].text).toBe('Cuff interval 1:30 min');
  });

  it('says how it moved in the words the rules use', () => {
    expect(changeOf(0, 2)).toBe('on');
    expect(changeOf(2, 0)).toBe('off');
    expect(changeOf(2, 1)).toBe('down');
    expect(changeOf(1, 2)).toBe('up');
    expect(changeOf(null, 60)).toBeUndefined();
    expect(changeOf(2, 2)).toBeUndefined();
  });
});

describe('what comes back to a station', () => {
  it('a finding, in the case’s own words, with who said it', () => {
    const { model } = station();
    model.receive([
      { type: 'told', atSec: 10, say: 'Nothing to see.' },
      { type: 'told', atSec: 12, say: 'Go ahead.', speaker: 'Surgeon' },
    ]);
    expect(model.notices).toEqual([
      { atSec: 10, kind: 'told', text: 'Nothing to see.' },
      { atSec: 12, kind: 'told', text: 'Surgeon: Go ahead.' },
    ]);
  });

  it('an answer one of the cast gives, under that person’s name as the case writes it, the way a line they say is', () => {
    const { model } = station();
    // What a session says back, as the controller sorts it for a station:
    // the session names a speaker by the case's id, the station is sent the name.
    const names: Record<string, string> = { made_up_nurse: 'The made-up nurse' };
    const outs = forStation(
      [
        { type: 'told', atSec: 30, say: 'Made-up answer.', speaker: 'made_up_nurse' },
        { type: 'told', atSec: 31, say: 'Made-up answer from nobody.' },
        { type: 'told', atSec: 32, say: 'Made-up answer.', speaker: 'not_in_the_cast' },
      ],
      (speaker) => names[speaker],
    );
    expect(outs).toEqual([
      { type: 'told', atSec: 30, say: 'Made-up answer.', speaker: 'The made-up nurse' },
      { type: 'told', atSec: 31, say: 'Made-up answer from nobody.' },
      { type: 'told', atSec: 32, say: 'Made-up answer.' },
    ]);
    model.receive(outs);
    expect(model.notices.map((n) => n.text)).toEqual(['The made-up nurse: Made-up answer.', 'Made-up answer from nobody.', 'Made-up answer.']);
  });

  it('keeps the whole conversation in the order it was said: a second answer does not replace the first, and nothing leaves it', () => {
    const { model } = station();
    expect(model.notices).toEqual([]);
    // Three findings asked for in a row, as a learner in a hurry does.
    model.receive([
      { type: 'told', atSec: 396, say: 'Made-up finding one.' },
      { type: 'told', atSec: 398, say: 'Made-up finding two.' },
      { type: 'told', atSec: 400, say: 'Made-up finding three.' },
    ]);
    expect(model.notices.map((n) => n.text)).toEqual(['Made-up finding one.', 'Made-up finding two.', 'Made-up finding three.']);
    // Each keeps its time, so a line that is no longer true is seen to be old.
    expect(model.notices.map((n) => n.atSec)).toEqual([396, 398, 400]);
    // A prompt and a refusal are lines like any other, of their own kind, where they came.
    model.receive([
      { type: 'cue', atSec: 410, tier: 2, say: 'Made-up prompt.' },
      { type: 'refused', atSec: 412, reason: 'not now' },
    ]);
    expect(model.notices.map((n) => n.kind)).toEqual(['told', 'told', 'told', 'cue', 'refused']);
    // Many more than the six a station once showed: all of them, oldest first.
    model.receive(Array.from({ length: 40 }, (_, i) => ({ type: 'told' as const, atSec: 420 + i, say: `Made-up line ${i}.`, speaker: 'Made-up speaker' })));
    expect(model.notices).toHaveLength(45);
    expect(model.notices[0]!.text).toBe('Made-up finding one.');
    expect(model.notices.at(-1)).toEqual({ atSec: 459, kind: 'told', text: 'Made-up speaker: Made-up line 39.' });
    expect(model.notices.map((n) => n.atSec)).toEqual([...model.notices.map((n) => n.atSec)].sort((a, b) => a - b));
  });

  it('lets the oldest lines go only past a count no case comes near', () => {
    const { model } = station();
    expect(NOTICES_KEPT).toBeGreaterThanOrEqual(200);
    model.receive(Array.from({ length: NOTICES_KEPT }, (_, i) => ({ type: 'told' as const, atSec: i, say: `Made-up line ${i}.` })));
    expect(model.notices).toHaveLength(NOTICES_KEPT);
    expect(model.notices[0]!.text).toBe('Made-up line 0.');
    model.receive([
      { type: 'told', atSec: NOTICES_KEPT, say: 'Made-up line: one more.' },
      { type: 'refused', atSec: NOTICES_KEPT + 1, reason: 'made up, and another' },
    ]);
    expect(model.notices).toHaveLength(NOTICES_KEPT);
    expect(model.notices[0]!.text).toBe('Made-up line 2.');
    expect(model.notices.at(-1)!.text).toBe('Not done: made up, and another');
  });

  it('a prompt, when it has words', () => {
    const { model } = station();
    model.receive([
      { type: 'cue', atSec: 20, tier: 1 },
      { type: 'cue', atSec: 25, tier: 2, say: 'Look again.' },
    ]);
    expect(model.notices).toEqual([{ atSec: 25, kind: 'cue', text: 'Look again.' }]);
  });

  it('a refusal, on the press it answers', () => {
    const { model, run } = station();
    const ref = model.giveDrug(drugA, 100);
    run(HOLD_MS);
    model.receive([{ type: 'refused', atSec: 3, reason: 'this case has no "drug_a" to give', ref: ref ?? undefined }]);
    expect(model.entries).toEqual([expect.objectContaining({ state: 'refused', reason: 'this case has no "drug_a" to give' })]);
    expect(model.notices).toEqual([{ atSec: 3, kind: 'refused', text: 'Not done: this case has no "drug_a" to give' }]);
  });

  it('a refused step does not read as done', () => {
    const { model, run } = station();
    model.setClock(40);
    const ref = model.perform(stepA);
    expect(model.lastAt('step', 'step_a')).toBe(40);
    run(HOLD_MS);
    model.receive([{ type: 'refused', atSec: 42, reason: 'not now', ref }]);
    expect(model.lastAt('step', 'step_a')).toBeNull();
    expect(model.lastAt('step', 'another')).toBeNull();
  });

  it('not a refusal that answers another station’s press', () => {
    const one = station('station-one');
    const two = station('station-two');
    const ref = one.model.perform(stepA);
    two.model.perform(stepA);
    one.run(HOLD_MS);
    two.run(HOLD_MS);
    const refusal = [{ type: 'refused' as const, atSec: 5, reason: 'not now', ref }];
    one.model.receive(refusal);
    two.model.receive(refusal);
    expect(one.model.notices).toHaveLength(1);
    expect(two.model.notices).toEqual([]);
    expect(two.model.entries.map((e) => e.state)).toEqual(['sent']);
  });

  it('a refusal that names no press is shown, since it may be this station’s', () => {
    const { model } = station();
    model.receive([{ type: 'refused', atSec: 5, reason: 'not now' }]);
    expect(model.notices).toEqual([{ atSec: 5, kind: 'refused', text: 'Not done: not now' }]);
  });
});

describe('a device on a station', () => {
  const deviceView = learnerViewSchema.parse({
    ...view,
    devices: [{ id: 'tube', label: 'Test tube', off: 'Out', on: 'In place', putOn: 'Place it', takeOff: 'Remove it' }],
  });
  const [tube] = deviceView.devices!;
  const asks = (sent: LearnerAction[][]) => sent.flat().filter((a) => a.type === 'device');

  it('takes no press before the controller has said how it stands', () => {
    const { model, sent } = station();
    expect(model.device('tube')).toEqual({ on: null, rev: null, asked: null });
    expect(model.askDevice(tube, 'on')).toBeNull();
    expect(sent).toEqual([]);
  });

  it('asks for a state, with the revision it saw, and reads as the controller has it until answered', () => {
    const { model, sent, run } = station();
    model.setDevices([{ id: 'tube', on: false, rev: 4 }]);
    const ref = model.askDevice(tube, 'on')!;
    expect(model.device('tube')).toEqual({ on: false, rev: 4, asked: { ref, to: 'on', state: 'held' } });
    run(HOLD_MS);
    expect(asks(sent)).toEqual([{ type: 'device', device: 'tube', to: 'on', seen: 4, utteranceId: ref }]);
    // Acknowledged is not answered: it is still out until the device has changed.
    expect(model.device('tube')).toEqual({ on: false, rev: 4, asked: { ref, to: 'on', state: 'waiting' } });
    model.setDevices([{ id: 'tube', on: true, rev: 5 }]);
    expect(model.device('tube')).toEqual({ on: true, rev: 5, asked: null });
  });

  it('makes one request however fast it is tapped, and never the opposite one', () => {
    const { model, sent, run } = station();
    model.setDevices([{ id: 'tube', on: false, rev: 0 }]);
    expect(model.askDevice(tube, 'on')).not.toBeNull();
    expect(model.askDevice(tube, 'on')).toBeNull();
    expect(model.askDevice(tube, 'off')).toBeNull();
    run(HOLD_MS);
    expect(model.askDevice(tube, 'off')).toBeNull();
    expect(asks(sent)).toHaveLength(1);
    expect(model.entries.filter((e) => e.kind === 'device')).toHaveLength(1);
  });

  it('does not ask for the state the device is in', () => {
    const { model, sent } = station();
    model.setDevices([{ id: 'tube', on: true, rev: 1 }]);
    expect(model.askDevice(tube, 'on')).toBeNull();
    expect(sent).toEqual([]);
  });

  it('sends nothing for a request taken back, and can ask again', () => {
    const { model, sent, run } = station();
    model.setDevices([{ id: 'tube', on: false, rev: 0 }]);
    const ref = model.askDevice(tube, 'on')!;
    expect(model.undo(ref)).toBe(true);
    run(HOLD_MS);
    expect(asks(sent)).toEqual([]);
    expect(model.device('tube')).toEqual({ on: false, rev: 0, asked: null });
    expect(model.askDevice(tube, 'on')).not.toBeNull();
  });

  it('is free again once the controller says the request came to nothing', () => {
    const { model, run } = station();
    model.setDevices([{ id: 'tube', on: false, rev: 0 }]);
    const ref = model.askDevice(tube, 'on')!;
    run(HOLD_MS);
    model.receive([{ type: 'refused', atSec: 1, reason: 'Test tube is already in place', ref }]);
    expect(model.device('tube').asked).toBeNull();
    expect(model.entries.find((e) => e.ref === ref)?.state).toBe('refused');
  });

  it('is answered by another station’s change, and keeps the newer picture when an older one arrives late', () => {
    const { model, run } = station();
    model.setDevices([{ id: 'tube', on: false, rev: 0 }]);
    model.askDevice(tube, 'on');
    run(HOLD_MS);
    model.setDevices([{ id: 'tube', on: true, rev: 1 }]);
    model.setDevices([{ id: 'tube', on: false, rev: 2 }]);
    model.setDevices([{ id: 'tube', on: true, rev: 1 }]);
    expect(model.device('tube')).toEqual({ on: false, rev: 2, asked: null });
  });

  it('is still out while its request is held, whatever arrives', () => {
    const { model } = station();
    model.setDevices([{ id: 'tube', on: false, rev: 0 }]);
    const ref = model.askDevice(tube, 'on')!;
    model.setDevices([{ id: 'tube', on: true, rev: 1 }]);
    // Still held: Undo can take it back, and the page still says so.
    expect(model.device('tube').asked).toEqual({ ref, to: 'on', state: 'held' });
  });

  it('does not remove a replacement on the answer to a question about the tube before it', () => {
    // Asked "remove?" of the tube at revision 1; another station took it out
    // and put one back before the answer. Seen as two changes, then as one.
    for (const between of [[2, 3], [3]]) {
      const { model, sent, run } = station();
      model.setDevices([{ id: 'tube', on: true, rev: 1 }]);
      const shown = model.device('tube').rev!;
      for (const rev of between) model.setDevices([{ id: 'tube', on: rev % 2 === 1, rev }]);
      expect(model.device('tube')).toEqual({ on: true, rev: 3, asked: null });
      expect(model.askDevice(tube, 'off', shown)).toBeNull();
      run(HOLD_MS);
      expect(asks(sent)).toEqual([]);
      // Asked again of the tube that is there now, it is a request like any other.
      expect(model.askDevice(tube, 'off', model.device('tube').rev!)).not.toBeNull();
    }
  });

  it('takes the answer while the device is still the one that was asked about', () => {
    const { model, sent, run } = station();
    model.setDevices([{ id: 'tube', on: true, rev: 1 }]);
    const ref = model.askDevice(tube, 'off', 1)!;
    run(HOLD_MS);
    expect(asks(sent)).toEqual([{ type: 'device', device: 'tube', to: 'off', seen: 1, utteranceId: ref }]);
  });
});
