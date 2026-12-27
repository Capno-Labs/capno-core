import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { programLabel } from './programLabel';
import { savedWhere } from '../../components/controller/savedWhere';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';

/**
 * Where the first upload of a session goes, from the start of the run to the
 * row: to the program it was started for, or nowhere.
 *
 * The stand-in database below behaves as a hosted one does. One thing it does
 * is the reason for these tests: a row that names no program is given the one
 * its instructor is in when it ARRIVES, which can be another than the one the
 * session was run for. People, programs and sessions are made up.
 */
type Row = Record<string, unknown> & { id: string; org_id?: string | null; faculty_id: string; learner_names: string[] };
const db = vi.hoisted(() => ({
  /** False: set up from db/schema.sql, with no programs at all. */
  hosted: true,
  names: { a: 'Program A', b: 'Program B' } as Record<string, string>,
  slugs: {} as Record<string, string>,
  /** account → program → role */
  members: {} as Record<string, Record<string, string>>,
  rows: new Map<string, unknown>(),
  sent: [] as Record<string, unknown>[],
  updates: 0,
  user: null as string | null,
  /** Requests are made as nobody: the sign-in has run out. */
  anonymous: false,
  offline: false,
  /** Only the question about programs gets no answer. */
  noProgramsAnswer: null as null | { code?: string; message: string },
  /** The next first upload lands, and its answer is lost. */
  loseAnswer: false,
  noReplayColumn: false,
}));
const rows = db.rows as Map<string, Row>;

/** The buttons as last drawn, to be pressed. */
const drawn = vi.hoisted(() => ({ press: {} as Record<string, () => void> }));
vi.mock('@/components/ui/Button', () => ({
  Button: ({ children, onClick }: { children: string; onClick: () => void }) => {
    drawn.press[children] = onClick;
    return children;
  },
}));

vi.mock('../sync/supabase', () => {
  const down = { message: 'Failed to fetch' };
  const refused = { code: '42501', message: 'new row violates row-level security policy' };
  const isThere = { code: '23505', message: 'duplicate key value violates unique constraint "sessions_pkey"' };
  const uid = () => (db.anonymous ? null : db.user);
  const faculty = (org: unknown) => ['owner', 'faculty'].includes(db.members[uid() ?? '']?.[org as string] ?? '');
  const noColumn = (name: string) => ({ code: 'PGRST204', message: `Could not find the '${name}' column of 'sessions' in the schema cache` });
  const from = (table: string) => {
    if (table === 'profiles') {
      const read = async () => (db.offline ? { data: null, error: down } : { data: uid() && { id: uid(), display_name: uid(), role: 'faculty' }, error: null });
      return { select: () => ({ eq: () => ({ single: read, maybeSingle: read }) }) };
    }
    if (table === 'org_members') {
      return {
        select: () => ({
          eq: async (_: string, who: string) => {
            if (db.offline) return { data: null, error: down };
            if (db.noProgramsAnswer) return { data: null, error: db.noProgramsAnswer };
            if (!db.hosted) return { data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.org_members' in the schema cache" } };
            const mine = who === uid() ? (db.members[who] ?? {}) : {};
            return { data: Object.entries(mine).map(([org_id, role]) => ({ org_id, role, organizations: { name: db.names[org_id], slug: db.slugs[org_id] } })), error: null };
          },
        }),
      };
    }
    if (table !== 'sessions') throw new Error(`unexpected table ${table}`);
    return {
      insert: async (sent: Row) => {
        db.sent.push(sent);
        if (db.offline) return { error: down };
        if (!db.hosted && 'org_id' in sent) return { error: noColumn('org_id') };
        if (db.noReplayColumn && 'replay' in sent) return { error: noColumn('replay') };
        const row = { ...sent };
        if (db.hosted) {
          const now = Object.entries(db.members[uid() ?? ''] ?? {}).filter(([, role]) => role !== 'student');
          if (!row.org_id && now.length === 1) row.org_id = now[0][0];
          const there = rows.get(row.id);
          if (row.faculty_id !== uid() || !row.org_id || !faculty(row.org_id)) return { error: refused };
          if (there) return { error: isThere };
          rows.set(row.id, row);
        } else if (rows.has(row.id)) return { error: isThere };
        else rows.set(row.id, row);
        if (!db.loseAnswer) return { error: null };
        db.loseAnswer = false;
        return { error: down };
      },
      update: (fields: Partial<Row>) => ({
        eq: (_: string, id: string) => ({
          select: async () => {
            db.updates += 1;
            if (db.offline) return { data: null, error: down };
            const there = rows.get(id);
            if (!there || there.faculty_id !== uid()) return { data: [], error: null };
            rows.set(id, { ...there, ...fields });
            return { data: [{ id }], error: null };
          },
        }),
      }),
      select: () => ({
        limit: async () => {
          if (db.offline) return { data: null, error: down };
          return db.hosted ? { data: [], error: null } : { data: null, error: { code: '42703', message: 'column sessions.org_id does not exist' } };
        },
        eq: (_: string, id: string) => ({
          maybeSingle: async () => {
            if (db.offline) return { data: null, error: down };
            const there = rows.get(id);
            return { data: there && (there.faculty_id === uid() || faculty(there.org_id)) ? there : null, error: null };
          },
        }),
      }),
    };
  };
  const client = {
    auth: {
      getSession: async () => ({ data: { session: db.user && { user: { id: db.user } } }, error: null }),
      signInWithPassword: async ({ email }: { email: string }) => {
        db.user = email.split('@')[0];
        return { data: { user: { id: db.user, email } }, error: null };
      },
      signOut: async () => {
        db.user = null;
        return { error: null };
      },
    },
    from,
  };
  return { supabaseConfigured: () => true, getSupabase: () => client, createSupabaseChannel: () => null };
});

const items = () => {
  const values = new Map<string, string>();
  return {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => void values.set(k, v),
    removeItem: (k: string) => void values.delete(k),
  };
};
let local: ReturnType<typeof items>;
let tab: ReturnType<typeof items>;

/** The app, opened or reloaded: nothing in memory, the browser's storage as it was. */
async function open() {
  vi.resetModules();
  vi.stubGlobal('window', { localStorage: local, sessionStorage: tab, addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal('sessionStorage', tab);
  const app = {
    auth: (await import('./authStore')).useAuthStore,
    cloud: await import('./sessionCloud'),
    queue: await import('./outbox'),
    late: await import('./saveUnsaved'),
    programs: await import('./programs'),
    archive: await import('../store/sessionArchive'),
    files: await import('../store/sessionExport'),
    run: await import('../store/controllerStore'),
    kept: await import('../store/resumeRun'),
    cases: await import('../rules/builtin'),
  };
  return app;
}
type App = Awaited<ReturnType<typeof open>>;
const settle = () => vi.advanceTimersByTimeAsync(50);
const signIn = async (app: App, who = 'ana') => {
  await app.auth.getState().signIn(`${who}@example.invalid`, 'fixture');
  await settle();
};
const start = (app: App) => {
  app.run.useControllerStore.getState().loadScenario(BUILT_IN_SCENARIOS[0]);
  app.run.useControllerStore.getState().start();
};
const end = async (app: App) => {
  await vi.advanceTimersByTimeAsync(2000);
  app.run.useControllerStore.getState().endAndArchive();
  await settle();
};
const only = (app: App) => {
  const list = app.archive.listSessions();
  expect(list).toHaveLength(1);
  return list[0];
};
const send = async (app: App) => {
  await app.queue.drain();
  await settle();
};
/** The archive has it, as this device would have sent it or not. The database
 *  gives keys and times back in its own way. */
const put = (app: App, over: Partial<Row> = {}) => {
  const s = only(app);
  const id = app.cloud.sessionCloudId(s);
  const back = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(back) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, back(x)])) : v;
  const said = { scenario_snapshot: s.scenario, sim_snapshot: s.snapshot, score: s.score, history: s.history ?? null, learner_names: s.learnerNames ?? [], session_code: s.sessionCode ?? null };
  rows.set(id, { id, org_id: 'a', faculty_id: 'ana', learner_names: [], ...(back(JSON.parse(JSON.stringify(said))) as object), ended_at: s.endedAtIso.replace('Z', '+00:00'), ...over });
  return id;
};
const where = () => Array.from(rows.values(), (r) => r.org_id);
/** Run in the only program (A) with no connection from the start on, so nothing is sent. */
const ranInA = async () => {
  const app = await open();
  await signIn(app);
  start(app);
  db.offline = true;
  await end(app);
  expect(rows.size).toBe(0);
  db.offline = false;
  return app;
};

