import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchivedSession } from '../engine/types';

/**
 * Whose a record is when the account cannot be asked: with the real
 * supabase-js, over a stand-in for the network. A page is a fresh copy of the
 * app's modules over one localStorage.
 */
const HOUR = 60 * 60_000;
const ENDED = '2026-05-01T10:00:00.000Z';
const server = {
  reach: 'all' as 'all' | 'nothing' | 'all but sign-in',
  rows: new Map<string, string>(),
  tokens: 0,
  /** Takes a request's place, or lets it by. */
  meet: undefined as ((path: string) => Promise<Response> | undefined) | undefined,
  /** The programs the account is in; undefined where there are none at all. */
  programs: undefined as string[] | undefined,
  /** The program each row that landed was sent to, by name. */
  sentTo: [] as (string | undefined)[],
};

const base64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function token(id: string) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  server.tokens += 1;
  return {
    access_token: `${base64({ alg: 'HS256', typ: 'JWT' })}.${base64({ sub: id, exp })}.c2ln`,
    refresh_token: `${id}-${server.tokens}`,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: exp,
    user: { id, email: `${id}@example.org`, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '' },
  };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function network(input: string | URL | Request, init: RequestInit = {}) {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const met = server.meet?.(url.pathname);
  if (met) return met;
  if (server.reach === 'nothing') throw new TypeError('Failed to fetch');
  const body = init.body ? JSON.parse(String(init.body)) : null;
  if (url.pathname.startsWith('/auth')) {
    if (server.reach === 'all but sign-in') return json(503, { message: 'unavailable' });
    if (url.pathname.endsWith('/logout')) return new Response(null, { status: 204 });
    const byPassword = url.searchParams.get('grant_type') === 'password';
    return json(200, token(byPassword ? body.email.split('@')[0] : body.refresh_token.split('-')[0]));
  }
  const claims = (new Headers(init.headers).get('authorization') ?? '').split('.')[1];
  const { sub, exp } = claims ? JSON.parse(Buffer.from(claims, 'base64url').toString()) : { sub: null, exp: 0 };
  const as: string | null = exp * 1000 > Date.now() ? sub : null;
  if (url.pathname.endsWith('/profiles')) return as ? json(200, { display_name: as, role: as === 'sam' ? 'student' : 'faculty' }) : json(406, { code: 'PGRST116', message: 'no rows' });
  if (url.pathname.endsWith('/org_members')) {
    // Unless a test says otherwise it has no programs, as set up from db/schema.sql.
    if (!server.programs) return json(404, { code: 'PGRST205', message: "Could not find the table 'public.org_members' in the schema cache" });
    expect([url.searchParams.get('select'), url.searchParams.get('user_id')]).toEqual(['org_id,role,organizations(name,slug)', expect.stringMatching(/^eq\./)]);
    const mine = as && url.searchParams.get('user_id') === `eq.${as}` ? server.programs : [];
    return json(200, mine.map((id) => ({ org_id: id, role: 'faculty', organizations: { name: `Program ${id}`, slug: `program-${id}` } })));
  }
  if (url.pathname.endsWith('/sessions') && url.searchParams.get('select') === 'org_id') {
    return server.programs ? json(200, []) : json(400, { code: '42703', message: 'column sessions.org_id does not exist' });
  }
  if (init.method === 'PATCH') {
    const id = url.searchParams.get('id')!.slice(3);
    return json(200, server.rows.get(id) === as ? [{ id }] : []);
  }
  if (!as || body.faculty_id !== as || (server.rows.get(body.id) ?? as) !== as) return json(403, { code: '42501', message: 'row-level security' });
  server.rows.set(body.id, as);
  server.sentTo.push(body.org_id);
  return new Response(null, { status: 201 });
}

let device: Map<string, string>;
let stored: ((event: { key: string; newValue: null }) => void)[];
const storage = (values: Map<string, string>) => ({
  getItem: (k: string) => values.get(k) ?? null,
  setItem: (k: string, v: string) => void values.set(k, v),
  removeItem: (k: string) => void values.delete(k),
});
const nextTick = setImmediate;
const pass = async (ms = 0) => {
  for (let i = 0; i < 30; i++) {
    await vi.advanceTimersByTimeAsync(ms / 30);
    await new Promise((resolve) => nextTick(resolve));
  }
};

