import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SyncChannel } from './types';

/** Which transports a session's fan-out is made of. */

const made = vi.hoisted(() => ({ kinds: [] as string[] }));
const fake = (kind: 'broadcast' | 'supabase'): SyncChannel => {
  made.kinds.push(kind);
  return {
    kind,
    send: () => {},
    onMessage: () => () => {},
    onStatus: () => () => {},
    getHealth: () => [{ kind, state: 'connected' }],
    close: () => {},
  };
};

vi.mock('./broadcast', () => ({ createBroadcastChannel: () => fake('broadcast') }));
vi.mock('./supabase', () => ({ createSupabaseChannel: () => fake('supabase'), supabaseConfigured: () => true }));

import { createSyncChannels } from './index';

beforeEach(() => {
  made.kinds.length = 0;
});

describe('a session’s sync channels', () => {
  it('reach other devices when the cloud backend is configured', () => {
    const channel = createSyncChannels('AB2C');
    expect(made.kinds).toEqual(['broadcast', 'supabase']);
    expect(channel.kind).toBe('supabase');
    expect(channel.getHealth().map((h) => h.kind)).toEqual(['broadcast', 'supabase']);
  });

  it('kept to this machine open nothing to the network, whatever is configured', () => {
    const channel = createSyncChannels('AB2C', { here: true });
    expect(made.kinds).toEqual(['broadcast']);
    expect(channel.kind).toBe('broadcast');
    expect(channel.getHealth().map((h) => h.kind)).toEqual(['broadcast']);
  });
});