beforeEach(() => {
  vi.useFakeTimers();
  local = items();
  tab = items();
  Object.assign(db, { names: { a: 'Program A', b: 'Program B' }, slugs: {}, hosted: true, members: { ana: { a: 'faculty' } }, sent: [], updates: 0, user: null, anonymous: false, offline: false, noProgramsAnswer: null, loseAnswer: false, noReplayColumn: false });
  rows.clear();
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a session run for program A, first uploaded later', () => {
  it('goes to A, by name', async () => {
    const app = await open();
    await signIn(app);
    start(app);
    await end(app);
    expect(where()).toEqual(['a']);
    expect(db.sent.map((r) => r.org_id)).toEqual(['a']);
    expect(app.cloud.uploadState(only(app))).toBeNull();
  });

  it.each([false, true])('never goes to B, joined after leaving A (reloaded first: %s)', async (reloaded) => {
    let app = await ranInA();
    db.members.ana = { b: 'faculty' };
    if (reloaded) {
      app = await open();
      await signIn(app);
    }
    await send(app);
    expect(where()).toEqual([]);
    // Not one request that the database could have filed under B.
    expect(db.sent.filter((r) => r.org_id !== 'a')).toEqual([]);
    expect(app.cloud.uploadState(only(app))).toBe('ended');
    // And it says so after a reload, with the record whole.
    app = await open();
    expect(app.cloud.uploadState(only(app))).toBe('ended');
    expect(only(app)).toMatchObject({ facultyId: 'ana', program: { id: 'a', name: 'Program A' } });
    // An amendment is no way around it.
    await signIn(app);
    app.archive.updateSession(only(app).sessionId, () => ({ learnerNames: ['Fictional learner'] }));
    app.late.pushSaved([only(app).sessionId]);
    await settle();
    expect(where()).toEqual([]);
  });

  it('goes to A when they are in both by then', async () => {
    const app = await ranInA();
    db.members.ana = { a: 'faculty', b: 'faculty' };
    await send(app);
    expect(where()).toEqual(['a']);
  });

  it.each([
    ['removed', {}],
    ['a student there now', { a: 'student' }],
  ])('stays here when its instructor is %s, and goes to A once that is put right', async (_, members) => {
    let app = await ranInA();
    db.members.ana = members as Record<string, string>;
    await send(app);
    expect([where(), app.queue.queuedCount(), app.cloud.uploadState(only(app))]).toEqual([[], 0, 'ended']);

    app = await open();
    db.members.ana = { a: 'faculty', b: 'faculty' };
    await signIn(app);
    expect(app.cloud.uploadAgain(only(app))).toBe(true);
    await settle();
    expect(where()).toEqual(['a']);
    expect(app.cloud.uploadState(only(app))).toBeNull();
  });

  it('is asked to be sent again by its own instructor only', async () => {
    const app = await ranInA();
    db.members = { ana: {}, ben: { a: 'faculty' } };
    await send(app);
    await signIn(app, 'ben');
    expect(app.cloud.uploadAgain(only(app))).toBe(false);
    expect(where()).toEqual([]);
  });

  it('names A on the second try too, where the database cannot keep the inputs', async () => {
    db.noReplayColumn = true;
    const app = await open();
    await signIn(app);
    const scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension')!;
    app.run.useControllerStore.getState().loadScenario(scenario, undefined, { ...app.cases.caseFor(scenario)!, level: 'suggest' });
    app.run.useControllerStore.getState().start();
    await end(app);
    expect(db.sent.map((r) => ['replay' in r, r.org_id])).toEqual([[true, 'a'], [false, 'a']]);
    expect(where()).toEqual(['a']);
  });
});

describe('an upload that landed, and whose answer was lost', () => {
  const landed = async () => {
    const app = await open();
    await signIn(app);
    start(app);
    db.loseAnswer = true;
    await end(app);
    expect(where()).toEqual(['a']);
    expect(app.cloud.sessionWasPushed(only(app))).toBe(false);
    expect(app.cloud.uploadState(only(app))).toBe('waits');
    return app;
  };

  it('is sent again to A, and is one row', async () => {
    const app = await landed();
    await send(app);
    expect([where(), app.queue.queuedCount(), app.cloud.uploadState(only(app))]).toEqual([['a'], 0, null]);
  });

  it('is not called "Not uploaded" when they have left A for B since, and does not move', async () => {
    const app = await landed();
    db.members.ana = { b: 'faculty' };
    app.archive.updateSession(only(app).sessionId, () => ({ learnerNames: ['Fictional learner'] }));
    await send(app);
    expect([where(), db.updates, app.cloud.uploadState(only(app))]).toEqual([['a'], 1, null]);
    expect([...rows.values()][0].learner_names).toEqual(['Fictional learner']);
    expect(db.sent).toHaveLength(1);
  });
});

it('a change to a session that is uploaded asks nothing about programs, and is made after leaving A', async () => {
  const app = await open();
  await signIn(app);
  start(app);
  await end(app);
  db.members.ana = { b: 'faculty' };
  db.noProgramsAnswer = { message: 'must not matter' };
  app.archive.updateSession(only(app).sessionId, () => ({ learnerNames: ['Fictional learner'] }));
  app.late.pushSaved([only(app).sessionId]);
  await settle();
  expect([where(), db.updates, db.sent.length]).toEqual([['a'], 1, 1]);
  expect([...rows.values()][0].learner_names).toEqual(['Fictional learner']);
});

describe('no answer about programs is not "none"', () => {
  it.each([
    ['the sign-in has run out', () => void (db.anonymous = true)],
    ['an error of the server', () => void (db.noProgramsAnswer = { code: '500', message: 'error' })],
    ['the table said to be missing for a moment', () => void (db.noProgramsAnswer = { code: 'PGRST205', message: 'schema cache' })],
  ])('%s: it waits, and then goes to A', async (_, trouble) => {
    const app = await ranInA();
    trouble();
    await send(app);
    expect([where(), app.queue.queuedCount(), app.cloud.uploadState(only(app))]).toEqual([[], 1, 'waits']);
    Object.assign(db, { anonymous: false, noProgramsAnswer: null });
    await send(app);
    expect(where()).toEqual(['a']);
  });
});

describe('the table of programs is said to be missing, by a database that has it', () => {
  const missing = { code: 'PGRST205', message: "Could not find the table 'public.org_members' in the schema cache" };

  it('a run of an instructor of two who chose neither is not sent for that, nor to the one left', async () => {
    db.members.ana = { a: 'faculty', b: 'faculty' };
    const app = await ranInA();
    expect(only(app).program).toBeUndefined();
    db.members.ana = { b: 'faculty' };
    db.noProgramsAnswer = missing;
    db.sent.length = 0;
    await app.programs.loadPrograms();
    // What was known of their programs is not taken back by it.
    expect(app.programs.programsOf('ana').kind).toBe('programs');
    await send(app);
    expect([where(), db.sent, app.queue.queuedCount()]).toEqual([[], [], 1]);
    db.noProgramsAnswer = null;
    await send(app);
    expect([where(), db.sent, app.cloud.uploadState(only(app))]).toEqual([[], [], 'no-program']);
  });

  it('nor is one from an older version, on a device that has never heard of programs', async () => {
    await ranInA();
    const list = JSON.parse(local.getItem('capno:sessions:v1')!) as { program?: unknown }[];
    list.forEach((s) => delete s.program);
    local.setItem('capno:sessions:v1', JSON.stringify(list));
    local.removeItem('capno:programs:v1');
    db.noProgramsAnswer = missing;
    db.sent.length = 0;
    const app = await open();
    await signIn(app);
    await send(app);
    expect([app.programs.programsOf('ana').kind, where(), db.sent, app.queue.queuedCount()]).toEqual(['unknown', [], [], 1]);
  });
});

