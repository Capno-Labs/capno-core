import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NameLocks } from '../station/device';
import { ANSWER_MS, ARRIVED_MS, holdRun, KEEP_MS, lendRun, takeRun, type Handed, type Kept, type Line, type Refused } from './runHost';

/** The browser's locks: one holder to a name, and the rest wait or are told. */
function fakeLocks(): NameLocks {
  const held = new Set<string>();
  const queue: { name: string; go: () => void }[] = [];
  const next = (name: string) => {
    const at = queue.findIndex((q) => q.name === name);
    if (at >= 0) queue.splice(at, 1)[0].go();
  };
  return {
    request: (name, { ifAvailable, signal }, holder) =>
      new Promise((resolve, reject) => {
        const go = () => {
          held.add(name);
          void Promise.resolve(holder({ name })).then(() => {
            held.delete(name);
            next(name);
            resolve(undefined);
          });
        };
        if (!held.has(name)) return go();
        if (ifAvailable) return resolve(holder(null));
        const waiting = { name, go };
        queue.push(waiting);
        signal?.addEventListener('abort', () => {
          const at = queue.indexOf(waiting);
          if (at >= 0) queue.splice(at, 1);
          reject(new Error('aborted'));
        });
      }),
  };
}

/** The line between pages: each hears the others, a moment later. `lose`: words that never arrive. */
function fakeLine() {
  type Heard = Parameters<Line['hear']>[0];
  const pages: Set<Heard>[] = [];
  const lose = new Set<string>();
  const page = (): Line => {
    const mine = new Set<Heard>();
    pages.push(mine);
    return {
      send: (word) => {
        if (lose.has(word.t)) return;
        void Promise.resolve().then(() => pages.filter((p) => p !== mine).forEach((p) => p.forEach((heard) => heard(structuredClone(word)))));
      },
      hear: (heard) => {
        mine.add(heard);
        return () => void mine.delete(heard);
      },
      close: () => mine.clear(),
    };
  };
  return { page, lose };
}

const HANDED = { run: { sessionId: 'AB2C' }, ratings: null, said: ['one'], script: [] } as unknown as Handed;
const NAME = 'AB2C:0123abcd';

