import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SimulationEngine } from '../engine/engine';
import { scoreSession } from '../engine/scoring';
import type { ArchivedSession } from '../engine/types';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import { archiveSession, deleteSession, updateSession } from '../store/sessionArchive';
import { drain, enqueue, getSyncMeta, isQueued, queuedCount } from './outbox';
import { deleteCloudSession, sessionCloudId, sessionWasPushed } from './sessionCloud';

/**
 * The property under test: once a session is deleted from the institution
 * archive it stays deleted. A device that still holds the debrief must not
 * put the row back when the debrief is amended, and a delete the database
 * refuses must not be reported as done.
 *
 * The fake below stands in for the `sessions` table and its row-level
 * security: a refused write returns no rows and no error, as PostgREST does.
 */

interface Row {
  id: string;
  faculty_id: string;
  learner_names: string[];
}

// vi.mock is hoisted above the imports, so its state must be hoisted too.
const db = vi.hoisted(() => ({
  rows: new Map<string, Row>(),
  /** The signed-in account. */
  uid: 'ana',
  faculty: true,
  /** Hosted rule: faculty of the organisation can read each other's sessions. */
  readsColleagues: false,
  /** Hosted rule: an organisation owner can delete any session in it. */
  owner: false,
  /** Set to make the next request fail the way an offline request does. */
  offline: false,
  /** The database has not run migration 0006: it has no `replay` column. */
  noReplayColumn: false,
  calls: [] as string[],
}));

const fake = vi.hoisted(() => {
  const visible = (r: Row) => r.faculty_id === db.uid || db.readsColleagues || db.owner;
  const down = { message: 'TypeError: Failed to fetch' };
  const noColumn = { code: 'PGRST204', message: "Could not find the 'replay' column of 'sessions' in the schema cache" };
  return {
    from: (table: string) => {
      // Set up from db/schema.sql: it has no programs.
      if (table === 'org_members') return { select: () => ({ eq: async () => ({ data: null, error: { code: 'PGRST205', message: 'no such table' } }) }) };
      if (table === 'profiles') return { select: () => ({ eq: () => ({ maybeSingle: async () => (db.offline ? { data: null, error: down } : { data: { id: db.uid }, error: null }) }) }) };
      if (table !== 'sessions') throw new Error(`unexpected table ${table}`);
      return {
        insert: async (row: Row) => {
          db.calls.push('insert');
          if (db.offline) return { error: down };
          if (db.noReplayColumn && 'replay' in row) return { error: noColumn };
          if (db.rows.has(row.id)) return { error: { code: '23505', message: 'duplicate key value' } };
          db.rows.set(row.id, row);
          return { error: null };
        },
        update: (fields: Partial<Row>) => ({
          eq: (_col: string, id: string) => ({
            select: async () => {
              db.calls.push('update');
              if (db.offline) return { data: null, error: down };
              if (db.noReplayColumn && 'replay' in fields) return { data: null, error: noColumn };
              const existing = db.rows.get(id);
              if (!existing || existing.faculty_id !== db.uid) return { data: [], error: null };
              db.rows.set(id, { ...existing, ...fields });
              return { data: [{ id }], error: null };
            },
          }),
        }),
        delete: () => ({
          eq: (_col: string, id: string) => ({
            select: async () => {
              db.calls.push('delete');
              if (db.offline) return { data: null, error: down };
              const existing = db.rows.get(id);
              if (!existing || !(existing.faculty_id === db.uid || db.owner)) {
                return { data: [], error: null };
              }
              db.rows.delete(id);
              return { data: [{ id }], error: null };
            },
          }),
        }),
        select: () => ({
          limit: async () => ({ data: null, error: { code: '42703', message: 'column sessions.org_id does not exist' } }),
          eq: (_col: string, id: string) => ({
            maybeSingle: async () => {
              db.calls.push('select');
              if (db.offline) return { data: null, error: down };
              const existing = db.rows.get(id);
              return { data: existing && visible(existing) ? existing : null, error: null };
            },
          }),
        }),
      };
    },
  };
});

vi.mock('../sync/supabase', () => ({
  supabaseConfigured: () => true,
  getSupabase: () => fake,
}));

vi.mock('./authStore', () => ({
  isCloudFaculty: () => db.faculty,
  onSignedIn: () => () => {},
  useAuthStore: { subscribe: () => () => {}, getState: () => ({ user: { id: db.uid } }) },
}));

