import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';

/** A run that ends is kept with the account that started it, which is whose
 *  upload it is, whoever has the device at its end or when it is sent. */

vi.mock('../sync/supabase', () => ({
  supabaseConfigured: () => true,
  getSupabase: () => null,
  createSupabaseChannel: () => null,
}));

const items = () => {
  const values = new Map<string, string>();
  return {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => void values.set(k, v),
    removeItem: (k: string) => void values.delete(k),
  };
};
vi.stubGlobal('window', { localStorage: items(), sessionStorage: items(), addEventListener: () => {}, removeEventListener: () => {} });

import { useAuthStore } from '../cloud/authStore';
import { caseFor } from '../rules/builtin';
import { keepRunForReload, useControllerStore } from './controllerStore';
import { resumable } from './resumeRun';
import { listSessions } from './sessionArchive';

const user = { id: 'ana', email: 'ana@example.org' };
const queue = () => JSON.parse(window.localStorage.getItem('capno:cloud-outbox:v1') ?? '[]') as { id: string; owner?: string }[];

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.removeItem('capno:sessions:v1');
  window.localStorage.removeItem('capno:cloud-outbox:v1');
});
afterEach(() => {
  useControllerStore.getState().teardown();
  vi.useRealTimers();
});

it.each([
  ['a faculty account', { status: 'signed_in', user, profile: { displayName: '', role: 'faculty' } }, 'ana'],
  ['one whose role is not known yet', { status: 'signed_in', user, profile: { displayName: '', role: null } }, 'ana'],
  ['one that is still being looked up', { status: 'loading', user, profile: null }, 'ana'],
  ['a learner’s account', { status: 'signed_in', user, profile: { displayName: '', role: 'student' } }, undefined],
  ['nobody', { status: 'signed_out', user: null, profile: null }, undefined],
] as const)('ended with %s signed in', (_, auth, owner) => {
  useAuthStore.setState(auth);
  const store = useControllerStore.getState();
  store.loadScenario(BUILT_IN_SCENARIOS[0]);
  store.start();
  vi.advanceTimersByTime(2000);
  store.endAndArchive();
  expect(listSessions().map((s) => s.facultyId)).toEqual([owner]);
  expect(queue().map((op) => op.owner)).toEqual(owner ? [owner] : []);
});

it('one there was no room for is queued with the next that ends, still as its own account’s', () => {
  const as = (id: string) => useAuthStore.setState({ status: 'signed_in', user: { ...user, id }, profile: { displayName: '', role: 'faculty' } });
  const run = () => {
    const store = useControllerStore.getState();
    store.loadScenario(BUILT_IN_SCENARIOS[0]);
    store.start();
    vi.advanceTimersByTime(2000);
    store.endAndArchive();
  };
  const { setItem } = window.localStorage;
  window.localStorage.setItem = () => {
    throw new Error('full');
  };
  as('ana');
  run();
  window.localStorage.setItem = setItem;
  expect(queue()).toEqual([]);
  as('ben');
  run();
  expect(queue().map((op) => op.owner).sort()).toEqual(['ana', 'ben']);
});

const signIn = (id: string, role: 'faculty' | 'student' | null = 'faculty') =>
  useAuthStore.setState({ status: 'signed_in', user: { ...user, id }, profile: { displayName: '', role } });
const signOut = () => useAuthStore.setState({ status: 'signed_out', user: null, profile: null });

it.each([
  ['a colleague has signed in', () => signIn('ben'), ['ana'], ['ana']],
  ['it is signed out', signOut, ['ana'], ['ana']],
  ['its role turns out not to be faculty’s', () => signIn('ana', 'student'), [undefined], []],
])('started by one account, and by its end %s', (_, change, kept, queued) => {
  signIn('ana');
  const store = useControllerStore.getState();
  store.loadScenario(BUILT_IN_SCENARIOS[0]);
  store.start();
  vi.advanceTimersByTime(2000);
  store.pause();
  change();
  store.start();
  vi.advanceTimersByTime(2000);
  store.endAndArchive();
  expect(listSessions().map((s) => s.facultyId)).toEqual(kept);
  expect(queue().map((op) => op.owner)).toEqual(queued);
});

it('one set up by an account and started by another is the one’s who started it, and so is the next', () => {
  signIn('ana');
  const store = useControllerStore.getState();
  store.loadScenario(BUILT_IN_SCENARIOS[0]);
  signIn('ben');
  store.start();
  store.endAndArchive();
  store.loadScenario(BUILT_IN_SCENARIOS[1]);
  signIn('ana');
  store.start();
  store.endAndArchive();
  expect(listSessions().map((s) => s.facultyId).sort()).toEqual(['ana', 'ben']);
});

it('started with nobody signed in, it is for the account that ends it', () => {
  signOut();
  const store = useControllerStore.getState();
  store.loadScenario(BUILT_IN_SCENARIOS[0]);
  store.start();
  signIn('ana');
  store.endAndArchive();
  expect(listSessions().map((s) => s.facultyId)).toEqual(['ana']);
});

it('started by one account, reloaded, and brought back and ended by another', () => {
  vi.stubGlobal('sessionStorage', window.sessionStorage);
  signIn('ana');
  const scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension')!;
  const store = useControllerStore.getState();
  store.loadScenario(scenario, undefined, { ...caseFor(scenario)!, level: 'suggest' });
  store.start();
  vi.advanceTimersByTime(2000);
  keepRunForReload();
  store.teardown();
  signIn('ben');
  const back = resumable(scenario);
  expect(back).toBeTruthy();
  store.loadScenario(scenario, undefined, back!);
  store.start();
  vi.advanceTimersByTime(2000);
  store.endAndArchive();
  expect(listSessions().map((s) => s.facultyId)).toEqual(['ana']);
  expect(queue().map((op) => op.owner)).toEqual(['ana']);
});
