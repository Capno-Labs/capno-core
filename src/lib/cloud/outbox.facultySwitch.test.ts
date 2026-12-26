import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from './authStore';
import { drain, enqueue, queuedCount } from './outbox';
import { sessionCloudId } from './sessionCloud';
import { archiveSession, getSession } from '../store/sessionArchive';
import { SimulationEngine } from '../engine/engine';
import { scoreSession } from '../engine/scoring';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';

interface Row {
  id: string;
  faculty_id: string;
  learner_names: string[];
  sim_snapshot: { notes: {text: string}[] };
}
const mock = vi.hoisted(() => ({
  uid: null as string | null,
  insert: undefined as undefined | ((row: Row) => Promise<{ error: null | { message: string; code?: string } }>),
}));
// The app's actual sign-in callbacks, queue, local archive and uploader run in memory.
// Only the client for the remote service and browser storage are stand-ins.
vi.mock('../sync/supabase', () => ({
  supabaseConfigured: () => true,
  getSupabase: () => ({
    auth: {
      signInWithPassword: async ({ email }: {email: string}) => {
        mock.uid = email.split('@')[0];
        return {data:{user:{id: mock.uid, email}}, error: null};
      },
      signOut: async () => { mock.uid = null; },
    },
    from: (table: string) => {
      if (table === 'profiles') return {
        select: () => ({eq: () => ({single: async () => ({data:{display_name: mock.uid, role:'faculty'}, error:null})})}),
      };
      // Set up from db/schema.sql: it has no programs.
      if (table === 'org_members') return { select: () => ({ eq: async () => ({ data: null, error: { code: 'PGRST205', message: 'no such table' } }) }) };
      if (table !== 'sessions' || !mock.insert) throw new Error('Unexpected table');
      return {upsert: mock.insert, select: () => ({ limit: async () => ({ data: null, error: { code: '42703', message: 'column sessions.org_id does not exist' } }) })};
    },
  }),
}));
function signal() {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {release = resolve;});
  return {ready, release};
}
const login = (who: string) => useAuthStore.getState().signIn(who + '@example.invalid', 'fixture');
const logout = () => useAuthStore.getState().signOut();
beforeEach(() => {
  vi.useFakeTimers();
  const data = new Map<string, string>();
  vi.stubGlobal('window', {localStorage:{
    getItem:(key: string) => data.get(key) ?? null,
    setItem:(key: string, value: string) => void data.set(key, value),
    removeItem:(key: string) => void data.delete(key),
  }});
});
afterEach(async () => {
  await logout();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
describe('who owns an interrupted faculty upload', () => {
  for (const interrupted of ['offline', 'refused after sign-out'] as const) {
    for (const next of ['first','second'] as const) {
      it(interrupted + ' / ' + next + ' faculty signs in', async () => {
        const rows = new Map<string, Row>();
        const writing = signal();
        const complete = signal();
        const sentAs: string[] = [];
        mock.insert = async (row) => {
          sentAs.push(row.faculty_id);
          if (sentAs.length === 1) {
            writing.release();
            await complete.ready;
            return {error: interrupted === 'offline' ? {message:'Failed to fetch'} : {code:'42501', message:'refused'}};
          }
          if (row.faculty_id !== mock.uid) return {error:{code:'42501', message:'refused'}};
          rows.set(row.id, row);
          return {error:null};
        };
        await login('first');
        await drain();
        const scenario = BUILT_IN_SCENARIOS[0];
        const engine = new SimulationEngine(scenario, 'ABCD');
        engine.start();
        engine.end();
        const snapshot = {...engine.snapshot(), notes:[{t:0, text:'First instructor feedback'}]};
        const record = {sessionId:'ABCD', endedAtIso:'2026-05-01T10:00:00.000Z', learnerNames:['Fictional learner'], scenario, snapshot, score:scoreSession(scenario, snapshot.actions)};
        expect(archiveSession(record).ok).toBe(true);
        const key = sessionCloudId(record);
        enqueue('session', record.sessionId);
        const upload = drain();
        await writing.ready;
        if (interrupted === 'refused after sign-out') await logout();
        complete.release();
        await upload;
        if (interrupted === 'offline') await logout();
        const waiting = queuedCount();
        await login(next);
        // Let the app's own sign-in listener run. No manual upload or retry.
        await vi.advanceTimersByTimeAsync(0);
        expect(getSession(record.sessionId)?.snapshot.notes).toEqual(record.snapshot.notes);
        if (next === 'second') {
          expect.soft(sentAs).toEqual(['first']);
          expect.soft(rows.has(key)).toBe(false);
          await logout();
          await login('first');
          await vi.advanceTimersByTimeAsync(0);
        }
        expect(rows.get(key)?.faculty_id).toBe('first');
        expect(rows.get(key)?.sim_snapshot.notes).toEqual(record.snapshot.notes);
        expect(queuedCount()).toBe(0);
      });
    }
  }
});