describe('a session with no program written down', () => {
  /** As an older version left it: its instructor, and no program. */
  const legacy = async () => {
    let app = await ranInA();
    const list = JSON.parse(local.getItem('capno:sessions:v1')!) as { program?: unknown }[];
    list.forEach((s) => delete s.program);
    local.setItem('capno:sessions:v1', JSON.stringify(list));
    app = await open();
    return app;
  };

  it('is not sent to the one program its instructor is in now', async () => {
    let app = await legacy();
    await signIn(app);
    await send(app);
    expect([where(), db.sent.filter((r) => !r.org_id && !db.offline).length > 1]).toEqual([[], false]);
    expect(app.cloud.uploadState(only(app))).toBe('no-program');
    app = await open();
    expect(app.cloud.uploadState(only(app))).toBe('no-program');
    expect(only(app).program).toBeUndefined();
  });

  it('is known for uploaded when an older version’s upload had landed, and says the same', async () => {
    const app = await legacy();
    const id = put(app);
    await signIn(app);
    await send(app);
    expect([where(), db.updates, app.cloud.uploadState(only(app))]).toEqual([['a'], 0, null]);
    // Its changes go by themselves from then on.
    app.archive.updateSession(only(app).sessionId, () => ({ learnerNames: ['Fictional learner'] }));
    app.late.pushSaved([only(app).sessionId]);
    await settle();
    expect([db.updates, rows.get(id)!.learner_names]).toEqual([1, ['Fictional learner']]);
  });

  it('is not written over one that landed and says something else', async () => {
    const app = await legacy();
    const id = put(app, { learner_names: ['Corrected fictional name'] });
    await signIn(app);
    await send(app);
    expect([db.sent.filter((r) => !db.offline && r.id === id).length > 1, db.updates]).toEqual([false, 0]);
    expect([rows.get(id)!.learner_names, app.cloud.uploadState(only(app))]).toEqual([['Corrected fictional name'], 'differs']);
  });

  it('run with nobody signed in, it is not offered for upload where there are programs', async () => {
    const app = await open();
    start(app);
    await end(app);
    await signIn(app);
    expect(app.cloud.mayClaim(only(app))).toBeNull();
    expect(app.cloud.uploadState(only(app))).toBe('no-program');
    expect(where()).toEqual([]);
  });

  it('is what a run started before its programs were known becomes', async () => {
    db.noProgramsAnswer = { message: 'slow' };
    const app = await open();
    await signIn(app);
    start(app);
    db.noProgramsAnswer = null;
    await app.programs.loadPrograms();
    await end(app);
    expect([where(), app.cloud.uploadState(only(app))]).toEqual([[], 'no-program']);
  });
});

describe('an upload an older version left waiting, with no word on whose it is or for which program', () => {
  /** What is on the device then. `programs`: the database has them. */
  const left = async ({ programs = true, attempts = 1 } = {}) => {
    db.hosted = programs;
    await ranInA();
    const list = JSON.parse(local.getItem('capno:sessions:v1')!) as Record<string, unknown>[];
    list.forEach((s) => (delete s.program, delete s.facultyId));
    local.setItem('capno:sessions:v1', JSON.stringify(list));
    const queuedAtIso = new Date(Date.now() + 1000).toISOString();
    local.setItem('capno:cloud-outbox:v1', JSON.stringify([{ kind: 'session', id: list[0].sessionId, queuedAtIso, attempts }]));
    Object.assign(db, { sent: [], updates: 0 });
    const app = await open();
    await signIn(app);
    await send(app);
    return app;
  };
  const says = (app: App) => [app.cloud.uploadState(only(app)), app.cloud.canOnlyCheck(only(app))];
  const claim = async (app: App) => {
    app.queue.claim(app.queue.notMine().unowned[0]);
    await settle();
  };

  it.each([0, 1])('is not said to be tried again, for it is not (tried before: %i)', async (attempts) => {
    const app = await left({ attempts });
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(says(app)).toEqual(['unclaimed', true]);
    expect([db.sent, db.updates, app.queue.queuedCount()]).toEqual([[], 0, 1]);
  });

  describe('"Check the archive", pressed', () => {
    const show = async (app: App) => {
      drawn.press = {};
      const { createElement } = await import('react');
      const { renderToStaticMarkup } = await import('react-dom/server');
      const { WaitingUploads } = await import('../../components/debrief/UploadsWaiting');
      renderToStaticMarkup(createElement(WaitingUploads, { ...app.queue.notMine(), email: 'ana@example.invalid', onDone: () => {} }));
      expect(Object.keys(drawn.press)).toEqual(['Check the archive']);
    };
    const said = async () => {
      await settle();
      return (await import('../store/toastStore')).useToastStore.getState().toasts.map((t) => t.message);
    };
    const everything = () => JSON.stringify([[...rows], local.getItem('capno:sessions:v1'), local.getItem('capno:cloud-outbox:v1'), local.getItem('capno:cloud-sync-meta:v1')]);
    /** The archive's copy says more than this device's. */
    const archived = (app: App, faculty_id = 'ana') => {
      const id = app.cloud.sessionCloudId(only(app));
      rows.set(id, { id, org_id: 'a', faculty_id, learner_names: ['Corrected fictional name'], score: 'corrected' });
    };
    const there = (app: App) => archived(app);

    it.each<[string, (app: App) => void, (app: App) => unknown, RegExp]>([
      ['it is there', there, () => {}, /is in the institution archive under your account\. Nothing was changed/],
      ['it is there, and they have left A for B', there, () => void (db.members.ana = { b: 'faculty' }), /under your account/],
      ['it is there as a colleague’s', (app) => archived(app, 'ben'), () => {}, /under another account or program\. Nothing was changed/],
      ['it is not there', () => {}, () => {}, /was not found among the archived sessions your account can see/],
      ['no connection', there, () => void (db.offline = true), /could not be checked/],
      ['the sign-in has run out', there, () => void (db.anonymous = true), /could not be checked/],
      ['another account since it was shown', there, (app) => app.auth.getState().signOut().then(() => signIn(app, 'ben')), /could not be checked/],
    ])('%s: it says so, and changes nothing anywhere', async (_, before, since, message) => {
      db.members.ben = { a: 'faculty' };
      const app = await left();
      before(app);
      await show(app);
      await since(app);
      const was = everything();
      drawn.press['Check the archive']();
      const messages = await said();
      expect(messages).toHaveLength(1);
      expect(messages[0]).toMatch(message);
      expect(messages[0]).toContain(`Session ${only(app).sessionId} `);
      expect([everything(), db.sent, db.updates]).toEqual([was, [], 0]);
    });

    it('the account changes while it looks: the answer is not given to the next one', async () => {
      const app = await left();
      there(app);
      await show(app);
      drawn.press['Check the archive']();
      app.auth.setState({ user: null, profile: null });
      expect(await said()).toEqual([expect.stringMatching(/could not be checked/)]);
    });

    it('after a reload it still waits unclaimed, and can be checked again', async () => {
      let app = await left();
      there(app);
      await show(app);
      drawn.press['Check the archive']();
      await said();
      app = await open();
      await signIn(app);
      await send(app);
      expect([says(app), app.queue.notMine().unowned.length, db.updates]).toEqual([['unclaimed', true], 1, 0]);
      await show(app);
      drawn.press['Check the archive']();
      expect(await said()).toEqual([expect.stringMatching(/under your account/)]);
    });
  });

  describe('an upload somebody asks for looks first, and replaces nothing without a yes', () => {
    const render = async (part: 'item' | 'found' | 'claim' | 'again', app: App) => {
      drawn.press = {};
      const { createElement } = await import('react');
      const { renderToStaticMarkup } = await import('react-dom/server');
      const session = only(app);
      if (part === 'claim') {
        const { ClaimUpload } = await import('../../components/debrief/ClaimUpload');
        // Drawn on the server, a store gives what it began with.
        app.auth.getInitialState().user = app.auth.getState().user;
        renderToStaticMarkup(createElement(ClaimUpload, { session, onClaimed: () => {} }));
      } else if (part === 'again') {
        const { NotUploaded } = await import('../../components/debrief/NotUploaded');
        app.auth.getInitialState().user = app.auth.getState().user;
        renderToStaticMarkup(createElement(NotUploaded, { session }));
      } else {
        const { Item } = await import('../../components/debrief/UploadsWaiting');
        renderToStaticMarkup(createElement(Item, { op: app.queue.notMine().unowned[0], as: 'ana', found: part === 'found', onDone: () => {} }));
      }
    };
    const PRESS = { item: 'Upload as mine', found: 'Replace archived copy…', claim: 'I ran it: upload it', again: 'Try again' };
    /** As each is offered: the device in the state that offers it. */
    const offered = async (part: keyof typeof PRESS) => {
      const app = await left({ programs: part === 'found' });
      if (part === 'claim') local.setItem('capno:cloud-outbox:v1', '[]');
      if (part === 'again') {
        local.setItem('capno:cloud-outbox:v1', '[]');
        app.archive.updateSession(only(app).sessionId, () => ({ facultyId: 'ana' }));
      }
      return app;
    };
    const archive = (app: App, faculty_id = 'ana') => {
      const id = app.cloud.sessionCloudId(only(app));
      rows.set(id, { id, org_id: 'a', faculty_id, learner_names: ['Corrected fictional name'], score: 'corrected' });
      return id;
    };
    const kept = () => JSON.stringify([[...rows], local.getItem('capno:sessions:v1'), local.getItem('capno:cloud-outbox:v1'), local.getItem('capno:cloud-sync-meta:v1')]);
    const press = async (part: keyof typeof PRESS) => {
      drawn.press[PRESS[part]]();
      await settle();
      return (await import('../store/dialogStore')).useDialogStore.getState();
    };
    const said = async () => (await import('../store/toastStore')).useToastStore.getState().toasts.map((t) => t.message).join();
    const all = ['item', 'found', 'claim', 'again'] as const;

    it.each(all)('%s: one that is there is replaced after a yes, and not before or after a no', async (part) => {
      const app = await offered(part);
      const id = archive(app);
      await render(part, app);
      const was = kept();
      let dialog = await press(part);
      expect(dialog.request).toMatchObject({ confirmLabel: 'Replace archived copy', tone: 'danger' });
      expect(dialog.request!.body).toMatch(/learner names, the score.*cannot be brought back/);
      expect([kept(), db.sent, db.updates]).toEqual([was, [], 0]);
      dialog.settle(false);
      await settle();
      expect([kept(), db.sent, db.updates]).toEqual([was, [], 0]);
      dialog = await press(part);
      dialog.settle(true);
      await settle();
      expect(db.sent.length + db.updates).toBe(1);
      expect([rows.size, rows.get(id)!.learner_names]).toEqual([1, []]);
      expect(app.cloud.sessionWasPushed(only(app))).toBe(true);
    });

    it.each(['item', 'claim', 'again'] as const)('%s: one that is not there is sent, with nothing to ask', async (part) => {
      const app = await offered(part);
      await render(part, app);
      expect((await press(part)).request).toBeNull();
      expect([db.sent.length, rows.size]).toEqual([1, 1]);
    });

    it.each(all.flatMap((part) => [[part, 'offline'], [part, 'anonymous']] as const))('%s, %s: with no clear answer nothing is sent or queued', async (part, trouble) => {
      const app = await offered(part);
      archive(app);
      await render(part, app);
      const was = kept();
      db[trouble] = true;
      expect((await press(part)).request).toBeNull();
      expect([kept(), db.sent, db.updates]).toEqual([was, [], 0]);
      expect(await said()).toMatch(/could not be checked/);
    });

    it.each(all)('%s: another account signed in while it was asked: the yes counts for nothing', async (part) => {
      const app = await offered(part);
      archive(app);
      await render(part, app);
      const was = kept();
      const dialog = await press(part);
      app.auth.setState({ user: { id: 'ben' } as never });
      dialog.settle(true);
      await settle();
      expect([kept(), db.sent, db.updates]).toEqual([was, [], 0]);
      expect(await said()).toMatch(/the account has changed/);
    });

    it('a session that says it is a colleague’s is not taken over', async () => {
      const app = await offered('item');
      app.archive.updateSession(only(app).sessionId, () => ({ facultyId: 'ben' }));
      await render('item', app);
      const was = kept();
      expect((await press('item')).request).toBeNull();
      expect([kept(), db.sent]).toEqual([was, []]);
      expect(await said()).toMatch(/is another account’s\. Nothing was sent/);
    });

    it('replacing is offered only after a look has found it', async () => {
      const app = await left();
      await render('item', app);
      expect(Object.keys(drawn.press)).toEqual(['Check the archive']);
      await render('found', app);
      expect(Object.keys(drawn.press)).toEqual(['Check the archive', 'Replace archived copy…']);
    });
  });

  it('claimed, it is sent to no program, and says so', async () => {
    const app = await left();
    await claim(app);
    expect([where(), db.sent, db.updates, app.queue.queuedCount()]).toEqual([[], [], 0, 0]);
    expect(app.cloud.uploadState(only(app))).toBe('no-program');
  });

  it('claimed, one that had arrived is found, and stays where it is, after leaving A too', async () => {
    const app = await left();
    put(app);
    db.members.ana = { b: 'faculty' };
    await claim(app);
    expect([where(), db.sent, db.updates]).toEqual([['a'], [], 0]);
    expect([app.cloud.sessionWasPushed(only(app)), app.cloud.uploadState(only(app))]).toEqual([true, null]);
  });

  it('claimed, one that is another account’s there is left as it is', async () => {
    const app = await left();
    const id = app.cloud.sessionCloudId(only(app));
    rows.set(id, { id, org_id: 'a', faculty_id: 'ben', learner_names: ['Fictional learner'] });
    await claim(app);
    expect([db.sent, db.updates, rows.get(id)!.faculty_id, rows.get(id)!.learner_names]).toEqual([[], 0, 'ben', ['Fictional learner']]);
    expect(app.cloud.uploadState(only(app))).toBe('no-program');
  });

  it('claimed with no connection, it waits, and is then tried again by itself', async () => {
    const app = await left();
    db.offline = true;
    await claim(app);
    expect(app.cloud.uploadState(only(app))).toBe('waits');
    db.offline = false;
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect([db.sent, app.cloud.uploadState(only(app))]).toEqual([[], 'no-program']);
  });

  it('where there are no programs, it is uploaded once somebody says it is theirs', async () => {
    const app = await left({ programs: false });
    expect(says(app)).toEqual(['unclaimed', false]);
    expect(db.sent).toEqual([]);
    await claim(app);
    expect([rows.size, app.cloud.uploadState(only(app))]).toEqual([1, null]);
  });

  it('where nothing is known of programs yet, it is not said that it can go nowhere', async () => {
    const app = await left();
    local.removeItem('capno:programs:v1');
    db.noProgramsAnswer = { message: 'slow' };
    const again = await open();
    await signIn(again);
    expect(app).not.toBe(again);
    expect(says(again)).toEqual(['unclaimed', false]);
  });

  it('a waiting change to one that is uploaded is not called "Not uploaded", and does not go over another copy', async () => {
    const app = await left();
    const id = app.cloud.sessionCloudId(only(app));
    rows.set(id, { id, org_id: 'a', faculty_id: 'ana', learner_names: [] });
    app.queue.markPushed('session', id, { cloudRowId: id });
    expect(says(app)).toEqual([null, false]);
    await claim(app);
    expect([where(), db.sent, db.updates, app.cloud.uploadState(only(app))]).toEqual([['a'], [], 0, 'differs']);
  });
});