const SYNC_META_KEY = 'capno:cloud-sync-meta:v1';
const ENDED = '2026-05-01T10:00:00.000Z';

// Minimal in-memory localStorage — plain object, no DOM (Node env).
let store: Map<string, string>;

beforeEach(() => {
  store = new Map<string, string>();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  });
  db.rows.clear();
  db.uid = 'ana';
  db.faculty = true;
  db.readsColleagues = false;
  db.owner = false;
  db.offline = false;
  db.noReplayColumn = false;
  db.calls.length = 0;
});

afterEach(() => vi.unstubAllGlobals());

function session(sessionId = 'AB12', endedAtIso = ENDED): ArchivedSession {
  return {
    sessionId,
    scenario: BUILT_IN_SCENARIOS[0],
    snapshot: { sessionId } as ArchivedSession['snapshot'],
    endedAtIso,
    score: { earned: 0, possible: 0 } as unknown as ArchivedSession['score'],
  };
}

/** End a session on this device and let the outbox upload it. */
async function runAndPush(s: ArchivedSession = session()): Promise<string> {
  archiveSession(s);
  enqueue('session', s.sessionId);
  const result = await drain();
  expect(result).toMatchObject({ pushed: 1, failed: 0, dropped: [] });
  return sessionCloudId(s);
}

/** Amend the debrief the way the debrief page does, then upload. */
async function amendAndPush(sessionId: string, learnerNames: string[]) {
  expect(updateSession(sessionId, () => ({ learnerNames }))).toBeDefined();
  enqueue('session', sessionId);
  return drain();
}

describe('session push', () => {
  it('creates the row on the first push and remembers which row it wrote', async () => {
    const s = session();
    const rowId = await runAndPush(s);

    expect(rowId).toBe(`AB12-${ENDED}`);
    expect(db.calls).toEqual(['insert']);
    expect(db.rows.get(rowId)).toMatchObject({ faculty_id: 'ana', learner_names: [] });
    expect(getSyncMeta('session', rowId)?.cloudRowId).toBe(rowId);
    expect(sessionWasPushed(s)).toBe(true);
  });

  it('an amendment updates the row and never inserts', async () => {
    const rowId = await runAndPush();
    db.calls.length = 0;

    const result = await amendAndPush('AB12', ['Sam']);

    expect(result).toMatchObject({ pushed: 1, dropped: [] });
    expect(db.calls).toEqual(['select', 'update']);
    expect(db.rows.get(rowId)?.learner_names).toEqual(['Sam']);
  });

  it('does not put back a row that was deleted from the archive elsewhere', async () => {
    const rowId = await runAndPush();
    db.rows.delete(rowId); // another device, or the organisation owner
    db.calls.length = 0;

    const result = await amendAndPush('AB12', ['Sam']);

    expect(db.calls).toEqual(['select', 'select']);
    expect(db.rows.has(rowId)).toBe(false);
    expect(result.pushed).toBe(0);
    expect(result.dropped).toHaveLength(1);
    expect(result.dropped[0]).toMatch(/no longer in the institution archive/);
    // Dropped, not retried forever.
    expect(isQueued('session', 'AB12')).toBe(false);

    // And it stays gone on every later amendment.
    await amendAndPush('AB12', ['Sam', 'Lee']);
    expect(db.rows.has(rowId)).toBe(false);
  });

  it('treats a push recorded before this change as a push of the session it followed', async () => {
    const s = session();
    archiveSession(s);
    // What the outbox wrote before `cloudRowId` existed: a time and nothing else.
    store.set(
      SYNC_META_KEY,
      JSON.stringify({ 'session:AB12': { pushedAtIso: '2026-05-01T10:00:05.000Z' } }),
    );
    expect(sessionWasPushed(s)).toBe(true);

    // The row was deleted in the cloud before this device pushed again.
    const result = await amendAndPush('AB12', ['Sam']);

    expect(db.calls).toEqual(['select', 'select']);
    expect(db.rows.size).toBe(0);
    expect(result.dropped).toHaveLength(1);
  });

  it('a new session that reuses a code is a new row, whatever the older one did', async () => {
    const older = session('AB12', '2026-04-01T09:00:00.000Z');
    const olderRow = await runAndPush(older);
    db.rows.delete(olderRow);

    // archiveSession replaces the older debrief: same code, later session.
    const newer = session('AB12', ENDED);
    expect(sessionWasPushed(newer)).toBe(false);
    db.calls.length = 0;
    const newerRow = await runAndPush(newer);

    expect(db.calls).toEqual(['insert']);
    expect(db.rows.has(newerRow)).toBe(true);
    expect(db.rows.has(olderRow)).toBe(false);
  });

  it('keeps an amendment queued while offline', async () => {
    await runAndPush();
    db.offline = true;

    const result = await amendAndPush('AB12', ['Sam']);

    expect(result).toMatchObject({ pushed: 0, failed: 1, dropped: [] });
    expect(isQueued('session', 'AB12')).toBe(true);
  });
});

