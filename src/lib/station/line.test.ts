import { afterEach, describe, expect, it } from 'vitest';
import {
  fixedTransports,
  hostEnd,
  hostEndOver,
  isStationSecret,
  secretFromHash,
  secretTag,
  SECRET_LENGTH,
  stationEnd,
  stationEndOver,
  stationSecret,
  stationsReachOtherDevices,
  stationUrl,
  type LineEnd,
  type Transport,
} from './line';
import type { HostMessage, StationMessage } from './wire';

/** The one-machine line between a learner station and its controller, on
 *  Node's own BroadcastChannel. */

const bytes = (fill: number) => new Uint8Array(SECRET_LENGTH).fill(fill);
const SECRET = stationSecret(Uint8Array.from({ length: SECRET_LENGTH }, (_, i) => i * 7));
const open: { close(): void }[] = [];
const keep = <Out, In>(end: LineEnd<Out, In>): LineEnd<Out, In> => {
  open.push(end);
  return end;
};
const soon = () => new Promise((resolve) => setTimeout(resolve, 30));

afterEach(() => {
  for (const end of open.splice(0)) end.close();
});

describe('a station’s join secret', () => {
  it('is made from the bytes it is given, in letters and digits that are not mistaken for one another', () => {
    expect(SECRET).toHaveLength(SECRET_LENGTH);
    expect(isStationSecret(SECRET)).toBe(true);
    expect(stationSecret(bytes(0))).not.toBe(stationSecret(bytes(1)));
    expect(SECRET).not.toMatch(/[0O1lI]/);
  });

  it('rides after the # of the station’s link, where a browser does not send it to a server', () => {
    const url = stationUrl('https://example.test', 'AB2C', SECRET);
    expect(url).toBe(`https://example.test/station?code=AB2C#k=${SECRET}`);
    expect(new URL(url).search).not.toContain(SECRET);
    expect(secretFromHash(new URL(url).hash)).toBe(SECRET);
  });

  it('is not taken from a link without one, or with something else in its place', () => {
    for (const hash of ['', '#', '#k=', '#k=short', `#k=${SECRET}x`, `#key=${SECRET}`, '#k=' + '!'.repeat(SECRET_LENGTH)]) {
      expect(secretFromHash(hash), hash).toBeNull();
    }
    expect(isStationSecret(null)).toBe(false);
  });
});

