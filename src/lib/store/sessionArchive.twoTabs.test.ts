import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchivedSession } from '../engine/types';

/**
 * Two tabs of this app that write the archive at the same moment. What one
 * writes reaches the other a little later, so each can write the list as it
 * was without the other's change; the browser keeps the last. Here that
 * "later" is `settle()`: until then each tab sees only its own writes.
 */

const KEY = 'capno:sessions:v1';
type Archive = typeof import('./sessionArchive');

let writes: { by: Tab; key: string; value: string | null }[] = [];
let room = Infinity;

class Tab {
  seen = new Map<string, string>();
  heard: ((event: Partial<StorageEvent>) => void)[] = [];
  archive!: Archive;
  window = {
    localStorage: new Proxy(
      {
        getItem: (key: string) => this.seen.get(key) ?? null,
        setItem: (key: string, value: string) => {
          if (value.length > room) throw new Error('QuotaExceededError');
          this.seen.set(key, value);
          writes.push({ by: this, key, value });
        },
        removeItem: (key: string) => {
          if (this.seen.delete(key)) writes.push({ by: this, key, value: null });
        },
      },
      { ownKeys: () => [...this.seen.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) },
    ),
    sessionStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
    addEventListener: (_: string, listener: (event: Partial<StorageEvent>) => void) => void this.heard.push(listener),
  };

  async open() {
    vi.resetModules();
    vi.stubGlobal('window', this.window);
    this.archive = await import('./sessionArchive');
  }
  do<T>(act: (archive: Archive) => T): T {
    vi.stubGlobal('window', this.window);
    return act(this.archive);
  }
}

let a: Tab;
let b: Tab;

/** Every write reaches the other tab, in the order the browser has them. A
 *  tab with a later write of its own to the same name keeps seeing that. */
function settle() {
  for (let turns = 0; writes.length > 0; turns += 1) {
    if (turns > 200) throw new Error('the two tabs never agree');
    const { by, key, value } = writes.shift()!;
    const other = by === a ? b : a;
    if (!writes.some((w) => w.by === other && w.key === key)) {
      if (value === null) other.seen.delete(key);
      else other.seen.set(key, value);
    }
    other.do(() => other.heard.forEach((listener) => listener({ key, newValue: value })));
  }
}

const record = (sessionId: string, minute = 0, learner?: string): ArchivedSession =>
  ({
    sessionId,
    scenario: { id: 'case', title: 'Case' },
    snapshot: { sessionId, notes: [], log: [], actions: [] },
    endedAtIso: new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString(),
    score: { earned: 0, possible: 0 },
    ...(learner ? { learnerNames: [learner] } : {}),
  }) as unknown as ArchivedSession;

const named = (name: string) => () => ({ learnerNames: [name] });
const ids = (tab: Tab) => tab.do((archive) => archive.listSessions().map((s) => s.sessionId).sort());
const nameOf = (tab: Tab, id: string) => tab.do((archive) => archive.getSession(id)?.learnerNames?.[0]);
const both = <T,>(read: (tab: Tab) => T) => {
  expect(read(a)).toEqual(read(b));
  return read(a);
};

