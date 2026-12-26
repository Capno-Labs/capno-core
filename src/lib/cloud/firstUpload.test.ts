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

vi.mock('../sync/supabase', () => {
  const down = { message: 'Failed to fetch' };
  const refused = { code: '42501', message: 'new row violates row-level security policy' };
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
      upsert: async (sent: Row) => {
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
          if (there && (there.faculty_id !== uid() || ('org_id' in sent && sent.org_id !== there.org_id))) return { error: refused };
          rows.set(row.id, { ...there, ...row, org_id: there?.org_id ?? row.org_id });
        } else rows.set(row.id, row);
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

  it('is still changed in place when an older version’s upload had landed', async () => {
    const app = await legacy();
    const id = app.cloud.sessionCloudId(only(app));
    rows.set(id, { id, org_id: 'a', faculty_id: 'ana', learner_names: [] });
    await signIn(app);
    await send(app);
    expect([where(), db.updates, app.cloud.uploadState(only(app))]).toEqual([['a'], 1, null]);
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
