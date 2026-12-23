import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import type { ArchivedSession } from '../engine/types';

/**
 * What is queued while something is being sent: here, in another tab, by a
 * page that is then reloaded. The rows are looked at, and what they say; an
 * empty queue alone proves nothing.
 *
 * Tabs are apart (their own modules) over one localStorage, one table and
 * one set of Web Locks. A write waits in `net` until the test lets it land.
 */
interface Write {
  kind: 'upsert' | 'update' | 'delete';
  id: string;
  /** Let it reach the table (or be lost), and be answered. */
  land: (how?: 'offline' | 'refused' | 'no answer') => void;
}
const world = vi.hoisted(() => ({
  rows: new Map<string, { names?: string[]; title?: string }>(),
  versions: [] as string[],
  net: [] as unknown[],
  /** Writes land at once. */
  open: false,
  user: 'ana' as string | null,
  signedIn: [] as (() => void)[],
}));
const net = world.net as Write[];

vi.mock('./authStore', () => ({
  isCloudFaculty: () => world.user !== null,
  onSignedIn: (listener: () => void) => void world.signedIn.push(listener),
  useAuthStore: { getState: () => ({ user: world.user && { id: world.user } }) },
}));
vi.mock('../sync/supabase', () => {
  const write = <T,>(kind: Write['kind'], id: string, apply: () => T, none: T) =>
    new Promise<{ data: T; error: { code?: string; message: string } | null }>((answer) => {
      const land: Write['land'] = (how) => {
        if (how === 'no answer') answer({ data: (apply(), none), error: { message: 'Failed to fetch' } });
        else if (how ?? (world.user ? undefined : 'refused')) answer({ data: none, error: how === 'offline' ? { message: 'Failed to fetch' } : { code: '42501', message: 'row-level security' } });
        else answer({ data: apply(), error: null });
      };
      if (world.open) land();
      else world.net.push({ kind, id, land });
    });
  type Row = { id: string; learner_names?: string[]; title?: string; status?: string };
  const say = (row: Row) => ({ ...(row.learner_names ? { names: row.learner_names } : {}), ...(row.title ? { title: row.title } : {}) });
  return {
    supabaseConfigured: () => true,
    getSupabase: () => ({
      from: (table: string) => ({
        upsert: (row: Row) => write('upsert', row.id, () => void world.rows.set(row.id, say(row)), undefined),
        update: (row: Row) => ({
          eq: (_: string, id: string) => ({
            select: () => write('update', id, () => (world.rows.has(id) ? (world.rows.set(id, { ...world.rows.get(id), ...say(row) }), [{ id }]) : []), []),
          }),
        }),
        delete: () => ({
          eq: (_: string, id: string) => ({ select: () => write('delete', id, () => (world.rows.delete(id) ? [{ id }] : []), []) }),
        }),
        insert: (row: { definition: { title: string } }) => ({
          select: () => ({ single: async () => ({ data: { id: world.versions.push(row.definition.title) }, error: null }) }),
        }),
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: table === 'scenarios' ? { status: 'draft' } : null, error: null }) }) }),
      }),
    }),
  };
});

/** Web Locks, as far as they are used: in turn, given up while waiting, taken. */
function webLocks() {
  let held: { lost: (e: Error) => void } | null = null;
  const waiting: (() => void)[] = [];
  const next = () => {
    if (!held) waiting.shift()?.();
  };
  return {
    request: (_name: string, options: { signal?: AbortSignal; steal?: boolean }, task: () => Promise<unknown>) =>
      new Promise((resolve, reject) => {
        const begin = () => {
          const mine = { lost: reject };
          held = mine;
          void task().then(resolve, reject).finally(() => {
            if (held === mine) held = null;
            next();
          });
        };
        if (options.steal) {
          held?.lost(new DOMException('stolen', 'AbortError'));
          return begin();
        }
        waiting.push(begin);
        options.signal?.addEventListener('abort', () => {
          if (!waiting.includes(begin)) return;
          waiting.splice(waiting.indexOf(begin), 1);
          reject(new DOMException('gave up', 'AbortError'));
        });
        next();
      }),
  };
}

