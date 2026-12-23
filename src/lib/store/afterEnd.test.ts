import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ArchivedSession } from '../engine/types';

/** What is written on the run screen after the case has ended by itself:
 *  into the record of that run and no other's, on this device and in what is
 *  sent to the institution's archive. */

const queued = vi.hoisted(() => [] as string[]);
vi.mock('../cloud/outbox', async (original) => ({
  ...(await original<typeof import('../cloud/outbox')>()),
  uploadsAs: () => 'ana',
  enqueue: (_kind: string, id: string) => void queued.push(id),
  drain: async () => {},
}));
const said = vi.hoisted(() => [] as string[]);
vi.mock('./toastStore', () => ({ toast: (text: string) => void said.push(text) }));

const stored = (items: Map<string, string>) => ({
  getItem: (k: string) => items.get(k) ?? null,
  setItem: (k: string, v: string) => void items.set(k, v),
  removeItem: (k: string) => void items.delete(k),
});
const KEY = 'capno:sessions:v1';
const local = new Map<string, string>();
vi.stubGlobal('window', { localStorage: stored(local), sessionStorage: stored(new Map()) });
import { amendEnded, endedRecord } from './afterEnd';
import { useControllerStore } from './controllerStore';

const run = (minute: number, learner: string) =>
  ({
    sessionId: 'ABCD',
    endedAtIso: `2026-01-01T00:0${minute}:00.000Z`,
    facultyId: 'ana',
    learnerNames: [learner],
    snapshot: { sessionId: 'ABCD', notes: [], actions: [] },
  }) as unknown as ArchivedSession;
const has = (...list: ArchivedSession[]) => local.set(KEY, JSON.stringify(list));
const late = { kind: 'add-note', note: { t: 2, text: 'Late', postHoc: true } } as const;

beforeEach(() => {
  queued.length = said.length = 0;
  useControllerStore.setState({ sessionId: 'ABCD', archivedEndIso: run(1, '').endedAtIso });
});
afterEach(() => local.clear());

it('goes into its own record, and that is sent', () => {
  has(run(1, 'First Learner'));
  expect(amendEnded(late)?.snapshot.notes).toEqual([late.note]);
  expect(endedRecord()?.snapshot.notes).toEqual([late.note]);
  expect(queued).toEqual(['ABCD']);
  expect(said).toEqual([]);
});

it('of a run nobody has said is theirs goes into its record, and is not sent as anybody’s', () => {
  has({ ...run(1, 'First Learner'), facultyId: undefined });
  expect(amendEnded(late)?.snapshot.notes).toEqual([late.note]);
  expect(queued).toEqual([]);
});

it.each([
  ['deleted', []],
  ['deleted, with another run under its id', [run(2, 'Second Learner')]],
])('changes and sends nothing when its record was %s', (_, list) => {
  has(...list);
  const before = local.get(KEY);
  expect(amendEnded(late)).toBeNull();
  expect(endedRecord()).toBeUndefined();
  expect(local.get(KEY)).toBe(before);
  expect(queued).toEqual([]);
  expect(said).toEqual([expect.stringMatching(/^Not saved: the case has ended/)]);
});

it('is no part of a run that has not been kept', () => {
  has(run(1, 'First Learner'));
  useControllerStore.setState({ archivedEndIso: null });
  expect(amendEnded(late)).toBeNull();
  expect(queued).toEqual([]);
});