beforeEach(async () => {
  vi.useFakeTimers({ now: Date.UTC(2026, 0, 2) });
  writes = [];
  room = Infinity;
  a = new Tab();
  b = new Tab();
  await a.open();
  await b.open();
  a.do((archive) => ['OLD1', 'OLD2'].forEach((id, i) => archive.archiveSession(record(id, i))));
  settle();
  vi.advanceTimersByTime(60_000);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('two tabs that write at the same moment', () => {
  const edit = () => a.do((archive) => archive.updateSession('OLD1', named('Edited')));
  const end = () => b.do((archive) => archive.archiveSession(record('NEW1', 9)));
  const remove = () => a.do((archive) => archive.deleteSession('OLD1'));
  const bring = () => a.do((archive) => archive.replaceAllSessions([...archive.listSessions(), record('IMP1', 5), record('IMP2', 6)]));

  it.each([
    ['an edit, then a run that ends', [edit, end]],
    ['a run that ends, then an edit', [end, edit]],
  ])('keep both: %s', (_, acts) => {
    acts.forEach((act) => act());
    settle();
    expect(both(ids)).toEqual(['NEW1', 'OLD1', 'OLD2']);
    expect(both((tab) => nameOf(tab, 'OLD1'))).toBe('Edited');
    expect(both((tab) => tab.do((archive) => archive.listUnsaved()))).toEqual([]);
  });

  it.each([
    ['a deletion, then a run that ends', [remove, end]],
    ['a run that ends, then a deletion', [end, remove]],
  ])('keep the one and stay without the other: %s', (_, acts) => {
    acts.forEach((act) => act());
    settle();
    expect(both(ids)).toEqual(['NEW1', 'OLD2']);
  });

  it.each([
    ['an import, then a run that ends', [bring, end]],
    ['a run that ends, then an import', [end, bring]],
  ])('keep all: %s', (_, acts) => {
    acts.forEach((act) => act());
    settle();
    expect(both(ids)).toEqual(['IMP1', 'IMP2', 'NEW1', 'OLD1', 'OLD2']);
  });

  it('keep the last of several changes that were all written over', () => {
    a.do((archive) => ['One', 'Two', 'Three'].forEach((name) => archive.updateSession('OLD1', named(name))));
    end();
    settle();
    expect(both((tab) => nameOf(tab, 'OLD1'))).toBe('Three');
    expect(both(ids)).toEqual(['NEW1', 'OLD1', 'OLD2']);
  });

  it('that change the same session: one is saved, and the other is there to choose', () => {
    a.do((archive) => archive.updateSession('OLD1', named('By A')));
    b.do((archive) => archive.updateSession('OLD1', named('By B')));
    settle();
    const saved = (JSON.parse(a.seen.get(KEY)!) as ArchivedSession[]).find((s) => s.sessionId === 'OLD1');
    expect(saved?.learnerNames).toEqual(['By B']);
    expect(nameOf(a, 'OLD1')).toBe('By A');
    expect(a.do((archive) => archive.unsaved('OLD1'))?.kind).toBe('changed-elsewhere');
    expect(b.do((archive) => archive.listUnsaved())).toEqual([]);
  });

  it.each([
    ['the change last', true],
    ['the deletion last', false],
  ])('one deletes what the other changes: the change is kept, %s', (_, changeLast) => {
    const acts = [remove, () => b.do((archive) => archive.updateSession('OLD1', named('By B')))];
    (changeLast ? acts : acts.reverse()).forEach((act) => act());
    settle();
    expect(both(ids)).toEqual(['OLD1', 'OLD2']);
    expect(both((tab) => nameOf(tab, 'OLD1'))).toBe('By B');
  });

  it('that end two runs under one id: both are kept, one under an id of its own', () => {
    a.do((archive) => archive.archiveSession(record('SAME', 20, 'First')));
    b.do((archive) => archive.archiveSession(record('SAME', 21, 'Second')));
    settle();
    expect(both((tab) => tab.do((archive) => archive.listSessions().flatMap((s) => s.learnerNames ?? []).sort()))).toEqual(['First', 'Second']);
    expect(both(ids)).toHaveLength(4);
  });

  it('with no room to write it again: it is put aside, and said not to be saved', () => {
    end();
    a.do((archive) => archive.updateSession('OLD1', named('Edited')));
    room = a.seen.get(KEY)!.length;
    settle();
    expect(ids(b)).toEqual(['NEW1', 'OLD1', 'OLD2']);
    expect(b.do((archive) => archive.unsaved('NEW1'))?.kind).toBe('new');
  });

  it('also when what is saved had waited for room', () => {
    room = 10;
    end();
    room = Infinity;
    expect(b.do((archive) => archive.saveUnsaved())).toEqual(['NEW1']);
    edit();
    settle();
    expect(both(ids)).toEqual(['NEW1', 'OLD1', 'OLD2']);
    expect(both((tab) => nameOf(tab, 'OLD1'))).toBe('Edited');
  });
});

describe('two tabs that have seen each other’s writes', () => {
  it('a session one of them deletes stays deleted, however lately the other saved it', () => {
    b.do((archive) => archive.archiveSession(record('NEW1', 9)));
    settle();
    vi.advanceTimersByTime(200);
    a.do((archive) => archive.deleteSession('NEW1'));
    settle();
    expect(both(ids)).toEqual(['OLD1', 'OLD2']);
  });

  it('and comes back when it is imported again', () => {
    a.do((archive) => archive.deleteSession('OLD1'));
    settle();
    vi.advanceTimersByTime(1000);
    a.do((archive) => archive.replaceAllSessions([...archive.listSessions(), record('OLD1')]));
    b.do((archive) => archive.archiveSession(record('NEW1', 9)));
    settle();
    expect(both(ids)).toEqual(['NEW1', 'OLD1', 'OLD2']);
  });

  it('a later change to the same session stands', () => {
    a.do((archive) => archive.updateSession('OLD1', named('By A')));
    settle();
    vi.advanceTimersByTime(800);
    b.do((archive) => archive.updateSession('OLD1', named('By B')));
    settle();
    expect(both((tab) => nameOf(tab, 'OLD1'))).toBe('By B');
    expect(a.do((archive) => archive.listUnsaved())).toEqual([]);
  });

  it('one just ended there and deleted here stays deleted when the other writes over it', () => {
    b.do((archive) => archive.archiveSession(record('NEW1', 9)));
    settle();
    vi.advanceTimersByTime(300);
    a.do((archive) => archive.deleteSession('NEW1'));
    b.do((archive) => archive.archiveSession(record('NEW2', 10)));
    settle();
    expect(both(ids)).toEqual(['NEW2', 'OLD1', 'OLD2']);
  });

  it('a change made on top of the other tab’s, a moment later, is no clash', () => {
    a.do((archive) => archive.updateSession('OLD1', named('By A')));
    settle();
    vi.advanceTimersByTime(20);
    b.do((archive) => archive.updateSession('OLD1', named('By B')));
    settle();
    vi.advanceTimersByTime(20);
    a.do((archive) => archive.updateSession('OLD1', named('By A again')));
    settle();
    expect(both((tab) => nameOf(tab, 'OLD1'))).toBe('By A again');
    expect(both((tab) => tab.do((archive) => archive.listUnsaved()))).toEqual([]);
  });

  it('a deletion the device refused is not made later by itself', () => {
    room = 10;
    expect(a.do((archive) => archive.deleteSession('OLD1'))).toBeNull();
    room = Infinity;
    b.do((archive) => archive.archiveSession(record('NEW1', 9)));
    settle();
    expect(both(ids)).toEqual(['NEW1', 'OLD1', 'OLD2']);
  });

  it('nor is an import it refused', () => {
    room = 10;
    expect(a.do((archive) => archive.replaceAllSessions([...archive.listSessions(), record('IMP1', 5)]))).toBe(false);
    room = Infinity;
    b.do((archive) => archive.archiveSession(record('NEW1', 9)));
    settle();
    expect(both(ids)).toEqual(['NEW1', 'OLD1', 'OLD2']);
  });

  it('a change taken back is not lost either, when the other tab writes over it', () => {
    const steps = [() => a.do((archive) => archive.updateSession('OLD1', named('One'))), () => b.do((archive) => archive.updateSession('OLD1', named('Two')))];
    for (const step of steps) {
      step();
      settle();
      vi.advanceTimersByTime(300);
    }
    b.do((archive) => archive.archiveSession(record('NEW1', 9)));
    steps[0]();
    writes.reverse(); // The other tab's was the last.
    settle();
    expect(both((tab) => nameOf(tab, 'OLD1'))).toBe('One');
    expect(both(ids)).toEqual(['NEW1', 'OLD1', 'OLD2']);
  });

  it('a change by a tab with an older version of this app, which leaves no note, stands', () => {
    a.do((archive) => archive.updateSession('OLD1', named('By A')));
    settle();
    const list = JSON.parse(b.seen.get(KEY)!) as ArchivedSession[];
    b.window.localStorage.setItem(KEY, JSON.stringify(list.map((s) => (s.sessionId === 'OLD1' ? { ...s, learnerNames: ['By B'] } : s))));
    settle();
    expect(both((tab) => nameOf(tab, 'OLD1'))).toBe('By B');
    expect(a.do((archive) => archive.listUnsaved())).toEqual([]);
  });

  it('nothing is written again for something written long ago, and the notes of deletions go', () => {
    a.do((archive) => archive.archiveSession(record('NEW1', 9)));
    a.do((archive) => archive.deleteSession('OLD1'));
    settle();
    vi.advanceTimersByTime(60_000);
    // Cleared by an older version of this app, which leaves no note of it.
    writes.push({ by: b, key: KEY, value: JSON.stringify([record('OLD2', 1)]) });
    settle();
    expect(ids(a)).toEqual(['OLD2']);
    a.do((archive) => archive.deleteSession('OLD2'));
    expect([...a.seen.keys()].filter((key) => key !== KEY)).toHaveLength(1);
  });
});

it('whatever two tabs do in whatever order, each run is there unless it was deleted, and both tabs agree', async () => {
  // A small random model with a fixed start, so that a failure repeats.
  let seed = 7;
  const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 60; round += 1) {
    const there = new Set(ids(a));
    for (const tab of [a, b]) {
      for (let n = next(3); n >= 0; n -= 1) {
        const old = [...there].filter((id) => tab.do((archive) => archive.getSession(id)));
        // Each tab has its own half of them, so that no one session is changed by both.
        const mine = old.filter((id) => (id.charCodeAt(id.length - 1) % 2 === 0) === (tab === a));
        const pick = mine[next(Math.max(1, mine.length))];
        const what = there.size > 12 ? 2 : next(4);
        if (!pick || what === 0) {
          const id = `R${round}${tab === a ? 'A' : 'B'}${n}`;
          tab.do((archive) => archive.archiveSession(record(id, 100 + round)));
          there.add(id);
        } else if (what === 1) {
          tab.do((archive) => archive.updateSession(pick, named(`${round}`)));
        } else if (what === 2) {
          tab.do((archive) => archive.deleteSession(pick));
          there.delete(pick);
        } else {
          const id = `I${round}${tab === a ? 'A' : 'B'}${n}`;
          expect(tab.do((archive) => archive.replaceAllSessions([...archive.listSessions(), record(id, 100 + round)]))).toBe(true);
          there.add(id);
        }
      }
    }
    settle();
    expect(both(ids), `round ${round}`).toEqual([...there].sort());
    expect(both((tab) => tab.do((archive) => archive.listUnsaved()))).toEqual([]);
    vi.advanceTimersByTime(next(4000));
  }
});
