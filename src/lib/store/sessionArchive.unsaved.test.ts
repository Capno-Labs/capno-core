import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchivedSession } from '../engine/types';
import { printOf } from './archiveStamp';

/** A session whose record the device had no room for. */

const KEY = 'capno:sessions:v1';
const local = new Map<string, string>();
const tab = new Map<string, string>();
let localFull = false;
let tabFull = false;
/** How many characters of sessions each has room for. */
let localRoom = Infinity;
let tabRoom = Infinity;

/** How the page hears that another tab wrote the archive. */
let onStorage: ((event: { key: string; newValue: string | null }) => void) | undefined;

let archive: typeof import('./sessionArchive');
/** A fresh page in the same tab: its memory is gone, the storage is not. */
async function reload() {
  vi.resetModules();
  archive = await import('./sessionArchive');
}

const store = (items: Map<string, string>, full: (value: string) => boolean) =>
  new Proxy(
    {
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (full(v)) throw new Error('QuotaExceededError');
        items.set(k, v);
      },
      removeItem: (k: string) => void items.delete(k),
    },
    { ownKeys: () => [...items.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) },
  );

beforeEach(async () => {
  local.clear();
  tab.clear();
  localFull = tabFull = false;
  localRoom = tabRoom = Infinity;
  onStorage = undefined;
  vi.stubGlobal('window', { addEventListener: (_: string, told: typeof onStorage) => (onStorage = told), localStorage: store(local, (v) => localFull || v.length > localRoom), sessionStorage: store(tab, (v) => tabFull || v.length > tabRoom) });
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
    // The next one that is saved takes it along.
    expect(archive.archiveSession(session('B', 3))).toEqual({ ok: true, memoryOnly: false, alsoSaved: ['A'] });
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
    archive.updateSession('A', () => ({ learnerNames: ['Second Name'] }));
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
    archive.updateSession('A', () => ({ learnerNames: ['Second Name'] }));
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

  it('can save an old pending session after 60 newer ones', () => {
    for (let n = 0; n < 60; n++) archive.archiveSession({ ...session(`S${n}`, 5) } as ArchivedSession);
    localFull = true;
    archive.archiveSession(session('A', 1));
    localFull = false;
    expect(archive.saveUnsaved()).toEqual(['A']);
    expect(archive.unsaved('A')).toBeNull();
    expect(saved()).toHaveLength(61);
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

  it('waits for enough space for new and old vitals history together', () => {
    const history = [{ tSec: 0, vitals: 'h'.repeat(200) }];
    const recent = (id: string, minute: number) => ({ ...session(id, minute), history }) as unknown as ArchivedSession;
    for (let n = 0; n < 12; n++) archive.archiveSession(recent(`S${n}`, 5));
    localFull = true;
    archive.archiveSession(recent('A', 1));
    localFull = false;
    localRoom = local.get(KEY)!.length + 40;
    const before = local.get(KEY);
    expect(archive.saveUnsaved('A')).toEqual([]);
    expect(local.get(KEY)).toBe(before);
    expect(archive.unsaved('A')?.where).toBe('tab');
    localRoom = Infinity;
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

it('one that another tab saved and then deleted does not come back from a duplicate with changes', async () => {
  localFull = true;
  archive.archiveSession(session('A', 1, 'Changed Here'));
  const tell = (...list: ArchivedSession[]) => {
    localFull = false;
    local.set(KEY, JSON.stringify(list));
    onStorage?.({ key: KEY, newValue: local.get(KEY)! });
  };
  tell(session('A', 1, 'As Saved'));
  expect(archive.unsaved('A')?.kind).toBe('changed-elsewhere');
  tell();
  expect(archive.unsaved('A')?.kind).toBe('deleted-elsewhere');
  await reload();
  expect(archive.archiveSession(session('N', 2))).toEqual({ ok: true, memoryOnly: false });
  expect(saved()).toEqual(['N']);
});

describe('another run that came with the id of one that waits', () => {
  /** Imported in another tab, as this one hears of it, or before a reload. */
  const comes = (...list: ArchivedSession[]) => {
    localFull = false;
    local.set(KEY, JSON.stringify(list));
    onStorage?.({ key: KEY, newValue: local.get(KEY)! });
  };
  /** The same from a tab that had seen what this one wrote, and says so. */
  const comesKnowing = (...list: ArchivedSession[]) => {
    const stamps = 'capno:sessions-wrote:v1:';
    const mine = [...local.keys()].filter((k) => k.startsWith(stamps)).map((k) => [k.slice(stamps.length), 99]);
    const write = { n: 1, print: printOf(JSON.stringify(list)), saw: Object.fromEntries(mine) as object, maybe: {}, did: [] };
    local.set(`${stamps}other`, JSON.stringify({ at: Date.now(), wrote: [write] }));
    comes(...list);
  };
  const learners = () => (JSON.parse(local.get(KEY)!) as ArchivedSession[]).map((s) => s.learnerNames![0]);
  const first = session('A', 2, 'First Learner');
  const other = session('A', 1, 'Other Learner');

  it.each(['never saved', 'with changes'])('is listed beside it, and each is saved as its own: %s', (how) => {
    if (how === 'with changes') archive.archiveSession(session('A', 2, 'Before'));
    localFull = true;
    if (how === 'with changes') archive.updateSession('A', () => ({ learnerNames: ['First Learner'] }));
    else archive.archiveSession(first);
    comesKnowing(other);
    expect(archive.listSessions().map((s) => s.learnerNames![0]).sort()).toEqual(['First Learner', 'Other Learner']);
    const id = archive.idOfRun('A', first.endedAtIso);
    expect(id).not.toBe('A');
    expect(archive.idOfRun('A', other.endedAtIso)).toBe('A');
    expect(archive.getSession(id)?.snapshot.sessionId).toBe(id);
    expect(archive.unsaved(id)).toEqual({ kind: how === 'with changes' ? 'deleted-elsewhere' : 'new', where: 'tab' });
    expect(archive.unsaved('A')).toBeNull();
    expect(archive.saveUnsaved(id, { over: true })).toEqual([id]);
    expect(learners()).toEqual(['First Learner', 'Other Learner']);
    expect(archive.idOfRun('A', first.endedAtIso)).toBe(id);
  });

  it('one whose saved copy was deleted does not come back by itself', () => {
    archive.archiveSession(session('A', 2, 'Before'));
    localFull = true;
    archive.updateSession('A', () => ({ learnerNames: ['First Learner'] }));
    comesKnowing();
    expect(archive.unsaved('A')?.kind).toBe('deleted-elsewhere');
    comes(other);
    expect(archive.archiveSession(session('N', 3, 'Next Learner'))).toEqual({ ok: true, memoryOnly: false });
    expect(learners()).toEqual(['Next Learner', 'Other Learner']);
    const id = archive.idOfRun('A', first.endedAtIso);
    expect(archive.unsaved(id)?.kind).toBe('deleted-elsewhere');
    expect(archive.saveUnsaved(id, { over: true })).toEqual([id]);
    expect(learners()).toEqual(['Next Learner', 'First Learner', 'Other Learner']);
  });

  it.each(['hears of both', 'hears of it late'])('a duplicate of the tab with other changes %s: one session still, and the choice is asked', async (when) => {
    localFull = true;
    archive.archiveSession(first);
    const copyOfTab = new Map(tab);
    comes(other);
    const id = archive.idOfRun('A', first.endedAtIso);
    const late = when === 'hears of it late';
    if (late) archive.saveUnsaved();
    // The duplicate: the same tab storage, and a change of its own.
    const now = local.get(KEY)!;
    tab.clear();
    for (const [k, v] of copyOfTab) tab.set(k, v.replace('First Learner', 'Changed There'));
    await reload();
    expect(archive.idOfRun('A', first.endedAtIso)).toBe(id);
    if (!late) comes(...(JSON.parse(now) as ArchivedSession[]), { ...first, sessionId: id });
    expect(archive.saveUnsaved()).toEqual([]);
    expect(archive.unsaved(id)?.kind).toBe('changed-elsewhere');
    expect(learners().sort()).toEqual(['First Learner', 'Other Learner']);
  });

  it('many of them, ended at the same thousandth of a second, each get an id of their own', () => {
    localFull = true;
    const waiting = Array.from({ length: 40 }, (_, i) => ({
      ...session(`W${i}`, 1, `First ${i}`),
      endedAtIso: `2026-01-01T00:0${i % 10}:${10 + Math.floor(i / 10)}.123Z`,
    }));
    for (const one of waiting) archive.archiveSession(one);
    comes(...waiting.map((one, i) => ({ ...one, endedAtIso: '2025-01-01T00:00:00.000Z', learnerNames: [`Other ${i}`] })));
    const moved = waiting.map((one) => archive.idOfRun(one.sessionId, one.endedAtIso));
    expect(new Set(moved).size).toBe(40);
    archive.deleteSession(moved[0]);
    expect(archive.listSessions()).toHaveLength(79);
    expect(archive.getSession(moved[1])?.learnerNames).toEqual(['First 1']);
  });

  it('is followed when its new id is taken as well, and back again', () => {
    localFull = true;
    archive.archiveSession(first);
    comes(other);
    const seen = new Set(['A']);
    for (let n = 0; n < 3; n++) {
      const id = archive.idOfRun('A', first.endedAtIso);
      expect(seen).not.toContain(id);
      seen.add(id);
      expect(archive.getSession(id)?.learnerNames).toEqual(['First Learner']);
      localFull = true;
      comes(other, { ...other, sessionId: id });
    }
  });

  it('deleting either leaves the other', async () => {
    for (const mine of [true, false]) {
      local.clear();
      tab.clear();
      await reload();
      localFull = true;
      archive.archiveSession(first);
      comes(other);
      archive.deleteSession(mine ? archive.idOfRun('A', first.endedAtIso) : 'A');
      expect(archive.listSessions().map((s) => s.learnerNames![0])).toEqual([mine ? 'Other Learner' : 'First Learner']);
    }
  });

  it('a tab with little room keeps it, through a reload too', async () => {
    localFull = true;
    archive.archiveSession(first);
    tabRoom = tab.get('capno:sessions-unsaved:v1')!.length + 100;
    comes(other);
    const id = archive.idOfRun('A', first.endedAtIso);
    expect(archive.unsaved(id)).toEqual({ kind: 'new', where: 'tab' });
    await reload();
    expect(archive.getSession(id)?.learnerNames).toEqual(['First Learner']);
    expect(archive.getSession('A')?.learnerNames).toEqual(['Other Learner']);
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
    archive.updateSession('A', () => ({ learnerNames: ['A name much longer than the room that is left'] }));
    expect(archive.unsaved('A')?.where).toBe('page');
    expect(archive.getSession('A')?.learnerNames?.[0]).toMatch(/^A name/);
    await reload();
    expect(archive.getSession('A')?.learnerNames).toEqual(['Test Learner']);
  });

  it('leaves the room a live run needs to be kept for a reload', async () => {
    const { ROOM_FOR_A_RUN } = await import('./unsavedSessions');
    localFull = true;
    archive.archiveSession(session('A', 1));
    const one = tab.get('capno:sessions-unsaved:v1')!.length;
    tabRoom = 2 * one + ROOM_FOR_A_RUN - 10;
    archive.archiveSession(session('B', 2));
    expect(archive.unsaved('B')?.where).toBe('page');
    // A change to one the tab has may use it: it is little, and else lost.
    archive.updateSession('A', () => ({ learnerNames: ['Changed here'] }));
    expect(archive.unsaved('A')?.where).toBe('tab');
    tabRoom = 3 * one + ROOM_FOR_A_RUN;
    (await import('./unsavedSessions')).holdInTab();
    expect(archive.unsaved('B')?.where).toBe('tab');
    expect(tab.get('capno:sessions-unsaved:v1')).not.toMatch(/\s$/);
  });

  it('keeps every one it had when a change to one of them does not fit', async () => {
    localFull = true;
    archive.archiveSession(session('A', 1));
    archive.archiveSession(session('B', 2));
    tabRoom = tab.get('capno:sessions-unsaved:v1')!.length + 10;
    archive.updateSession('A', () => ({ learnerNames: ['A name much longer than the room that is left'] }));
    expect(archive.unsaved('A')?.where).toBe('page');
    expect(archive.unsaved('B')?.where).toBe('tab');
    await reload();
    expect(ids(archive.listSessions())).toEqual(['B', 'A']);
    expect(archive.getSession('A')?.learnerNames).toEqual(['Test Learner']);
  });

  it('gives back the room a page that died was only trying', async () => {
    localFull = true;
    archive.archiveSession(session('A', 1));
    const text = tab.get('capno:sessions-unsaved:v1')!;
    tab.set('capno:sessions-unsaved:v1', text + ' '.repeat(1000));
    await reload();
    expect(ids(archive.listSessions())).toEqual(['A']);
    expect(tab.get('capno:sessions-unsaved:v1')).toBe(text);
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
    archive.updateSession('A', () => ({ learnerNames: ['Changed here'] }));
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

describe('a duplicate of the tab, which has the unsaved session too', () => {
  const there = (list: ArchivedSession[], heard = false) => {
    local.set(KEY, JSON.stringify(list));
    if (heard) onStorage!({ key: KEY, newValue: local.get(KEY)! });
  };
  beforeEach(() => {
    archive.archiveSession(session('Z', 0));
    localFull = true;
    archive.archiveSession(session('A', 1));
    localFull = false;
  });

  it('saved there and deleted there, it does not come back from here, looked at in between or only heard of', async () => {
    for (const heard of [false, true]) {
      there([session('A', 1), session('Z', 0)], heard);
      if (!heard) expect(archive.unsaved('A')).toBeNull();
      there([session('Z', 0)]);
      expect(archive.unsaved('A')).toBeNull();
      expect(archive.deleteSession('Z')).toEqual([]);
      expect(saved()).toEqual([]);
      await reload();
      expect(archive.listSessions()).toEqual([]);
      localFull = true;
      archive.archiveSession(session('A', 1));
      localFull = false;
    }
  });

  it('saved there and changed there, the older one here asks nothing', () => {
    there([session('A', 1), session('Z', 0)], true);
    there([session('A', 1, 'Changed there'), session('Z', 0)]);
    expect(archive.unsaved('A')).toBeNull();
    expect(archive.getSession('A')?.learnerNames).toEqual(['Changed there']);
  });

  it('exported here and imported there, it is the same one, whatever the order of its fields', () => {
    const { sessionId, ...rest } = session('A', 1);
    there([{ ...rest, sessionId } as ArchivedSession, session('Z', 0)]);
    expect(archive.unsaved('A')).toBeNull();
  });

  it('a saved copy whose history was dropped to make room is still the one it was put aside from', () => {
    const history = [{ tSec: 0 }] as unknown as ArchivedSession['history'];
    archive.saveUnsaved();
    there([{ ...session('A', 1), history }]);
    localFull = true;
    archive.updateSession('A', () => ({ learnerNames: ['Changed here'] }));
    localFull = false;
    there([session('A', 1)]);
    expect(archive.unsaved('A')?.kind).toBe('changes');
    expect(archive.saveUnsaved()).toEqual(['A']);
    expect(archive.getSession('A')).toMatchObject({ learnerNames: ['Changed here'], history });
  });
});

describe('a change to an old session', () => {
  it('keeps the original and the pending edit when the change does not fit', () => {
    for (let n = 0; n < 30; n++) archive.archiveSession(session(`S${n}`, 5));
    localRoom = local.get(KEY)!.length;
    archive.updateSession('S0', () => ({ learnerNames: ['A longer name than before'] }));
    expect(archive.getSession('S0')?.learnerNames).toEqual(['A longer name than before']);
    expect(archive.unsaved('S0')?.kind).toBe('changes');
    expect(saved()).toHaveLength(30);
  });
});
