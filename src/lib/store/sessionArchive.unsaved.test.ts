import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchivedSession } from '../engine/types';

/** A session whose record the device had no room for. */

const KEY = 'capno:sessions:v1';
const local = new Map<string, string>();
const tab = new Map<string, string>();
let localFull = false;
let tabFull = false;
/** How many characters of sessions each has room for. */
let localRoom = Infinity;
let tabRoom = Infinity;

let archive: typeof import('./sessionArchive');
/** A fresh page in the same tab: its memory is gone, the storage is not. */
async function reload() {
  vi.resetModules();
  archive = await import('./sessionArchive');
}

const store = (items: Map<string, string>, full: (value: string) => boolean) => ({
  getItem: (k: string) => items.get(k) ?? null,
  setItem: (k: string, v: string) => {
    if (full(v)) throw new Error('QuotaExceededError');
    items.set(k, v);
  },
  removeItem: (k: string) => void items.delete(k),
});

beforeEach(async () => {
  local.clear();
  tab.clear();
  localFull = tabFull = false;
  localRoom = tabRoom = Infinity;
  vi.stubGlobal('window', { localStorage: store(local, (v) => localFull || v.length > localRoom), sessionStorage: store(tab, (v) => tabFull || v.length > tabRoom) });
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
    expect(archive.unsaved('A')).toEqual({ kind: 'new', where: 'tab' });
    await reload();
    expect(archive.getSession('A')?.learnerNames).toEqual(['Test Learner']);
    expect(archive.unsaved('A')).toEqual({ kind: 'new', where: 'tab' });
    expect(ids(archive.listSessions())).toEqual(['A']);
  });

  it('is saved once there is room, once, in its place by time', async () => {
    archive.archiveSession(session('old', 1));
    localFull = true;
    archive.archiveSession(session('A', 2));
    expect(archive.saveUnsaved()).toEqual([]);
    expect(archive.unsaved('A')).toEqual({ kind: 'new', where: 'tab' });
    localFull = false;
    archive.archiveSession(session('B', 3));
    expect(archive.saveUnsaved()).toEqual(['A']);
    expect(archive.saveUnsaved()).toEqual([]);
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
    expect(archive.deleteSession('old')).toEqual(['A']);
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
    expect(archive.unsaved('A')).toEqual({ kind: 'new', where: 'page' });
    expect(archive.getSession('A')).toBeDefined();
    await reload();
    expect(archive.getSession('A')).toBeUndefined();
  });

  it('is not dropped for being old when the archive is cut down to fit', () => {
    for (let n = 0; n < 60; n++) archive.archiveSession({ ...session(`S${n}`, 5) } as ArchivedSession);
    localFull = true;
    archive.archiveSession(session('A', 1));
    localFull = false;
    expect(archive.saveUnsaved()).toEqual([]);
    expect(archive.unsaved('A')).toEqual({ kind: 'new', where: 'tab' });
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

  it('keeps its own vitals history and inputs when older ones give theirs up for it', () => {
    const history = [{ tSec: 0, vitals: 'h'.repeat(200) }];
    const recent = (id: string, minute: number) => ({ ...session(id, minute), history }) as unknown as ArchivedSession;
    localFull = true;
    archive.archiveSession(recent('A', 1));
    localFull = false;
    for (let n = 0; n < 12; n++) archive.archiveSession(recent(`S${n}`, 5));
    localRoom = local.get(KEY)!.length + 40;
    expect(archive.saveUnsaved('A')).toEqual(['A']);
    expect(archive.getSession('A')?.history).toEqual(history);
    expect(saved()).toHaveLength(13);
  });

  it('saves those there is room for, the one asked for first', () => {
    localFull = true;
    archive.archiveSession(session('A', 1));
    archive.archiveSession(session('B', 2));
    localFull = false;
    localRoom = JSON.stringify([session('A', 1)]).length + 5;
    expect(archive.saveUnsaved('A')).toEqual(['A']);
    expect(archive.unsaved('A')).toBeNull();
    expect(archive.unsaved('B')).toEqual({ kind: 'new', where: 'tab' });
  });

  it('one that is saved does not cost another just saved its place', () => {
    for (let n = 0; n < 24; n++) archive.archiveSession(session(`S${n}`, 5));
    localFull = true;
    archive.archiveSession(session('A', 1));
    archive.archiveSession(session('B', 2));
    localFull = false;
    localRoom = local.get(KEY)!.length + JSON.stringify(session('A', 1)).length + 5;
    expect(archive.saveUnsaved('A')).toEqual(['A']);
    expect(saved()).toContain('A');
    expect(archive.unsaved('B')?.kind).toBe('new');
  });

  it('is saved with an import, and not lost by one', async () => {
    localFull = true;
    archive.archiveSession(session('A', 1));
    expect(archive.replaceAllSessions([session('I', 3), ...archive.listSessions()])).toBe(false);
    expect(archive.unsaved('A')).toEqual({ kind: 'new', where: 'tab' });
    localFull = false;
    expect(archive.replaceAllSessions([session('I', 3), ...archive.listSessions()])).toBe(true);
    expect(saved()).toEqual(['I', 'A']);
    expect(archive.unsaved('A')).toBeNull();
    expect(tab.size).toBe(0);
    await reload();
    expect(archive.unsaved('A')).toBeNull();
  });

  it('is not read from a tab whose storage holds something else', async () => {
    for (const bad of ['[null]', '[{"session":null}]', '{}', 'null', 'not json', '[{"session":{"sessionId":"X"}}]']) {
      tab.set('capno:sessions-unsaved:v1', bad);
      await reload();
      expect(archive.listSessions(), bad).toEqual([]);
      expect(archive.archiveSession(session('A', 1)), bad).toEqual({ ok: true, memoryOnly: false });
      archive.deleteSession('A');
    }
  });
});

