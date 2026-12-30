import { describe, expect, it } from 'vitest';
import { learnerViewSchema } from '../rules/case/view';
import type { LearnerAction } from '../rules/protocol';
import type { TabStorage } from './device';
import { HISTORY_AT_KEY, keepStationHistory, stationHistory } from './history';
import { HOLD_MS, NOT_SENT, SETTLE_MS, StationTablet, UNDER_WAY_SEC } from './tablet';

/** A view made up for these tests: nothing in it is a real drug or step. */
const view = learnerViewSchema.parse({
  patient: 'Test Patient, 40 y, 70 kg',
  drugs: [{ id: 'drug_a', label: 'Drug A', unit: 'mg', perMl: 10, presets: [50], step: 10, color: '#ffe36e' }],
  fluids: [],
  controls: [{ id: 'flow', label: 'Gas flow', unit: 'L/min', min: 0, max: 15, step: 0.5, initial: 2, dot: '#1d9a52' }],
  steps: [
    { id: 'step_a', label: 'Step A done' },
    { id: 'step_b', label: 'Step B done' },
  ],
  findings: [],
  statements: [],
});
const [drugA] = view.drugs;
const [flow] = view.controls;
const [stepA, stepB] = view.steps;

/** A tab's storage. `full`: it takes nothing longer than a few words. */
function tab(full = false): TabStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      if (full && value.length > 40) throw new Error('no room');
      map.set(key, value);
    },
  };
}

const CODE = 'AB12';
const FIRST = 'secret-of-the-first-learner';
const NEXT = 'secret-of-the-next-learner';
const DEVICE = 'station-one';

/**
 * A page of the station: a model that keeps its history in the tab as the
 * hook does, each time something changes. `answers`: the controller says
 * it has each message at once. `waitingRefs`: what the outbox still has to send.
 */
function page(
  storage: TabStorage | null,
  { secret = FIRST, device = DEVICE, firstPress = 1, answers = true, waitingRefs = [] as string[] } = {},
) {
  let nowMs = 0;
  const timers: { at: number; run: () => void; live: boolean }[] = [];
  const sent: LearnerAction[][] = [];
  let made: StationTablet | null = null;
  const keep = () => made?.settled && keepStationHistory(storage, CODE, secret, device, made.history());
  const model: StationTablet = new StationTablet({
    device,
    firstPress,
    send: (actions) => {
      sent.push(actions);
      if (answers) made?.delivered(actions);
      return true;
    },
    setTimer: (run, ms) => {
      const timer = { at: nowMs + ms, run, live: true };
      timers.push(timer);
      return timer;
    },
    clearTimer: (timer) => void ((timer as { live: boolean }).live = false),
    changed: () => void keep(),
    restored: stationHistory(storage, CODE, secret, device),
    stillWaiting: new Set(waitingRefs),
  });
  made = model;
  keep();
  const run = (ms: number) => {
    for (let i = 0; i < Math.round(ms / 100); i++) {
      nowMs += 100;
      for (const timer of timers.filter((t) => t.live && t.at <= nowMs)) {
        timer.live = false;
        timer.run();
      }
    }
  };
  /** What was entered, less what only says a press is coming or over. */
  const entered = () => sent.flat().filter((a) => a.type !== 'utterance');
  return { model, sent, entered, run };
}