describe('the inputs of a session run by a case’s rules', () => {
  const replay = {
    caseId: 'induction-hypotension-rules',
    caseVersion: '1.0.0',
    protocol: 8,
    started: true,
    steps: 30,
    inputLog: [{ step: 12, action: { type: 'call_help' }, via: 'touch', by: 'station-a' }],
  };
  const ran = (): ArchivedSession => ({ ...session('RU1E'), replay });

  it('go to the archive with the session, and are kept through an amendment', async () => {
    const id = await runAndPush(ran());
    expect((db.rows.get(id) as Row & { replay?: unknown }).replay).toEqual(replay);
    await amendAndPush('RU1E', ['A. Learner']);
    expect((db.rows.get(id) as Row & { replay?: unknown }).replay).toEqual(replay);
    expect(db.rows.get(id)?.learner_names).toEqual(['A. Learner']);
  });

  it('are not named for a faculty-run session', async () => {
    const id = await runAndPush();
    expect('replay' in (db.rows.get(id) as Row)).toBe(false);
  });

  it('are left out, and the session still saved, where the database has no column for them', async () => {
    db.noReplayColumn = true;
    const id = await runAndPush(ran());
    expect(db.calls).toEqual(['insert', 'insert']);
    expect(db.rows.get(id)).toBeDefined();
    expect('replay' in (db.rows.get(id) as Row)).toBe(false);
    db.calls.length = 0;
    expect(await amendAndPush('RU1E', ['A. Learner'])).toMatchObject({ pushed: 1, failed: 0 });
    expect(db.calls).toEqual(['select', 'update', 'update']);
    expect(db.rows.get(id)?.learner_names).toEqual(['A. Learner']);
  });
});