describe('what the archive has is replaced only by a yes to that', () => {
  const OTHER = { learner_names: ['Corrected fictional name'], score: { review: 'newer' } };
  /** Held when they lost access to A, which is back: never uploaded from here. */
  const returned = async () => {
    const first = await ranInA();
    db.members.ana = {};
    await send(first);
    expect(first.cloud.uploadState(only(first))).toBe('ended');
    db.members.ana = { a: 'faculty' };
    const app = await open();
    await signIn(app);
    expect([app.queue.queuedCount(), app.cloud.sessionWasPushed(only(app))]).toEqual([0, false]);
    Object.assign(db, { sent: [], updates: 0 });
    return app;
  };
  const ask = async (app: App) => {
    const { askedUpload } = await import('../../components/debrief/askedUpload');
    const session = only(app);
    // They go from the screen after a while.
    messages = [];
    (await import('../store/toastStore')).useToastStore.subscribe((s) => void (messages = [...new Set([...messages, ...s.toasts.map((t) => t.message)])]));
    void askedUpload(session, 'ana', () => app.cloud.uploadAgain(session));
    await settle();
    return (await import('../store/dialogStore')).useDialogStore.getState();
  };
  let messages: string[] = [];
  const said = async () => messages.join();
  const note = async (app: App) => {
    const { amendment } = await import('../debrief/amend');
    const { sessionId } = only(app);
    app.archive.updateSession(sessionId, (now) => amendment(now, { kind: 'add-note', note: { t: now.snapshot.elapsedSec, text: 'Fictional note', postHoc: true } }));
    app.late.pushSaved([sessionId]);
    await settle();
  };
  /** Long enough for all that is tried again by itself. */
  const later = () => vi.advanceTimersByTimeAsync(60 * 60 * 1000);
  const untouched = (id: string) => expect(rows.get(id)).toMatchObject(OTHER);

  it('a yes about one run is not one about another that has its code by then', async () => {
    const app = await returned();
    const a = only(app);
    const idA = put(app, OTHER);
    const dialog = await ask(app);
    const b = { ...a, endedAtIso: new Date(Date.parse(a.endedAtIso) - 3600000).toISOString(), learnerNames: ['Device B'] };
    const file = app.files.parseSessionExport(app.files.serializeSessions([b]));
    if (!file.ok) throw new Error(file.errors.join());
    expect(app.late.deleteHere(a.sessionId)).toBe(true);
    expect(app.archive.replaceAllSessions(app.files.mergeImported([], file.sessions).merged)).toBe(true);
    expect(only(app).sessionId).toBe(a.sessionId);
    const idB = put(app, OTHER);
    dialog.settle(true);
    await later();
    expect([idA === idB, db.sent, db.updates, app.queue.queuedCount()]).toEqual([false, [], 0, 0]);
    [idA, idB].forEach(untouched);
    expect(app.cloud.uploadAgain(a)).toBe(false);
    expect(await said()).toMatch(/has changed since you were asked/);
  });

  it('after a no, a note made later does not replace it either', async () => {
    const app = await returned();
    const id = put(app, OTHER);
    (await ask(app)).settle(false);
    await settle();
    await note(app);
    await later();
    untouched(id);
    expect([db.updates, app.queue.queuedCount(), app.cloud.uploadState(only(app))]).toEqual([0, 0, 'differs']);
    expect(only(app).snapshot.notes.at(-1)?.text).toBe('Fictional note');
  });

  it('nor does a note on a backup, on a device that never uploaded it', async () => {
    const first = await returned();
    const file = first.files.parseSessionExport(first.files.serializeSessions([only(first)]));
    if (!file.ok) throw new Error(file.errors.join());
    local = items();
    tab = items();
    const app = await open();
    app.archive.replaceAllSessions(app.files.mergeImported([], file.sessions).merged);
    await signIn(app);
    const id = put(app, OTHER);
    await note(app);
    await later();
    untouched(id);
    expect([db.updates, app.cloud.uploadState(only(app))]).toEqual([0, 'differs']);
  });

  it.each(['before it is sent', 'as it is sent'])('one that another device saves %s, after a look found none, is left as it is', async (when) => {
    const app = await returned();
    db.noProgramsAnswer = { message: 'slow' };
    expect((await ask(app)).request).toBeNull();
    expect([rows.size, app.queue.queuedCount()]).toEqual([0, 1]);
    // Reloaded meanwhile, or not.
    const now = when === 'as it is sent' ? await open() : app;
    if (now !== app) await signIn(now);
    const id = put(now, OTHER);
    db.noProgramsAnswer = null;
    await later();
    untouched(id);
    expect([db.updates, now.queue.queuedCount(), now.cloud.uploadState(only(now))]).toEqual([0, 0, 'differs']);
  });

  it('one deleted while it was asked is not put back', async () => {
    const app = await returned();
    const id = put(app, OTHER);
    const dialog = await ask(app);
    rows.delete(id);
    dialog.settle(true);
    await later();
    expect([rows.size, db.sent, app.queue.queuedCount()]).toEqual([0, [], 0]);
    expect(await said()).toMatch(/no longer in the institution archive, and it was not put back/);
  });

  it.each<[string, (app: App, id: string) => unknown]>([
    ['the archive’s', (_, id) => rows.set(id, { ...rows.get(id)!, ...OTHER })],
    ['this one', (app) => app.archive.updateSession(only(app).sessionId, () => ({ learnerNames: ['Someone else'] }))],
  ])('a yes is about the two copies as they were: %s changed since', async (_, change) => {
    const app = await returned();
    const id = put(app, { learner_names: ['Seen when asked'] });
    const dialog = await ask(app);
    change(app, id);
    const was = JSON.stringify(rows.get(id));
    dialog.settle(true);
    await later();
    expect([JSON.stringify(rows.get(id)), db.sent, db.updates]).toEqual([was, [], 0]);
    expect(await said()).toMatch(/has changed since you were asked/);
  });

  it('a yes with no connection is not kept for later', async () => {
    const app = await returned();
    const id = put(app, OTHER);
    const dialog = await ask(app);
    db.offline = true;
    dialog.settle(true);
    await settle();
    expect(app.queue.queuedCount()).toBe(0);
    db.offline = false;
    await later();
    await send(app);
    untouched(id);
    expect(await said()).toMatch(/not tried again by itself/);
  });

  it('a yes replaces it, once, and changes made after go by themselves', async () => {
    const app = await returned();
    const id = put(app, OTHER);
    (await ask(app)).settle(true);
    await settle();
    expect([rows.get(id)!.learner_names, db.sent, db.updates, app.cloud.uploadState(only(app))]).toEqual([[], [], 1, null]);
    await note(app);
    expect([db.updates, (rows.get(id)!.sim_snapshot as { notes: unknown[] }).notes.length > 0]).toEqual([2, true]);
  });

  it('there is nothing to ask when the two say the same', async () => {
    const app = await returned();
    put(app);
    expect((await ask(app)).request).toBeNull();
    expect([db.sent, db.updates, app.cloud.uploadState(only(app))]).toEqual([[], 0, null]);
    expect(await said()).toMatch(/already, the same as here/);
  });

  it('one in another program than it was run for is not replaced', async () => {
    const app = await returned();
    const id = put(app, { ...OTHER, org_id: 'b' });
    expect((await ask(app)).request).toBeNull();
    untouched(id);
    expect(await said()).toMatch(/under another account or program/);
  });

  describe('once uploaded from this device', () => {
    const uploaded = async () => {
      const app = await open();
      await signIn(app);
      start(app);
      await end(app);
      expect([app.cloud.sessionWasPushed(only(app)), rows.size]).toEqual([true, 1]);
      Object.assign(db, { sent: [], updates: 0 });
      return app;
    };
    const rename = async (app: App, ...learnerNames: string[]) => {
      app.archive.updateSession(only(app).sessionId, () => ({ learnerNames }));
      app.late.pushSaved([only(app).sessionId]);
      await settle();
    };
    const file = (app: App) => app.files.serializeSessions([only(app)]);
    const bring = (app: App, text: string) => {
      const parsed = app.files.parseSessionExport(text);
      if (!parsed.ok) throw new Error(parsed.errors.join());
      expect(app.archive.replaceAllSessions(app.files.mergeImported(app.archive.listSessions(), parsed.sessions).merged)).toBe(true);
    };
    const asked = async () => (await import('../store/dialogStore')).useDialogStore.getState().request;
    const row = () => [...rows.values()][0];

    it('its changes go by themselves, one after another, with nothing asked, after a reload too', async () => {
      let app = await uploaded();
      await rename(app, 'One');
      await note(app);
      app = await open();
      await signIn(app);
      await rename(app, 'One', 'Two');
      expect([row().learner_names, db.updates, await asked(), app.cloud.uploadState(only(app))]).toEqual([['One', 'Two'], 3, null, null]);
    });

    it('an older backup of it, opened after it was deleted here, does not take its place in the archive', async () => {
      let app = await uploaded();
      const old = file(app);
      await rename(app, 'Corrected fictional name');
      expect(app.late.deleteHere(only(app).sessionId)).toBe(true);
      app = await open();
      await signIn(app);
      bring(app, old);
      db.updates = 0;
      await note(app);
      await later();
      expect([row().learner_names, db.updates, app.cloud.uploadState(only(app))]).toEqual([['Corrected fictional name'], 0, 'differs']);
      expect(only(app).snapshot.notes.at(-1)?.text).toBe('Fictional note');
      // Asked, and answered with a yes, it does; and its changes then go by themselves.
      (await ask(app)).settle(true);
      await settle();
      expect([row().learner_names, app.cloud.uploadState(only(app))]).toEqual([[], null]);
      await rename(app, 'Later');
      expect(row().learner_names).toEqual(['Later']);
    });

    it('what was known for the copy that ran here is not known for a backup, however that came', async () => {
      const app = await uploaded();
      const id = app.cloud.sessionCloudId(only(app));
      expect([app.queue.knownPrints(id).length, app.queue.knownPrints(id, true)]).toEqual([1, []]);
      app.late.cameFromBackup([only(app)]);
      expect(app.queue.knownPrints(id)).toEqual([]);
    });

    it('a correction made since from another device, by a yes there, is not written over by a change here', async () => {
      const a = await uploaded();
      const old = file(a);
      const device = [local, tab] as const;
      local = items();
      tab = items();
      const b = await open();
      await signIn(b);
      bring(b, old);
      await rename(b, 'Correction from B');
      expect(b.cloud.uploadState(only(b))).toBe('differs');
      (await ask(b)).settle(true);
      await settle();
      expect(row().learner_names).toEqual(['Correction from B']);

      [local, tab] = device;
      const again = await open();
      await signIn(again);
      db.updates = 0;
      await note(again);
      await later();
      expect([row().learner_names, db.updates, again.cloud.uploadState(only(again))]).toEqual([['Correction from B'], 0, 'differs']);
      expect([again.queue.queuedCount(), only(again).snapshot.notes.at(-1)?.text]).toEqual([0, 'Fictional note']);
    });

    it('a change that landed unheard is this device’s own, changed again before its retry', async () => {
      const app = await uploaded();
      const id = app.cloud.sessionCloudId(only(app));
      const service = (await import('../sync/supabase')).getSupabase() as unknown as { from: (t: string) => { update: (f: object) => unknown } };
      const from = service.from;
      service.from = (table) => {
        const api = from(table);
        return table !== 'sessions' ? api : { ...api, update: (fields: object) => ({ eq: () => ({ select: async () => (rows.set(id, { ...rows.get(id)!, ...fields }), { data: null, error: { message: 'Failed to fetch' } }) }) }) };
      };
      await rename(app, 'One');
      service.from = from;
      expect([row().learner_names, app.queue.queuedCount()]).toEqual([['One'], 1]);
      await rename(app, 'One', 'Two');
      expect([row().learner_names, app.cloud.uploadState(only(app))]).toEqual([['One', 'Two'], null]);
    });

    /** The next change lands, and its answer is lost. */
    const unheard = async (app: App, ...names: string[]) => {
      const service = (await import('../sync/supabase')).getSupabase() as unknown as { from: (t: string) => { update: (f: object) => unknown } };
      const from = service.from;
      service.from = (table) => {
        const api = from(table);
        return table !== 'sessions' ? api : { ...api, update: (fields: object) => ({ eq: () => ({ select: async () => (rows.set(row().id, { ...row(), ...fields }), { data: null, error: { message: 'Failed to fetch' } }) }) }) };
      };
      await rename(app, ...names);
      service.from = from;
      expect([row().learner_names, app.queue.queuedCount()]).toEqual([names, 1]);
    };

    it.each([0, 2])('an attempt that was unheard, and is settled since, allows nothing any more (%i more changes)', async (more) => {
      const a = await open();
      await signIn(a);
      start(a);
      db.loseAnswer = true;
      await end(a);
      const nameless = JSON.stringify(row());
      await rename(a, 'Fictional learner');
      for (let n = 0; n < more; n++) await rename(a, 'Fictional learner', `And ${n}`);
      expect([a.queue.queuedCount(), a.queue.knownPrints(row().id).length]).toEqual([0, 1]);
      // Put back as it first was, by a yes on another device.
      rows.set(row().id, JSON.parse(nameless));
      db.updates = 0;
      await note(a);
      await later();
      expect([row().learner_names, db.updates, a.cloud.uploadState(only(a))]).toEqual([[], 0, 'differs']);
    });

    it('a change that landed unheard, and was undone elsewhere since, is not made again by its retry', async () => {
      const app = await uploaded();
      const before = JSON.stringify(row());
      await unheard(app, 'One');
      rows.set(row().id, JSON.parse(before));
      await later();
      expect([JSON.stringify(row()), db.updates, app.cloud.uploadState(only(app))]).toEqual([before, 0, 'differs']);
    });

    it('a change the database said it did not take is tried again by itself', async () => {
      const app = await uploaded();
      const service = (await import('../sync/supabase')).getSupabase() as unknown as { from: (t: string) => { update: (f: object) => unknown } };
      const from = service.from;
      service.from = (table) => ({ ...from(table), ...(table === 'sessions' ? { update: () => ({ eq: () => ({ select: async () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }) }) }) } : {}) });
      await rename(app, 'One');
      expect([row().learner_names, app.queue.queuedCount()]).toEqual([[], 1]);
      service.from = from;
      await later();
      expect([row().learner_names, app.cloud.uploadState(only(app))]).toEqual([['One'], null]);
    });

    it('what the archive would not take allows nothing, and neither does a no', async () => {
      const a = await uploaded();
      const old = file(a);
      const deviceA = [local, tab] as const;
      local = items();
      tab = items();
      let b = await open();
      await signIn(b);
      bring(b, old);
      await rename(b, 'One');
      await rename(b, 'Two');
      expect(b.queue.knownPrints(row().id, true)).toEqual([]);
      (await ask(b)).settle(false);
      await settle();
      const deviceB = [local, tab] as const;

      [local, tab] = deviceA;
      const again = await open();
      await signIn(again);
      await rename(again, 'One');
      expect(row().learner_names).toEqual(['One']);

      [local, tab] = deviceB;
      b = await open();
      await signIn(b);
      db.updates = 0;
      await note(b);
      await later();
      expect([row().learner_names, db.updates, b.cloud.uploadState(only(b))]).toEqual([['One'], 0, 'differs']);
    });

    it('once the two were found to differ it takes a yes, also when the archive is put back as it was', async () => {
      const app = await uploaded();
      const before = JSON.stringify(row());
      rows.set(row().id, { ...row(), ...OTHER });
      await rename(app, 'Held here');
      expect(app.cloud.uploadState(only(app))).toBe('differs');
      rows.set(row().id, JSON.parse(before));
      db.updates = 0;
      await note(app);
      await later();
      expect([JSON.stringify(row()), db.updates, app.cloud.uploadState(only(app))]).toEqual([before, 0, 'differs']);
    });

    describe('with no room to write down what is sent', () => {
      const META = 'capno:cloud-sync-meta:v1';
      /** `grow`: what makes it longer is refused. `all`: everything is. */
      const full = (how: 'grow' | 'all') => {
        const real = local.setItem;
        local.setItem = (k, v) => {
          if (k === META && (how === 'all' || v.length > (local.getItem(k) ?? '').length)) throw new DOMException('full', 'QuotaExceededError');
          real(k, v);
        };
        return () => void (local.setItem = real);
      };

      it('a change that landed unheard and was undone elsewhere is not made again', async () => {
        const app = await uploaded();
        const before = JSON.stringify(row());
        const room = full('grow');
        await unheard(app, 'One');
        expect(app.queue.knownPrints(row().id)).toEqual([]);
        rows.set(row().id, JSON.parse(before));
        for (const free of [() => {}, room]) {
          free();
          const next = await open();
          await signIn(next);
          await later();
          expect([JSON.stringify(row()), db.updates]).toEqual([before, 0]);
          expect(next.cloud.uploadState(only(next))).not.toBe('waits');
        }
      });

      it('a change still goes, and the next is asked about at most', async () => {
        const app = await uploaded();
        full('grow');
        await rename(app, 'One');
        expect([row().learner_names, app.queue.queuedCount()]).toEqual([['One'], 0]);
      });

      it('a difference that cannot be written down is compared again, not taken for settled', async () => {
        const app = await uploaded();
        const id = row().id;
        rows.set(id, { ...row(), ...OTHER });
        const room = full('all');
        await rename(app, 'Held here');
        expect([db.updates, app.queue.queuedCount()]).toEqual([0, 1]);
        room();
        await later();
        untouched(id);
        expect([db.updates, app.cloud.uploadState(only(app)), app.queue.knownPrints(id)]).toEqual([0, 'differs', []]);
      });

      it('nothing is sent when what was known cannot be dropped either', async () => {
        const app = await uploaded();
        const room = full('all');
        await rename(app, 'One');
        expect([row().learner_names, db.updates, app.queue.queuedCount()]).toEqual([[], 0, 1]);
        expect(app.cloud.uploadState(only(app))).toBe('changes-wait');
        room();
        await later();
        expect([row().learner_names, app.queue.queuedCount()]).toEqual([['One'], 0]);
      });
    });

    it.each(['once', 'always'])('with an answer of nothing (%s), nothing is written that was not compared', async (how) => {
      const app = await uploaded();
      rows.set(row().id, { ...row(), ...OTHER });
      const service = (await import('../sync/supabase')).getSupabase() as unknown as { from: (t: string) => { select: (...a: unknown[]) => unknown } };
      const from = service.from;
      let reads = 0;
      service.from = (table) => {
        const api = from(table);
        const none = () => how === 'always' || reads++ === 0;
        return table !== 'sessions' ? api : { ...api, select: (...a: unknown[]) => (none() ? { eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) } : api.select(...a)) };
      };
      await note(app);
      await later();
      service.from = from;
      untouched(row().id);
      expect([db.updates, db.sent, only(app).snapshot.notes.at(-1)?.text]).toEqual([0, [], 'Fictional note']);
      if (how === 'once') expect(app.cloud.uploadState(only(app))).toBe('differs');
    });

    it.each(['deleted elsewhere', 'refused'])('an edit made offline that the archive then does not take (%s) is said to be here only, after a reload too', async (how) => {
      let app = await uploaded();
      db.offline = true;
      await note(app);
      expect(app.cloud.uploadState(only(app))).toBe('changes-wait');
      const service = (await import('../sync/supabase')).getSupabase() as unknown as { from: (t: string) => { update: (f: object) => unknown } };
      const from = service.from;
      if (how === 'refused')
        service.from = (table) => ({ ...from(table), ...(table === 'sessions' ? { update: () => ({ eq: () => ({ select: async () => ({ data: null, error: { code: '42501', message: 'row-level security' } }) }) }) } : {}) });
      else rows.clear();
      const size = rows.size;
      db.offline = false;
      await later();
      service.from = from;
      expect([app.queue.queuedCount(), app.cloud.uploadState(only(app))]).toEqual([0, 'changes-kept']);
      app = await open();
      await signIn(app);
      expect([app.cloud.uploadState(only(app)), only(app).snapshot.notes.at(-1)?.text, rows.size]).toEqual(['changes-kept', 'Fictional note', size]);
      if (how === 'refused') {
        // Taken after all, with the next change: there is nothing left to say.
        await rename(app, 'One');
        expect([row().learner_names, app.cloud.uploadState(only(app))]).toEqual([['One'], null]);
      }
    });

    it('one that is gone from the archive is neither written nor put back', async () => {
      const app = await uploaded();
      rows.clear();
      await note(app);
      await later();
      expect([rows.size, db.updates, db.sent, app.queue.queuedCount()]).toEqual([0, 0, [], 0]);
    });

    /** As a version left it that wrote down only that it was uploaded. */
    const older = async () => {
      const first = await uploaded();
      first.queue.forgetPrints(first.cloud.sessionCloudId(only(first)));
      const app = await open();
      await signIn(app);
      return app;
    };

    it('uploaded by an older version: opened while the two are the same, its changes go by themselves', async () => {
      const app = await older();
      await app.cloud.learnArchived(only(app));
      expect([db.sent, db.updates]).toEqual([[], 0]);
      await rename(app, 'One');
      expect([row().learner_names, app.cloud.uploadState(only(app))]).toEqual([['One'], null]);
    });

    it('uploaded by an older version, and corrected elsewhere since: it is not written over', async () => {
      const app = await older();
      rows.set(row().id, { ...row(), ...OTHER });
      await app.cloud.learnArchived(only(app));
      await rename(app, 'One');
      untouched(row().id);
      expect(app.cloud.uploadState(only(app))).toBe('differs');
    });
  });

  it('an upload that landed unheard, corrected elsewhere since, is not written over by its retry', async () => {
    const app = await open();
    await signIn(app);
    start(app);
    db.loseAnswer = true;
    await end(app);
    const id = app.cloud.sessionCloudId(only(app));
    rows.set(id, { ...rows.get(id)!, ...OTHER });
    await later();
    untouched(id);
    expect([db.updates, app.cloud.uploadState(only(app))]).toEqual([0, 'differs']);
  });
});

