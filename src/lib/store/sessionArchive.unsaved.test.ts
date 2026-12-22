import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchivedSession } from '../engine/types';

/** A session whose record the device had no room for. */

const KEY = 'capno:sessions:v1';
const local = new Map<string, string>();
const tab = new Map<string, string>();
let localFull = false;
let tabFull = false;

let archive: typeof import('./sessionArchive');
/** A fresh page in the same tab: its memory is gone, the storage is not. */
async function reload() {
  vi.resetModules();
  archive = await import('./sessionArchive');
}

const store = (items: Map<string, string>, full: () => boolean) => ({
  getItem: (k: string) => items.get(k) ?? null,
  setItem: (k: string, v: string) => {
    if (full()) throw new Error('QuotaExceededError');
    items.set(k, v);
  },
  removeItem: (k: string) => void items.delete(k),
});

beforeEach(async () => {
  local.clear();
  tab.clear();
  localFull = tabFull = false;
  vi.stubGlobal('window', { localStorage: store(local, () => localFull), sessionStorage: store(tab, () => tabFull) });
  await reload();
});
afterEach(() => vi.unstubAllGlobals());

const session = (sessionId: string, minute: number, learner = 'Test Learner'): ArchivedSession =>
  ({ sessionId, endedAtIso: `2026-01-01T00:0${minute}:00.000Z`, learnerNames: [learner] }) as unknown as ArchivedSession;
const ids = (list: ArchivedSession[]) => list.map((s) => s.sessionId);
const saved = () => ids(JSON.parse(local.get(KEY) ?? '[]') as ArchivedSession[]);

describe('a session the device had no room for', () => {
  it('says so, and is still there after a reload', async () => {
    localFull = true;
    expect(archive.archiveSession(session('A', 1))).toEqual({ ok: false, memoryOnly: true });
    expect(archive.unsaved('A')).toBe('tab');
    await reload();
    expect(archive.getSession('A')?.learnerNames).toEqual(['Test Learner']);
    expect(archive.unsaved('A')).toBe('tab');
    expect(ids(archive.listSessions())).toEqual(['A']);
  });

  it('is saved once there is room, once, in its place by time', async () => {
    archive.archiveSession(session('old', 1));
    localFull = true;
    archive.archiveSession(session('A', 2));
    expect(archive.saveUnsaved()).toBe(false);
    expect(archive.unsaved('A')).toBe('tab');
    localFull = false;
    archive.archiveSession(session('B', 3));
    expect(archive.saveUnsaved()).toBe(true);
    expect(archive.saveUnsaved()).toBe(true);
    expect(saved()).toEqual(['B', 'A', 'old']);
    expect(archive.unsaved('A')).toBeNull();
    await reload();
    expect(ids(archive.listSessions())).toEqual(['B', 'A', 'old']);
    expect(archive.unsaved('A')).toBeNull();
  });

  it('is saved by itself when a debrief is deleted to make room', () => {
    archive.archiveSession(session('old', 1));
    localFull = true;
    archive.archiveSession(session('A', 2));
    localFull = false;
    archive.deleteSession('old');
    expect(saved()).toEqual(['A']);
    expect(archive.unsaved('A')).toBeNull();
  });

  it('keeps what is changed in the debrief, before it is saved and after', async () => {
    localFull = true;
    archive.archiveSession(session('A', 1));
    archive.updateSession('A', { learnerNames: ['Second Name'] });
    await reload();
    expect(archive.getSession('A')?.learnerNames).toEqual(['Second Name']);
    localFull = false;
    archive.saveUnsaved();
    await reload();
    expect(archive.getSession('A')?.learnerNames).toEqual(['Second Name']);
  });

  it('a change that could not be saved to a saved one is not lost by a reload', async () => {
    archive.archiveSession(session('A', 1));
    localFull = true;
    archive.updateSession('A', { learnerNames: ['Second Name'] });
    await reload();
    expect(archive.getSession('A')?.learnerNames).toEqual(['Second Name']);
    expect(ids(archive.listSessions())).toEqual(['A']);
  });

  it('does not come back once deleted', async () => {
    localFull = true;
    archive.archiveSession(session('A', 1));
    archive.deleteSession('A');
    await reload();
    expect(archive.listSessions()).toEqual([]);
  });

  it('says when not even the tab could keep it', async () => {
    localFull = tabFull = true;
    archive.archiveSession(session('A', 1));
    expect(archive.unsaved('A')).toBe('page');
    expect(archive.getSession('A')).toBeDefined();
    await reload();
    expect(archive.getSession('A')).toBeUndefined();
  });

  it('is not dropped for being old when the archive is cut down to fit', () => {
    for (let n = 0; n < 60; n++) archive.archiveSession({ ...session(`S${n}`, 5) } as ArchivedSession);
    localFull = true;
    archive.archiveSession(session('A', 1));
    localFull = false;
    expect(archive.saveUnsaved()).toBe(false);
    expect(archive.unsaved('A')).toBe('tab');
    archive.deleteSession('S59');
    expect(saved()).toHaveLength(50);
    expect(saved()).toContain('A');
  });

  it('two of them are two, each its own', async () => {
    localFull = true;
    archive.archiveSession(session('A', 1, 'First Learner'));
    archive.archiveSession(session('B', 2, 'Next Learner'));
    await reload();
    localFull = false;
    archive.saveUnsaved();
    expect(saved()).toEqual(['B', 'A']);
    expect(archive.getSession('A')?.learnerNames).toEqual(['First Learner']);
    expect(archive.getSession('B')?.learnerNames).toEqual(['Next Learner']);
  });
});
