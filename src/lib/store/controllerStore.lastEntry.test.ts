import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchivedSession, Scenario } from '../engine/types';
import { hostedCaseFor } from '../rules/builtin';
import { checkReplayOf } from '../rules/replayArchive';
import type { Pack } from '../rules/session';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import { learnersFeed } from '../station/feed';
import { Outbox } from '../station/outbox';
import { HOLD_MS, SETTLE_MS, StationTablet } from '../station/tablet';
import type { HostMessage, StationMessage } from '../station/wire';
import type { SyncChannel } from '../sync/types';

/**
 * The last thing a learner entered, as the session ends: still inside its
 * two seconds of Undo, or on its way. It is in the record once, at its
 * time, from its source, marked and replayed like any other; taken back,
 * it is not; and where it cannot be had, nobody is told that it was. A real
 * station, over a line that can drop either way, and the instructor's pad.
 */

type Heard = (m: unknown) => void;
const lines = vi.hoisted(() => ({ open: new Map<string, { host: Set<Heard>; stations: Set<Heard> }>() }));
const kept = vi.hoisted(() => ({ archives: [] as unknown[] }));

vi.mock('../sync/broadcast', () => ({
  createBroadcastChannel: (): SyncChannel => ({
    kind: 'broadcast',
    send: () => {},
    onMessage: () => () => {},
    onStatus: () => () => {},
    getHealth: () => [{ kind: 'broadcast', state: 'connected' }],
    close: () => {},
  }),
}));

vi.mock('../station/line', async (original) => ({
  ...(await original<typeof import('../station/line')>()),
  hostEnd: (code: string, secret: string) => {
    const line = { host: new Set<Heard>(), stations: new Set<Heard>() };
    lines.open.set(`${code}:${secret}`, line);
    return {
      send: (m: unknown) => line.stations.forEach((h) => h(JSON.parse(JSON.stringify(m)))),
      onMessage: (h: Heard) => {
        line.host.add(h);
        return () => line.host.delete(h);
      },
      close: () => line.host.clear(),
    };
  },
}));

vi.mock('./sessionArchive', () => ({
  archiveSession: (archive: unknown) => {
    kept.archives.push(archive);
    return { ok: true };
  },
}));

import { ANSWER_MS, ENTRY_DUE_MS, keepRunForReload, PAD_DEVICE, useControllerStore } from './controllerStore';
import { resumable } from './resumeRun';
import { useToastStore } from './toastStore';

