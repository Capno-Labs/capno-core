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
import { pushSaved } from '../cloud/saveUnsaved';
import { claimSession, mayClaim } from '../cloud/sessionCloud';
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

const RULES = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension')!;
const load = (rules: boolean) =>
  useControllerStore.getState().loadScenario(RULES, undefined, rules ? { ...caseFor(RULES)!, level: 'suggest' } : undefined);
const START = {
  Start: () => useControllerStore.getState().start(),
  'an event': () => useControllerStore.getState().triggerEvent(RULES.events[0].id),
  'a mark': () => useControllerStore.getState().markAction(RULES.expectedActions[0].id, 'done'),
};
const EVERY_START = [false, true].flatMap((rules) => (Object.keys(START) as (keyof typeof START)[]).map((by) => ({ by, rules })));

it.each(EVERY_START)('started by $by (rules: $rules), it is for the account that did, not the one that set it up or ends it', ({ by, rules }) => {
  signIn('cleo');
  load(rules);
  const store = useControllerStore.getState();
  store.setVital('hr', 90);
  store.addNote('Set up');
  // With rules, taking a mark back does not start the case.
  if (rules) store.markAction(RULES.expectedActions[0].id, 'pending');
  vi.advanceTimersByTime(1000);
  expect(useControllerStore.getState().startedBy).toBeUndefined();
  signIn('ana');
  START[by]();
  signIn('ben');
  vi.advanceTimersByTime(1000);
  expect(useControllerStore.getState().snapshot?.status).toBe('running');
  store.pause();
  START[by]();
  vi.advanceTimersByTime(1000);
  store.endAndArchive();
  expect(listSessions().map((s) => s.facultyId)).toEqual(['ana']);
  expect(queue().map((op) => op.owner)).toEqual(['ana']);
});

it('an attempt thrown away says nothing of the next', () => {
  signIn('ana');
  load(false);
  START['a mark']();
  useControllerStore.getState().reset();
  signIn('ben');
  START['an event']();
  useControllerStore.getState().endAndArchive();
  expect(listSessions().map((s) => s.facultyId)).toEqual(['ben']);
});

/** Run signed out, and ended with Ana signed in. */
const unknown = () => {
  signOut();
  load(false);
  START['a mark']();
  signIn('ana');
  useControllerStore.getState().addNote('Feedback');
  useControllerStore.getState().endAndArchive();
  const [session] = listSessions();
  return session;
};

it('started with nobody signed in, it is nobody’s until somebody says so', () => {
  const session = unknown();
  expect([session.facultyId, queue()]).toEqual([undefined, []]);
  // Nor does a change to it, or saving it late, say so.
  pushSaved([session.sessionId]);
  expect(queue()).toEqual([]);
  expect(mayClaim(session)).toBe('ana');
  expect(claimSession(session, 'ana')?.facultyId).toBe('ana');
  expect(queue().map((op) => op.owner)).toEqual(['ana']);
  // Said once.
  signIn('ben');
  expect(mayClaim(listSessions()[0])).toBeNull();
  expect(claimSession(session, 'ben')).toBeNull();
  expect([listSessions()[0].facultyId, queue().map((op) => op.owner)]).toEqual(['ana', ['ana']]);
});

it('what one account was asked, another does not answer, and not of another run', () => {
  const session = unknown();
  signIn('ben');
  expect(claimSession(session, 'ana')).toBeNull();
  signIn('ana');
  expect(claimSession({ ...session, endedAtIso: '2026-01-01T00:00:00.000Z' }, 'ana')).toBeNull();
  signIn('ana', 'student');
  expect(mayClaim(session)).toBeNull();
  signOut();
  expect(claimSession(session, 'ana')).toBeNull();
  expect([listSessions()[0].facultyId, queue()]).toEqual([undefined, []]);
});

it('started with nobody signed in and brought back after a reload, it is still nobody’s', () => {
  vi.stubGlobal('sessionStorage', window.sessionStorage);
  signOut();
  load(true);
  START.Start();
  vi.advanceTimersByTime(2000);
  keepRunForReload();
  useControllerStore.getState().teardown();
  signIn('ben');
  useControllerStore.getState().loadScenario(RULES, undefined, resumable(RULES)!);
  START.Start();
  useControllerStore.getState().endAndArchive();
  expect([listSessions()[0].facultyId, queue()]).toEqual([undefined, []]);
});

it('only set up, reloaded, and started by another, it is for the other', () => {
  vi.stubGlobal('sessionStorage', window.sessionStorage);
  signIn('ana');
  load(true);
  useControllerStore.getState().addNote('Set up');
  keepRunForReload();
  useControllerStore.getState().teardown();
  signIn('ben');
  useControllerStore.getState().loadScenario(RULES, undefined, resumable(RULES)!);
  START['an event']();
  useControllerStore.getState().endAndArchive();
  expect(listSessions().map((s) => s.facultyId)).toEqual(['ben']);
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