describe('a station reloaded in the same attempt', () => {
  it('shows again what it was told and what it recorded, and sends none of it again', () => {
    const storage = tab();
    const before = page(storage);
    before.model.setClock(120);
    before.model.heard(0, false);
    before.model.receive([{ type: 'told', atSec: 100, say: 'A made-up line', speaker: 'Somebody' }]);
    before.model.receive([{ type: 'cue', atSec: 110, tier: 1, say: 'A made-up prompt' }]);
    before.model.perform(stepA);
    before.model.giveDrug(drugA, 50);
    before.run(HOLD_MS);
    before.model.setTo(flow, 6);
    before.run(SETTLE_MS);
    expect(before.model.entries.map((e) => e.state)).toEqual(['sent', 'sent', 'sent']);

    const after = page(storage, { firstPress: 4 });
    after.model.heard(125, true);
    expect(after.model.entries).toEqual(before.model.entries);
    expect(after.model.notices).toEqual(before.model.notices);
    expect(after.model.notices.map((n) => n.text)).toEqual(['Somebody: A made-up line', 'A made-up prompt']);
    expect(after.model.lastAt('step', 'step_a')).toBe(120);
    expect(after.model.lastAt('step', 'step_b')).toBeNull();
    expect(after.model.value(flow)).toBe(6);
    expect(after.model.since).toBeNull();
    // Nothing it shows again was sent again, however long the page stands.
    after.run(10 * HOLD_MS);
    expect(after.sent).toEqual([]);
  });

  it('gives a new press a number no press before the reload had', () => {
    const storage = tab();
    const before = page(storage);
    before.model.heard(0, false);
    before.model.perform(stepA);
    before.run(HOLD_MS);
    const after = page(storage, { firstPress: 2 });
    const ref = after.model.perform(stepB);
    after.run(HOLD_MS);
    expect(after.model.entries.map((e) => e.ref)).toEqual([`${DEVICE}-1`, ref]);
    expect(new Set(after.model.entries.map((e) => e.ref)).size).toBe(2);
    expect(after.entered()).toEqual([{ type: 'perform', what: 'step_b', utteranceId: ref }]);
  });

  it('keeps an entry waiting while the outbox still has it, and calls it sent once the controller has it', () => {
    const storage = tab();
    const before = page(storage, { answers: false });
    before.model.heard(0, false);
    const ref = before.model.perform(stepA);
    before.run(HOLD_MS);
    expect(before.model.entries[0].state).toBe('waiting');

    const still = page(storage, { firstPress: 2, waitingRefs: [ref] });
    expect(still.model.entries[0].state).toBe('waiting');
    still.model.delivered([{ type: 'perform', what: 'step_a', utteranceId: ref }]);
    expect(still.model.entries[0].state).toBe('sent');
    expect(still.sent).toEqual([]);
  });

  it('calls an entry sent that the outbox no longer has: the controller had said it has it', () => {
    const storage = tab();
    const before = page(storage, { answers: false });
    before.model.heard(0, false);
    before.model.perform(stepA);
    before.run(HOLD_MS);
    const after = page(storage, { firstPress: 2 });
    expect(after.model.entries.map((e) => e.state)).toEqual(['sent']);
    expect(after.sent).toEqual([]);
  });

  it('says of a press the page left before sending that it was not sent, closes it, and takes it again', () => {
    const storage = tab();
    const before = page(storage);
    before.model.heard(0, false);
    before.model.setClock(60);
    const ref = before.model.perform(stepA);
    // The page goes inside the two seconds, with nothing to send it.
    expect(before.model.entries[0].state).toBe('held');

    const after = page(storage, { firstPress: 2 });
    expect(after.model.entries).toEqual([expect.objectContaining({ ref, state: 'refused', reason: NOT_SENT })]);
    expect(after.model.lastAt('step', 'step_a')).toBeNull();
    expect(after.model.notices.at(-1)).toMatchObject({ kind: 'refused', ref });
    expect(after.model.notices.at(-1)?.text).toContain('Step A done');
    expect(after.sent).toEqual([[{ type: 'utterance', id: ref, state: 'close' }]]);
    expect(after.entered()).toEqual([]);
    // A page reloaded again before it has heard the controller finds the same.
    const early = page(storage, { firstPress: 2 });
    expect(early.model.notices.filter((n) => n.ref === ref)).toHaveLength(1);
    // Once it has heard, that is kept: said once, not on every reload after.
    after.model.heard(61, true);
    const again = page(storage, { firstPress: 2 });
    expect(again.sent).toEqual([]);
    expect(again.model.notices.filter((n) => n.ref === ref)).toHaveLength(1);
    // And it can be entered, once.
    const second = again.model.perform(stepA);
    again.run(HOLD_MS);
    expect(again.entered()).toEqual([{ type: 'perform', what: 'step_a', utteranceId: second }]);
  });

  it('leaves a control where it was left, and where the case starts it if that is no longer a setting it has', () => {
    const storage = tab();
    const before = page(storage);
    before.model.heard(0, false);
    before.model.setTo(flow, 9);
    before.run(SETTLE_MS);
    expect(page(storage, { firstPress: 2 }).model.value(flow)).toBe(9);
    expect(page(storage, { firstPress: 2 }).model.value({ ...flow, max: 5 })).toBe(2);
  });
});