const store = () => useControllerStore.getState();
const pass = (sec: number) => vi.advanceTimersByTimeAsync(sec * 1000);
const records = () => kept.archives as ArchivedSession[];
const timers = {
  setTimer: (run: () => void, ms: number) => setTimeout(run, ms),
  clearTimer: (timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  changed: () => {},
};

/** A learner station as its page puts it together, joined to the run on now. */
function joins(device = 'station-one') {
  const { sessionCode, stationSecret } = store();
  let line = lines.open.get(`${sessionCode}:${stationSecret}`)!;
  const wire = { out: true, back: true };
  const heard: HostMessage[] = [];
  const outbox: Outbox = new Outbox({
    device,
    send: (m: StationMessage) => {
      if (wire.out) line.host.forEach((h) => h(JSON.parse(JSON.stringify(m))));
    },
    acknowledged: (m) => model.delivered(m.actions),
    ...timers,
  });
  const model: StationTablet = new StationTablet({ device, send: (actions) => outbox.enqueue(actions), ...timers });
  const hears: Heard = (raw) => {
    if (!wire.back) return;
    const m = raw as HostMessage;
    heard.push(m);
    if (m.t === 'out') model.receive(m.outs);
    // The answer comes after the sender has returned, as on a real line.
    if (m.t === 'ack') queueMicrotask(() => outbox.acknowledge(m.device, m.seq));
    if (m.t === 'tick' && m.state !== 'running') model.handsOff();
  };
  line.stations.add(hears);
  /** Its line is by the key, so it is on the one of a page that came back. */
  const moves = (to: NonNullable<ReturnType<typeof lines.open.get>>) => {
    line = to;
    line.stations.add(hears);
  };
  return { moves, model, outbox, wire, heard, said: () => heard.flatMap((m) => (m.t === 'tick' ? [m.state] : [])) };
}

/** The instructor's pad, as the Learners tab puts it together. */
function pad() {
  const line = store().learnerPad()!;
  const outbox: Outbox = new Outbox({ device: PAD_DEVICE, send: (m) => line.send(m), acknowledged: (m) => model.delivered(m.actions), ...timers });
  const model: StationTablet = new StationTablet({ device: PAD_DEVICE, send: (actions) => outbox.enqueue(actions), ...timers });
  line.onMessage((m) => {
    if (m.t === 'out') model.receive(m.outs);
    if (m.t === 'ack') outbox.acknowledge(m.device, m.seq);
  });
  return { model, outbox };
}

const scenarioOf = (id: string): Scenario => BUILT_IN_SCENARIOS.find((s) => s.id === id)!;
const RULES = scenarioOf('induction-hypotension');
const TRAY = scenarioOf('laryngospasm-lma');
/** The case with rules, ended by them six seconds in. */
const short = (): Pack => {
  const { pack } = hostedCaseFor(RULES)!;
  return { ...pack, director: { ...pack.director, end: [{ outcome: 'over', when: { fact: 'elapsedSec', gte: 6 } }] } } as Pack;
};
const begin = (scenario: Scenario, pack?: Pack) => {
  const found = hostedCaseFor(scenario)!;
  const used = pack ?? found.pack;
  store().loadScenario(scenario, undefined, { ...found, pack: used, level: used.byHand ? 'manual' : 'automatic' });
  store().start();
  return used;
};

beforeEach(() => {
  vi.useFakeTimers();
  kept.archives.length = 0;
  lines.open.clear();
  useToastStore.setState({ toasts: [] });
});
afterEach(() => {
  store().teardown();
  vi.useRealTimers();
});

const cases = [
  ['with rules, ended by the instructor', RULES, false],
  ['with no rules, ended by the instructor', TRAY, false],
  ['with rules, ended by them', RULES, true],
] as const;

describe.each(cases)('an entry inside its Undo as the session ends, %s', (_what, scenario, byRules) => {
  const start = () => begin(scenario, byRules ? short() : undefined);
  const drug = (where: { model: StationTablet }) => {
    const { view } = hostedCaseFor(scenario)!;
    return where.model.giveDrug(view.drugs.find((d) => d.id === 'propofol')!, 100)!;
  };
  /** Up to the end, which comes a second after what was done at five seconds. */
  const toEnd = async (then?: (id: string) => void) => {
    await pass(1);
    if (!byRules) store().endSession(then);
    await pass(0.15);
  };

  it.each(['station', 'pad'] as const)('from the %s is in the record once, at the time of the end, and replays', async (source) => {
    const pack = start();
    const from = source === 'station' ? joins() : pad();
    await pass(5);
    const ended: string[] = [];
    drug(from);
    await toEnd((id) => ended.push(id));
    // The clock has stopped and no record is made yet.
    const at = store().snapshot!.elapsedSec;
    expect(records()).toHaveLength(0);
    expect(store().ending).toMatchObject({ overdue: false, byRules, open: [{ from: source === 'station' ? 'Station 1' : 'Entered by instructor' }] });
    await pass(1.2);
    expect(records()).toHaveLength(1);
    expect(store().ending).toBeNull();
    const [record] = records();
    expect(record.snapshot.elapsedSec).toBe(at);
    const feed = learnersFeed(record.snapshot.log);
    expect(feed).toEqual([expect.objectContaining({ text: expect.stringMatching(/Propofol 100 mg/), from: source === 'station' ? 'Station 1' : 'Entered by instructor' })]);
    expect(feed[0].atSec).toBeLessThanOrEqual(at);
    expect(from.model.entries.map((e) => e.state)).toEqual(['sent']);
    expect(checkReplayOf(record, pack)).toEqual({ state: 'same' });
    if (!byRules) expect(ended).toEqual([record.sessionId]);
  });

  it.each(['station', 'pad'] as const)('from the %s and taken back after End is not in the record', async (source) => {
    const pack = start();
    const from = source === 'station' ? joins() : pad();
    await pass(5);
    const ref = drug(from);
    await toEnd();
    expect(from.model.undo(ref)).toBe(true);
    await pass(0.2);
    // Nothing more is waited for.
    expect(records()).toHaveLength(1);
    expect(learnersFeed(records()[0].snapshot.log)).toEqual([]);
    expect(checkReplayOf(records()[0], pack)).toEqual({ state: 'same' });
    await pass(5);
    expect(records()).toHaveLength(1);
  });

  it('waits for the station and the pad both, and takes nothing begun after', async () => {
    start();
    const one = joins();
    const hand = pad();
    const { view } = hostedCaseFor(scenario)!;
    await pass(5);
    drug(one);
    await pass(0.6);
    hand.model.giveFluid(view.fluids[0], 250);
    await pass(0.4);
    if (!byRules) store().endSession();
    await pass(0.15);
    // A press that was already on its way to a run being ended.
    const late = one.model.callHelp();
    expect(one.model.entries.find((e) => e.ref === late)).toMatchObject({ state: 'refused', reason: 'the case had ended' });
    await pass(3);
    expect(records()).toHaveLength(1);
    expect(learnersFeed(records()[0].snapshot.log).map((l) => l.from).sort()).toEqual(['Entered by instructor', 'Station 1']);
    expect(records()[0].snapshot.log.some((l) => /help/i.test(l.label))).toBe(false);
  });

  it('that never comes is said to the instructor, and the record made without it says so', async () => {
    const pack = start();
    const one = joins();
    await pass(5);
    drug(one);
    one.wire.out = false;
    await toEnd();
    await pass(ENTRY_DUE_MS / 1000);
    expect(records()).toHaveLength(0);
    expect(store().ending).toMatchObject({ overdue: true });
    // Never said to be sent.
    expect(one.model.entries.map((e) => e.state)).toEqual(['waiting']);
    expect(one.model.unconfirmed).toBe(1);
    expect(one.outbox.stalled || one.outbox.waiting > 0).toBe(true);
    const id = store().endAndArchive();
    expect(records().map((r) => r.sessionId)).toEqual([id]);
    expect(records()[0].snapshot.notes.map((n) => n.text)).toEqual([expect.stringMatching(/^Station 1 began an entry at 0:0[56] that was not received/)]);
    expect(checkReplayOf(records()[0], pack)).toEqual({ state: 'same' });
    // The line comes back: it is told the truth, and so is the instructor.
    one.wire.out = true;
    await pass(2);
    expect(one.model.entries).toEqual([expect.objectContaining({ state: 'refused', reason: 'the case had ended' })]);
    expect(records()).toHaveLength(1);
    expect(useToastStore.getState().toasts.map((t) => t.message)).toContainEqual(expect.stringMatching(/came after the session had ended/));
  });

  it('that comes late, once the line is back, still ends the session by itself', async () => {
    start();
    const one = joins();
    await pass(5);
    drug(one);
    one.wire.out = false;
    await toEnd();
    await pass(8);
    expect(store().ending).toMatchObject({ overdue: true });
    one.wire.out = true;
    await pass(1.5);
    expect(records()).toHaveLength(1);
    expect(learnersFeed(records()[0].snapshot.log)).toHaveLength(1);
    expect(records()[0].snapshot.notes).toEqual([]);
    expect(one.model.entries.map((e) => e.state)).toEqual(['sent']);
  });

  it('is taken once when its acknowledgement is lost, and is confirmed after the page has gone on', async () => {
    start();
    const one = joins();
    await pass(5);
    drug(one);
    await pass(0.5);
    one.wire.back = false;
    await toEnd();
    await pass(1.5);
    expect(records()).toHaveLength(1);
    expect(one.model.entries.map((e) => e.state)).toEqual(['waiting']);
    // The run screen has gone to the debrief, and the next learner is on.
    store().teardown();
    begin(scenario);
    one.wire.back = true;
    await pass(2);
    expect(one.model.entries.map((e) => e.state)).toEqual(['sent']);
    expect(one.outbox.waiting).toBe(0);
    expect(learnersFeed(records()[0].snapshot.log)).toHaveLength(1);
    expect(learnersFeed(store().sessionLog())).toEqual([]);
  });
});

describe('a session ended with nothing on its way', () => {
  it.each([RULES, TRAY])('ends at once: $id', async (scenario) => {
    begin(scenario);
    const one = joins();
    await pass(5);
    one.model.callHelp();
    await pass(HOLD_MS / 1000 + 0.2);
    const ended: string[] = [];
    store().endSession((id) => ended.push(id));
    expect(ended).toEqual([records()[0].sessionId]);
  });

  it('ends at once from Pause and before the start, and a case by hand as before', () => {
    const { pack, view } = hostedCaseFor(RULES)!;
    store().loadScenario(RULES, undefined, { pack, view, level: 'automatic' });
    store().endSession();
    expect(records()).toHaveLength(1);
    begin(RULES);
    store().pause();
    store().endSession();
    expect(records()).toHaveLength(2);
    store().loadScenario(TRAY);
    store().start();
    store().endSession();
    expect(records()).toHaveLength(3);
  });

});

describe('an entry begun long before the end', () => {
  const fluid = () => hostedCaseFor(RULES)!.view.fluids[0];

  it.each([
    ['its station out of reach', false],
    ['its station gone', true],
  ])('is not passed over without a word, %s', async (_how, gone) => {
    begin(RULES);
    const one = joins();
    await pass(5);
    one.model.giveFluid(fluid(), 250);
    one.wire.out = false;
    if (gone) one.model.close();
    await pass(12);
    store().endSession();
    expect(records()).toHaveLength(0);
    await pass(ENTRY_DUE_MS / 1000 + 0.2);
    expect(store().ending).toMatchObject({ overdue: true, open: [{ from: 'Station 1' }] });
    store().endAndArchive();
    expect(records()[0].snapshot.notes.map((n) => n.text)).toEqual([expect.stringMatching(/^Station 1 began an entry at 0:05 that was not received/)]);
  });

  it.each(['a finger kept on it', 'pressed again and again'])('is in the record where it is a control: %s', async (how) => {
    begin(RULES);
    const one = joins();
    const control = hostedCaseFor(RULES)!.view.controls[0];
    await pass(2);
    if (how === 'a finger kept on it') {
      one.model.setTo(control, control.max, true);
      await pass(11);
    } else {
      for (let i = 0; i < 14; i++) {
        one.model.adjust(control, i % 3 === 2 ? -1 : 1);
        await pass(0.8);
      }
    }
    store().endSession();
    await pass(SETTLE_MS / 1000 + 0.2);
    expect(one.model.entries.map((e) => e.state)).toEqual(['sent']);
    expect(records()[0].replay!.inputLog.filter((e) => 'action' in e && (e.action as { type: string }).type === 'set')).toHaveLength(1);
    expect(records()[0].snapshot.notes).toEqual([]);
  });

  it('is marked where the case’s own rules had ended it meanwhile', async () => {
    const pack = begin(RULES, { ...short(), director: { ...short().director, end: [{ outcome: 'over', when: { fact: 'elapsedSec', gte: 18 } }] } } as Pack);
    const one = joins();
    await pass(3);
    one.model.giveFluid(fluid(), 250);
    one.wire.out = false;
    await pass(16);
    one.wire.out = true;
    await pass(2);
    expect(records()[0].snapshot.actions.find((a) => a.actionId === 'give-fluid-bolus')!.status).toBe('done');
    expect(checkReplayOf(records()[0], pack)).toEqual({ state: 'same' });
  });
});

describe('a refusal that is lost on its way', () => {
  it.each([false, true])('is said again with the acknowledgement, the page gone on: %s', async (gone) => {
    begin(RULES);
    const one = joins();
    await pass(5);
    one.model.callHelp();
    await pass(0.5);
    one.wire.out = false;
    store().endSession();
    await pass(4);
    store().endAndArchive();
    if (gone) store().teardown();
    one.wire.out = true;
    one.wire.back = false;
    await pass(1.1);
    expect(one.model.entries.map((e) => e.state)).toEqual(['waiting']);
    one.wire.back = true;
    await pass(1.5);
    expect(one.model.entries.map((e) => e.state)).toEqual(['refused']);
    expect(one.model.notices).toHaveLength(1);
    expect(one.outbox.waiting).toBe(0);
    // The instructor is told once.
    expect(useToastStore.getState().toasts).toHaveLength(1);
  });
});

describe('two stations that had entered nothing yet', () => {
  it.each(['one', 'two'] as const)('are told apart in the notice, the note and the list, with station %s out of reach', async (away) => {
    begin(RULES);
    const both = { one: joins('station-one'), two: joins('station-two') };
    await pass(5);
    both.one.model.giveFluid(hostedCaseFor(RULES)!.view.fluids[0], 250);
    await pass(0.3);
    both.two.model.giveFluid(hostedCaseFor(RULES)!.view.fluids[0], 500);
    await pass(0.3);
    both[away].wire.out = false;
    store().endSession();
    expect(store().ending!.open.map((e) => e.from)).toEqual(['Station 1', 'Station 2']);
    await pass(4);
    // The one that came is in the list first: it is Station 1 there, and here.
    expect(store().ending!.open.map((e) => e.from)).toEqual(['Station 2']);
    store().endAndArchive();
    expect(records()[0].snapshot.notes.map((n) => n.text)).toEqual([expect.stringMatching(/^Station 2 began/)]);
    expect(learnersFeed(records()[0].snapshot.log).map((l) => l.from)).toEqual(['Station 1']);
    both[away].wire.out = true;
    await pass(1.5);
    expect(useToastStore.getState().toasts.map((t) => t.message)).toEqual([expect.stringMatching(/^An entry from Station 2 came after/)]);
  });
});

describe('an entry that comes only as the session is being ended', () => {
  it('is told to the learner, the instructor and the record', async () => {
    begin(RULES);
    const one = joins();
    await pass(5);
    one.model.callHelp();
    await pass(0.1);
    // What it does next is held up behind this one, whose answer is lost once.
    one.wire.back = false;
    one.model.undo(one.model.undoable!.ref);
    one.wire.back = true;
    await pass(0.1);
    const other = joins('station-two');
    other.model.callHelp();
    await pass(0.2);
    one.model.giveFluid(hostedCaseFor(RULES)!.view.fluids[0], 250);
    store().endSession();
    await pass(4);
    expect(records()).toHaveLength(1);
    expect(one.model.entries).toEqual([expect.objectContaining({ state: 'refused' })]);
    const said = expect.stringMatching(/^An entry from a learner station came as the session was being ended/);
    expect(records()[0].snapshot.notes.map((n) => n.text)).toEqual([said]);
    expect(useToastStore.getState().toasts.map((t) => t.message)).toEqual([said]);
  });
});

describe('a page reloaded while its session is being ended', () => {
  it('goes on ending it, at the time it was ended', async () => {
    const items = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => void items.set(k, v),
      removeItem: (k: string) => void items.delete(k),
    });
    try {
      begin(RULES);
      const one = joins();
      await pass(5);
      one.model.callHelp();
      await pass(0.5);
      one.wire.out = false;
      store().endSession();
      const at = store().snapshot!.elapsedSec;
      await pass(1);
      keepRunForReload();
      store().teardown();
      store().loadScenario(RULES, undefined, resumable(RULES)!);
      expect(store().ending).toMatchObject({ byRules: false, open: [{ from: 'Station 1' }] });
      // Nothing is begun on it, and its clock stands.
      const two = joins('station-two');
      two.model.callHelp();
      expect(two.model.entries.map((e) => e.state)).toEqual(['refused']);
      await pass(6);
      expect(store().ending).toMatchObject({ overdue: true });
      expect(store().snapshot!.elapsedSec).toBe(at);
      store().endAndArchive();
      expect(records()[0].snapshot.elapsedSec).toBe(at);

      // Gone back to, it is not ending after a reload either.
      store().teardown();
      begin(RULES);
      const three = joins();
      await pass(5);
      three.model.callHelp();
      three.wire.out = false;
      store().endSession();
      store().keepRunning();
      keepRunForReload();
      store().teardown();
      store().loadScenario(RULES, undefined, resumable(RULES)!);
      expect(store().ending).toBeNull();
      await pass(3);
      expect(store().snapshot!.elapsedSec).toBeGreaterThan(6);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('the page of a run being ended dies, and comes back', () => {
  const items = new Map<string, string>();
  beforeEach(() => {
    items.clear();
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => void items.set(k, v),
      removeItem: (k: string) => void items.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  /** With no chance to keep anything as it goes. */
  const dies = () => {
    const left = new Map(items);
    store().teardown();
    items.clear();
    for (const [k, v] of left) items.set(k, v);
    store().loadScenario(RULES, undefined, resumable(RULES)!);
  };
  /** The station on the line of the page that came back. */
  const rejoins = (from: ReturnType<typeof joins>) => {
    const line = lines.open.get(`${store().sessionCode}:${store().stationSecret}`)!;
    from.moves(line);
  };
  const fluid = () => hostedCaseFor(RULES)!.view.fluids[0];

  it.each([0.1, 1.5])('an entry taken after one was refused is in once, the page gone %s s later', async (sec) => {
    begin(RULES);
    const one = joins();
    await pass(5);
    one.model.giveFluid(fluid(), 250);
    await pass(0.2);
    store().endSession();
    // On its way as the end was pressed.
    one.outbox.enqueue([{ type: 'utterance', id: 'station-one-7', state: 'open' }]);
    await pass(0.2);
    store().keepRunning();
    await pass(1.5);
    one.wire.back = false;
    await pass(0.1 + sec);
    dies();
    rejoins(one);
    one.wire.back = true;
    await pass(3);
    expect(learnersFeed(store().sessionLog())).toHaveLength(1);
    expect(one.model.entries.map((e) => e.state)).toEqual(['sent']);
  });

  it('a refusal nobody heard is said again, noted once, and leaves nothing open', async () => {
    begin(RULES);
    const [one, two] = [joins('station-one'), joins('station-two')];
    await pass(5);
    one.model.giveFluid(fluid(), 250);
    await pass(0.2);
    one.wire.out = false;
    two.wire.back = false;
    store().endSession();
    two.model.callHelp();
    await pass(0.5);
    dies();
    rejoins(two);
    two.wire.back = true;
    await pass(1.5);
    expect(two.model.entries.map((e) => e.state)).toEqual(['refused']);
    expect(store().ending!.open).toHaveLength(1);
    store().endAndArchive();
    expect(records()[0].snapshot.notes.filter((n) => /came as the session was being ended/.test(n.text))).toHaveLength(1);
  });
});

describe('what the record calls who entered', () => {
  it('gives no number to a station that is not in its list, since another can take it', async () => {
    begin(RULES);
    const [one, two, three] = [joins('station-one'), joins('station-two'), joins('station-three')];
    await pass(5);
    one.model.callHelp();
    await pass(0.2);
    two.wire.back = false;
    store().endSession();
    two.model.callHelp();
    store().keepRunning();
    await pass(2.5);
    three.model.callHelp();
    await pass(2.5);
    store().endSession();
    expect(learnersFeed(records()[0].snapshot.log).map((l) => l.from)).toEqual(['Station 2', 'Station 1']);
    expect(records()[0].snapshot.notes.map((n) => n.text)).toEqual([expect.stringMatching(/^An entry from a learner station came/)]);
  });

  it('says that the instructor began one, in words that read', async () => {
    begin(RULES);
    const hand = pad();
    await pass(5);
    hand.model.callHelp();
    hand.model.close();
    store().endSession();
    store().endAndArchive();
    expect(records()[0].snapshot.notes.map((n) => n.text)).toEqual([expect.stringMatching(/^The instructor began an entry at 0:05 that was not received/)]);
  });
});

describe('an entry the case itself does not take', () => {
  it('is not left as sent where it was the last', async () => {
    begin(RULES);
    const one = joins();
    await pass(5);
    one.model.perform({ id: 'no_such_step', label: 'Not in the case' });
    await pass(1);
    store().endSession();
    await pass(3);
    expect(records()).toHaveLength(1);
    expect(one.model.entries.map((e) => e.state)).toEqual(['refused']);
  });
});

describe('a session being ended', () => {
  const waiting = async (paused = false) => {
    begin(RULES);
    const one = joins();
    await pass(5);
    one.model.callHelp();
    one.wire.out = false;
    await pass(0.5);
    if (paused) store().pause();
    store().endSession();
    return one;
  };

  it('tells stations the case is over at once, so that they begin nothing new', async () => {
    const one = await waiting();
    expect(one.said().at(-1)).toBe('ended');
    // Also one that asks again.
    lines.open.get(`${store().sessionCode}:${store().stationSecret}`)!.host.forEach((h) => h({ t: 'hello', device: 'station-two' }));
    expect(one.said().at(-1)).toBe('ended');
  });

  it('goes on where it was if the instructor goes back to it', async () => {
    const one = await waiting();
    const at = store().snapshot!.elapsedSec;
    await pass(4);
    expect(store().snapshot!.elapsedSec).toBe(at);
    store().keepRunning();
    expect(store().ending).toBeNull();
    expect(one.said().at(-1)).toBe('running');
    one.wire.out = true;
    await pass(2);
    expect(store().snapshot!.elapsedSec).toBeGreaterThan(at);
    expect(store().snapshot!.elapsedSec).toBeLessThanOrEqual(at + 3);
    expect(learnersFeed(store().sessionLog())).toHaveLength(1);
    expect(records()).toHaveLength(0);
    store().endSession();
    expect(records()).toHaveLength(1);
  });

  it.each([false, true])('takes a mark and a note, and nothing that would move the case on; paused first: %s', async (paused) => {
    await waiting(paused);
    const { log } = store().snapshot!;
    store().addNote('Seen to call');
    store().markAction('preoxygenate', 'done');
    store().triggerEvent(RULES.events[0].id);
    const held = store().snapshot!.status;
    store().pause();
    store().start();
    expect(store().snapshot!.status).toBe(held);
    store().setPhase(RULES.phases.at(-1)!.id);
    store().endAndArchive();
    const [{ snapshot }] = records();
    expect(snapshot.notes.map((n) => n.text)).toContain('Seen to call');
    expect(snapshot.firedEventIds).toEqual([]);
    expect(snapshot.log.length).toBeGreaterThan(log.length);
    expect(snapshot.actions.find((a) => a.actionId === 'preoxygenate')!.status).toBe('done');
    expect(snapshot.log.filter((l) => /pause|resume/i.test(l.label))).toHaveLength(paused ? 1 : 0);
  });

  it('answers its stations for a while after its page has gone on, and no longer', async () => {
    begin(RULES);
    const one = joins();
    await pass(1);
    store().endSession();
    const line = lines.open.get(`${store().sessionCode}:${store().stationSecret}`)!;
    store().teardown();
    expect(line.host.size).toBeGreaterThan(0);
    one.model.callHelp();
    expect(one.model.entries.map((e) => e.state)).toEqual(['refused']);
    await pass(ANSWER_MS / 1000 + 0.1);
    expect(line.host.size).toBe(0);
  });
});

describe('a control being moved as the session ends', () => {
  it.each([
    ['let go', false],
    ['with a finger still on it', true],
  ])('is in the record as it was left, %s', async (_how, held) => {
    const pack = begin(RULES);
    const one = joins();
    const control = hostedCaseFor(RULES)!.view.controls[0];
    await pass(5);
    one.model.setTo(control, control.max, held);
    await pass(0.3);
    store().endSession();
    expect(records()).toHaveLength(0);
    await pass(SETTLE_MS / 1000 + 0.2);
    expect(records()).toHaveLength(1);
    expect(records()[0].replay!.inputLog).toContainEqual(expect.objectContaining({ action: expect.objectContaining({ type: 'set', target: control.id, value: control.max }) }));
    expect(one.model.entries.map((e) => e.state)).toEqual(['sent']);
    expect(checkReplayOf(records()[0], pack)).toEqual({ state: 'same' });
  });
});

describe('what an acknowledgement does not say', () => {
  it('a press the case does not take is told to its station, and is not sent', async () => {
    const { pack, view } = hostedCaseFor(RULES)!;
    store().loadScenario(RULES, undefined, { pack, view, level: 'automatic' });
    const one = joins();
    one.model.callHelp();
    expect(one.model.entries).toEqual([expect.objectContaining({ state: 'refused', reason: 'the case had not started' })]);
    await pass(3);
    expect(one.outbox.waiting).toBe(0);
    expect(one.model.notices).toHaveLength(1);
  });

  it('one part of a message that cannot be read is told too', async () => {
    begin(RULES);
    const one = joins();
    one.outbox.enqueue([{ type: 'give', item: 'propofol', amount: -5, unit: 'mg', utteranceId: 'station-one-9' }, { type: 'utterance', id: 'station-one-9', state: 'close' }]);
    expect(one.heard.find((m) => m.t === 'out')).toEqual({ t: 'out', outs: [{ type: 'refused', atSec: 0, reason: 'it could not be read', ref: 'station-one-9' }] });
  });
});

describe('an entry inside its Undo is marked as one that was in', () => {
  it.each([false, true])('ended by the rules: %s', async (byRules) => {
    const status = (r: ArchivedSession) => r.snapshot.actions.find((a) => a.actionId === 'give-fluid-bolus')!.status;
    const { view } = hostedCaseFor(RULES)!;
    begin(RULES, short());
    const one = joins();
    await pass(5);
    one.model.giveFluid(view.fluids[0], 250);
    await pass(0.5);
    if (!byRules) store().endSession();
    await pass(3);
    expect(status(records()[0])).toBe('done');
    // And one that was taken back is not.
    store().teardown();
    begin(RULES, short());
    const two = joins();
    await pass(5);
    const ref = two.model.giveFluid(view.fluids[0], 250)!;
    await pass(0.5);
    if (!byRules) store().endSession();
    two.model.undo(ref);
    await pass(3);
    expect(status(records()[1])).toBe('missed');
    expect(records()[0].score.percent).toBeGreaterThan(records()[1].score.percent);
  });
});
