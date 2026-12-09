import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * A run whose learner stations are kept to this machine, where a server
 * that could carry the line to other devices is configured. The server
 * here is a stand-in that only notes which channels were opened on it.
 */
const server = vi.hoisted(() => ({ channels: [] as string[] }));

vi.mock('../sync/supabase', () => ({
  supabaseConfigured: () => true,
  getSupabase: () => ({
    channel: (name: string) => {
      server.channels.push(name);
      const channel = { on: () => channel, subscribe: () => channel, send: async () => 'ok' };
      return channel;
    },
    removeChannel: async () => 'ok',
  }),
}));

import { hostEnd, SECRET_LENGTH, secretTag, stationEnd, stationSecret, stationsReachOtherDevices, type LineEnd } from './line';
import type { HostMessage, StationMessage } from './wire';

const SECRET = stationSecret(Uint8Array.from({ length: SECRET_LENGTH }, (_, i) => i * 5));
const open: { close(): void }[] = [];
const keep = <Out, In>(end: LineEnd<Out, In>): LineEnd<Out, In> => {
  open.push(end);
  return end;
};
const soon = () => new Promise((resolve) => setTimeout(resolve, 30));

afterEach(() => {
  for (const end of open.splice(0)) end.close();
  server.channels.length = 0;
});

describe('a line kept to this machine', () => {
  it('opens nothing on the server, where a line that is not kept does', async () => {
    expect(stationsReachOtherDevices()).toBe(true);
    keep(hostEnd('AB2C', SECRET, true));
    await soon();
    expect(server.channels).toEqual([]);

    keep(hostEnd('AB2C', SECRET));
    await soon();
    expect(server.channels).toEqual([`capno-station:AB2C:${await secretTag(SECRET)}`]);
  });

  it('still carries a station in this browser both ways', async () => {
    const host = keep(hostEnd('AB2C', SECRET, true));
    const station = keep(stationEnd('AB2C', SECRET));
    const heard: StationMessage[] = [];
    const told: HostMessage[] = [];
    host.onMessage((m) => heard.push(m));
    station.onMessage((m) => told.push(m));
    station.send({ t: 'hello', device: 'station-a' });
    await soon();
    host.send({ t: 'tick', elapsedSec: 4, state: 'running' });
    await soon();
    expect(heard).toEqual([{ t: 'hello', device: 'station-a' }]);
    expect(told).toEqual([{ t: 'tick', elapsedSec: 4, state: 'running' }]);
  });
});
