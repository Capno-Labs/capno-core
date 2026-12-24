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
/** What there is no room for, though the archive fits. */
let refused: (key: string, value: string) => boolean = () => false;

class Tab {
  seen = new Map<string, string>();
  heard: ((event: Partial<StorageEvent>) => void)[] = [];
  archive!: Archive;
  window = {
    localStorage: new Proxy(
      {
        getItem: (key: string) => this.seen.get(key) ?? null,
        setItem: (key: string, value: string) => {
          if (value.length > room || refused(key, value)) throw new Error('QuotaExceededError');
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
/** All that are open: `a` and `b`, but for one test. */
let tabs: Tab[];

/** Every write reaches the other tabs, in the order the browser has them. A
 *  tab with a later write of its own to the same name keeps seeing that. */
function settle(most = Infinity) {
  for (let turns = 0; writes.length > 0 && turns < most; turns += 1) {
    if (turns > 400) throw new Error('the two tabs never agree');
    const { by, key, value } = writes.shift()!;
    for (const other of tabs.filter((tab) => tab !== by)) {
      if (!writes.some((w) => w.by === other && w.key === key)) {
        if (value === null) other.seen.delete(key);
        else other.seen.set(key, value);
      }
      other.do(() => other.heard.forEach((listener) => listener({ key, newValue: value })));
    }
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
  refused = () => false;
  tabs = [(a = new Tab()), (b = new Tab())];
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

describe('however late a tab hears of the other, and whatever the clocks say', () => {
  const HOUR = 3600_000;
  const newA = () => a.do((archive) => archive.archiveSession(record('NEWA', 10, 'Alpha')));
  const newB = () => b.do((archive) => archive.archiveSession(record('NEWB', 11, 'Beta')));

  it.each([
    ['0 ms', 0],
    ['11 seconds', 11_000],
    ['three hours', 3 * HOUR],
    ['two days', 48 * HOUR],
  ])('two runs are both kept: %s', (_, late) => {
    newA();
    newB();
    vi.advanceTimersByTime(late);
    settle();
    expect(both(ids)).toEqual(['NEWA', 'NEWB', 'OLD1', 'OLD2']);
    expect(both((tab) => tab.do((archive) => archive.listUnsaved()))).toEqual([]);
  });

  it.each([0, 11_000])('two changes to one session: one is saved, and the other is there to choose, %i ms late', (late) => {
    a.do((archive) => archive.updateSession('OLD1', named('By A')));
    b.do((archive) => archive.updateSession('OLD1', named('By B')));
    vi.advanceTimersByTime(late);
    settle();
    expect(nameOf(b, 'OLD1')).toBe('By B');
    expect(nameOf(a, 'OLD1')).toBe('By A');
    expect(a.do((archive) => archive.unsaved('OLD1'))?.kind).toBe('changed-elsewhere');
  });

  it.each([0, 1, 11_000, 3 * HOUR])('what was seen and then deleted stays deleted, %i ms later', (later) => {
    newA();
    settle();
    vi.advanceTimersByTime(later);
    b.do((archive) => archive.deleteSession('NEWA'));
    settle();
    expect(both(ids)).toEqual(['OLD1', 'OLD2']);
    // Nor does it come back with the next thing either of them writes.
    newB();
    settle();
    a.do((archive) => archive.updateSession('OLD1', named('Edited')));
    settle();
    expect(both(ids)).toEqual(['NEWB', 'OLD1', 'OLD2']);
  });

  it('what was seen and then deleted stays deleted when the other tab’s next stamp is there before what it wrote', () => {
    newA();
    settle();
    a.do((archive) => archive.updateSession('OLD1', named('Edited')));
    expect(writes.map((w) => w.key === KEY)).toEqual([false, true]);
    settle(1);
    b.do((archive) => archive.deleteSession('NEWA'));
    settle();
    expect(both(ids)).toEqual(['OLD1', 'OLD2']);
    expect(nameOf(b, 'OLD1')).toBe('Edited');
  });

  it('a deletion that is written over is made again, also hours later', () => {
    a.do((archive) => archive.deleteSession('OLD1'));
    newB();
    vi.advanceTimersByTime(3 * HOUR);
    settle();
    expect(both(ids)).toEqual(['NEWB', 'OLD2']);
  });

  it.each([
    ['a run', newA, ['NEWA', 'NEWB', 'OLD1', 'OLD2'], undefined],
    ['a change', () => a.do((archive) => archive.updateSession('OLD1', named('Edited'))), ['NEWB', 'OLD1', 'OLD2'], 'Edited'],
    ['several changes', () => a.do((archive) => ['One', 'Two', 'Three'].forEach((name) => archive.updateSession('OLD1', named(name)))), ['NEWB', 'OLD1', 'OLD2'], 'Three'],
    ['a deletion', () => a.do((archive) => archive.deleteSession('OLD1')), ['NEWB', 'OLD2'], undefined],
  ])('%s of a tab that is closed before it hears of it is not lost', (_, act, there, name) => {
    act();
    newB();
    a.heard = [];
    vi.advanceTimersByTime(11_000);
    settle();
    expect(ids(b)).toEqual(there);
    expect(nameOf(b, 'OLD1')).toBe(name);
    // And a page opened then sees the same.
    settle();
    expect(JSON.parse(a.seen.get(KEY)!)).toHaveLength(there.length);
  });

  it('nor when this tab could not write another thing meanwhile', () => {
    newA();
    newB();
    a.heard = [];
    room = 10;
    expect(b.do((archive) => archive.deleteSession('OLD1'))).toBeNull();
    room = Infinity;
    settle();
    expect(ids(b)).toEqual(['NEWA', 'NEWB', 'OLD1', 'OLD2']);
  });

  it('what a tab wrote and then deleted is not brought back from the first it is heard of', () => {
    newA();
    const first = a.seen.get(KEY)!;
    a.do((archive) => archive.deleteSession('NEWA'));
    writes = [];
    a.seen.forEach((value, key) => b.seen.set(key, value));
    b.do(() => b.heard.forEach((listener) => listener({ key: KEY, newValue: first })));
    expect(ids(b)).toEqual(['OLD1', 'OLD2']);
  });

  it('what a third tab had from the second, and deletes, stays deleted', async () => {
    const c = new Tab();
    newA();
    settle();
    newB();
    settle();
    b.seen.forEach((value, key) => c.seen.set(key, value));
    await c.open();
    tabs.push(c);
    c.do((archive) => archive.deleteSession('NEWA'));
    settle();
    expect(both(ids)).toEqual(['NEWB', 'OLD1', 'OLD2']);
    expect(ids(c)).toEqual(['NEWB', 'OLD1', 'OLD2']);
  });

  it('a deletion stands when there is room for no more than its own stamp', () => {
    newB();
    settle();
    a.do((archive) => archive.updateSession('OLD1', named('Edited')));
    settle();
    refused = (key, value) => key !== KEY && (JSON.parse(value) as { wrote: unknown[] }).wrote.length > 1;
    a.do((archive) => archive.deleteSession('NEWB'));
    settle();
    expect(both(ids)).toEqual(['OLD1', 'OLD2']);
  });

  it('with the browser’s data cleared, nothing is brought back', () => {
    newA();
    settle();
    for (const key of [...b.seen.keys()]) b.window.localStorage.removeItem(key);
    newB();
    settle();
    expect(both(ids)).toEqual(['NEWB']);
  });

  it('a deletion by a tab that had it from an older version of this app, which leaves no stamp, stands', () => {
    newA();
    settle();
    vi.advanceTimersByTime(60_000);
    // The older version changes another session, and only then is this deleted.
    const list = JSON.parse(b.seen.get(KEY)!) as ArchivedSession[];
    b.window.localStorage.setItem(KEY, JSON.stringify(list.map((s) => (s.sessionId === 'OLD2' ? { ...s, learnerNames: ['Older'] } : s))));
    settle();
    b.do((archive) => archive.deleteSession('NEWA'));
    settle();
    expect(both(ids)).toEqual(['OLD1', 'OLD2']);
  });

  it('the stamps of tabs that are gone do not pile up', async () => {
    for (let n = 0; n < 5; n += 1) {
      vi.advanceTimersByTime(25 * HOUR);
      await b.open();
      b.heard = b.heard.slice(-1);
      b.do((archive) => archive.archiveSession(record(`B${n}`, 20 + n)));
      settle();
    }
    expect([...a.seen.keys()].filter((key) => key !== KEY).length).toBeLessThanOrEqual(2);
    // A tab that slept through all of it brings nothing back.
    b.do((archive) => archive.deleteSession('OLD1'));
    settle();
    expect(both(ids)).toEqual(['B0', 'B1', 'B2', 'B3', 'B4', 'OLD2']);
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

it.each([1, 2, 3, 4, 5, 6])('with some of it heard in the middle, and no clock moving (%i)', (start) => {
  let seed = start * 7919;
  const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const there = new Map<string, string | undefined>([['OLD1', undefined], ['OLD2', undefined]]);
  for (let step = 0; step < 250; step += 1) {
    const tab = next(2) ? a : b;
    // Each tab has its own half of them, so that no one session is changed by both.
    const mine = [...there.keys()].filter((id) => (id.charCodeAt(id.length - 1) % 2 === 0) === (tab === a) && tab.do((archive) => archive.getSession(id)));
    const pick = mine[next(Math.max(1, mine.length))];
    const what = there.size > 10 ? 2 : next(3);
    if (!pick || what === 0) {
      const id = `R${step}${tab === a ? 'B' : 'A'}`;
      tab.do((archive) => archive.archiveSession(record(id, 100 + step)));
      there.set(id, undefined);
    } else if (what === 1) {
      tab.do((archive) => archive.updateSession(pick, named(`${step}`)));
      there.set(pick, `${step}`);
    } else {
      tab.do((archive) => archive.deleteSession(pick));
      there.delete(pick);
    }
    settle(next(9));
    if (step % 10 === 9) {
      settle();
      expect(both(ids), `step ${step}`).toEqual([...there.keys()].sort());
      for (const [id, name] of there) expect(both((t) => nameOf(t, id)), `step ${step}: ${id}`).toBe(name);
      expect(both((t) => t.do((archive) => archive.listUnsaved()))).toEqual([]);
    }
  }
});
