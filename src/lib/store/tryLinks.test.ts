import { afterEach, describe, expect, it, vi } from 'vitest';
import { isValidSessionCode } from '../engine';
import { stationCaseFor } from '../rules/builtin';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import { readStationLink } from '../station/device';
import { saysThisMachine, stationEnd, stationEndOnThisMachine, stationUrl, THIS_MACHINE } from '../station/line';
import type { HostMessage, StationMessage } from '../station/wire';

/**
 * A try is told to its own machine only, at both ends of every link it
 * hands out. The host's end is held in `controllerStore.try.test.ts`; here
 * it is the other end: the station and the display that a try's links
 * open, in windows of their own, on a device where the cloud is
 * configured. Each follows its link as its page does, and nothing it says
 * may reach the cloud's channel. An ordinary run's links are the control:
 * theirs do.
 */

const net = vi.hoisted(() => ({ station: [] as unknown[], stationJoined: 0, display: [] as string[], displayJoined: 0 }));

// No network: what would have gone to the cloud's channels is caught here.
vi.mock('../sync/supabase', () => ({
  supabaseConfigured: () => true,
  getSupabase: () => ({
    channel: () => ({
      on() {
        return this;
      },
      subscribe() {
        net.stationJoined++;
        return this;
      },
      send: async (event: { payload: unknown }) => {
        net.station.push(event.payload);
        return 'ok';
      },
    }),
    removeChannel: async () => 'ok',
  }),
  createSupabaseChannel: () => {
    net.displayJoined++;
    return {
      kind: 'supabase',
      send: (m: { type: string }) => void net.display.push(m.type),
      onMessage: () => () => {},
      onStatus: () => () => {},
      getHealth: () => [],
      close() {},
    };
  },
}));

const items = () => {
  const values = new Map<string, string>();
  return {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => void values.set(k, v),
    removeItem: (k: string) => void values.delete(k),
  };
};
const ORIGIN = 'https://capno.invalid';
vi.stubGlobal('window', {
  location: { origin: ORIGIN },
  localStorage: items(),
  sessionStorage: items(),
  addEventListener: () => {},
  removeEventListener: () => {},
});

import { joinUrl } from '../../components/controller/JoinLink';
import { useControllerStore } from './controllerStore';
import { useStudentStore } from './studentStore';

const host = () => useControllerStore.getState();
const CASE = BUILT_IN_SCENARIOS.find((s) => s.id === 'laryngospasm-lma')!;
const soon = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

afterEach(() => {
  useStudentStore.getState().leave();
  host().teardown();
  net.station.length = 0;
  net.display.length = 0;
  net.stationJoined = 0;
  net.displayJoined = 0;
});

describe.each([
  ['a try', true],
  ['an ordinary run', false],
])('%s: the station its link opens, in a window of its own', (_, asTry) => {
  it(asTry ? 'is taken by the host, and nothing it sends reaches the cloud, also after a reload' : 'reaches the cloud’s channel, as it always has', async () => {
    host().loadScenario(CASE, undefined, undefined, undefined, asTry);
    expect(host().changeSession(CASE, { ...stationCaseFor(CASE)!, level: 'manual' })).toEqual([]);
    host().start();
    // The link as the Set up tab makes it (`StationLink`), opened and then reloaded.
    const link = new URL(stationUrl(ORIGIN, host().sessionCode, host().stationSecret!, host().tryRun));
    expect(link.searchParams.has(THIS_MACHINE)).toBe(asTry);
    const stationTab = items();
    for (const [visit, hash] of [
      ['opened', link.hash],
      // The page takes the secret out of the address and keeps the query.
      ['reloaded', ''],
    ] as const) {
      const read = readStationLink(link.search, hash, stationTab, isValidSessionCode)!;
      const end = saysThisMachine(link.search) ? stationEndOnThisMachine(read.code, read.secret) : stationEnd(read.code, read.secret);
      const heard: HostMessage[] = [];
      const device = `station-${visit.padEnd(16, 'a')}`;
      const press: StationMessage = { t: 'input', device, seq: 1, actions: [{ type: 'call_help' }] };
      try {
        end.onMessage((m) => heard.push(m));
        await soon();
        end.send({ t: 'hello', device });
        await vi.waitFor(() => expect(heard.some((m) => m.t === 'view')).toBe(true));
        end.send(press);
        await vi.waitFor(() => expect(heard.some((m) => m.t === 'ack' && m.seq === 1), `${visit}: the host took it`).toBe(true), { timeout: 2500 });
      } finally {
        end.close();
      }
      if (asTry) {
        expect(net.station, `${visit}: nothing went to the cloud`).toEqual([]);
        expect(net.stationJoined, `${visit}: no cloud channel was joined`).toBe(0);
      } else {
        expect(net.station).toContainEqual(press);
        expect(net.stationJoined).toBeGreaterThan(0);
      }
    }
  });
});

