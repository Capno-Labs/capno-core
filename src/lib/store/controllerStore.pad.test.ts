import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Scenario } from '../engine/types';
import { caseFor } from '../rules/builtin';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import type { HostMessage, StationMessage } from '../station/wire';
import type { SyncChannel } from '../sync/types';

/**
 * The instructor's pad on the run screen: where faculty enter what the
 * learners did, on a run that takes learner stations. Stood at the wire as
 * the station tests are: the stations' line is a recorder, and the real
 * store, session and shipped case run on top of it. What is checked is
 * that an entry counts as a station's press would, is recorded as the
 * instructor's, and never goes over the stations' line.
 */

const line = vi.hoisted(() => ({
  sent: [] as unknown[],
  handlers: new Set<(m: unknown) => void>(),
}));
const tab = vi.hoisted(() => {
  const items = new Map<string, string>();
  return {
    items,
    storage: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    },
  };
});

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
  // Each run's line has a key of its own: what is sent to one is not heard on the last.
  hostEnd: () => {
    line.handlers.clear();
    const mine = new Set<(m: unknown) => void>();
    return {
      send: (m: unknown) => void line.sent.push(JSON.parse(JSON.stringify(m))),
      onMessage: (h: (m: unknown) => void) => {
        const own = (m: unknown) => h(m);
        line.handlers.add(own);
        mine.add(own);
        return () => line.handlers.delete(own);
      },
      close: () => mine.forEach((own) => line.handlers.delete(own)),
    };
  },
}));

vi.mock('./sessionArchive', () => ({ archiveSession: () => ({ ok: true }) }));

import { keepRunForReload, PAD_DEVICE, useControllerStore } from './controllerStore';
import { readKeptRun } from './keptRun';
import { resumable } from './resumeRun';

const scenario: Scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension')!;
const shipped = caseFor(scenario)!;
const store = () => useControllerStore.getState();
const pass = (sec: number) => vi.advanceTimersByTime(sec * 1000);
/** What the pad hears is told after the call that caused it. */
const settle = () => Promise.resolve();
const propofol = { type: 'give', item: 'propofol', amount: 100, unit: 'mg', route: 'iv' };
const fromStation = (message: StationMessage) => {
  for (const h of [...line.handlers]) h(message);
};
const stationInput = (seq: number, ...actions: unknown[]): StationMessage => ({ t: 'input', device: 'station-a', seq, actions });
const padInput = (seq: number, ...actions: unknown[]): StationMessage => ({ t: 'input', device: PAD_DEVICE, seq, actions });

/** Open the pad and keep what it hears. */
function sit() {
  const pad = store().learnerPad();
  if (!pad) throw new Error('no pad on this run');
  const heard: HostMessage[] = [];
  pad.onMessage((m) => heard.push(m));
  return { pad, heard };
}

/** The learner actions in the run's input log, with how and by whom each came. */
const actionsLogged = () =>
  (readKeptRun()?.inputLog ?? []).flatMap((e) => ('action' in e ? [{ type: e.action.type, via: e.via, by: e.by }] : []));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('sessionStorage', tab.storage);
  tab.items.clear();
  line.sent.length = 0;
});

