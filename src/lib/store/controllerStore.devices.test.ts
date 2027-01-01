import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Scenario } from '../engine/types';
import { caseFor } from '../rules/builtin';
import { learnerViewSchema } from '../rules/case/view';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import { hostMessageSchema, type HostMessage, type StationMessage } from '../station/wire';
import type { SyncChannel } from '../sync/types';

/**
 * A case's devices at the wire: the real store and the real session, the
 * shipped case with made-up devices added, and two stations on a recorded
 * line. What is checked is what stations are told, and that a device
 * changes once however many ask.
 */

const line = vi.hoisted(() => ({ sent: [] as unknown[], handlers: new Set<(m: unknown) => void>() }));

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
  hostEnd: () => {
    line.handlers.clear();
    return {
      send: (m: unknown) => void line.sent.push(JSON.parse(JSON.stringify(m))),
      onMessage: (h: (m: unknown) => void) => {
        line.handlers.add(h);
        return () => line.handlers.delete(h);
      },
      close: () => line.handlers.clear(),
    };
  },
}));

vi.mock('./sessionArchive', () => ({ archiveSession: () => ({ ok: true }) }));

import { useControllerStore } from './controllerStore';

const scenario: Scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension')!;
const shipped = caseFor(scenario)!;
// Made up for the test: the shipped case has no devices.
const DEVICES = {
  test_mask: { label: 'Test mask', off: 'Off', on: 'On', putOn: 'Apply test mask', takeOff: 'Remove test mask' },
  test_tube: { label: 'Test tube', off: 'Out', on: 'In place', putOn: 'Place test tube', takeOff: 'Remove test tube' },
};
// A loaded case's view is made from its pack (`learnerView`): the words, as here.
const withDevices = {
  ...shipped,
  pack: { ...shipped.pack, devices: DEVICES },
  view: { ...shipped.view!, devices: Object.entries(DEVICES).map(([id, d]) => ({ id, ...d })) },
};

const store = () => useControllerStore.getState();
const pass = (sec: number) => vi.advanceTimersByTime(sec * 1000);
const sent = () => (line.sent as unknown[]).map((m) => hostMessageSchema.parse(m));
const of = <T extends HostMessage['t']>(t: T) => sent().filter((m): m is Extract<HostMessage, { t: T }> => m.t === t);
const fromStation = (message: StationMessage) => {
  for (const h of [...line.handlers]) h(message);
};
const ask = (device: string, seq: number, to: 'on' | 'off', seen: number, ref: string): StationMessage => ({
  t: 'input',
  device,
  seq,
  actions: [{ type: 'device', device: 'test_tube', to, seen, utteranceId: ref }],
});
const tube = () => of('devices').at(-1)!.devices.find((d) => d.id === 'test_tube')!;
const tubeLines = () => store().snapshot!.log.filter((l) => l.label.startsWith('Test tube')).map((l) => l.label);
const refusals = () => of('out').flatMap((m) => m.outs).flatMap((o) => (o.type === 'refused' ? [o] : []));

beforeEach(() => {
  vi.useFakeTimers();
  line.sent.length = 0;
});

afterEach(() => {
  store().teardown();
  vi.useRealTimers();
});

describe('a run of a case with devices', () => {
  it('sends a station the words with the view, and the states apart from it', () => {
    store().loadScenario(scenario, undefined, { ...withDevices, level: 'automatic' });
    fromStation({ t: 'hello', device: 'station-a' });
    const view = learnerViewSchema.parse(of('view').at(-1)!.view);
    expect(view.devices?.map((d) => d.id)).toEqual(['test_mask', 'test_tube']);
    expect(JSON.stringify(view)).not.toContain('"rev"');
    expect(of('devices').at(-1)!.devices).toEqual([
      { id: 'test_mask', on: false, rev: 0 },
      { id: 'test_tube', on: false, rev: 0 },
    ]);
  });

  it('places the tube once for two stations and a message sent again, and tells every station', () => {
    store().loadScenario(scenario, undefined, { ...withDevices, level: 'automatic' });
    store().start();
    pass(1);
    fromStation(ask('station-a', 1, 'on', 0, 'station-a-1'));
    fromStation(ask('station-b', 1, 'on', 0, 'station-b-1'));
    pass(1);
    fromStation(ask('station-a', 1, 'on', 0, 'station-a-1'));
    pass(1);
    expect(tube()).toEqual({ id: 'test_tube', on: true, rev: 1 });
    expect(tubeLines()).toEqual(['Test tube: In place']);
    // The second station is told its press came to nothing, by its own reference.
    expect(refusals().map((r) => r.ref)).toEqual(['station-b-1']);
    expect(of('ack').map((a) => `${a.device}:${a.seq}`)).toEqual(expect.arrayContaining(['station-a:1', 'station-b:1']));
  });

  it('leaves the tube out when a placement made before its removal arrives late', () => {
    store().loadScenario(scenario, undefined, { ...withDevices, level: 'automatic' });
    store().start();
    pass(1);
    fromStation(ask('station-a', 1, 'on', 0, 'station-a-1'));
    pass(1);
    fromStation(ask('station-a', 2, 'off', 1, 'station-a-2'));
    pass(1);
    // Another station's copy of the first picture: a new message, an old request.
    fromStation(ask('station-b', 1, 'on', 0, 'station-b-1'));
    pass(1);
    expect(tube()).toEqual({ id: 'test_tube', on: false, rev: 2 });
    expect(tubeLines()).toEqual(['Test tube: In place', 'Test tube: Out']);
    expect(refusals().map((r) => r.ref)).toEqual(['station-b-1']);
  });

  it('says the devices again each second, so a station that missed a change has it', () => {
    store().loadScenario(scenario, undefined, { ...withDevices, level: 'automatic' });
    store().start();
    pass(1);
    const before = of('devices').length;
    pass(3);
    expect(of('devices').length).toBeGreaterThanOrEqual(before + 2);
  });

  it('tells a station nothing of a device on a case that has none', () => {
    store().loadScenario(scenario, undefined, { ...shipped, level: 'automatic' });
    store().start();
    fromStation({ t: 'hello', device: 'station-a' });
    pass(3);
    expect(of('devices')).toEqual([]);
    expect('devices' in of('view').at(-1)!.view).toBe(false);
  });
});