describe('one page hosts a run', () => {
  let locks: NameLocks;
  let line: ReturnType<typeof fakeLine>;
  /** What the first page is doing, and how often it hosted again. */
  let first: { hosting: boolean; ended: boolean; back: number };
  let kept: Handed[];
  let lendStays: 'stays' | 'ending' | Refused | null;
  let asked: (string | undefined)[];
  let free: () => void;
  beforeEach(async () => {
    vi.useFakeTimers();
    locks = fakeLocks();
    line = fakeLine();
    first = { hosting: true, ended: false, back: 0 };
    kept = [];
    lendStays = null;
    asked = [];
    free = (await holdRun(locks, NAME, 0))!;
    lendRun(line.page(), {
      lend: (asks) => {
        asked.push(asks);
        if (lendStays) return lendStays;
        if (first.ended) return 'over';
        first.hosting = false;
        return HANDED;
      },
      gone: () => free(),
      back: () => {
        first.hosting = true;
        first.back += 1;
      },
    });
  });
  afterEach(() => void vi.useRealTimers());

  const keep = (how: Kept = 'kept') => (handed: Handed) => {
    if (how === 'kept') kept.push(handed);
    return how;
  };
  const take = async (ok: Kept = 'kept', id = 'q1') => {
    const taken = takeRun(locks, NAME, line.page(), id, keep(ok));
    await vi.advanceTimersByTimeAsync(ARRIVED_MS + ANSWER_MS + 1);
    return taken;
  };
  const isHeld = async () => {
    const got = await holdRun(locks, NAME, 0);
    got?.();
    return got === null;
  };

  it('a second finds it held, and is told so at once or after the wait it asks for', async () => {
    expect(await holdRun(locks, NAME, 0)).toBeNull();
    const waited = holdRun(locks, NAME, 1000);
    await vi.advanceTimersByTimeAsync(1001);
    expect(await waited).toBeNull();
    const later = holdRun(locks, NAME, 1000);
    free();
    expect(await later).toBeTypeOf('function');
  });

  it('is moved whole, and is then the second page’s', async () => {
    const taken = await take();
    expect(taken).toMatchObject({ ok: true });
    expect(kept).toEqual([HANDED]);
    expect(first).toEqual({ hosting: false, ended: false, back: 0 });
    expect(await isHeld()).toBe(true);
  });

  it.each([
    ['ask', 'the first never hears of it'],
    ['run', 'the run is lost on its way'],
    ['got', 'the first is not told that it arrived'],
  ])('stays with the first when a word is lost (%s: %s)', async (word) => {
    line.lose.add(word);
    expect(await take()).toEqual({ ok: false, why: 'no-answer' });
    expect(first.hosting).toBe(true);
    expect(await isHeld()).toBe(true);
    // And can be asked for again.
    line.lose.clear();
    expect(await take('kept', 'q2')).toMatchObject({ ok: true });
  });

  it.each(['no-room', 'changed'] as const)('stays with the first when the second cannot keep it (%s)', async (why) => {
    expect(await take(why)).toEqual({ ok: false, why });
    expect(first).toMatchObject({ hosting: true, back: 1 });
  });

  it('is not given once it has ended, nor asked for when nobody hosts it', async () => {
    first.ended = true;
    expect(await take()).toEqual({ ok: false, why: 'over' });
    free();
    await vi.advanceTimersByTimeAsync(1);
    expect(await take()).toEqual({ ok: false, why: 'free' });
    expect(kept).toEqual([]);
  });

  it.each([
    ['it could be brought back nowhere', 'stays', 'changed'],
    ['it is ending', 'ending', 'ending'],
    ['the app refuses it', { refused: 'Not for that page.' }, { refused: 'Not for that page.' }],
  ] as const)('is not given when %s', async (_what, says, why) => {
    lendStays = says;
    expect(await take()).toEqual({ ok: false, why });
    expect(kept).toEqual([]);
    expect(first).toMatchObject({ hosting: true, back: 0 });
    expect(await isHeld()).toBe(true);
  });

  it('is asked for with what the page would do with it', async () => {
    const taken = takeRun(locks, NAME, line.page(), 'q1', keep(), 'this app’s own words');
    await vi.advanceTimersByTimeAsync(ARRIVED_MS);
    expect(await taken).toMatchObject({ ok: true });
    expect(asked).toEqual(['this app’s own words']);
  });

  it('a page that is slow to keep it is told so before the first hosts it again, and a third gets no answer meanwhile', async () => {
    const times: boolean[] = [];
    const slow = takeRun(locks, NAME, line.page(), 'q1', async (_handed, inTime) => {
      times.push(inTime());
      await new Promise((go) => setTimeout(go, KEEP_MS + 1));
      times.push(inTime());
      return 'late' as const;
    });
    await vi.advanceTimersByTimeAsync(1);
    const third = takeRun(locks, NAME, line.page(), 'q2', keep());
    await vi.advanceTimersByTimeAsync(ANSWER_MS);
    expect(await third).toEqual({ ok: false, why: 'no-answer' });
    expect(first.hosting).toBe(false);
    await vi.advanceTimersByTimeAsync(KEEP_MS + 2 - ANSWER_MS);
    expect(await slow).toEqual({ ok: false, why: 'late' });
    expect(times).toEqual([true, false]);
    expect(KEEP_MS).toBeLessThan(ARRIVED_MS);
    expect(first).toMatchObject({ hosting: true, back: 1 });
    expect(kept).toEqual([]);
    expect(await isHeld()).toBe(true);
  });

  it('goes to one of two that ask at once', async () => {
    const both = Promise.all([takeRun(locks, NAME, line.page(), 'a', keep()), takeRun(locks, NAME, line.page(), 'b', keep())]);
    await vi.advanceTimersByTimeAsync(ARRIVED_MS + ANSWER_MS + 1);
    expect((await both).filter((t) => t.ok)).toHaveLength(1);
    expect(first.hosting).toBe(false);
  });
});
