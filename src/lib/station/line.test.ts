import { afterEach, describe, expect, it } from 'vitest';
import { hostEnd, isStationSecret, secretFromHash, SECRET_LENGTH, stationEnd, stationSecret, stationUrl, type LineEnd } from './line';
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
      // A host message with something a station must never be sent.
      { t: 'tick', elapsedSec: 1, state: 'running', vitals: { hr: 60 } },
      { t: 'out', outs: [{ type: 'action_marked', actionId: 'a', status: 'done' }] },
      { t: 'snapshot', snapshot: {} },
    ]) {
      raw.postMessage(junk);
    }
    await soon();
    raw.close();
    expect(atHost).toEqual([]);
    expect(atStation).toEqual([]);
  });
});