const pages: { auth: { stopAutoRefresh: () => Promise<void>; dispose?: () => unknown } }[] = [];
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://db.test');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  device = new Map();
  stored = [];
  Object.assign(server, { reach: 'all', rows: new Map(), tokens: 0, meet: undefined, programs: undefined, sentTo: [] });
  vi.stubGlobal('window', {
    localStorage: storage(device),
    sessionStorage: storage(new Map()),
    addEventListener: (kind: string, listener: (typeof stored)[number]) => void (kind === 'storage' && stored.push(listener)),
    removeEventListener: () => {},
  });
  vi.stubGlobal('localStorage', storage(device));
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal('BroadcastChannel', undefined);
  // supabase-js asks for one as it starts, and Node has none before 22.
  vi.stubGlobal('WebSocket', class {});
  vi.stubGlobal('fetch', network);
});
afterEach(async () => {
  for (const { auth } of pages.splice(0)) await auth.stopAutoRefresh();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function openPage() {
  vi.resetModules();
  const { useAuthStore } = await import('./authStore');
  const queue = await import('./outbox');
  await import('./sessionCloud');
  const { openRun, programNow } = await import('./programs');
  const archive = await import('../store/sessionArchive');
  pages.push((await import('../sync/supabase')).getSupabase()!);
  useAuthStore.getState().init();
  await pass();
  const send = async (id: string) => {
    queue.enqueue('session', id);
    void queue.drain();
    await pass();
  };
  return {
    status: () => useAuthStore.getState().status,
    user: () => useAuthStore.getState().user?.id,
    role: () => useAuthStore.getState().profile?.role,
    queued: () => queue.queuedCount(),
    ranBy: (id: string) => archive.getSession(id)?.facultyId,
    signIn: async (id: string) => {
      expect(await useAuthStore.getState().signIn(`${id}@example.org`, 'fixture')).toEqual({ ok: true });
      await pass();
    },
    signOut: async () => {
      await useAuthStore.getState().signOut();
      await pass();
    },
    /** As the controller store keeps a run that has ended. */
    end: async (id: string) => {
      openRun({ caseId: 'x', code: id });
      const facultyId = queue.uploadsAs() ?? undefined;
      archive.archiveSession({ sessionId: id, facultyId, program: programNow(facultyId ?? null), scenario: { id: 'x' }, snapshot: {}, endedAtIso: ENDED, score: {} } as unknown as ArchivedSession);
      await send(id);
    },
    name: async (id: string, name: string) => {
      archive.updateSession(id, () => ({ learnerNames: [name] }));
      await send(id);
    },
  };
}
const by = (id: string) => server.rows.get(`${id}-${ENDED}`);

describe('signed out with no connection', () => {
  it('is signed out: not in again after a reload, or by itself', async () => {
    const page = await openPage();
    await page.signIn('ana');
    server.reach = 'nothing';
    await page.signOut();
    server.reach = 'all';
    await pass(2 * HOUR);
    expect(page.status()).toBe('signed_out');
    expect((await openPage()).status()).toBe('signed_out');
  });

  it('is signed out in the other tabs too', async () => {
    const page = await openPage();
    await page.signIn('ana');
    const other = await openPage();
    expect(other.status()).toBe('signed_in');
    const key = [...device.keys()].find((k) => k.startsWith('sb-'))!;
    server.reach = 'nothing';
    await page.signOut();
    expect(device.has(key)).toBe(false);
    stored.forEach((listener) => listener({ key, newValue: null }));
    expect(other.status()).toBe('signed_out');
  });
});

describe('opened with no connection', () => {
  it.each([
    ['within the hour', 0],
    ['with a sign-in that has to be renewed', 5 * HOUR],
  ])('%s: a session is still the account’s, and goes by itself later', async (_, later) => {
    await (await openPage()).signIn('ana');
    server.reach = 'nothing';
    vi.setSystemTime(Date.now() + later);
    const page = await openPage();
    await page.end('AAAA');
    // It is given up for now, and the account is still signed in.
    await pass(5 * 60_000);
    expect(page.status()).toBe('signed_in');
    await page.end('BBBB');
    await pass(HOUR);
    server.reach = 'all';
    await pass(HOUR);
    expect([by('AAAA'), by('BBBB')]).toEqual(['ana', 'ana']);
  });

  it('and another account comes next: not under that one', async () => {
    await (await openPage()).signIn('ana');
    server.reach = 'nothing';
    const page = await openPage();
    await page.end('AAAA');
    await page.signOut();
    server.reach = 'all';
    await page.signIn('ben');
    await page.name('AAAA', 'Sam');
    await page.end('BBBB');
    expect([by('AAAA'), by('BBBB')]).toEqual([undefined, 'ben']);
    await page.signOut();
    await page.signIn('ana');
    expect(by('AAAA')).toBe('ana');
  });
});

it('a token that cannot be renewed for now: what is refused meanwhile is sent later', async () => {
  const page = await openPage();
  await page.signIn('ana');
  server.reach = 'all but sign-in';
  vi.setSystemTime(Date.now() + 2 * HOUR);
  await page.end('AAAA');
  await pass(5 * 60_000);
  expect(by('AAAA')).toBeUndefined();
  server.reach = 'all';
  await pass(HOUR);
  expect(by('AAAA')).toBe('ana');
});

it('with programs, a token that has run out is no word on them: it waits, and goes to its own', async () => {
  server.programs = ['a'];
  await (await openPage()).signIn('ana');
  // The page is opened with a token that has run out: its programs are known from before.
  server.reach = 'all but sign-in';
  vi.setSystemTime(Date.now() + 2 * HOUR);
  const page = await openPage();
  await page.end('AAAA');
  await pass(5 * 60_000);
  expect([by('AAAA'), page.queued()]).toEqual([undefined, 1]);
  server.reach = 'all';
  server.programs = ['a', 'b'];
  await pass(HOUR);
  expect([by('AAAA'), server.sentTo]).toEqual(['ana', ['a']]);
});

it.each([1, 2])('one of two questions for the role is answered (%i): it stands', async (answered) => {
  const page = await openPage();
  let asked = 0;
  server.meet = (path) => {
    asked += path.endsWith('/profiles') ? 1 : 0;
    // The other fails, and so would another try.
    return path.endsWith('/profiles') && asked !== answered ? Promise.resolve(json(500, { message: 'x' })) : undefined;
  };
  await page.signIn('ana');
  expect([asked, page.role()]).toEqual([2, 'faculty']);
  await pass(HOUR);
  expect([asked, page.role()]).toEqual([2, 'faculty']);
});

it('a learner’s account, opened with no connection: what it ran is nobody’s upload', async () => {
  await (await openPage()).signIn('sam');
  server.reach = 'nothing';
  const page = await openPage();
  await page.end('AAAA');
  expect([page.queued(), page.ranBy('AAAA')]).toEqual([1, 'sam']);
  server.reach = 'all';
  await pass(HOUR);
  expect([page.role(), page.queued(), page.ranBy('AAAA')]).toEqual(['student', 0, undefined]);
});

it('a sign-out that fails late does not sign out the next account', async () => {
  const page = await openPage();
  await page.signIn('ana');
  const fail: (() => void)[] = [];
  server.meet = (path) => (path.endsWith('/logout') ? new Promise((_, lose) => fail.push(() => lose(new TypeError('Failed to fetch')))) : undefined);
  void page.signOut(); // pressed twice
  void page.signOut();
  await pass();
  fail[0]();
  await pass();
  await page.signIn('ben');
  fail[1]?.();
  await pass();
  expect([page.status(), page.user()]).toEqual(['signed_in', 'ben']);
  server.meet = undefined;
  expect((await openPage()).user()).toBe('ben');
});