describe('when the tab has little room either', () => {
  it('keeps those that fit, the ones it had first', async () => {
    localFull = true;
    archive.archiveSession(session('A', 1));
    tabRoom = tab.get('capno:sessions-unsaved:v1')!.length + 10;
    archive.archiveSession(session('B', 2));
    expect(archive.unsaved('A')?.where).toBe('tab');
    expect(archive.unsaved('B')?.where).toBe('page');
    await reload();
    expect(ids(archive.listSessions())).toEqual(['A']);
  });

  it('keeps a session as it was when only its latest change does not fit', async () => {
    localFull = true;
    archive.archiveSession(session('A', 1));
    tabRoom = tab.get('capno:sessions-unsaved:v1')!.length + 10;
    archive.updateSession('A', { learnerNames: ['A name much longer than the room that is left'] });
    expect(archive.unsaved('A')?.where).toBe('page');
    expect(archive.getSession('A')?.learnerNames?.[0]).toMatch(/^A name/);
    await reload();
    expect(archive.getSession('A')?.learnerNames).toEqual(['Test Learner']);
  });

  it('does not bring back one that was let go when the other does not fit', async () => {
    localFull = true;
    archive.archiveSession(session('A', 1));
    tabRoom = tab.get('capno:sessions-unsaved:v1')!.length;
    archive.archiveSession(session('B', 2, 'A learner with a longer name'));
    archive.deleteSession('A');
    await reload();
    expect(archive.listSessions()).toEqual([]);
  });

  it('holds it once something else has given up its room', async () => {
    localFull = tabFull = true;
    archive.archiveSession(session('A', 1));
    tabFull = false;
    (await import('./unsavedSessions')).holdInTab();
    expect(archive.unsaved('A')?.where).toBe('tab');
    await reload();
    expect(archive.getSession('A')).toBeDefined();
  });
});

describe('another tab', () => {
  /** What another tab does: it shares the archive and has its own tab storage. */
  const other = (change: (list: ArchivedSession[]) => ArchivedSession[]) =>
    local.set(KEY, JSON.stringify(change(JSON.parse(local.get(KEY) ?? '[]') as ArchivedSession[])));
  const renamed = (name: string) => (list: ArchivedSession[]) => list.map((s) => (s.sessionId === 'A' ? { ...s, learnerNames: [name] } : s));

  beforeEach(() => {
    archive.archiveSession(session('A', 1));
    archive.archiveSession(session('Z', 0));
    localFull = true;
    archive.updateSession('A', { learnerNames: ['Changed here'] });
    localFull = false;
  });

  it('a change that failed to be saved says so, apart from a session that was never saved', () => {
    expect(archive.unsaved('A')).toEqual({ kind: 'changes', where: 'tab' });
    expect(archive.saveUnsaved('A')).toEqual(['A']);
    expect(archive.getSession('A')?.learnerNames).toEqual(['Changed here']);
  });

  it('what it changed since is not written over by itself; the instructor chooses', () => {
    other(renamed('Changed there'));
    expect(archive.unsaved('A')?.kind).toBe('changed-elsewhere');
    expect(archive.saveUnsaved('A')).toEqual([]);
    expect(archive.deleteSession('Z')).toEqual([]);
    expect(JSON.parse(local.get(KEY)!)[0].learnerNames).toEqual(['Changed there']);
    expect(archive.replaceAllSessions([session('I', 3), ...archive.listSessions()])).toBe(true);
    expect(saved()).toEqual(['I', 'A']);
    expect(JSON.parse(local.get(KEY)!)[1].learnerNames).toEqual(['Changed there']);
    expect(archive.unsaved('A')?.kind).toBe('changed-elsewhere');
    expect(archive.saveUnsaved('A', { over: true })).toEqual(['A']);
    expect(archive.unsaved('A')).toBeNull();
    expect(archive.getSession('A')?.learnerNames).toEqual(['Changed here']);
    expect(saved()).toEqual(['I', 'A']);
  });

  it('or its copy is taken, and this one let go', async () => {
    other(renamed('Changed there'));
    archive.dropUnsaved('A');
    expect(archive.getSession('A')?.learnerNames).toEqual(['Changed there']);
    await reload();
    expect(archive.getSession('A')?.learnerNames).toEqual(['Changed there']);
    expect(archive.unsaved('A')).toBeNull();
  });

  it('what it deleted does not come back by itself', () => {
    other((list) => list.filter((s) => s.sessionId !== 'A'));
    expect(archive.unsaved('A')?.kind).toBe('deleted-elsewhere');
    archive.saveUnsaved('A');
    archive.deleteSession('Z');
    archive.replaceAllSessions([session('I', 3), ...archive.listSessions()]);
    expect(saved()).toEqual(['I']);
    expect(archive.saveUnsaved('A', { over: true })).toEqual(['A']);
  });

  it('the same copy saved there is saved here too', () => {
    other(renamed('Changed here'));
    expect(archive.unsaved('A')).toBeNull();
    other(renamed('Changed there'));
    archive.deleteSession('Z');
    expect(JSON.parse(local.get(KEY)!)[0].learnerNames).toEqual(['Changed there']);
  });
});

describe('a change to an old session', () => {
  it('does not cost the session its place when the archive is cut down to fit', () => {
    for (let n = 0; n < 30; n++) archive.archiveSession(session(`S${n}`, 5));
    localRoom = local.get(KEY)!.length;
    archive.updateSession('S0', { learnerNames: ['A longer name than before'] });
    expect(archive.getSession('S0')?.learnerNames).toEqual(['A longer name than before']);
    expect(archive.unsaved('S0')?.kind).toBe('changes');
    expect(saved()).toHaveLength(30);
  });
});
