import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scenarioPrint } from '../store/keptRun';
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
  kind: 'insert' | 'upsert' | 'update' | 'delete';
  id: string;
  /** It reaches the table, and nobody is there to be answered. */
  arrive: () => void;
  /** Let it reach the table (or be lost), and be answered. */
  land: (how?: 'offline' | 'refused' | 'no answer') => void;
}
const world = vi.hoisted(() => ({
  rows: new Map<string, { names?: string[]; title?: string; by?: string }>(),
  versions: [] as string[],
  /** All that was sent of a session's row, to be read back. */
  whole: new Map<string, object>(),
  net: [] as unknown[],
  /** Writes land at once. */
  open: false,
  user: 'ana' as string | null,
  /** Whose requests are, when that is not `user`. */
  token: undefined as string | null | undefined,
  signedIn: [] as (() => void)[],
}));
const net = world.net as Write[];

vi.mock('./authStore', () => ({
  isCloudFaculty: () => world.user !== null,
  onSignedIn: (listener: () => void) => void world.signedIn.push(listener),
  useAuthStore: { subscribe: () => () => {}, getState: () => ({ user: world.user && { id: world.user } }) },
}));
vi.mock('../sync/supabase', () => {
  const mine = (id: string) => (world.rows.get(id)?.by ?? world.user) === world.user;
  const write = <T,>(kind: Write['kind'], id: string, apply: () => T, none: T, by?: string) =>
    new Promise<{ data: T; error: { code?: string; message: string } | null }>((answer) => {
      const land: Write['land'] = (how) => {
        if (!how && by !== undefined && (by !== world.user || !mine(id))) how = 'refused';
        if (how === 'no answer') answer({ data: (kind === 'insert' && world.rows.has(id) ? none : apply(), none), error: { message: 'Failed to fetch' } });
        else if (how ?? (world.user ? undefined : 'refused')) answer({ data: none, error: how === 'offline' ? { message: 'Failed to fetch' } : { code: '42501', message: 'row-level security' } });
        else if (kind === 'insert' && world.rows.has(id)) answer({ data: none, error: { code: '23505', message: 'duplicate key value' } });
        else answer({ data: apply(), error: null });
      };
      if (world.open) land();
      else world.net.push({ kind, id, land, arrive: () => void apply() });
    });
  type Row = { id: string; learner_names?: string[]; title?: string; status?: string; faculty_id?: string; owner_id?: string };
  const say = (row: Row) => ({ ...(row.learner_names ? { names: row.learner_names } : {}), ...(row.title ? { title: row.title } : {}), ...(row.faculty_id || row.owner_id ? { by: row.faculty_id ?? row.owner_id } : {}) });
  return {
    supabaseConfigured: () => true,
    getSupabase: () => ({
      auth: {
        getSession: async () => {
          const id = world.token === undefined ? world.user : world.token;
          return { data: { session: id && { user: { id } } }, error: null };
        },
      },
      from: (table: string) => ({
        upsert: (row: Row) =>
          write('upsert', row.id, () => void world.rows.set(row.id, say(row)), undefined, row.faculty_id ?? row.owner_id ?? 'nobody'),
        update: (row: Row) => ({
          eq: (_: string, id: string) => ({
            select: () => write('update', id, () => (world.rows.has(id) && mine(id) ? (world.rows.set(id, { ...world.rows.get(id), ...say(row) }), world.whole.set(id, { ...world.whole.get(id), ...row }), [{ id }]) : []), []),
          }),
        }),
        delete: () => ({
          eq: (_: string, id: string) => ({ select: () => write('delete', id, () => (world.rows.delete(id) ? [{ id }] : []), []) }),
        }),
        insert: (row: Row & { definition: { title: string } }) =>
          table === 'sessions'
            ? write('insert', row.id, () => void (world.rows.set(row.id, say(row)), world.whole.set(row.id, row)), undefined, row.faculty_id ?? 'nobody')
            : { select: () => ({ single: async () => ({ data: { id: world.versions.push(row.definition.title) }, error: null }) }) },
        select: () => ({ limit: async () => ({ data: null, error: { code: '42703', message: 'column sessions.org_id does not exist' } }), eq: (_: string, id: string) => table === 'org_members'
          // Set up from db/schema.sql: it has no programs.
          ? Promise.resolve({ data: null, error: { code: 'PGRST205', message: 'no such table' } })
          : ({ maybeSingle: async () => ({ data: table === 'scenarios' ? { status: 'draft' } : table === 'sessions' && world.rows.has(id) ? (world.whole.get(id) ?? { id }) : null, error: null }) }) }),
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
  world.whole.clear();
  world.versions.length = net.length = world.signedIn.length = 0;
  world.open = false;
  world.user = 'ana';
  world.token = undefined;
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
      archive.archiveSession(session(id, world.user ?? undefined));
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
const session = (id: string, facultyId?: string) =>
  ({ sessionId: id, ...(facultyId ? { facultyId } : {}), scenario: BUILT_IN_SCENARIOS[0], snapshot: { sessionId: id }, endedAtIso: ENDED, score: {} }) as unknown as ArchivedSession;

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
const signIn = (who = 'ana') => {
  world.user = who;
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
    expect(await land()).toBe('insert AAAA');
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
    expect(await land('offline')).toBe('insert AAAA');
    expect(await land()).toBe('insert BBBB');
    await quiet();
    expect([...world.rows.keys()]).toEqual([row('BBBB')]);
    expect(tab.queue.queuedCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(await land()).toBe('insert AAAA');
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
    expect(net).toHaveLength(1);
    net[0].arrive();
    expect(names('AAAA')).toEqual([]);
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

  it('what an older version queued is sent once somebody says it is theirs, and let go', async () => {
    const tab = await openTab();
    tab.archive.archiveSession(session('AAAA'));
    device.set('capno:cloud-outbox:v1', JSON.stringify([{ kind: 'session', id: 'AAAA', queuedAtIso: '2026-05-01T10:00:01.000Z', attempts: 0 }]));
    void tab.queue.drain();
    void tab.name('AAAA', 'Sam'); // which does not say so
    await quiet();
    expect(tab.queue.notMine()).toMatchObject({ others: 0, unowned: [{ id: 'AAAA' }] });
    tab.queue.claim(tab.queue.notMine().unowned[0]);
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
    expect([await land(), await land()]).toEqual(['insert AAAA', 'insert BBBB']);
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
    // What became of the slow one is not known: nothing is sent over it.
    await quiet();
    expect(names('AAAA')).toEqual([]);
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

describe('two accounts on one device', () => {
  const by = (id: string) => world.rows.get(id)?.by;
  /** Ana's AAAA is refused by the network, and she signs out. */
  const anaLeaves = async () => {
    const tab = await openTab();
    void tab.end('AAAA');
    await land('offline');
    signOut();
    signIn('ben');
    await quiet();
    return tab;
  };

  it('each has their own uploaded, once, and the latest of it', async () => {
    const tab = await anaLeaves();
    void tab.end('BBBB');
    expect(await land()).toBe('insert BBBB');
    void tab.name('AAAA', 'Sam'); // by Ben, on Ana's record
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    await quiet();
    expect(world.rows.has(row('AAAA'))).toBe(false);
    expect(tab.queue.notMine()).toEqual({ others: 1, unowned: [] });
    // To Ben it is nothing that failed.
    expect(await tab.queue.drain()).toEqual({ pushed: 0, failed: 0, dropped: [] });
    signOut();
    signIn('ana');
    expect(await land()).toBe('insert AAAA');
    await landAll();
    expect(world.rows.get(row('AAAA'))).toEqual({ names: ['Sam'], by: 'ana' });
    expect(by(row('BBBB'))).toBe('ben');
    expect(tab.queue.queuedCount()).toBe(0);
  });

  it('after a reload, and in another tab, it still waits for its own', async () => {
    await anaLeaves();
    const next = await openTab();
    void next.queue.drain();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    await quiet();
    signIn('ana');
    await landAll();
    expect(by(row('AAAA'))).toBe('ana');
  });

  it('changed over while an upload is on its way: refused under the other, it is not lost', async () => {
    const tab = await openTab();
    void tab.end('AAAA');
    const slow = await sending();
    void tab.end('CCCC'); // waits behind it
    signOut();
    signIn('ben');
    void tab.end('BBBB');
    slow.land();
    await landAll();
    expect([...world.rows.values()].map((r) => r.by)).toEqual(['ben']);
    signIn('ana');
    await landAll();
    expect([by(row('AAAA')), by(row('BBBB')), by(row('CCCC'))]).toEqual(['ana', 'ben', 'ana']);
  });

  it('out and in again while it is on its way: a refusal is not the last word', async () => {
    const tab = await openTab();
    void tab.end('AAAA');
    const slow = await sending();
    signOut();
    signIn('ana');
    slow.land('refused');
    await landAll();
    expect(by(row('AAAA'))).toBe('ana');
  });

  it('changed over while it waits for its turn: not sent under the other', async () => {
    const one = await openTab();
    const two = await openTab();
    void one.end('AAAA');
    const slow = await sending();
    void two.end('CCCC');
    await settle();
    signIn('ben');
    slow.land('offline');
    await landAll();
    expect(world.rows.size).toBe(0);
    signIn('ana');
    await landAll();
    expect([by(row('AAAA')), by(row('CCCC'))]).toEqual(['ana', 'ana']);
  });

  it('a record that was uploaded stays its account’s: a change by another waits for that one', async () => {
    const tab = await openTab();
    void tab.end('AAAA');
    await land();
    signIn('ben');
    void tab.name('AAAA', 'Sam');
    await quiet();
    signIn('ana');
    await landAll();
    expect(world.rows.get(row('AAAA'))).toEqual({ names: ['Sam'], by: 'ana' });
  });

  it('one there was no room to queue is still its account’s when there is', async () => {
    const tab = await openTab();
    tab.archive.archiveSession(session('AAAA', 'ana'));
    const local = window.localStorage as unknown as { setItem: (k: string, v: string) => void };
    const write = local.setItem;
    local.setItem = () => {
      throw new Error('full');
    };
    tab.queue.enqueue('session', 'AAAA');
    local.setItem = write;
    expect(tab.queue.queuedCount()).toBe(0);
    signIn('ben');
    const reloaded = await openTab();
    reloaded.late.pushSaved(['AAAA']);
    await quiet();
    signIn('ana');
    await landAll();
    expect(by(row('AAAA'))).toBe('ana');
  });

  it('what an older version queued goes under nobody until it is claimed, and then only that', async () => {
    const tab = await openTab();
    tab.archive.archiveSession(session('AAAA'));
    tab.archive.archiveSession(session('BBBB'));
    const old = (id: string) => ({ kind: 'session', id, rowId: row(id), change: id, queuedAtIso: ENDED, attempts: 0 });
    device.set('capno:cloud-outbox:v1', JSON.stringify([old('AAAA'), old('BBBB')]));
    signOut();
    signIn('ben');
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    await quiet();
    const { unowned } = tab.queue.notMine();
    tab.queue.claim(unowned[1]);
    await landAll();
    expect([by(row('AAAA')), by(row('BBBB'))]).toEqual([undefined, 'ben']);
    expect(tab.queue.notMine().unowned.map((op) => op.id)).toEqual(['AAAA']);
    // Uploaded, it is the account's that claimed it.
    signIn('ana');
    void tab.name('BBBB', 'Sam');
    await landAll();
    expect(tab.queue.notMine().others).toBe(1);
    signIn('ben');
    await landAll();
    expect(world.rows.get(row('BBBB'))).toEqual({ names: ['Sam'], by: 'ben' });
  });

  it('a case: saved or approved by another, one that waits stays its account’s', async () => {
    const tab = await openTab();
    const save = (title: string, id = 'mine') => {
      expect(tab.custom.saveCustomScenario({ ...BUILT_IN_SCENARIOS[0], id, title }).ok).toBe(true);
      void tab.send('scenario', id);
    };
    save('One');
    await land('offline');
    signIn('ben');
    save('Two');
    save('His', 'his');
    expect(await land()).toBe('upsert his');
    await quiet();
    expect(tab.queue.waitsForOther('mine')).toBe(true);
    expect(await tab.scenarios.approveScenario('mine')).toMatchObject({ ok: false, permanent: false });
    signIn('ana');
    await landAll();
    expect(world.rows.get('mine')).toEqual({ title: 'Two', by: 'ana' });
    expect(by('his')).toBe('ben');
  });

  it('a case in the cloud: another’s change that waits does not hold up its owner’s', async () => {
    const tab = await openTab();
    const save = (title: string) => {
      expect(tab.custom.saveCustomScenario({ ...BUILT_IN_SCENARIOS[0], id: 'mine', title }).ok).toBe(true);
      return tab.send('scenario', 'mine');
    };
    void save('One');
    await land();
    signIn('ben');
    void save('Two');
    await land('offline');
    signIn('ana');
    vi.advanceTimersByTime(1000);
    void save('Three');
    await landAll();
    expect(world.rows.get('mine')).toEqual({ title: 'Three', by: 'ana' });
    // His own try is refused, and he is told.
    signIn('ben');
    const told = save('Four');
    await land();
    expect((await told).dropped).toEqual([expect.stringMatching(/owned by another faculty member/)]);
    expect(by('mine')).toBe('ana');
  });

  describe('uploaded, and whose it is was not kept here', () => {
    const uploaded = (key: string) => device.set('capno:cloud-sync-meta:v1', JSON.stringify({ [key]: { pushedAtIso: ENDED } }));

    it('a session: its owner’s change is sent, whoever changed it before', async () => {
      const tab = await openTab();
      tab.archive.archiveSession(session('AAAA'));
      world.rows.set(row('AAAA'), { names: [], by: 'ana' });
      const { snapshot, scenario, score } = session('AAAA');
      world.whole.set(row('AAAA'), { faculty_id: 'ana', learner_names: [], sim_snapshot: snapshot, scenario_snapshot: scenario, score, ended_at: ENDED });
      uploaded(`session:${row('AAAA')}`);
      signIn('ana');
      const seen = await tab.cloud.compareArchived(tab.archive.getSession('AAAA')!, 'ana');
      expect(seen?.is).toBe('same');
      tab.queue.noteArchived(row('AAAA'), seen!.print!);
      // His is not sent: the row is hers.
      signIn('ben');
      void tab.name('AAAA', 'By Ben');
      await quiet();
      signIn('ana');
      void tab.name('AAAA', 'By Ana');
      await landAll();
      signIn('ben');
      await landAll();
      expect(world.rows.get(row('AAAA'))).toEqual({ names: ['By Ana'], by: 'ana' });
      expect(tab.queue.queuedCount()).toBe(0);
    });

    it('a case: the same, and its owner can approve it', async () => {
      const tab = await openTab();
      const save = (title: string) => {
        tab.custom.saveCustomScenario({ ...BUILT_IN_SCENARIOS[0], id: 'mine', title });
        void tab.send('scenario', 'mine');
      };
      world.rows.set('mine', { title: 'Zero', by: 'ana' });
      uploaded('scenario:mine');
      signIn('ben');
      save('By Ben');
      await land('offline');
      signIn('ana');
      save('By Ana');
      expect(tab.queue.waitsForOther('mine')).toBe(false);
      await landAll();
      signIn('ben');
      await landAll();
      expect(world.rows.get('mine')).toEqual({ title: 'By Ana', by: 'ana' });
      expect(tab.queue.queuedCount()).toBe(0);
    });
  });

  it('refused for good, then changed by another: not created under that one', async () => {
    const tab = await openTab();
    void tab.end('AAAA');
    await land('refused');
    expect(tab.queue.queuedCount()).toBe(0);
    signIn('ben');
    void tab.name('AAAA', 'Sam');
    await landAll();
    expect(world.rows.size).toBe(0);
    signIn('ana');
    await landAll();
    expect(by(row('AAAA'))).toBe('ana');
  });

  it('refused although it is this account’s, because requests are not made as it', async () => {
    const tab = await openTab();
    void tab.end('AAAA');
    const under = await sending();
    world.token = null; // it ran out, and cannot be renewed yet
    under.land('refused');
    await settle();
    expect(tab.queue.queuedCount()).toBe(1);
    // Nor is it sent as nobody's: the refusal could come once it is renewed.
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    await quiet();
    world.token = undefined;
    await landAll();
    expect(by(row('AAAA'))).toBe('ana');
  });

  it('a late upload of one does not take the owner’s change with it', async () => {
    const one = await openTab();
    const two = await openTab();
    const save = (tab: typeof one, title: string) => {
      tab.custom.saveCustomScenario({ ...BUILT_IN_SCENARIOS[0], id: 'mine', title });
      void tab.send('scenario', 'mine');
    };
    save(one, 'One');
    await land();
    signIn('ben');
    save(one, 'By Ben');
    const slow = await sending();
    signIn('ana');
    save(two, 'By Ana');
    await vi.advanceTimersByTimeAsync(60_001);
    const hers = net.shift()!; // her turn, taken
    expect(device.get('capno:cloud-outbox:v1')).toMatch(/"owner":"ana"/);
    slow.land();
    await settle();
    // His is queued once more, and hers is still hers.
    expect(JSON.parse(device.get('capno:cloud-outbox:v1')!).map((op: { owner: string }) => op.owner).sort()).toEqual(['ana', 'ben']);
    hers.land('offline');
    await landAll();
    signIn('ben');
    await landAll();
    expect(world.rows.get('mine')).toEqual({ title: 'By Ana', by: 'ana' });
  });

  it('changed or saved late while nobody is signed in: goes when its account is back', async () => {
    const tab = await openTab();
    void tab.end('AAAA');
    await land();
    tab.archive.archiveSession(session('BBBB', 'ana'));
    signOut();
    void tab.name('AAAA', 'Sam');
    tab.late.pushSaved(['BBBB']);
    await quiet();
    signIn('ben');
    await quiet();
    signIn('ana');
    await landAll();
    expect(world.rows.get(row('AAAA'))).toEqual({ names: ['Sam'], by: 'ana' });
    expect(by(row('BBBB'))).toBe('ana');
  });

  it('a backup of another account’s session: a change of it here does not write over theirs later', async () => {
    const tab = await openTab();
    world.rows.set(row('AAAA'), { names: ['Corrected since'], by: 'ana' });
    world.whole.set(row('AAAA'), { learner_names: ['Corrected since'], faculty_id: 'ana', ended_at: ENDED });
    signIn('ben');
    const { mergeImported } = await import('../store/sessionExport');
    expect(tab.archive.replaceAllSessions(mergeImported([], [session('AAAA', 'ana'), session('BBBB', 'ben')]).merged)).toBe(true);
    void tab.name('AAAA', 'Old');
    await quiet();
    expect(tab.queue.queuedCount()).toBe(0);
    void tab.name('BBBB', 'His own');
    await landAll();
    expect(by(row('BBBB'))).toBe('ben');
    signIn('ana');
    await landAll();
    expect(world.rows.get(row('AAAA'))).toEqual({ names: ['Corrected since'], by: 'ana' });
    // Nor does what she changes herself of this old copy, unasked.
    void tab.name('AAAA', 'Hers');
    await landAll();
    expect(names('AAAA')).toEqual(['Corrected since']);
    expect(tab.cloud.uploadState(tab.archive.getSession('AAAA')!)).toBe('differs');
  });

  it('a case seen in the library is known to be its owner’s, whoever’s change of it waits', async () => {
    const tab = await openTab();
    const scenario = { ...BUILT_IN_SCENARIOS[0], id: 'mine', title: 'Zero' };
    signIn('ben');
    tab.scenarios.mergeCloudScenarios([{ scenario, updatedAtIso: ENDED, ownerId: 'ana' }]);
    tab.custom.saveCustomScenario({ ...scenario, title: 'By Ben' });
    void tab.send('scenario', 'mine');
    await land('offline');
    expect([tab.queue.waitsHere('scenario', 'mine'), tab.queue.waitsForOther('mine')]).toEqual([true, false]);
    signIn('ana');
    expect([tab.queue.waitsHere('scenario', 'mine'), tab.queue.waitsForOther('mine')]).toEqual([false, false]);
  });

  it('asked for by one, an approval or a delete that waits is not done by the other', async () => {
    const tab = await openTab();
    expect(tab.custom.saveCustomScenario({ ...BUILT_IN_SCENARIOS[0], id: 'mine', title: 'One' }).ok).toBe(true);
    void tab.end('AAAA');
    const slow = await sending();
    const approved = tab.scenarios.approveScenario('mine');
    const deleted = tab.cloud.deleteCloudSession(row('BBBB'));
    signIn('ben');
    slow.land('offline');
    expect(await approved).toMatchObject({ ok: false });
    expect(await deleted).toMatchObject({ ok: false, reason: 'unavailable' });
    await quiet();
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
    expect(tab.queue.pinnedVersionId('mine', { savedAtIso: head.savedAtIso, print: scenarioPrint(head.scenario) })).toBe(2);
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

describe('whose a run is, asked of its waiting upload and in its debrief: said once', () => {
  /** What an older version queued: with its row, or by the short code only. */
  const old = (id: string, withRow: boolean) =>
    device.set('capno:cloud-outbox:v1', JSON.stringify([{ kind: 'session', id, ...(withRow ? { rowId: row(id) } : {}), queuedAtIso: ENDED, attempts: 0 }]));

  for (const withRow of [true, false])
    describe(withRow ? 'queued with its row' : 'queued by its code', () => {
      it.each(['ok', 'offline', 'no answer'] as const)('said of the upload, which then ends "%s": its debrief asks no other account', async (outcome) => {
        const tab = await openTab();
        tab.archive.archiveSession(session('AAAA'));
        const shown = tab.archive.getSession('AAAA')!;
        old('AAAA', withRow);
        signIn('ana');
        await quiet();
        tab.queue.claim(tab.queue.notMine().unowned[0]);
        (await sending()).land(outcome === 'ok' ? undefined : outcome);
        await settle();
        expect(tab.archive.getSession('AAAA')?.facultyId).toBe('ana');

        signOut();
        signIn('ben');
        await quiet();
        expect(tab.cloud.mayClaim(tab.archive.getSession('AAAA')!)).toBeNull();
        // Nor by a button that was on the screen before.
        expect(tab.cloud.claimSession(shown, 'ben')).toBeNull();
        await landAll();
        expect(tab.archive.getSession('AAAA')?.facultyId).toBe('ana');

        signOut();
        signIn('ana');
        await landAll();
        expect([...world.rows.entries()].map(([id, { by: who }]) => [id, who])).toEqual([[row('AAAA'), 'ana']]);
        expect(tab.queue.queuedCount()).toBe(0);
      });

      it('said in the debrief: a list still on the screen does not say it again', async () => {
        const tab = await openTab();
        tab.archive.archiveSession(session('AAAA'));
        old('AAAA', withRow);
        signIn('ana');
        await quiet();
        const [listed] = tab.queue.notMine().unowned;
        expect(tab.cloud.claimSession(tab.archive.getSession('AAAA')!, 'ana')?.facultyId).toBe('ana');
        (await sending()).land('offline');
        await settle();
        signOut();
        signIn('ben');
        await quiet();
        tab.queue.claim(listed);
        await landAll();
        expect([tab.archive.getSession('AAAA')?.facultyId, tab.queue.notMine()]).toEqual(['ana', { others: 1, unowned: [] }]);
        expect(world.rows.size).toBe(0);
      });
    });

  it('where the run could not be marked, its waiting upload still says whose it is', async () => {
    const tab = await openTab();
    tab.archive.archiveSession(session('AAAA'));
    device.set('capno:cloud-outbox:v1', JSON.stringify([{ kind: 'session', id: 'AAAA', rowId: row('AAAA'), owner: 'ana', change: 'a', queuedAtIso: ENDED, attempts: 1 }]));
    signOut();
    signIn('ben');
    await quiet();
    const kept = tab.archive.getSession('AAAA')!;
    expect(kept.facultyId).toBeUndefined();
    expect([tab.cloud.mayClaim(kept), tab.cloud.claimSession(kept, 'ben')]).toEqual([null, null]);
  });

  it('where the queue could not be written, the run still says whose it is', async () => {
    const tab = await openTab();
    tab.archive.archiveSession({ ...session('AAAA'), facultyId: 'ana' });
    old('AAAA', true);
    signOut();
    signIn('ben');
    await quiet();
    tab.queue.claim(tab.queue.notMine().unowned[0]);
    await landAll();
    expect([tab.queue.notMine().others, world.rows.size]).toEqual([1, 0]);
    signOut();
    signIn('ana');
    await landAll();
    expect(world.rows.get(row('AAAA'))?.by).toBe('ana');
  });

  describe('and never of another run that has its short code by then', () => {
    const EARLIER = '2026-04-01T10:00:00.000Z';
    /** Another instructor's run, from a backup that is opened here. */
    const backup = (endedAtIso = EARLIER) => ({ ...session('AAAA', 'ben'), endedAtIso, imported: true as const });

    for (const withRow of [true, false])
      describe(withRow ? 'queued with its row' : 'queued by its code', () => {
        it.each(['list', 'debrief'])('claimed in the %s, not sent, and deleted signed out', async (where) => {
          const tab = await openTab();
          tab.archive.archiveSession(session('AAAA'));
          old('AAAA', withRow);
          signIn('ana');
          await quiet();
          if (where === 'list') tab.queue.claim(tab.queue.notMine().unowned[0]);
          else tab.cloud.claimSession(tab.archive.getSession('AAAA')!, 'ana');
          (await sending()).land('offline');
          await settle();
          signOut();
          expect(tab.late.deleteHere('AAAA')).toBe(true);
          expect(tab.queue.queuedCount()).toBe(0);
          tab.archive.archiveSession(backup());
          signIn('ana');
          await landAll();
          expect(world.rows.size).toBe(0);
          expect(tab.archive.getSession('AAAA')?.facultyId).toBe('ben');
        });

        it('deleted before anybody claimed it, with the list still on the screen', async () => {
          const tab = await openTab();
          tab.archive.archiveSession(session('AAAA'));
          old('AAAA', withRow);
          signIn('ana');
          await quiet();
          const [listed] = tab.queue.notMine().unowned;
          expect(tab.late.deleteHere('AAAA')).toBe(true);
          expect(tab.queue.queuedCount()).toBe(0);
          tab.archive.archiveSession({ ...session('AAAA'), endedAtIso: EARLIER });
          tab.queue.claim(listed);
          await landAll();
          expect([world.rows.size, tab.archive.getSession('AAAA')?.facultyId]).toEqual([0, undefined]);
        });
      });

    it('nor of one that was not here when the list was shown', async () => {
      const tab = await openTab();
      old('AAAA', false);
      signIn('ana');
      await quiet();
      const [listed] = tab.queue.notMine().unowned; // offered to be removed
      tab.archive.archiveSession({ ...session('AAAA'), endedAtIso: EARLIER });
      tab.queue.claim(listed);
      await landAll();
      expect([world.rows.size, tab.archive.getSession('AAAA')?.facultyId]).toEqual([0, undefined]);
    });

    it('nor under one account when a backup of the run itself says another', async () => {
      const tab = await openTab();
      tab.archive.archiveSession(session('AAAA', 'ana'));
      device.set('capno:cloud-outbox:v1', JSON.stringify([{ kind: 'session', id: 'AAAA', rowId: row('AAAA'), owner: 'ana', change: 'a', queuedAtIso: ENDED, attempts: 1 }]));
      // Deleted by a tab of an older version, which leaves its upload.
      tab.archive.deleteSession('AAAA');
      tab.archive.archiveSession(backup(ENDED));
      signIn('ana');
      await landAll();
      expect([world.rows.size, tab.queue.queuedCount()]).toEqual([0, 0]);
    });
  });

  it('is not said of another run that has its short code', async () => {
    const tab = await openTab();
    const later = { ...session('AAAA'), endedAtIso: '2026-05-02T10:00:00.000Z' };
    tab.archive.archiveSession(later);
    device.set('capno:cloud-outbox:v1', JSON.stringify([{ kind: 'session', id: 'AAAA', rowId: row('AAAA'), owner: 'ana', change: 'a', queuedAtIso: ENDED, attempts: 1 }]));
    signOut();
    signIn('ben');
    await quiet();
    expect(tab.cloud.mayClaim(tab.archive.getSession('AAAA')!)).toBe('ben');
    expect(tab.cloud.claimSession(tab.archive.getSession('AAAA')!, 'ben')?.facultyId).toBe('ben');
  });
});
