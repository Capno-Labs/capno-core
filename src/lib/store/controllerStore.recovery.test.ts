import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchivedSession } from '../engine/types';
import { hostedCaseFor } from '../rules/builtin';
import { deriveActionOutcomes } from '../debrief/actionOutcomes';
import { recordGapAt } from '../debrief/recordGap';
import { checkReplay } from '../rules/replayArchive';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import type { HostMessage, StationMessage } from '../station/wire';
import { keepRunForReload, PAD_DEVICE, useControllerStore } from './controllerStore';
import { fetchKeptRun, forgetPage, keptRunIsAway, keptRunIsBehind, readKeptRun } from './keptRun';
import type { Spare } from './spareRoom';
import { resumable } from './resumeRun';

/**
 * A run brought back after the page was reloaded, or died, is the run it
 * was: what a station or the pad was told is taken is there, once, and what
 * was still waiting for a step takes effect in the order it was given.
 */

const wire = vi.hoisted(() => ({
  received: [] as HostMessage[],
  send: undefined as ((m: StationMessage) => void) | undefined,
  saved: [] as ArchivedSession[],
  /** What the tab had kept of a station's count as each reply went out. */
  keptAtAck: [] as number[],
}));

vi.mock('../station/line', async (original) => ({
  ...(await original<typeof import('../station/line')>()),
  hostEnd: () => ({
    send: (m: HostMessage) => {
      wire.received.push(m);
      if (m.t === 'ack') wire.keptAtAck.push(readKeptRun()?.stationSeen[m.device] ?? 0);
    },
    onMessage: (h: (m: StationMessage) => void) => { wire.send = h; },
    close: () => { wire.send = undefined; },
  }),
}));

/** The browser's own database, which these tests do not have. */
const db = vi.hoisted(() => ({ there: false, answers: true, slow: 0, copies: new Map<string, Spare>() }));
vi.mock('./spareRoom', () => ({
  hasSpareRoom: () => db.there,
  putSpare: async (spare: Spare) => {
    if (db.slow) await new Promise((r) => setTimeout(r, db.slow));
    if (db.answers) db.copies.set(spare.slot, spare);
    return db.answers;
  },
  getSpare: async (slot: string) => db.copies.get(slot) ?? null,
  dropSpare: (slot: string) => void db.copies.delete(slot),
}));

vi.mock('./sessionArchive', () => ({
  archiveSession: (archive: ArchivedSession) => {
    wire.saved.push(archive);
    return { ok: true };
  },
}));

const current = () => useControllerStore.getState();

beforeEach(() => {
  vi.useFakeTimers();
  const items = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => { items.set(k, v); },
    removeItem: (k: string) => { items.delete(k); },
  });
  wire.saved.length = 0;
  wire.received.length = 0;
  wire.keptAtAck.length = 0;
});