describe('deleteCloudSession', () => {
  it('deletes the row, and this device never uploads its copy again', async () => {
    const s = session();
    const rowId = await runAndPush(s);
    enqueue('session', 'AB12'); // an amendment still waiting to upload

    expect(await deleteCloudSession(rowId)).toEqual({ ok: true, outcome: 'deleted' });

    expect(db.rows.has(rowId)).toBe(false);
    expect(queuedCount()).toBe(0);
    expect(getSyncMeta('session', rowId)?.cloudDeletedRowId).toBe(rowId);

    db.calls.length = 0;
    const result = await amendAndPush('AB12', ['Sam']);
    expect(db.calls).toEqual([]); // refused before any request
    expect(db.rows.has(rowId)).toBe(false);
    expect(result.dropped[0]).toMatch(/deleted from the institution archive on this device/);
  });

  it('blocks the upload even when this device holds a copy it never pushed', async () => {
    // A debrief imported from a JSON export: on the device, no push record.
    const s = session();
    archiveSession(s);
    const rowId = sessionCloudId(s);
    db.rows.set(rowId, { id: rowId, faculty_id: 'ana', learner_names: [] });

    expect(await deleteCloudSession(rowId)).toEqual({ ok: true, outcome: 'deleted' });
    const result = await amendAndPush('AB12', ['Sam']);

    expect(db.rows.has(rowId)).toBe(false);
    expect(result.dropped).toHaveLength(1);
  });

  it('lets an organisation owner delete a colleague’s session', async () => {
    db.rows.set('ZZ99-x', { id: 'ZZ99-x', faculty_id: 'ben', learner_names: ['Sam'] });
    db.readsColleagues = true;
    db.owner = true;

    expect(await deleteCloudSession('ZZ99-x')).toEqual({ ok: true, outcome: 'deleted' });
    expect(db.rows.size).toBe(0);
  });

  it('reports a refusal as a refusal, and marks nothing', async () => {
    // A colleague's session: readable, not this account's to delete.
    const s = session();
    archiveSession(s);
    const rowId = sessionCloudId(s);
    db.rows.set(rowId, { id: rowId, faculty_id: 'ben', learner_names: [] });
    db.readsColleagues = true;

    const result = await deleteCloudSession(rowId);

    expect(result).toMatchObject({ ok: false, reason: 'refused' });
    expect(db.rows.has(rowId)).toBe(true);
    expect(getSyncMeta('session', rowId)).toBeNull();
    expect(getSyncMeta('session', 'AB12')).toBeNull();
  });

  it('says "not found" when there is no row this account can see', async () => {
    expect(await deleteCloudSession('NOPE-x')).toEqual({ ok: true, outcome: 'not-found' });

    // Same answer for a row the account cannot see, so nothing is claimed about it.
    db.rows.set('ZZ99-x', { id: 'ZZ99-x', faculty_id: 'ben', learner_names: [] });
    expect(await deleteCloudSession('ZZ99-x')).toEqual({ ok: true, outcome: 'not-found' });
    expect(db.rows.has('ZZ99-x')).toBe(true);
  });

  it('fails without deleting or marking anything when the request does not get through', async () => {
    const rowId = await runAndPush();
    db.offline = true;

    const result = await deleteCloudSession(rowId);

    expect(result).toMatchObject({ ok: false, reason: 'error' });
    expect(db.rows.has(rowId)).toBe(true);
    expect(getSyncMeta('session', rowId)?.cloudDeletedRowId).toBeUndefined();
    expect(getSyncMeta('session', 'AB12')?.cloudDeletedRowId).toBeUndefined();
  });

  it('makes no request without a signed-in faculty account', async () => {
    const rowId = await runAndPush();
    db.faculty = false;
    db.calls.length = 0;

    expect(await deleteCloudSession(rowId)).toMatchObject({ ok: false, reason: 'unavailable' });
    expect(db.calls).toEqual([]);
    expect(db.rows.has(rowId)).toBe(true);
  });

  it('leaves the device copy alone', async () => {
    const s = session();
    const rowId = await runAndPush(s);

    await deleteCloudSession(rowId);

    expect(updateSession('AB12', () => ({ learnerNames: ['Sam'] }))?.learnerNames).toEqual(['Sam']);
    deleteSession('AB12');
  });
});

/**
 * Codes are short. A run that waits to be saved is given another when a
 * second run with its code comes from a backup (`apart` in
 * sessionArchive.ts); the institution's archive has the one row for it all
 * the same, and never the other run in its place.
 *
 * Two tabs: each with its own modules and sessionStorage, over one
 * localStorage and one `sessions` table.
 */