describe('the next learner', () => {
  it('finds nothing of the learner before, though the code is the same and the tab is the same', () => {
    const storage = tab();
    const first = page(storage);
    first.model.heard(0, false);
    first.model.receive([{ type: 'told', atSec: 10, say: 'Said to the first learner' }]);
    first.model.perform(stepA);
    first.model.setTo(flow, 9);
    first.run(HOLD_MS);

    expect(stationHistory(storage, CODE, NEXT, DEVICE)).toEqual({ kind: 'none' });
    const next = page(storage, { secret: NEXT, firstPress: 3 });
    next.model.heard(0, false);
    expect(next.model.entries).toEqual([]);
    expect(next.model.notices).toEqual([]);
    expect(next.model.lastAt('step', 'step_a')).toBeNull();
    expect(next.model.value(flow)).toBe(2);
    expect(next.model.since).toBeNull();
    expect(next.sent).toEqual([]);
    // Taking up the next attempt lets the first one's go from the tab.
    expect(stationHistory(storage, CODE, FIRST, DEVICE)).toEqual({ kind: 'none' });
    expect([...storage.map.values()].join(' ')).not.toContain('Said to the first learner');
    expect(storage.map.get(HISTORY_AT_KEY)).toContain(NEXT);
  });

  it('a copied tab, under its own name, does not take the first window’s entries for its own', () => {
    const storage = tab();
    const first = page(storage);
    first.model.heard(0, false);
    first.model.perform(stepA);
    first.run(HOLD_MS);
    expect(stationHistory(storage, CODE, FIRST, 'station-two')).toEqual({ kind: 'none' });
    expect(page(storage, { device: 'station-two' }).model.entries).toEqual([]);
  });

  it('shows no entry that is not under this station’s name, whatever the tab holds', () => {
    const storage = tab();
    keepStationHistory(storage, CODE, FIRST, DEVICE, {
      entries: [{ ref: 'station-other-1', kind: 'step', key: 'step_a', text: 'Step A done', atSec: 5, state: 'sent' }],
      notices: [],
      settings: {},
      sinceSec: null,
    });
    expect(page(storage).model.entries).toEqual([]);
  });
});

describe('a history that cannot be brought back', () => {
  it('is said, with the time, and a step is not called unrecorded as if nothing had been done', () => {
    const storage = tab();
    const before = page(storage);
    before.model.heard(0, false);
    before.model.perform(stepA);
    before.run(HOLD_MS);
    const key = storage.map.get(HISTORY_AT_KEY)!;
    storage.map.set(key, '{"v":1,"entries":"not a list"');

    expect(stationHistory(storage, CODE, FIRST, DEVICE)).toEqual({ kind: 'lost' });
    const after = page(storage, { firstPress: 2 });
    expect(after.model.since).toBeNull();
    // A page that has not heard the controller yet leaves the tab as it found it.
    expect(stationHistory(storage, CODE, FIRST, DEVICE)).toEqual({ kind: 'lost' });
    after.model.heard(530, true);
    expect(after.model.since).toBe(530);
    expect(after.model.notices).toEqual([
      expect.objectContaining({ kind: 'cue', atSec: 530, text: expect.stringMatching(/before 8:50 could not be brought back.*do not enter it again/s) }),
    ]);
    expect(after.sent).toEqual([]);
    // Said once: the next word from the controller adds nothing.
    after.model.heard(531, true);
    expect(after.model.notices).toHaveLength(1);
    // And the page after this one still knows from when its lists are whole.
    const later = page(storage, { firstPress: 2 });
    later.model.heard(600, true);
    expect(later.model.since).toBe(530);
    expect(later.model.notices).toHaveLength(1);
  });

  it('a tab with no room keeps the word that it was lost', () => {
    const storage = tab(true);
    const before = page(storage);
    before.model.heard(0, false);
    before.model.receive([{ type: 'told', atSec: 10, say: 'A line far too long for a tab with no room to keep at all' }]);
    expect(stationHistory(storage, CODE, FIRST, DEVICE)).toEqual({ kind: 'lost' });
  });

  it('a page with no storage at all that comes to a case under way says from when it shows', () => {
    const after = page(null);
    after.model.heard(UNDER_WAY_SEC + 90, true);
    expect(after.model.since).toBe(UNDER_WAY_SEC + 90);
    expect(after.model.notices).toEqual([expect.objectContaining({ kind: 'cue', text: expect.stringMatching(/joined at 1:40.*not shown here/s) })]);
  });

  it('says nothing where nothing went before: at the start, before the start, and at once after it', () => {
    for (const [elapsed, underWay] of [
      [0, false],
      [0, true],
      [UNDER_WAY_SEC - 1, true],
    ] as const) {
      const fresh = page(tab());
      fresh.model.heard(elapsed, underWay);
      expect(fresh.model.since).toBeNull();
      expect(fresh.model.notices).toEqual([]);
    }
  });
});
