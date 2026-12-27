import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import { SimulationEngine } from '../engine/engine';
import { scoreSession } from '../engine/scoring';
import { archiveSession, getSession, updateSession } from '../store/sessionArchive';
import { drain, enqueue, queuedCount } from './outbox';
import { sessionCloudId } from './sessionCloud';

interface Data {
  sim_snapshot: { notes: Array<{ text: string }> };
}
const backend = vi.hoisted(() => ({
  rows: new Map<string, Data>(),
  beforeFirstWrite: undefined as undefined | (() => Promise<boolean>),
}));
vi.mock('./authStore', () => ({
  isCloudFaculty: () => true,
  onSignedIn: () => () => {},
  useAuthStore: { subscribe: () => () => {}, getState: () => ({ user: { id: 'test-faculty' } }) },
}));
vi.mock('../sync/supabase', () => ({
  supabaseConfigured: () => true,
  getSupabase: () => ({
    from: (table: string) => {
      // Set up from db/schema.sql: it has no programs.
      if (table === 'org_members') return { select: () => ({ eq: async () => ({ data: null, error: { code: 'PGRST205', message: 'no such table' } }) }) };
      if (table !== 'sessions') throw new Error('Unexpected table');
      return {
        select: () => ({ limit: async () => ({ data: null, error: { code: '42703', message: 'column sessions.org_id does not exist' } }), eq: (_: string, id: string) => ({ maybeSingle: async () => ({ data: backend.rows.get(id) ?? null, error: null }) }) }),
        insert: async (row: Data & { id: string }) => {
          const wait = backend.beforeFirstWrite;
          backend.beforeFirstWrite = undefined;
          if (wait && await wait()) return { error: { message: 'Failed to fetch' } };
          backend.rows.set(row.id, row);
          return { error: null };
        },
        update: (row: Data) => ({
          eq: (_key: string, id: string) => ({
            select: async () => {
              if (!backend.rows.has(id)) return { data: [], error: null };
              backend.rows.set(id, row);
              return { data: [{ id }], error: null };
            },
          }),
        }),
      };
    },
  }),
}));
function signal() {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => { release = resolve; });
  return { ready, release };
}
function run(id: string, endedAtIso: string) {
  const scenario = BUILT_IN_SCENARIOS[0];
  const engine = new SimulationEngine(scenario, id);
  engine.start();
  engine.end();
  const snapshot = engine.snapshot();
  return {sessionId: id, endedAtIso, scenario, snapshot, score: scoreSession(scenario, snapshot.actions)};
}
beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    },
  });
  backend.rows.clear();
  backend.beforeFirstWrite = undefined;
});
afterEach(() => vi.unstubAllGlobals());

describe('changes made during an archive upload', () => {
  for (const mode of ['sequential', 'overlap', 'overlap with first write offline'] as const) {
    for (const change of ['another session', 'feedback for the same session'] as const) {
      it(mode + ' / ' + change, async () => {
        const a = run('ABCD', '2026-05-01T10:00:00.000Z');
        const b = run('WXYZ', '2026-05-01T10:15:00.000Z');
        const started = signal();
        const finish = signal();
        backend.beforeFirstWrite = async () => {
          started.release();
          await finish.ready;
          return mode === 'overlap with first write offline';
        };
        expect(archiveSession(a).ok).toBe(true);
        enqueue('session', a.sessionId);
        const first = drain();
        await started.ready;
        if (mode === 'sequential') {
          finish.release();
          await first;
        }
        if (change === 'another session') {
          expect(archiveSession(b).ok).toBe(true);
          enqueue('session', b.sessionId);
        } else {
          updateSession(a.sessionId, (s) => ({
            snapshot: { ...s.snapshot, notes: [{ t: 0, text: 'Feedback added during upload', postHoc: true }] },
          }));
          enqueue('session', a.sessionId);
        }
        const second = drain();
        finish.release();
        await Promise.all([first, second]);
        // Give any retained item its next normal opportunity. An empty queue
        // with a stale or missing cloud copy is a failure even after this retry.
        await drain();
        expect(queuedCount()).toBe(0);
        const rows = backend.rows;
        expect(rows.has(sessionCloudId(a))).toBe(true);
        if (change === 'another session') {
          expect(getSession(b.sessionId)?.endedAtIso).toBe(b.endedAtIso);
          expect(rows.has(sessionCloudId(b)), 'B is on the device but missing from the archive').toBe(true);
          expect(rows.size).toBe(2);
        } else {
          expect(getSession(a.sessionId)?.snapshot.notes[0]?.text).toBe('Feedback added during upload');
          expect(rows.get(sessionCloudId(a))?.sim_snapshot.notes.map(n => n.text)).toEqual(['Feedback added during upload']);
          expect(rows.size).toBe(1);
        }
      });
    }
  }
});