describe('an instructor of two programs', () => {
  beforeEach(() => void (db.members.ana = { a: 'faculty', b: 'owner' }));
  const [CASE, ANOTHER] = BUILT_IN_SCENARIOS;
  const store = (app: App) => app.run.useControllerStore.getState();
  const now = (app: App) => app.programs.programNow('ana')?.id;
  /** Set up and signed in, with A or B chosen. */
  const chose = async (id: string) => {
    const app = await open();
    await signIn(app);
    store(app).loadScenario(CASE);
    expect(now(app)).toBeUndefined();
    app.programs.chooseProgram('ana', id);
    expect(now(app)).toBe(id);
    return app;
  };
  const goesTo = (app: App) => app.archive.listSessions().map((s) => s.program?.id);

  it.each(['a', 'b'])('uploads to the one chosen (%s), whatever is chosen after the start', async (chosen) => {
    const app = await chose(chosen);
    store(app).start();
    app.programs.chooseProgram('ana', chosen === 'a' ? 'b' : 'a');
    await end(app);
    expect(where()).toEqual([chosen]);
  });

  it('uploads nothing when none was chosen, though one is left by then', async () => {
    const app = await open();
    await signIn(app);
    start(app);
    db.members.ana = { b: 'owner' };
    app.programs.chooseProgram('ana', 'b');
    await app.programs.loadPrograms();
    await end(app);
    expect([where(), app.cloud.uploadState(only(app))]).toEqual([[], 'no-program']);
  });

  it.each([false, true])('keeps the choice for the next learner on the same case (page opened anew: %s)', async (anew) => {
    let app = await chose('a');
    store(app).start();
    const code = store(app).sessionCode;
    await end(app);
    if (anew) {
      app = await open();
      await signIn(app);
    }
    store(app).loadScenario(CASE, code);
    expect(now(app)).toBe('a');
    store(app).start();
    await end(app);
    expect([where(), goesTo(app)]).toEqual([['a', 'a'], ['a', 'a']]);
  });

  it('is asked again for another case, though on the same code, and for the first case after it', async () => {
    const app = await chose('a');
    const code = store(app).sessionCode;
    store(app).loadScenario(ANOTHER, code);
    expect(now(app)).toBeUndefined();
    store(app).loadScenario(CASE, code);
    expect(now(app)).toBeUndefined();
  });

  it('is asked again when the same case is opened anew, not as the next learner’s', async () => {
    const app = await chose('a');
    store(app).loadScenario(CASE);
    expect(now(app)).toBeUndefined();
  });

  it.each(['here', 'in another tab, with this one closed'])('is asked again after signing out and in %s', async (how) => {
    let app = await chose('a');
    const code = store(app).sessionCode;
    if (how === 'here') {
      await app.auth.getState().signOut();
      await signIn(app);
    } else {
      const mine = tab;
      tab = items();
      const other = await open();
      await signIn(other);
      await other.auth.getState().signOut();
      await signIn(other);
      tab = mine;
      app = await open();
      await signIn(app);
    }
    store(app).loadScenario(CASE, code);
    expect(now(app)).toBeUndefined();
  });

  it('has no choice of a colleague’s', async () => {
    db.members.ben = { a: 'faculty', b: 'faculty' };
    const app = await chose('a');
    const code = store(app).sessionCode;
    await signIn(app, 'ben');
    store(app).loadScenario(CASE, code);
    expect(app.programs.programNow('ben')).toBeUndefined();
  });

  it('is not given the program that is left when the chosen one is gone, and may choose it', async () => {
    const app = await chose('a');
    store(app).start();
    const code = store(app).sessionCode;
    await end(app);
    db.members.ana = { b: 'owner' };
    await app.programs.loadPrograms();
    store(app).loadScenario(CASE, code);
    expect([now(app), app.programs.programGone('ana')?.name]).toEqual([undefined, 'Program A']);
    store(app).start();
    await end(app);
    expect([where(), goesTo(app).sort()]).toEqual([['a'], ['a', undefined]]);

    store(app).loadScenario(CASE, code);
    expect(now(app)).toBeUndefined();
    app.programs.chooseProgram('ana', 'b');
    store(app).start();
    await end(app);
    expect(where()).toEqual(['a', 'b']);
  });

  it('changing the kind of run in Set up keeps the choice', async () => {
    const app = await open();
    await signIn(app);
    const scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension')!;
    store(app).loadScenario(scenario);
    app.programs.chooseProgram('ana', 'a');
    store(app).changeSession(scenario, { ...app.cases.caseFor(scenario)!, level: 'suggest' });
    expect(now(app)).toBe('a');
  });
});