describe.each([
  ['a try', true],
  ['an ordinary run', false],
])('%s: the display its link opens', (_, asTry) => {
  it(asTry ? 'shows the monitor, and says nothing to the cloud' : 'says hello to the cloud’s channel, as it always has', async () => {
    host().loadScenario(CASE, undefined, undefined, undefined, asTry);
    const before = net.displayJoined;
    // The link as the Set up tab and the bar's menu make it, followed as the student page does.
    const link = new URL(joinUrl(host().sessionCode, host().tryRun));
    const thisMachine = link.searchParams.get(THIS_MACHINE) === '1';
    expect(thisMachine).toBe(asTry);
    useStudentStore.getState().join(link.searchParams.get('code')!, thisMachine);
    await vi.waitFor(() => expect(useStudentStore.getState().phase).toBe('live'), { timeout: 2000 });
    useStudentStore.getState().setOwnViews(['vitals']);
    await soon();
    if (asTry) {
      expect(net.displayJoined, 'no cloud channel at either end').toBe(0);
      expect(net.display).toEqual([]);
    } else {
      expect(net.displayJoined).toBeGreaterThan(before);
      expect(net.display).toContain('hello');
    }
  });
});

describe('a display that joined by a try’s link and got no answer', () => {
  it('retries on this machine only, and an ordinary one retries as it always has', async () => {
    const display = () => useStudentStore.getState();
    // Nothing hosts this code: the join goes unanswered, and Retry is pressed.
    display().join('ZZ9Z', true);
    expect(display().thisMachine).toBe(true);
    display().rejoin();
    display().setOwnViews(['vitals']);
    await soon();
    expect(display().sessionId).toBe('ZZ9Z');
    expect(display().thisMachine, 'still as it was joined').toBe(true);
    expect([net.displayJoined, net.display]).toEqual([0, []]);

    // Left, and another code typed: that one is an ordinary session's.
    display().leave();
    expect(display().thisMachine).toBe(false);
    display().join('YY8Y');
    display().rejoin();
    await soon();
    expect(display().thisMachine).toBe(false);
    expect(net.displayJoined).toBe(2);
    expect(net.display).toContain('hello');
  });
});

describe('the word a link carries', () => {
  it('is read from the query and from nothing else', () => {
    expect(saysThisMachine('?code=AB2C&here=1')).toBe(true);
    expect(saysThisMachine('?code=AB2C')).toBe(false);
    expect(saysThisMachine('?code=AB2C&here=0')).toBe(false);
    expect(saysThisMachine('?code=AB2C&here=yes')).toBe(false);
    expect(stationUrl(ORIGIN, 'AB2C', 'k'.repeat(8))).toBe(`${ORIGIN}/station?code=AB2C#k=kkkkkkkk`);
    expect(joinUrl('AB2C')).toBe(`${ORIGIN}/student?code=AB2C`);
    expect(joinUrl('AB2C', true)).toBe(`${ORIGIN}/student?code=AB2C&here=1`);
  });
});