describe('a run whose code comes to be another run’s', () => {
  let localFull: boolean;
  const local = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (localFull && k === 'capno:sessions:v1') throw new DOMException('No room', 'QuotaExceededError');
      store.set(k, v);
    },
    removeItem: (k: string) => void store.delete(k),
  };
  const newTab = () => {
    const values = new Map<string, string>();
    return {
      getItem: (k: string) => values.get(k) ?? null,
      setItem: (k: string, v: string) => void values.set(k, v),
      removeItem: (k: string) => void values.delete(k),
    };
  };
  type Tab = ReturnType<typeof newTab>;
  /** Load the app in a tab: the first time, or again. */
  const load = async (tab: Tab) => {
    const show = () => vi.stubGlobal('window', { localStorage: local, sessionStorage: tab });
    show();
    vi.resetModules();
    return {
      show,
      archive: await import('../store/sessionArchive'),
      files: await import('../store/sessionExport'),
      late: await import('./saveUnsaved'),
      queue: await import('./outbox'),
      cloud: await import('./sessionCloud'),
    };
  };
  type App = Awaited<ReturnType<typeof load>>;

  const run = (sessionId: string, endedAtIso: string, name: string): ArchivedSession => {
    const engine = new SimulationEngine(BUILT_IN_SCENARIOS[0], sessionId);
    engine.start();
    engine.end();
    const snapshot = engine.snapshot();
    const score = scoreSession(BUILT_IN_SCENARIOS[0], snapshot.actions);
    return { sessionId, scenario: BUILT_IN_SCENARIOS[0], snapshot, score, endedAtIso, learnerNames: [name] };
  };
  const first = run('WXYZ', ENDED, 'First learner');
  const other = run('WXYZ', '2026-04-30T10:00:00.000Z', 'Other learner');
  const [firstRow, otherRow] = [first, other].map(sessionCloudId);
  const inArchive = () => Array.from(db.rows.values(), (r) => `${r.id} ${r.learner_names.join()}`).sort();

  /** It ends with no room for it on the device, as `keep` in the controller
   *  store has it. */
  const end = async (app: App) => {
    localFull = true;
    // As the controller store keeps it: with the account that is signed in.
    expect(app.archive.archiveSession({ ...first, ...(db.faculty ? { facultyId: 'ana' } : {}) }).ok).toBe(false);
    app.queue.enqueue('session', first.sessionId);
    await app.queue.drain();
    localFull = false;
  };
  const importOther = (app: App, session = other) => {
    const parsed = app.files.parseSessionExport(app.files.serializeSessions([session]));
    if (!parsed.ok) throw new Error(parsed.errors.join(', '));
    const { merged, added } = app.files.mergeImported(app.archive.listSessions(), parsed.sessions);
    expect(added).toBe(1);
    expect(app.archive.replaceAllSessions(merged)).toBe(true);
  };
  const sent = (app: App) => vi.waitFor(() => expect(app.queue.queuedCount()).toBe(0));
  const saveAgain = async (app: App) => {
    const id = app.archive.idOfRun(first.sessionId, first.endedAtIso);
    expect(app.late.saveSessionAgain(id)).toBe(true);
    await sent(app);
    return id;
  };
  const amend = async (app: App, sessionId: string, learnerNames: string[]) => {
    app.archive.updateSession(sessionId, () => ({ learnerNames }));
    app.queue.enqueue('session', sessionId);
    return app.queue.drain();
  };

  it.each([
    ['online', 'ABCD'],
    ['offline', 'ABCD'],
    ['deleted', 'ABCD'],
    ['online', 'WXYZ'],
    ['offline', 'WXYZ'],
    ['deleted', 'WXYZ'],
  ] as const)('first push %s, the other run has %s: saved again, it has its one row or none', async (mode, otherId) => {
    const here = await load(newTab());
    db.offline = mode === 'offline';
    await end(here);
    expect(inArchive()).toEqual(mode === 'offline' ? [] : [`${firstRow} First learner`]);
    if (mode === 'deleted') await here.cloud.deleteCloudSession(firstRow);

    const there = await load(newTab());
    importOther(there, run(otherId, other.endedAtIso, 'Other learner'));
    here.show();
    db.offline = false;
    const id = await saveAgain(here);

    expect(id === first.sessionId).toBe(otherId !== first.sessionId);
    expect(here.archive.listSessions().map((s) => s.learnerNames?.[0])).toEqual(['First learner', 'Other learner']);
    expect(inArchive()).toEqual(mode === 'deleted' ? [] : [`${firstRow} First learner`]);
  });

  it.each(['here', 'after a reload', 'in the other tab'])('changed later %s, it is the same row', async (where) => {
    const tab = newTab();
    let here = await load(tab);
    await end(here);
    const there = await load(newTab());
    importOther(there);
    if (where === 'after a reload') here = await load(tab);
    here.show();
    const id = await saveAgain(here);
    if (where === 'in the other tab') there.show();
    await amend(where === 'in the other tab' ? there : here, id, ['First learner', 'Sam']);

    expect(inArchive()).toEqual([`${firstRow} First learner,Sam`]);
    // Its row says one code throughout.
    expect(db.rows.get(firstRow)).toMatchObject({ sim_snapshot: { sessionId: 'WXYZ' } });
    expect(here.archive.getSession(id)?.snapshot.sessionId).toBe(id);
  });

  it('is not sent from a tab that does not have it, nor the other run for it, and is sent from its own', async () => {
    const here = await load(newTab());
    db.offline = true;
    await end(here);
    const there = await load(newTab());
    importOther(there);
    db.offline = false;

    expect(await there.queue.drain()).toEqual({ pushed: 0, failed: 1, dropped: [] });
    expect(inArchive()).toEqual([]);

    // Its own tab has not saved it, and has heard nothing of the import.
    here.show();
    expect(await here.queue.drain()).toMatchObject({ pushed: 1, failed: 0 });
    expect(inArchive()).toEqual([`${firstRow} First learner`]);
    await saveAgain(here);
    expect(inArchive()).toEqual([`${firstRow} First learner`]);
  });

  it('is waited for a day, and no longer', async () => {
    const here = await load(newTab());
    db.offline = true;
    await end(here);
    const there = await load(newTab());
    db.offline = false;
    vi.useFakeTimers({ now: Date.now() + 25 * 60 * 60 * 1000, toFake: ['Date'] });
    try {
      expect((await there.queue.drain()).dropped).toEqual(['Session WXYZ no longer exists on this device.']);
    } finally {
      vi.useRealTimers();
    }
    expect(there.queue.queuedCount()).toBe(0);
  });

  it.each(['its own tab', 'the other tab'])('stays deleted from the archive, deleted in %s, whatever becomes of the other run', async (where) => {
    const here = await load(newTab());
    await end(here);
    const there = await load(newTab());
    importOther(there);
    const app = where === 'its own tab' ? here : there;
    app.show();
    expect(await app.cloud.deleteCloudSession(firstRow)).toEqual({ ok: true, outcome: 'deleted' });

    // The other run is saved there by choice, changed, and deleted in turn.
    there.show();
    await amend(there, other.sessionId, ['Other learner', 'Lee']);
    expect(inArchive()).toEqual([`${otherRow} Other learner,Lee`]);
    here.show();
    const id = await saveAgain(here);
    expect(inArchive()).toEqual([`${otherRow} Other learner,Lee`]);
    expect(await here.cloud.deleteCloudSession(otherRow)).toEqual({ ok: true, outcome: 'deleted' });
    await amend(here, id, ['First learner', 'Sam']);
    await amend(here, other.sessionId, ['Other learner']);
    expect(inArchive()).toEqual([]);
  });

  it('stays deleted, deleted in a tab that knows nothing of it', async () => {
    const here = await load(newTab());
    db.faculty = false;
    await end(here);
    db.faculty = true;
    // Another device sent it, from a backup.
    db.rows.set(firstRow, { id: firstRow, faculty_id: 'ana', learner_names: [] });
    store.delete('capno:cloud-outbox:v1');
    const there = await load(newTab());
    await there.cloud.deleteCloudSession(firstRow);
    here.show();
    await saveAgain(here);
    expect(inArchive()).toEqual([]);
  });

  it.each(['deleted from the list', 'the one that waits let go'])('is not sent from a backup opened later, %s before it was sent', async (how) => {
    const here = await load(newTab());
    db.offline = true;
    await end(here);
    if (how === 'deleted from the list') expect(here.late.deleteHere('WXYZ')).toBe(true);
    else here.late.takeSavedCopy('WXYZ');
    expect(here.queue.queuedCount()).toBe(0);
    db.offline = false;
    importOther(here, first);
    await here.queue.drain();
    expect(inArchive()).toEqual([]);
  });

  /** Its backup, made before it was given another code, is opened once that
   *  one is free again. */
  const backupOpened = async () => {
    const here = await load(newTab());
    await end(here);
    const there = await load(newTab());
    importOther(there);
    here.show();
    const id = await saveAgain(here);
    here.late.deleteHere('WXYZ');
    return { here, id };
  };

  it('comes back from a backup of two copies of it as both, each with what it says', async () => {
    const { here, id } = await backupOpened();
    here.archive.archiveSession(first);
    await amend(here, id, ['One']);
    await amend(here, 'WXYZ', ['Two']);
    const file = here.files.serializeSessions(here.archive.listSessions());
    const parsed = here.files.parseSessionExport(file);
    if (!parsed.ok) throw new Error(parsed.errors.join(', '));
    const { merged, added } = here.files.mergeImported([], parsed.sessions);
    expect(added).toBe(2);
    expect(merged.map((s) => s.learnerNames?.[0]).sort()).toEqual(['One', 'Two']);
  });

  it.each([false, true])('two copies of it here that say different things: neither takes the other’s place unasked (offline: %s)', async (offline) => {
    const { here, id } = await backupOpened();
    here.archive.archiveSession(first);
    const before = inArchive();
    db.offline = offline;
    await amend(here, 'WXYZ', ['One']);
    await amend(here, id, ['Two']);
    db.offline = false;
    await here.queue.drain();
    expect(inArchive()).toEqual(before);
    const two = here.archive.getSession(id)!;
    expect(here.cloud.uploadState(two)).toBe('differs');
    expect([here.archive.getSession('WXYZ')?.learnerNames, two.learnerNames]).toEqual([['One'], ['Two']]);
    // The one that somebody chooses does.
    expect(await here.cloud.replaceArchived((await here.cloud.compareArchived(two, 'ana'))!)).toBe('replaced');
    expect(inArchive()).toEqual([`${firstRow} Two`]);
    // The other, left alone here, is still not that one.
    here.late.deleteHere(id);
    await amend(here, 'WXYZ', ['Three']);
    expect(inArchive()).toEqual([`${firstRow} Two`]);
  });

  it('is the same row from a backup of it, on another device', async () => {
    const here = await load(newTab());
    await end(here);
    importOther(await load(newTab()));
    here.show();
    const saved = here.archive.getSession(await saveAgain(here));
    store.clear();
    const elsewhere = await load(newTab());
    if (!saved) throw new Error('not saved');
    importOther(elsewhere, saved);
    await amend(elsewhere, saved.sessionId, ['First learner', 'Sam']);
    // This device never uploaded it: what is there is replaced when somebody says so.
    expect(inArchive()).toEqual([`${firstRow} First learner`]);
    const copy = elsewhere.archive.getSession(saved.sessionId)!;
    expect(elsewhere.cloud.uploadState(copy)).toBe('differs');
    const compared = await elsewhere.cloud.compareArchived(copy, 'ana');
    expect(await elsewhere.cloud.replaceArchived(compared!)).toBe('replaced');
    expect(inArchive()).toEqual([`${firstRow} First learner,Sam`]);
    // From then on its changes go by themselves.
    await amend(elsewhere, saved.sessionId, ['Sam']);
    expect(inArchive()).toEqual([`${firstRow} Sam`]);
  });

  describe('with what an older version left', () => {
    const queueByCode = (queuedAtIso: string) =>
      store.set('capno:cloud-outbox:v1', JSON.stringify([{ kind: 'session', id: 'WXYZ', queuedAtIso, attempts: 1 }]));
    /** It says of none whose it is: somebody has. */
    const drainClaimed = ({ queue }: Awaited<ReturnType<typeof load>>) => {
      queue.claim(queue.notMine().unowned[0]);
      return queue.drain();
    };

    it('sends what it queued by the code, when that can only be one run', async () => {
      const app = await load(newTab());
      app.archive.archiveSession(first);
      queueByCode('2026-05-01T10:00:01.000Z');
      expect(await drainClaimed(app)).toMatchObject({ pushed: 1, dropped: [] });
      expect(inArchive()).toEqual([`${firstRow} First learner`]);
    });

    it('sends neither run when two had the code', async () => {
      const here = await load(newTab());
      db.offline = true;
      await end(here);
      importOther(await load(newTab()));
      db.offline = false;
      here.show();
      queueByCode('2026-05-01T10:00:01.000Z');
      // Which it is of cannot be said, so nobody can say it is theirs.
      expect(await drainClaimed(here)).toMatchObject({ pushed: 0, failed: 0 });
      expect(here.queue.notMine().unowned).toMatchObject([{ id: 'WXYZ' }]);
      expect(inArchive()).toEqual([]);
      here.queue.unqueue('session', 'WXYZ'); // as "Remove" does
      // Saved again, it is queued as what it is.
      await saveAgain(here);
      expect(inArchive()).toEqual([`${firstRow} First learner`]);
    });

    it('does not send a run that ended after', async () => {
      const app = await load(newTab());
      app.archive.archiveSession(first);
      queueByCode('2026-04-30T12:00:00.000Z');
      expect(await drainClaimed(app)).toMatchObject({ pushed: 0, failed: 0 });
      expect(app.queue.notMine().unowned).toMatchObject([{ id: 'WXYZ' }]);
      expect(inArchive()).toEqual([]);
    });

    it.each(['pushed', 'deleted'])('knows by its first code that it was %s', async (what) => {
      const here = await load(newTab());
      await end(here);
      db.rows.clear();
      const meta = what === 'pushed' ? { cloudRowId: firstRow } : { cloudRowId: firstRow, cloudDeletedRowId: firstRow };
      store.set(SYNC_META_KEY, JSON.stringify({ 'session:WXYZ': { pushedAtIso: '2026-05-01T10:00:05.000Z', ...meta } }));
      importOther(await load(newTab()));
      here.show();
      await saveAgain(here);
      expect(inArchive()).toEqual([]);
    });
  });
});