it('signed in with no connection after the case was opened, the only program is known from before', async () => {
  let app = await open();
  await signIn(app);
  app = await open();
  db.offline = true;
  app.run.useControllerStore.getState().loadScenario(BUILT_IN_SCENARIOS[0]);
  app.auth.setState({ status: 'signed_in', user: { id: 'ana', email: '' }, profile: { displayName: '', role: null } });
  await app.programs.loadPrograms();
  app.run.useControllerStore.getState().start();
  await end(app);
  expect(only(app).program?.id).toBe('a');
});

it('the only program there was is not replaced by another either, once shown for a run', async () => {
  const app = await open();
  await signIn(app);
  app.run.useControllerStore.getState().loadScenario(BUILT_IN_SCENARIOS[0]);
  expect(app.programs.programNow('ana')?.id).toBe('a');
  db.members.ana = { b: 'faculty' };
  await app.programs.loadPrograms();
  expect([app.programs.programNow('ana'), app.programs.programGone('ana')?.id]).toEqual([undefined, 'a']);
  app.run.useControllerStore.getState().start();
  await end(app);
  expect([where(), app.cloud.uploadState(only(app))]).toEqual([[], 'no-program']);
});

it('a run on a case’s rules keeps its program through a reload, though they have changed program meanwhile', async () => {
  let app = await open();
  await signIn(app);
  const scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension')!;
  app.run.useControllerStore.getState().loadScenario(scenario, undefined, { ...app.cases.caseFor(scenario)!, level: 'suggest' });
  app.run.useControllerStore.getState().start();
  await vi.advanceTimersByTimeAsync(2000);
  app.run.keepRunForReload();
  app.run.useControllerStore.getState().teardown();
  db.members.ana = { b: 'faculty' };
  app = await open();
  await signIn(app);
  app.run.useControllerStore.getState().loadScenario(scenario, undefined, app.kept.resumable(scenario)!);
  expect(app.run.useControllerStore.getState().startedFor).toEqual({ id: 'a', name: 'Program A' });
  const said = savedWhere({ tryRun: false, started: true, runBy: 'ana', as: 'ana', program: app.run.useControllerStore.getState().startedFor, known: app.programs.programsOf('ana') });
  expect(said.label).toBe('Not uploaded');
  await end(app);
  expect([where(), only(app).program?.id, app.cloud.uploadState(only(app))]).toEqual([[], 'a', 'ended']);
});