describe('the line', () => {
  it('kept to this machine at both ends still carries a station drawn beside its host', async () => {
    const host = keep(hostEnd('AB2C', SECRET, true));
    const station = keep(stationEnd('AB2C', SECRET, true));
    const atHost: StationMessage[] = [];
    const atStation: HostMessage[] = [];
    host.onMessage((m) => atHost.push(m));
    station.onMessage((m) => atStation.push(m));
    station.send({ t: 'hello', device: 'here' });
    host.send({ t: 'tick', elapsedSec: 0, state: 'waiting' });
    await soon();
    expect(atHost).toEqual([{ t: 'hello', device: 'here' }]);
    expect(atStation).toEqual([{ t: 'tick', elapsedSec: 0, state: 'waiting' }]);
  });

  it('a station drawn on its host’s page reaches that page only, when another page hosts a run by the same name', async () => {
    // Another page has a BroadcastChannel in common with this one, and nothing else.
    const elsewhere = new BroadcastChannel(`capno-station:AB2C:${SECRET}`);
    const crossed: unknown[] = [];
    elsewhere.onmessage = (ev: MessageEvent<unknown>) => crossed.push(ev.data);
    const host = keep(hostEnd('AB2C', SECRET, true));
    const station = keep(stationEnd('AB2C', SECRET, true));
    const atHost: StationMessage[] = [];
    const atStation: HostMessage[] = [];
    host.onMessage((m) => atHost.push(m));
    station.onMessage((m) => atStation.push(m));
    const press: StationMessage = { t: 'input', device: 'here', seq: 1, actions: [{ type: 'call_help' }] };
    station.send(press);
    // And what the other page's host says is not taken for this one's.
    elsewhere.postMessage({ h: 'other', n: 1, m: { t: 'ack', device: 'here', seq: 1 } });
    await soon();
    elsewhere.close();
    expect(atHost).toEqual([press]);
    expect(crossed).toEqual([]);
    expect(atStation).toEqual([]);
  });

  it('a station in another window still reaches a host that has one on its page, once', async () => {
    const host = keep(hostEnd('AB2C', SECRET, true));
    const onPage = keep(stationEnd('AB2C', SECRET, true));
    const window = keep(stationEnd('AB2C', SECRET));
    const atHost: StationMessage[] = [];
    const heard: [string, HostMessage][] = [];
    host.onMessage((m) => atHost.push(m));
    onPage.onMessage((m) => heard.push(['page', m]));
    window.onMessage((m) => heard.push(['window', m]));
    window.send({ t: 'hello', device: 'window' });
    host.send({ t: 'tick', elapsedSec: 2, state: 'running' });
    await soon();
    const tick = { t: 'tick', elapsedSec: 2, state: 'running' };
    expect(atHost).toEqual([{ t: 'hello', device: 'window' }]);
    expect(heard.sort()).toEqual([['page', tick], ['window', tick]]);
  });

  it('carries a station’s messages to the controller and the controller’s back', async () => {
    const host = keep(hostEnd('AB2C', SECRET));
    const station = keep(stationEnd('ab2c', SECRET));
    const atHost: StationMessage[] = [];
    const atStation: HostMessage[] = [];
    host.onMessage((m) => atHost.push(m));
    station.onMessage((m) => atStation.push(m));
    station.send({ t: 'hello', device: 'station-a' });
    host.send({ t: 'ack', device: 'station-a', seq: 1 });
    await soon();
    expect(atHost).toEqual([{ t: 'hello', device: 'station-a' }]);
    expect(atStation).toEqual([{ t: 'ack', device: 'station-a', seq: 1 }]);
  });

  it('reaches nobody who has the session code and not the secret', async () => {
    const host = keep(hostEnd('AB2C', SECRET));
    const stranger = keep(stationEnd('AB2C', stationSecret(bytes(3))));
    const heard: unknown[] = [];
    host.onMessage((m) => heard.push(m));
    stranger.onMessage((m) => heard.push(m));
    stranger.send({ t: 'input', device: 'stranger', seq: 1, actions: [{ type: 'call_help' }] });
    host.send({ t: 'tick', elapsedSec: 1, state: 'running' });
    await soon();
    expect(heard).toEqual([]);
  });

  it('drops what does not fit at either end', async () => {
    const host = keep(hostEnd('AB2C', SECRET));
    const station = keep(stationEnd('AB2C', SECRET));
    const atHost: unknown[] = [];
    const atStation: unknown[] = [];
    host.onMessage((m) => atHost.push(m));
    station.onMessage((m) => atStation.push(m));
    const raw = new BroadcastChannel(`capno-station:AB2C:${SECRET}`);
    for (const junk of [
      null,
      'hello',
      { t: 'input', device: 'x', seq: 0, actions: [{}] },
      { t: 'input', device: 'x', seq: 1, actions: [] },
      { t: 'input', device: 'x', seq: 1, actions: Array.from({ length: 9 }, () => ({})) },
      { t: 'hello', device: 'x', extra: true },
      // A controller's message without its name and count.
      { t: 'tick', elapsedSec: 1, state: 'running' },
      { h: 'host', n: 0, m: { t: 'tick', elapsedSec: 1, state: 'running' } },
      // A controller's message with something a station must never be sent.
      { h: 'host', n: 1, m: { t: 'tick', elapsedSec: 1, state: 'running', vitals: { hr: 60 } } },
      { h: 'host', n: 2, m: { t: 'out', outs: [{ type: 'action_marked', actionId: 'a', status: 'done' }] } },
      { h: 'host', n: 3, m: { t: 'snapshot', snapshot: {} } },
      { h: 'host', n: 4, m: { t: 'tick', elapsedSec: 1, state: 'running' }, extra: true },
    ]) {
      raw.postMessage(junk);
    }
    await soon();
    raw.close();
    expect(atHost).toEqual([]);
    expect(atStation).toEqual([]);
  });
});

