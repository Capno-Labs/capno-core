import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';

/** A run that ends is kept with the account signed in at its end, which is
 *  whose upload it is, whoever has the device by the time it is sent. */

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
import { useControllerStore } from './controllerStore';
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