describe('two programs of the same name', () => {
  const store = (app: App) => app.run.useControllerStore.getState();
  const listed = (app: App) => {
    const known = app.programs.programsOf('ana');
    return known.kind === 'programs' ? known.programs.map((p) => [p.id, programLabel(p)]) : known.kind;
  };
  const BOTH = [
    ['a', 'Sample Lab (sample-lab)'],
    ['b', 'Sample Lab (sample-lab-2)'],
  ];
  beforeEach(() => {
    db.names = { a: 'Sample Lab', b: 'Sample Lab' };
    db.slugs = { a: 'sample-lab', b: 'sample-lab-2' };
    db.members.ana = { a: 'faculty', b: 'faculty' };
  });

  it.each(['a', 'b'])('are listed apart, in one order whatever the database’s, and %s chosen goes to it', async (chosen) => {
    let app = await open();
    await signIn(app);
    expect(listed(app)).toEqual(BOTH);
    store(app).loadScenario(BUILT_IN_SCENARIOS[0]);
    app.programs.chooseProgram('ana', chosen);
    store(app).start();
    const code = store(app).sessionCode;
    await end(app);
    // The page is opened anew, and they come the other way round.
    db.members.ana = { b: 'faculty', a: 'faculty' };
    app = await open();
    await signIn(app);
    expect(listed(app)).toEqual(BOTH);
    store(app).loadScenario(BUILT_IN_SCENARIOS[0], code);
    expect(app.programs.programNow('ana')?.id).toBe(chosen);
    store(app).start();
    await end(app);
    expect(where()).toEqual([chosen, chosen]);
  });

  it('when the one it was started for is gone, the other gets nothing, and it is named apart through a reload and a retry', async () => {
    let app = await open();
    await signIn(app);
    store(app).loadScenario(BUILT_IN_SCENARIOS[0]);
    app.programs.chooseProgram('ana', 'b');
    store(app).start();
    db.offline = true;
    await end(app);
    const code = store(app).sessionCode;
    db.offline = false;
    db.sent.length = 0;
    db.members.ana = { a: 'faculty' };
    await send(app);
    app = await open();
    await signIn(app);
    expect([where(), db.sent, app.cloud.uploadState(only(app)), programLabel(only(app).program!)]).toEqual([[], [], 'ended', 'Sample Lab (sample-lab-2)']);
    // The next learner: the one left is not taken for it.
    store(app).loadScenario(BUILT_IN_SCENARIOS[0], code);
    expect([app.programs.programNow('ana'), programLabel(app.programs.programGone('ana')!)]).toEqual([undefined, 'Sample Lab (sample-lab-2)']);
    expect(listed(app)).toEqual([BOTH[0]]);
    // Tried again without access, and with it.
    app.cloud.uploadAgain(only(app));
    await settle();
    expect([where(), db.sent]).toEqual([[], []]);
    db.members.ana = { a: 'faculty', b: 'faculty' };
    app.cloud.uploadAgain(only(app));
    await settle();
    expect([where(), app.cloud.uploadState(only(app))]).toEqual([['b'], null]);
  });

  it('a run on a case’s rules and a backup keep the short name; what was written down without one is still read', async () => {
    let app = await open();
    await signIn(app);
    const scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension')!;
    store(app).loadScenario(scenario, undefined, { ...app.cases.caseFor(scenario)!, level: 'suggest' });
    app.programs.chooseProgram('ana', 'b');
    store(app).start();
    await vi.advanceTimersByTimeAsync(2000);
    app.run.keepRunForReload();
    store(app).teardown();
    app = await open();
    await signIn(app);
    store(app).loadScenario(scenario, undefined, app.kept.resumable(scenario)!);
    const program = { id: 'b', name: 'Sample Lab', short: 'sample-lab-2' };
    expect(store(app).startedFor).toEqual(program);
    await end(app);
    expect([where(), only(app).program]).toEqual([['b'], program]);

    const back = (session: ReturnType<typeof only>) => {
      const file = app.files.parseSessionExport(app.files.serializeSessions([session]));
      if (!file.ok) throw new Error(file.errors.join());
      return file.sessions[0].program;
    };
    expect(back(only(app))).toEqual(program);
    expect(back({ ...only(app), program: { id: 'b', name: 'Sample Lab' } })).toEqual({ id: 'b', name: 'Sample Lab' });
    expect(back({ ...only(app), program: undefined })).toBeUndefined();
  });

  it('a session and a list written down without short names still go by the id', async () => {
    db.members.ana = { b: 'faculty' };
    await ranInA();
    const list = JSON.parse(local.getItem('capno:sessions:v1')!) as { program: { short?: string } }[];
    list.forEach((s) => delete s.program.short);
    local.setItem('capno:sessions:v1', JSON.stringify(list));
    local.setItem('capno:programs:v1', JSON.stringify({ ana: { kind: 'programs', programs: [{ id: 'a', name: 'Sample Lab' }, { id: 'b', name: 'Sample Lab' }] } }));
    const app = await open();
    expect(listed(app)).toEqual([['a', 'Sample Lab (ID a)'], ['b', 'Sample Lab (ID b)']]);
    expect(only(app).program).toEqual({ id: 'b', name: 'Sample Lab' });
    db.members.ana = { a: 'faculty', b: 'faculty' };
    await signIn(app);
    await send(app);
    expect([where(), listed(app)]).toEqual([['b'], BOTH]);
  });
});