let device: Map<string, string>;
const storage = (values: Map<string, string>) => ({
  getItem: (k: string) => values.get(k) ?? null,
  setItem: (k: string, v: string) => void values.set(k, v),
  removeItem: (k: string) => void values.delete(k),
});

beforeEach(() => {
  device = new Map();
  vi.stubGlobal('window', { localStorage: storage(device), sessionStorage: storage(new Map()) });
  vi.stubGlobal('navigator', { locks: webLocks() });
  vi.useFakeTimers();
  world.rows.clear();
  world.versions.length = net.length = world.signedIn.length = 0;
  world.open = false;
  world.user = 'ana';
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function openTab() {
  vi.resetModules();
  const archive = await import('../store/sessionArchive');
  const queue = await import('./outbox');
  const cloud = await import('./sessionCloud');
  const late = await import('./saveUnsaved');
  const scenarios = await import('./scenarioCloud');
  const custom = await import('../scenarios/customStore');
  const send = (kind: 'session' | 'scenario', id: string) => {
    queue.enqueue(kind, id);
    return queue.drain();
  };
  return {
    archive, queue, cloud, late, scenarios, custom, send,
    end: (id: string) => {
      archive.archiveSession(session(id));
      return send('session', id);
    },
    name: (id: string, ...learnerNames: string[]) => {
      archive.updateSession(id, () => ({ learnerNames }));
      return send('session', id);
    },
  };
}
const ENDED = '2026-05-01T10:00:00.000Z';
const row = (id: string) => `${id}-${ENDED}`;
const session = (id: string) =>
  ({ sessionId: id, scenario: BUILT_IN_SCENARIOS[0], snapshot: { sessionId: id }, endedAtIso: ENDED, score: {} }) as unknown as ArchivedSession;

const settle = () => vi.advanceTimersByTimeAsync(0);
/** The write under way, once there is one. There is never more than one. */
async function sending(): Promise<Write> {
  await settle();
  expect(net).toHaveLength(1);
  return net.shift()!;
}
const land = async (how?: 'offline' | 'refused') => {
  const write = await sending();
  write.land(how);
  await settle();
  return `${write.kind} ${write.id.slice(0, 4)}`;
};
const quiet = async () => {
  await settle();
  expect(net).toEqual([]);
};
const signOut = () => void (world.user = null);
const signIn = () => {
  world.user = 'ana';
  world.signedIn.forEach((listener) => listener());
};
/** All there is to send, until nothing more comes by itself. */
const landAll = async () => {
  for (let i = 0; i < 20; i++) {
    await settle();
    while (net.length > 0) {
      net.shift()!.land();
      await settle();
    }
    await vi.advanceTimersByTimeAsync(10 * 60_000);
  }
  await quiet();
};
const names = (id: string) => world.rows.get(row(id))?.names;

describe('queued while another is being sent', () => {
  it('several changes of the one being sent: its row has the last', async () => {
    const tab = await openTab();
    void tab.end('AAAA');
    await settle();
    void tab.name('AAAA', 'Sam');
    void tab.name('AAAA', 'Sam', 'Lee');
    expect(await land()).toBe('upsert AAAA');
    const last = tab.name('AAAA', 'Sam', 'Lee', 'Kim');
    expect(await land()).toBe('update AAAA');
    // The change made as that one was sent is sent in turn.
    if (net.length > 0) await land();
    await quiet();
    expect(await last).toMatchObject({ failed: 0, dropped: [] });
    expect(names('AAAA')).toEqual(['Sam', 'Lee', 'Kim']);
    expect(world.rows.size).toBe(1);
    expect(tab.queue.queuedCount()).toBe(0);
  });

  it('another session is sent although the first fails, and the first by itself later', async () => {
    const tab = await openTab();
    void tab.end('AAAA');
    await settle();
    tab.archive.archiveSession(session('BBBB'));
    tab.queue.enqueue('session', 'BBBB'); // and nobody asks again
    expect(await land('offline')).toBe('upsert AAAA');
    expect(await land()).toBe('upsert BBBB');
    await quiet();
    expect([...world.rows.keys()]).toEqual([row('BBBB')]);
    expect(tab.queue.queuedCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(await land()).toBe('upsert AAAA');
    expect(world.rows.size).toBe(2);
    expect(tab.queue.queuedCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    await quiet();
  });

  it('what keeps failing is tried less and less often', async () => {
    const tab = await openTab();
    void tab.end('AAAA');
    await land('offline');
    const after: number[] = [];
    for (let i = 0; i < 7; i++) {
      let waited = 0;
      while (net.length === 0) {
        await vi.advanceTimersByTimeAsync(10_000);
        waited += 10;
      }
      after.push(waited);
      await land('offline');
    }
    expect(after).toEqual([30, 60, 120, 240, 480, 600, 600]);
    expect(tab.queue.queuedCount()).toBe(1);
  });

  it('a page closed as it sends leaves all of it queued for the next', async () => {
    const tab = await openTab();
    void tab.end('AAAA');
    await settle();
    void tab.end('BBBB');
    void tab.name('AAAA', 'Sam');
    await settle();
    // Closed: what it had begun lands, and it never hears of it.
    world.rows.set(row('AAAA'), { names: [] });
    net.length = 0;
    vi.stubGlobal('navigator', { locks: webLocks() });
    const next = await openTab();
    world.open = true;
    await next.queue.drain();
    expect([names('AAAA'), names('BBBB')]).toEqual([['Sam'], []]);
    expect(next.queue.queuedCount()).toBe(0);
  });

  it('one refused for good is said once and let go, and the next is sent', async () => {
    const tab = await openTab();
    const first = tab.end('AAAA');
    await settle();
    const second = tab.end('BBBB');
    await land('refused');
    await land();
    await quiet();
    const said = [expect.stringMatching(/Could not push session AAAA/)];
    expect((await first).dropped).toEqual(said);
    // Whoever queued the second is told of it by the same answer.
    expect(await second).toEqual({ pushed: 1, failed: 0, dropped: said });
    expect(tab.queue.queuedCount()).toBe(0);
  });

  it('an empty queue does not stop the next', async () => {
    const tab = await openTab();
    expect(await tab.queue.drain()).toEqual({ pushed: 0, failed: 0, dropped: [] });
    void tab.end('AAAA');
    await land();
    expect(world.rows.size).toBe(1);
  });

  it('what an older version queued is sent and let go', async () => {
    const tab = await openTab();
    tab.archive.archiveSession(session('AAAA'));
    device.set('capno:cloud-outbox:v1', JSON.stringify([{ kind: 'session', id: 'AAAA', queuedAtIso: '2026-05-01T10:00:01.000Z', attempts: 0 }]));
    void tab.queue.drain();
    await settle();
    void tab.name('AAAA', 'Sam');
    await land();
    await land();
    await quiet();
    expect(names('AAAA')).toEqual(['Sam']);
    expect(tab.queue.queuedCount()).toBe(0);
  });
});

describe('two tabs', () => {
  it.each([true, false])('a change made in one while the other sends: the row has it, and nothing is lost (Web Locks: %s)', async (locks) => {
    if (!locks) vi.stubGlobal('navigator', {});
    const one = await openTab();
    const two = await openTab();
    void one.end('AAAA');
    const first = await sending();
    void two.name('AAAA', 'Sam');
    void two.end('BBBB');
    await settle();
    // With no locks the other tab does not wait.
    expect(net.length).toBe(locks ? 0 : 1);
    first.land();
    await settle();
    while (net.length > 0) {
      net.shift()!.land();
      await settle();
    }
    expect([names('AAAA'), names('BBBB')]).toEqual([['Sam'], []]);
    expect(one.queue.queuedCount()).toBe(0);
  });

  it('both send what is queued: each is sent once', async () => {
    const one = await openTab();
    const two = await openTab();
    one.archive.archiveSession(session('AAAA'));
    one.archive.archiveSession(session('BBBB'));
    one.queue.enqueue('session', 'AAAA');
    one.queue.enqueue('session', 'BBBB');
    void one.queue.drain();
    void two.queue.drain();
    expect([await land(), await land()]).toEqual(['upsert AAAA', 'upsert BBBB']);
    await quiet();
  });

  it('a tab put to sleep as it sends does not hold up the other for good', async () => {
    const one = await openTab();
    const two = await openTab();
    void one.end('AAAA');
    const asleep = await sending();
    void two.end('BBBB');
    await vi.advanceTimersByTimeAsync(59_000);
    await quiet();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await land()).toMatch(/BBBB|AAAA/);
    while (net.length > 0) await land();
    expect(world.rows.has(row('BBBB'))).toBe(true);
    asleep.land();
    await landAll();
    expect(world.rows.size).toBe(2);
    expect(one.queue.queuedCount()).toBe(0);
  });
});

describe('signed out meanwhile', () => {
  it('a change that waits for its turn is sent after the next sign-in', async () => {
    const one = await openTab();
    const two = await openTab();
    void one.end('AAAA');
    const first = await sending();
    const waited = two.name('AAAA', 'Sam');
    await settle();
    first.land();
    signOut(); // before the other has its turn
    await settle();
    await quiet();
    expect(await waited).toEqual({ pushed: 0, failed: 1, dropped: [] });
    signIn();
    await landAll();
    expect(names('AAAA')).toEqual(['Sam']);
    expect(one.queue.queuedCount()).toBe(0);
  });

  it('one refused because of it is sent after the next sign-in', async () => {
    const tab = await openTab();
    const sent = tab.end('AAAA');
    const first = await sending();
    signOut();
    first.land();
    expect(await sent).toEqual({ pushed: 0, failed: 1, dropped: [] });
    signIn();
    await landAll();
    expect(names('AAAA')).toEqual([]);
  });

  it('a delete that waits says so, not that the session is gone', async () => {
    const tab = await openTab();
    world.rows.set(row('BBBB'), { names: [] });
    void tab.end('AAAA');
    const first = await sending();
    const deleted = tab.cloud.deleteCloudSession(row('BBBB'));
    first.land();
    signOut();
    expect(await deleted).toMatchObject({ ok: false, reason: 'unavailable' });
    expect(world.rows.has(row('BBBB'))).toBe(true);
  });
});

describe('an upload that lands after its turn was taken from it', () => {
  it('older than what was sent meanwhile: the newer is sent once more', async () => {
    const one = await openTab();
    const two = await openTab();
    void one.end('AAAA');
    await land();
    void one.name('AAAA', 'Sam');
    const slow = await sending();
    void two.name('AAAA', 'Sam', 'Lee');
    await vi.advanceTimersByTimeAsync(60_000);
    await land();
    expect(names('AAAA')).toEqual(['Sam', 'Lee']);
    await quiet();
    slow.land();
    await settle();
    expect(names('AAAA')).toEqual(['Sam']);
    await landAll();
    expect(names('AAAA')).toEqual(['Sam', 'Lee']);
    expect(one.queue.queuedCount()).toBe(0);
  });

  it.each([undefined, 'no answer'] as const)('of a session deleted meanwhile: it stays deleted (%s)', async (how) => {
    const one = await openTab();
    const two = await openTab();
    void one.end('AAAA');
    const slow = await sending();
    const deleted = two.cloud.deleteCloudSession(row('AAAA'));
    await vi.advanceTimersByTimeAsync(60_000);
    world.rows.set(row('AAAA'), { names: [] }); // another device has put it there
    await land();
    expect(await deleted).toEqual({ ok: true, outcome: 'deleted' });
    slow.land(how);
    await settle();
    await landAll();
    expect(world.rows.size).toBe(0);
  });
});

describe('deleted while it is being sent', () => {
  it.each(['the same tab', 'another tab'])('from the institution’s archive, in %s: it stays deleted', async (where) => {
    const one = await openTab();
    const two = await openTab();
    void one.end('AAAA');
    const first = await sending();
    void one.name('AAAA', 'Sam');
    const deleted = (where === 'another tab' ? two : one).cloud.deleteCloudSession(row('AAAA'));
    await quiet(); // it waits for the upload
    first.land();
    await settle();
    while (net.length > 0) await land();
    expect(await deleted).toEqual({ ok: true, outcome: 'deleted' });
    await one.name('AAAA', 'Sam', 'Lee');
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    await quiet();
    expect(world.rows.size).toBe(0);
    expect(one.queue.queuedCount()).toBe(0);
  });

  it('on this device: a try that failed does not queue it again', async () => {
    const tab = await openTab();
    void tab.end('AAAA');
    const first = await sending();
    expect(tab.late.deleteHere('AAAA')).toBe(true);
    first.land('offline');
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    await quiet();
    expect(tab.queue.queuedCount()).toBe(0);
  });
});

describe('a case', () => {
  const save = (tab: Awaited<ReturnType<typeof openTab>>, title: string) => {
    expect(tab.custom.saveCustomScenario({ ...BUILT_IN_SCENARIOS[0], id: 'mine', title }).ok).toBe(true);
    return tab.send('scenario', 'mine');
  };

  it('saved again while it is being sent: the later version is sent too', async () => {
    const tab = await openTab();
    void save(tab, 'One');
    await settle();
    vi.advanceTimersByTime(1000);
    const second = save(tab, 'Two');
    await land();
    expect(tab.queue.isQueued('scenario', 'mine')).toBe(true);
    await land();
    await second;
    expect(world.rows.get('mine')?.title).toBe('Two');
    expect(world.versions).toEqual(['One', 'Two']);
    const head = tab.custom.getVersionHistory('mine')[0];
    expect(tab.queue.pinnedVersionId('mine', head.savedAtIso)).toBe(2);
  });

  it('approved and saved again meanwhile: the later version is the last', async () => {
    const tab = await openTab();
    void save(tab, 'One');
    await land();
    const approved = tab.scenarios.approveScenario('mine');
    const first = await sending();
    vi.advanceTimersByTime(1000);
    void save(tab, 'Two');
    await quiet(); // it waits for the approval
    first.land();
    await settle();
    expect(await land()).toBe('update mine');
    expect(await approved).toMatchObject({ ok: true });
    await landAll();
    expect(world.rows.get('mine')?.title).toBe('Two');
  });

  it('saved again while its approval waits: what was not on screen is not approved', async () => {
    const tab = await openTab();
    void save(tab, 'One');
    const first = await sending();
    const approved = tab.scenarios.approveScenario('mine');
    vi.advanceTimersByTime(1000);
    void save(tab, 'Two');
    first.land();
    expect(await approved).toMatchObject({ ok: false, permanent: false, error: expect.stringMatching(/saved again/) });
    await landAll();
    expect(world.rows.get('mine')?.title).toBe('Two');
  });

  it('seen to be older in the library while it is being sent is not sent twice', async () => {
    const tab = await openTab();
    void save(tab, 'One');
    await settle();
    tab.scenarios.mergeCloudScenarios([
      { scenario: { ...BUILT_IN_SCENARIOS[0], id: 'mine', title: 'Old' }, updatedAtIso: '2020-01-01T00:00:00.000Z', status: 'draft' },
    ]);
    void tab.queue.drain();
    await land();
    await quiet();
    expect(world.versions).toEqual(['One']);
  });
});