afterEach(() => {
  current().teardown();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe.each(['induction-hypotension', 'laryngospasm-lma'])('what the learners did, on %s', (id) => {
  for (const paused of [false, true]) {
    const state = paused ? 'paused' : 'running';
    it.each([
      ['ordinary reload', 50, true, false],
      ['abrupt interruption before next tick', 50, false, false],
      ['abrupt interruption after next tick', 300, false, false],
      ['retry after a lost reply', 50, false, true],
    ] as const)('%s while ' + state, async (_name, wait, graceful, retry) => {
      const scenario = BUILT_IN_SCENARIOS.find(s => s.id === id)!;
      const host = hostedCaseFor(scenario)!;
      current().loadScenario(scenario, undefined, { ...host, level: host.pack.byHand ? 'manual' : 'automatic' });
      current().start();
      vi.advanceTimersByTime(3000);
      if (paused) current().pause();
      vi.advanceTimersByTime(500);

      const first = { type: 'give', item: 'propofol', amount: 100, unit: 'mg' };
      const second = { type: 'give', item: 'crystalloid', amount: 250, unit: 'mL' };
      const sendBoth = () => {
        wire.send!({ t: 'input', seq: 1, device: 'station-a', actions: [first] });
        current().learnerPad()!.send({ t: 'input', seq: 1, device: PAD_DEVICE, actions: [second] });
      };
      const pad = current().learnerPad()!;
      pad.onMessage(m => wire.received.push(m));
      sendBoth();
      await vi.advanceTimersByTimeAsync(wait);
      expect(wire.received).toContainEqual({ t: 'ack', device: 'station-a', seq: 1 });
      expect(wire.received).toContainEqual({ t: 'ack', device: PAD_DEVICE, seq: 1 });
      pad.close();

      // Keep the tab's last stored state. An interruption has no pagehide callback.
      if (graceful) keepRunForReload();
      current().teardown();
      const back = resumable(scenario);
      expect(back).not.toBeNull();
      current().loadScenario(scenario, undefined, back!);
      expect(current().snapshot!.status).toEqual(paused ? 'paused' : 'running');
      if (retry) sendBoth();
      if (paused) current().start();
      vi.advanceTimersByTime(1000);
      current().endAndArchive();

      const record = wire.saved.at(-1)!;
      expect.soft(record.snapshot.log.filter(l => /Propofol 100 mg/.test(l.label))).toHaveLength(1);
      expect.soft(record.snapshot.log.filter(l => /250 mL/.test(l.label))).toHaveLength(1);
      expect(checkReplay(record, scenario)).toEqual({ state: 'same' });
    });
  }
});

describe('a mark taken back, and the clock then held', () => {
  const findAction = (actions: readonly {actionId: string, status: string}[]) =>
    actions.find(a => a.actionId === 'administer-vasopressor')?.status ?? 'pending';

  for (const variant of ['same tick', 'change visible mark', 'earlier mark', 'pause later'] as const) {
    for (const reload of [false, true]) {
      it(variant + (reload ? ' with reload' : ' without reload'), () => {
        const scenario = BUILT_IN_SCENARIOS.find(s => s.id === 'induction-hypotension')!;
        const host = hostedCaseFor(scenario)!;
        current().loadScenario(scenario, undefined, { ...host, level: 'automatic' });
        current().start();
        vi.advanceTimersByTime(3000);
        if (variant === 'change visible mark') {
          current().markAction('administer-vasopressor', 'missed');
          vi.advanceTimersByTime(600);
        }
        current().markAction('administer-vasopressor', 'done');
        vi.advanceTimersByTime(variant === 'earlier mark' ? 600 : 10);
        const shown = findAction(current().snapshot!.actions);
        if (variant === 'change visible mark') expect(shown).toBe('missed');
        current().markAction('administer-vasopressor', 'pending');
        vi.advanceTimersByTime(variant === 'pause later' ? 200 : 10);
        current().pause();
        vi.advanceTimersByTime(500);
        if (reload) {
          keepRunForReload();
          current().teardown();
          const back = resumable(scenario);
          expect(back).not.toBeNull();
          current().loadScenario(scenario, undefined, back!);
        }
        expect(current().snapshot!.status).toBe('paused');
        current().start();
        vi.advanceTimersByTime(1000);
        const live = findAction(current().snapshot!.actions);
        current().endAndArchive();
        const record = wire.saved.at(-1)!;
        const saved = findAction(record.snapshot.actions);
        const replay = checkReplay(record,scenario);
        // A matching replay alone does not prove that a cleared mark stayed cleared.
        expect.soft(live).toBe('pending');
        expect.soft(saved).not.toBe('done');
        expect.soft(record.score.earned).toBe(0);
        expect(replay).toEqual({state:'same'});
      });
    }
  }
});

describe('a reply to a station', () => {
  const begin = () => {
    const scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension')!;
    current().loadScenario(scenario, undefined, { ...hostedCaseFor(scenario)!, level: 'automatic' });
    current().start();
    vi.advanceTimersByTime(3000);
  };
  const press = (seq: number) => wire.send!({ t: 'input', seq, device: 'station-a', actions: [{ type: 'give', item: 'propofol', amount: 100, unit: 'mg' }] });
  const replies = () => wire.received.filter((m) => m.t === 'ack').map((m) => (m as { seq: number }).seq);

  it('goes out once the tab has kept what it is for, and again for what is sent again', () => {
    begin();
    press(1);
    press(2);
    press(2);
    expect(replies()).toEqual([1, 2, 2]);
    expect(wire.keptAtAck).toEqual([1, 2, 2]);
    vi.advanceTimersByTime(500);
    expect(current().engine!.getFullLog().filter((l) => /Propofol 100 mg/.test(l.label))).toHaveLength(2);
  });

  it.each([
    ['full', () => { throw new Error('QuotaExceededError'); }],
    ['not there', null],
  ])('goes out where the tab’s storage is %s, and the entry counts', (_how, setItem) => {
    vi.stubGlobal('sessionStorage', setItem && { getItem: () => null, setItem, removeItem: () => {} });
    begin();
    press(1);
    expect(replies()).toEqual([1]);
    vi.advanceTimersByTime(500);
    expect(current().engine!.getFullLog().filter((l) => /Propofol 100 mg/.test(l.label))).toHaveLength(1);
  });
});

describe('what the instructor did, and the page dead before the next tick', () => {
  const scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension')!;
  const VASO = 'administer-vasopressor';
  const load = () => current().loadScenario(scenario, undefined, { ...hostedCaseFor(scenario)!, level: 'automatic' });
  /** No word of the page going: only what the tab had kept is left. */
  const die = () => {
    current().teardown();
    current().loadScenario(scenario, undefined, resumable(scenario)!);
  };

  it.each(['running', 'paused'])('a mark made while %s is there, and scores', (state) => {
    load();
    current().start();
    vi.advanceTimersByTime(3000);
    if (state === 'paused') current().pause();
    current().markAction(VASO, 'done');
    die();
    if (current().snapshot!.status === 'paused') current().start();
    vi.advanceTimersByTime(500);
    expect(current().snapshot!.actions.find((a) => a.actionId === VASO)?.status).toBe('done');
    current().endAndArchive();
    expect(wire.saved.at(-1)!.score.earned).toBe(20);
    expect(checkReplay(wire.saved.at(-1)!, scenario)).toEqual({ state: 'same' });
  });

  it('a change made before the start is there', () => {
    load();
    current().setVital('hr', 100, 0);
    die();
    expect(current().snapshot!.vitals.hr).toBe(100);
  });
});

describe.each([
  ['', false],
  [', the page reloaded meanwhile', true],
])('on a clock held in the step it was given in%s', (_when, reloaded) => {
  const scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension')!;
  const VASO = 'administer-vasopressor';
  const status = (id = VASO) => current().snapshot!.actions.find((a) => a.actionId === id)?.status ?? 'pending';
  const begin = () => {
    current().loadScenario(scenario, undefined, { ...hostedCaseFor(scenario)!, level: 'automatic' });
    current().start();
    vi.advanceTimersByTime(3000);
  };
  const reload = () => {
    if (!reloaded) return;
    keepRunForReload();
    current().teardown();
    current().loadScenario(scenario, undefined, resumable(scenario)!);
  };
  const goOn = () => {
    current().start();
    vi.advanceTimersByTime(1000);
  };
  const end = () => {
    current().endAndArchive();
    const record = wire.saved.at(-1)!;
    expect(checkReplay(record, scenario)).toEqual({ state: 'same' });
    return record;
  };

  it('a mark cleared while the clock is held is cleared at once and stays so', () => {
    begin();
    current().markAction(VASO, 'missed');
    vi.advanceTimersByTime(600);
    current().markAction(VASO, 'done');
    current().pause();
    vi.advanceTimersByTime(3000);
    reload();
    current().markAction(VASO, 'pending');
    vi.advanceTimersByTime(200);
    expect(status()).toBe('pending');
    goOn();
    expect(status()).toBe('pending');
    expect(end().score.earned).toBe(0);
  });

  it('another action’s mark is cleared at once, and the one just made stands', () => {
    begin();
    const other = scenario.expectedActions.find((a) => a.id !== VASO)!.id;
    current().markAction(other, 'missed');
    vi.advanceTimersByTime(600);
    current().markAction(VASO, 'done');
    current().pause();
    reload();
    current().markAction(other, 'pending');
    vi.advanceTimersByTime(200);
    expect([status(other), status()]).toEqual(['pending', 'done']);
    goOn();
    expect([status(other), status()]).toEqual(['pending', 'done']);
    end();
  });

  it('a mark made again after it was cleared is the one that counts', () => {
    begin();
    for (const mark of ['done', 'pending', 'missed'] as const) current().markAction(VASO, mark);
    current().pause();
    reload();
    goOn();
    expect(status()).toBe('missed');
    end();
  });

  it('a number set after an event fired is the one that stands', () => {
    begin();
    const id = current().addAdhocEvent({ label: 'Fast', category: 'physiology', effects: [{ vitals: { hr: 150 }, overSec: 0 }] })!;
    vi.advanceTimersByTime(600);
    current().triggerEvent(id);
    current().setVital('hr', 100, 0);
    current().pause();
    reload();
    goOn();
    expect(current().snapshot!.vitals.hr).toBe(100);
    end();
  });
});

describe('when the tab has no more room', () => {
  const scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension')!;
  const items = new Map<string, string>();
  let limit = Infinity;
  const used = () => [...items].reduce((n, [k, v]) => n + k.length + v.length, 0);

  beforeEach(() => {
    items.clear();
    limit = Infinity;
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => {
        const had = items.has(k) ? k.length + items.get(k)!.length : 0;
        if (used() - had + k.length + v.length > limit) throw new DOMException('full', 'QuotaExceededError');
        items.set(k, v);
      },
      removeItem: (k: string) => { items.delete(k); },
    });
    db.there = false;
    db.answers = true;
    db.slow = 0;
    db.copies.clear();
  });

  const begin = () => {
    current().loadScenario(scenario, undefined, { ...hostedCaseFor(scenario)!, level: 'automatic' });
    current().start();
    vi.advanceTimersByTime(3000);
  };
  const give = async (seq: number) => {
    wire.send!({ t: 'input', seq, device: 'station-a', actions: [{ type: 'give', item: 'propofol', amount: 100, unit: 'mg' }] });
    await vi.advanceTimersByTimeAsync(1100);
  };
  const given = (record: ArchivedSession) => record.snapshot.log.filter((l) => l.label.includes('Propofol 100 mg')).length;
  const comeBack = async () => {
    current().teardown();
    forgetPage();
    if (keptRunIsAway()) await fetchKeptRun();
    current().loadScenario(scenario, undefined, resumable(scenario)!);
  };
  const finished = () => {
    vi.advanceTimersByTime(1100);
    current().endAndArchive();
    return wire.saved.at(-1)!;
  };

  it('keeps an action the station was told of, in room it had set aside', async () => {
    begin();
    limit = used();
    await give(1);
    expect(wire.received).toContainEqual({ t: 'ack', device: 'station-a', seq: 1 });
    expect(current().notKeptSinceSec).toBeNull();
    await comeBack();
    wire.send!({ t: 'input', seq: 1, device: 'station-a', actions: [{ type: 'give', item: 'propofol', amount: 100, unit: 'mg' }] });
    const record = finished();
    expect(given(record)).toBe(1);
    expect(record.snapshot.log.some((l) => l.label.includes('no room to keep'))).toBe(false);
    expect(checkReplay(record, scenario)).toEqual({ state: 'same' });
    expect(items.size).toBe(0);
  });

  it('says from when a reload would lose what is done, and the record says it when one has', async () => {
    begin();
    keepRunForReload();
    const at = current().engine!.snapshot().elapsedSec;
    items.delete('capno:rules-run:room');
    limit = used() + 40;
    await give(1);
    expect(current().notKeptSinceSec).toBeCloseTo(at, 0);
    await give(2);
    expect(current().notKeptSinceSec).toBeCloseTo(at, 0);
    forgetPage();
    expect(keptRunIsBehind()).toBe(true);
    limit = Infinity;
    await comeBack();
    expect(current().notKeptSinceSec).toBeNull();
    const record = finished();
    expect(given(record)).toBe(0);
    expect(record.snapshot.log.filter((l) => l.label.includes('no room to keep'))).toHaveLength(1);
    expect(checkReplay(record, scenario)).toEqual({ state: 'same' });
  });

  it.each([10_000, 40, 1, 0])('with room for %i characters more, what a station was told is taken is there once, or the record says it is not whole', async (spare) => {
    begin();
    keepRunForReload();
    items.delete('capno:rules-run:room');
    limit = used() + spare;
    await give(1);
    expect(wire.received).toContainEqual({ t: 'ack', device: 'station-a', seq: 1 });
    expect(current().notKeptSinceSec === null).toBe(spare === 10_000);
    // The page dies, with no last word.
    limit = Infinity;
    await comeBack();
    // What comes after goes into the record as ever, and once.
    await give(2);
    await give(2);
    const record = finished();
    const whole = spare === 10_000;
    expect(given(record)).toBe(whole ? 2 : 1);
    expect(recordGapAt(record.snapshot) === null).toBe(whole);
    expect(checkReplay(record, scenario)).toEqual({ state: 'same' });
    const said = deriveActionOutcomes(record).map((o) => o.status);
    expect(said.includes('missed')).toBe(whole);
    expect(said.includes('unknown')).toBe(!whole);
  });

  it('comes back a second time without its last part, and still says so', async () => {
    begin();
    keepRunForReload();
    items.delete('capno:rules-run:room');
    limit = used();
    await give(1);
    await comeBack();
    // Still no room, for the word on it either.
    await comeBack();
    limit = Infinity;
    expect(recordGapAt(finished().snapshot)).not.toBeNull();
  });

  it('keeps no copy at all where there is no room for the word on it', () => {
    const open = () => current().loadScenario(scenario, undefined, { ...hostedCaseFor(scenario)!, level: 'automatic' });
    open();
    const copy = 'capno:rules-run:v1'.length + items.get('capno:rules-run:v1')!.length;
    current().teardown();
    items.clear();
    limit = copy + 20;
    open();
    expect(items.has('capno:rules-run:v1')).toBe(false);
    expect(current().notKeptSinceSec).toBe(0);
  });

  it('stops saying it once there is room again, and an ordinary end saves everything', async () => {
    begin();
    items.delete('capno:rules-run:room');
    limit = used() + 40;
    await give(1);
    expect(current().notKeptSinceSec).not.toBeNull();
    limit = Infinity;
    await give(2);
    expect(current().notKeptSinceSec).toBeNull();
    expect(keptRunIsBehind()).toBe(false);
    await comeBack();
    expect(given(finished())).toBe(2);
  });

  describe('and the browser has room elsewhere', () => {
    beforeEach(() => { db.there = true; });
    /** With the tab full from here on. */
    const full = () => {
      items.delete('capno:rules-run:room');
      limit = used();
    };

    it('what a station was told is taken is there once after a reload, and so is what it sends next', async () => {
      begin();
      full();
      await give(1);
      expect(wire.received).toContainEqual({ t: 'ack', device: 'station-a', seq: 1 });
      expect(current().notKeptSinceSec).toBeNull();
      await comeBack();
      // The answer was lost on the way: it is sent again.
      await give(1);
      await give(2);
      const record = finished();
      expect(given(record)).toBe(2);
      expect(recordGapAt(record.snapshot)).toBeNull();
      expect(checkReplay(record, scenario)).toEqual({ state: 'same' });
      // This page's own is dropped. The one from before the reload stays for
      // its day: a duplicate of the tab may have nothing else.
      expect([...db.copies.values()].map((c) => c.inputs)).toEqual([1]);
      expect(items.size).toBe(0);
    });

    it('a station is not told so before it is there: a page that dies first is sent it again', async () => {
      begin();
      full();
      db.slow = 500;
      wire.send!({ t: 'input', seq: 1, device: 'station-a', actions: [{ type: 'give', item: 'propofol', amount: 100, unit: 'mg' }] });
      // Sent again while the first is on its way: not answered early either.
      wire.send!({ t: 'input', seq: 1, device: 'station-a', actions: [{ type: 'give', item: 'propofol', amount: 100, unit: 'mg' }] });
      expect(wire.received.filter((m) => m.t === 'ack')).toEqual([]);
      db.answers = false;
      await comeBack();
      // It cannot tell that only this was lost, so it says it may have been more.
      db.answers = true;
      await give(1);
      const record = finished();
      expect(given(record)).toBe(1);
      expect(recordGapAt(record.snapshot)).not.toBeNull();
    });

    it('that fails as well: the station is answered, the instructor is told, and the record says it', async () => {
      begin();
      full();
      db.answers = false;
      await give(1);
      expect(wire.received).toContainEqual({ t: 'ack', device: 'station-a', seq: 1 });
      expect(current().notKeptSinceSec).not.toBeNull();
      await comeBack();
      expect(recordGapAt(finished().snapshot)).not.toBeNull();
    });

    it('is given back once the tab has room, and an older copy there is not taken for the run', async () => {
      begin();
      full();
      await give(1);
      expect(db.copies.size).toBe(1);
      const old = [...db.copies.values()][0];
      limit = Infinity;
      await give(2);
      expect(db.copies.size).toBe(0);
      // One that could not be dropped, and the tab full again with nothing written there.
      db.copies.set(old.slot, old);
      full();
      db.answers = false;
      await give(3);
      db.answers = true;
      await comeBack();
      const record = finished();
      expect(given(record)).toBe(2);
      expect(recordGapAt(record.snapshot)).not.toBeNull();
    });

    it('a run started afresh does not find the last one there', async () => {
      begin();
      full();
      await give(1);
      limit = Infinity;
      begin();
      await comeBack();
      expect(given(finished())).toBe(0);
      expect(db.copies.size).toBe(0);
    });

    it('a copy there that is older than the last, or of another run, is not taken for whole', async () => {
      for (const another of [false, true]) {
        db.copies.clear();
        limit = Infinity;
        begin();
        full();
        await give(1);
        db.answers = false;
        await give(2);
        db.answers = true;
        const [copy] = db.copies.values();
        if (another) db.copies.set(copy.slot, { ...copy, text: copy.text.replace(/"sessionId":"[^"]+"/, '"sessionId":"OTHR"') });
        await comeBack();
        const record = finished();
        expect(given(record)).toBe(another ? 0 : 1);
        expect(recordGapAt(record.snapshot)).not.toBeNull();
      }
    });

    it.each(['there', 'in the tab', 'for another run'])('one that fails after a later one was kept %s warns of nothing', async (where) => {
      begin();
      full();
      db.slow = 500;
      wire.send!({ t: 'input', seq: 1, device: 'station-a', actions: [{ type: 'give', item: 'propofol', amount: 100, unit: 'mg' }] });
      db.slow = 0;
      if (where !== 'there') limit = Infinity;
      if (where === 'for another run') current().loadScenario(scenario);
      else keepRunForReload();
      await vi.advanceTimersByTimeAsync(100);
      db.answers = false;
      // Within the second before the run is next kept by itself.
      await vi.advanceTimersByTimeAsync(450);
      expect(current().notKeptSinceSec).toBeNull();
    });

    describe('and the browser has made a second tab of it (Duplicate tab copies all the tab holds)', () => {
      /** Leave this tab as it is, and be the page that `tab` loads. */
      const turnTo = async (tab: Map<string, string>) => {
        current().teardown();
        forgetPage();
        items.clear();
        limit = Infinity;
        for (const [k, v] of tab) items.set(k, v);
        full();
        if (keptRunIsAway()) await fetchKeptRun();
        current().loadScenario(scenario, undefined, resumable(scenario)!);
      };
      const enter = async (device: string, amount: number, seq = 1) => {
        wire.send!({ t: 'input', seq, device, actions: [{ type: 'give', item: 'propofol', amount, unit: 'mg' }] });
        await vi.advanceTimersByTimeAsync(1100);
        expect(wire.received).toContainEqual({ t: 'ack', device, seq });
      };
      const times = (record: ArchivedSession, amount: number) => record.snapshot.log.filter((l) => l.label.includes(`Propofol ${amount} mg`)).length;
      const whole = (record: ArchivedSession) => {
        expect(recordGapAt(record.snapshot)).toBeNull();
        expect(checkReplay(record, scenario)).toEqual({ state: 'same' });
      };

      it.each(['before', 'after'])('made %s the first copy that did not fit: each comes back with its own entries, once', async (when) => {
        begin();
        full();
        // The same count of inputs in both, from different stations.
        if (when === 'after') await enter('station-a', 100);
        const second = new Map(items);
        const mine = when === 'after' ? 110 : 100;
        await enter('station-a', mine, when === 'after' ? 2 : 1);
        const first = new Map(items);
        await turnTo(second);
        await enter('station-b', 80);
        const secondLater = new Map(items);

        await turnTo(first);
        const one = finished();
        expect([times(one, mine), times(one, 80)]).toEqual([1, 0]);
        if (when === 'after') expect(times(one, 100)).toBe(1);
        whole(one);

        // The first is over. The other still has what it took.
        await turnTo(secondLater);
        const two = finished();
        expect(times(two, 80)).toBe(1);
        if (when === 'before') expect(times(two, 100)).toBe(0);
        whole(two);
      });

      it.each(['ends', 'has room again', 'starts afresh'])('the copy %s: the first loses nothing by it', async (what) => {
        begin();
        full();
        await enter('station-a', 100);
        const first = new Map(items);
        await turnTo(first);
        await enter('station-b', 80);
        if (what === 'ends') finished();
        else {
          limit = Infinity;
          if (what === 'has room again') keepRunForReload();
          else begin();
        }
        await turnTo(first);
        const record = finished();
        expect([times(record, 100), times(record, 80)]).toEqual([1, 0]);
        whole(record);
      });
    });

    it('a page that dies before its first copy is there leaves the one before it to come back to', async () => {
      begin();
      full();
      await give(1);
      await comeBack();
      db.answers = false;
      await give(2);
      db.answers = true;
      await comeBack();
      const record = finished();
      expect(given(record)).toBe(1);
      expect(recordGapAt(record.snapshot)).not.toBeNull();
    });

    it('reloaded again and again, it is whole each time', async () => {
      begin();
      full();
      for (const seq of [1, 2, 3]) {
        await give(seq);
        await comeBack();
      }
      const record = finished();
      expect(given(record)).toBe(3);
      expect(recordGapAt(record.snapshot)).toBeNull();
    });

    it('the instructor’s own entry is answered once it is there too', async () => {
      begin();
      const heard: HostMessage[] = [];
      const pad = current().learnerPad()!;
      pad.onMessage((message) => heard.push(message));
      full();
      db.slow = 500;
      pad.send({ t: 'input', seq: 1, device: 'pad', actions: [{ type: 'give', item: 'propofol', amount: 100, unit: 'mg' }] });
      await vi.advanceTimersByTimeAsync(50);
      expect(heard.some((m) => m.t === 'ack')).toBe(false);
      await vi.advanceTimersByTimeAsync(1000);
      expect(heard.filter((m) => m.t === 'ack')).toHaveLength(1);
    });
  });
});
