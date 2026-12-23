import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
      if (table !== 'sessions') throw new Error(`unexpected table ${table}`);
      return {
        upsert: async (row: Row) => {
          db.calls.push('upsert');
          if (db.offline) return { error: down };
          if (db.noReplayColumn && 'replay' in row) return { error: noColumn };
          const existing = db.rows.get(row.id);
          if (existing && existing.faculty_id !== db.uid) {
            return { error: { code: '42501', message: 'new row violates row-level security policy' } };
          }
          db.rows.set(row.id, { ...existing, ...row });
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
          eq: (_col: string, id: string) => ({
            maybeSingle: async () => {
              db.calls.push('select');
              if (db.offline) return { data: null, error: down };
              const existing = db.rows.get(id);
              return { data: existing && visible(existing) ? { id } : null, error: null };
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
  useAuthStore: { getState: () => ({ user: { id: db.uid } }) },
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
    expect(db.calls).toEqual(['upsert']);
    expect(db.rows.get(rowId)).toMatchObject({ faculty_id: 'ana', learner_names: [] });
    expect(getSyncMeta('session', 'AB12')?.cloudRowId).toBe(rowId);
    expect(sessionWasPushed(s)).toBe(true);
  });

  it('an amendment updates the row and never inserts', async () => {
    const rowId = await runAndPush();
    db.calls.length = 0;

    const result = await amendAndPush('AB12', ['Sam']);

    expect(result).toMatchObject({ pushed: 1, dropped: [] });
    expect(db.calls).toEqual(['update']);
    expect(db.rows.get(rowId)?.learner_names).toEqual(['Sam']);
  });

  it('does not put back a row that was deleted from the archive elsewhere', async () => {
    const rowId = await runAndPush();
    db.rows.delete(rowId); // another device, or the organisation owner
    db.calls.length = 0;

    const result = await amendAndPush('AB12', ['Sam']);

    expect(db.calls).toEqual(['update']);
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

    expect(db.calls).toEqual(['update']);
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

    expect(db.calls).toEqual(['upsert']);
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
    expect(db.calls).toEqual(['upsert', 'upsert']);
    expect(db.rows.get(id)).toBeDefined();
    expect('replay' in (db.rows.get(id) as Row)).toBe(false);
    db.calls.length = 0;
    expect(await amendAndPush('RU1E', ['A. Learner'])).toMatchObject({ pushed: 1, failed: 0 });
    expect(db.calls).toEqual(['update', 'update']);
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
    expect(getSyncMeta('session', 'AB12')?.cloudDeletedRowId).toBe(rowId);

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