/** Two ends of one made-up transport: what one sends, the other hears. */
function pair(): [Transport, Transport] {
  const make = () => ({ handlers: new Set<(raw: unknown) => void>() });
  const a = make();
  const b = make();
  const side = (mine: typeof a, theirs: typeof a): Transport => ({
    // What a transport does: serialise.
    send: (raw) => theirs.handlers.forEach((h) => h(JSON.parse(JSON.stringify(raw)))),
    onMessage: (h) => {
      mine.handlers.add(h);
      return () => mine.handlers.delete(h);
    },
    close: () => mine.handlers.clear(),
  });
  return [side(a, b), side(b, a)];
}

describe('a line over two transports', () => {
  it('gives a station each of the controller’s messages once', () => {
    const [hostLocal, stationLocal] = pair();
    const [hostRemote, stationRemote] = pair();
    const host = hostEndOver(fixedTransports([hostLocal, hostRemote]), 'host-1');
    const station = stationEndOver(fixedTransports([stationLocal, stationRemote]));
    const heard: HostMessage[] = [];
    station.onMessage((m) => heard.push(m));
    host.send({ t: 'tick', elapsedSec: 1, state: 'running' });
    host.send({ t: 'out', outs: [{ type: 'told', atSec: 1, say: 'Once.' }] });
    host.send({ t: 'ack', device: 'station-a', seq: 1 });
    expect(heard.map((m) => m.t)).toEqual(['tick', 'out', 'ack']);
  });

  it('counts each hosting of a session apart, so a new controller is heard from its first message', () => {
    const [hostSide, stationSide] = pair();
    const station = stationEndOver(fixedTransports([stationSide]));
    const heard: HostMessage[] = [];
    station.onMessage((m) => heard.push(m));
    hostEndOver(fixedTransports([hostSide]), 'host-1').send({ t: 'tick', elapsedSec: 5, state: 'running' });
    hostEndOver(fixedTransports([hostSide]), 'host-2').send({ t: 'tick', elapsedSec: 0, state: 'waiting' });
    expect(heard).toHaveLength(2);
  });

  it('gives the controller what a station sends over either transport, for the controller to take once by its count', () => {
    const [hostLocal, stationLocal] = pair();
    const [hostRemote, stationRemote] = pair();
    const host = hostEndOver(fixedTransports([hostLocal, hostRemote]), 'host-1');
    const station = stationEndOver(fixedTransports([stationLocal, stationRemote]));
    const heard: StationMessage[] = [];
    host.onMessage((m) => heard.push(m));
    station.send({ t: 'input', device: 'station-a', seq: 1, actions: [{ type: 'call_help' }] });
    expect(heard).toEqual([
      { t: 'input', device: 'station-a', seq: 1, actions: [{ type: 'call_help' }] },
      { t: 'input', device: 'station-a', seq: 1, actions: [{ type: 'call_help' }] },
    ]);
  });

  it('still takes a late message after hundreds of others', () => {
    const [hostSide, stationSide] = pair();
    const host = hostEndOver(fixedTransports([hostSide]), 'host-1');
    const station = stationEndOver(fixedTransports([stationSide]));
    let count = 0;
    station.onMessage(() => (count += 1));
    for (let i = 0; i < 2000; i++) host.send({ t: 'tick', elapsedSec: i, state: 'running' });
    expect(count).toBe(2000);
  });
});

describe('the name a line has on a server', () => {
  it('is worked out from the secret, the same every time, and does not hold it', async () => {
    const tag = await secretTag(SECRET);
    expect(tag).toMatch(/^[0-9a-f]{32}$/);
    expect(await secretTag(SECRET)).toBe(tag);
    expect(await secretTag(stationSecret(bytes(3)))).not.toBe(tag);
    expect(tag).not.toContain(SECRET);
  });

  it('is not used where no server is configured: the line is this machine’s', () => {
    expect(stationsReachOtherDevices()).toBe(false);
  });
});