it('the program goes with a backup, and a session opened from one is not called "Not uploaded"', async () => {
  const app = await ranInA();
  const file = app.files.parseSessionExport(app.files.serializeSessions([only(app)]));
  if (!file.ok) throw new Error(file.errors.join());
  expect(file.sessions[0].program).toEqual({ id: 'a', name: 'Program A' });
  const { merged } = app.files.mergeImported([], file.sessions);
  local = items();
  tab = items();
  const other = await open();
  other.archive.replaceAllSessions(merged);
  expect(other.cloud.uploadState(only(other))).toBeNull();
});

describe('a database with no programs', () => {
  beforeEach(() => void Object.assign(db, { hosted: false, members: {} }));

  it('is sent a session as before, and one from before this', async () => {
    const app = await open();
    await signIn(app);
    start(app);
    await end(app);
    expect(rows.size).toBe(1);
    expect(db.sent.some((r) => 'org_id' in r)).toBe(false);
    expect(only(app).program).toBeUndefined();
    expect(app.cloud.uploadState(only(app))).toBeNull();
  });

  it('is sent one that was run offline with its programs never asked about', async () => {
    const app = await open();
    db.offline = true;
    db.user = 'ana';
    app.auth.setState({ status: 'signed_in', user: { id: 'ana', email: '' }, profile: { displayName: '', role: null } });
    start(app);
    await end(app);
    db.offline = false;
    await signIn(app);
    expect(rows.size).toBe(1);
  });

  it('still lets an instructor claim one run signed out', async () => {
    const app = await open();
    start(app);
    await end(app);
    await signIn(app);
    expect(app.cloud.mayClaim(only(app))).toBe('ana');
    expect(app.cloud.claimSession(only(app), 'ana')).not.toBeNull();
    await settle();
    expect(rows.size).toBe(1);
  });
});

it('run and kept with nobody signed in, nothing is sent or said', async () => {
  const app = await open();
  start(app);
  await end(app);
  expect([db.sent, app.queue.queuedCount(), app.cloud.uploadState(only(app))]).toEqual([[], 0, null]);
});