afterEach(() => {
  store().teardown();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the instructor’s pad', () => {
  it('is there only on a run that takes learner stations', () => {
    store().loadScenario(scenario);
    expect(store().learnerPad()).toBeNull();
    store().loadScenario(scenario, undefined, { pack: shipped.pack, level: 'automatic' });
    expect(store().learnerPad()).toBeNull();
    store().loadScenario(scenario, undefined, { ...shipped, level: 'automatic' });
    expect(store().learnerPad()).not.toBeNull();
  });

  it('is told how to draw itself and the clock, and the stations hear none of it', async () => {
    store().loadScenario(scenario, undefined, { ...shipped, level: 'automatic' });
    line.sent.length = 0;
    const { pad, heard } = sit();
    pad.send({ t: 'hello', device: PAD_DEVICE });
    await settle();
    expect(heard.map((m) => m.t)).toEqual(['view', 'tick']);
    expect(line.sent).toEqual([]);
  });

  it('enters what the learners did as theirs: the case answers, and the record says the instructor entered it', async () => {
    store().loadScenario(scenario, undefined, { ...shipped, level: 'automatic' });
    store().start();
    pass(1);
    line.sent.length = 0;
    const { pad, heard } = sit();
    pad.send(padInput(1, propofol));
    await settle();
    expect(heard.filter((m) => m.t === 'ack')).toEqual([{ t: 'ack', device: PAD_DEVICE, seq: 1 }]);
    // Acknowledged at the pad only: a station never learns the pad's name.
    expect((line.sent as HostMessage[]).filter((m) => m.t === 'ack')).toEqual([]);
    pass(0.3);
    expect(store().snapshot?.firedEventIds).toContain('propofol-induction');
    expect(actionsLogged()).toEqual([{ type: 'give', via: 'voice', by: 'faculty' }]);
  });

  it('moves the patient and the marks exactly as the same press at a station does', async () => {
    const run = async (enter: (n: number) => void) => {
      store().loadScenario(scenario, undefined, { ...shipped, level: 'automatic' });
      store().start();
      pass(2);
      enter(1);
      await settle();
      pass(20);
      const s = store().engine!.snapshot();
      return { vitals: s.vitals, phaseId: s.phaseId, firedEventIds: s.firedEventIds, actions: s.actions };
    };
    const atStation = await run((n) => fromStation(stationInput(n, propofol)));
    const atPad = await run((n) => sit().pad.send(padInput(n, propofol)));
    expect(atPad).toEqual(atStation);
  });

  it('takes a message once, and goes on counting after a reload', async () => {
    store().loadScenario(scenario, undefined, { ...shipped, level: 'automatic' });
    store().start();
    pass(1);
    const first = sit();
    first.pad.send(padInput(1, propofol));
    first.pad.send(padInput(1, propofol));
    await settle();
    expect(first.heard.filter((m) => m.t === 'ack')).toHaveLength(2);
    pass(0.3);
    expect(actionsLogged()).toHaveLength(1);
    expect(readKeptRun()?.padSeen).toBe(1);

    keepRunForReload();
    store().teardown();
    const back = resumable(scenario);
    expect(back).not.toBeNull();
    store().loadScenario(scenario, undefined, back!);
    // What the pad had not had acknowledged is sent again after a reload.
    sit().pad.send(padInput(1, propofol));
    pass(0.3);
    expect(actionsLogged()).toHaveLength(1);
  });

  it('cannot be sent as by a station that takes its name', () => {
    store().loadScenario(scenario, undefined, { ...shipped, level: 'automatic' });
    store().start();
    pass(1);
    fromStation({ t: 'input', device: PAD_DEVICE, seq: 1, actions: [propofol] });
    pass(0.3);
    expect(actionsLogged()).toEqual([{ type: 'give', via: 'touch', by: PAD_DEVICE }]);
    expect(readKeptRun()).not.toHaveProperty('padSeen');
  });

  it('hears what the case says back, as the stations do', async () => {
    store().loadScenario(scenario, undefined, { ...shipped, level: 'automatic' });
    store().start();
    pass(1);
    const { pad, heard } = sit();
    line.sent.length = 0;
    pad.send(padInput(1, { type: 'give', item: 'no-such-drug', amount: 1, unit: 'mg', route: 'iv' }, propofol));
    pass(0.3);
    await settle();
    const toLine = (line.sent as HostMessage[]).filter((m) => m.t === 'out');
    const toPad = heard.filter((m) => m.t === 'out');
    expect(toPad.length).toBeGreaterThan(0);
    expect(toPad).toEqual(toLine);
  });

  it('stops hearing once it is closed', async () => {
    store().loadScenario(scenario, undefined, { ...shipped, level: 'automatic' });
    const { pad, heard } = sit();
    pad.close();
    pad.send({ t: 'hello', device: PAD_DEVICE });
    await settle();
    expect(heard).toEqual([]);
  });
});
