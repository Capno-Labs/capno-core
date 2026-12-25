import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssessmentRecord, Scenario } from '../engine/types';
import { hostedCaseFor } from '../rules/builtin';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import type { NameLocks } from '../station/device';
import type { SyncChannel } from '../sync/types';

/**
 * What a page does with the run it hosts, or asks for: that nothing is given
 * away while it is ending or to a page the app refuses, and that what comes
 * too late is not kept.
 */

vi.mock('../sync/broadcast', () => ({
  createBroadcastChannel: (): SyncChannel => ({
    kind: 'broadcast',
    send: () => {},
    onMessage: () => () => {},
    onStatus: () => () => {},
    getHealth: () => [{ kind: 'broadcast', state: 'connected' }],
    close: () => {},
  }),
}));

import { adoptRatings, ratingsOf } from './assessmentStore';
import { useControllerStore } from './controllerStore';
import { forgetPage, isCopy, readKeptRun, type KeptRun } from './keptRun';
import { holdRun, runName, type Handed } from './runHost';
import { canGoOn } from './resumeRun';
import { allowed, ASK_CHECK_MS, findRun, giveRun, KEEP_CHECK_MS, resumeCopy, takeUpRun, type MoveRules } from './runMove';

const RULES = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension') as Scenario;
const store = () => useControllerStore.getState();
const page = { canGoOn };
const rated = (levelId: string) => ({ subjects: [], ratings: [{ rowId: 'r1', levelId, atSec: 0 }] }) as unknown as AssessmentRecord;
const items = new Map<string, string>();

const begin = () => {
  const found = hostedCaseFor(RULES)!;
  store().loadScenario(RULES, undefined, { ...found, level: 'automatic' });
  store().start();
};
/** A run given away by the page that had it, and nothing left of it here. */
const given = (): Handed => {
  begin();
  vi.advanceTimersByTime(3000);
  const handed = giveRun(page) as Handed;
  expect(handed.run.started).toBe(true);
  items.clear();
  forgetPage();
  return handed;
};
const rules = (check: MoveRules['check'], refuses: MoveRules['refuses'] = () => null): MoveRules => ({ asks: () => 'mine', refuses, check });

beforeEach(() => {
  vi.useFakeTimers();
  items.clear();
  forgetPage();
  const sessionStorage = {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  };
  vi.stubGlobal('sessionStorage', sessionStorage);
  vi.stubGlobal('window', { sessionStorage, addEventListener: () => {}, removeEventListener: () => {} });
});
afterEach(() => {
  store().teardown();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the page that hosts a run', () => {
  it('does not give it while its last entry is waited for, and does once End is taken back', () => {
    begin();
    vi.advanceTimersByTime(3000);
    useControllerStore.setState({ ending: { open: [{ from: 'Station 1', atSec: 2 }], overdue: false, byRules: false } });
    expect(giveRun(page)).toBe('ending');
    expect(store().snapshot).not.toBeNull();
    useControllerStore.setState({ ending: null });
    expect(giveRun(page)).toMatchObject({ run: { started: true } });
    expect(store().snapshot).toBeNull();
  });

  it('asks the app first, with what the other page said, and goes on when it refuses', () => {
    begin();
    const { sessionId } = store();
    const refuses = vi.fn(() => 'Not for that page.');
    expect(giveRun({ ...page, moves: rules(() => Promise.resolve(null), refuses) }, 'theirs')).toEqual({ refused: 'Not for that page.' });
    expect(refuses).toHaveBeenCalledWith('theirs', sessionId);
    expect(store().sessionId).toBe(sessionId);
    vi.advanceTimersByTime(2000);
    expect(store().snapshot!.elapsedSec).toBeGreaterThan(1);
  });

  it('does not give what could be brought back nowhere, or what is over', () => {
    expect(giveRun(page)).toBe('over');
    begin();
    expect(giveRun({ canGoOn: () => false })).toBe('stays');
    expect(store().snapshot).not.toBeNull();
  });
});

describe('the page that is given a run', () => {
  const always = () => true;

  it('keeps all of it once the app has said yes again', async () => {
    const handed = { ...given(), ratings: rated('met'), said: ['one'] };
    const check = vi.fn(async () => null);
    expect(await takeUpRun({ ...page, moves: rules(check) }, handed, always)).toBe('kept');
    expect(check).toHaveBeenCalledWith(handed.run.sessionId, false);
    expect(readKeptRun()).toEqual(handed.run);
    expect(ratingsOf(handed.run.sessionId)?.record).toEqual(rated('met'));
  });

  const answers: [string, MoveRules['check'], unknown][] = [
    ['the app refuses it by then', () => Promise.resolve('Not any more.'), { refused: 'Not any more.' }],
    ['the app cannot say', () => Promise.reject(new Error('offline')), 'late'],
    ['the app never answers', () => new Promise(() => {}), 'late'],
    ['the app answers late', () => new Promise((yes) => setTimeout(() => yes(null), KEEP_CHECK_MS + 100)), 'late'],
  ];
  it.each(answers)('keeps nothing when %s, nor changes what it had', async (_what, check, why) => {
    const handed = { ...given(), ratings: rated('met') };
    adoptRatings(handed.run.sessionId, rated('not-met'), false);
    const before = new Map(items);
    const answer = takeUpRun({ ...page, moves: rules(check) }, handed, always);
    await vi.advanceTimersByTimeAsync(KEEP_CHECK_MS + 500);
    expect(await answer).toEqual(why);
    expect(before.size).toBeGreaterThan(0);
    expect(items).toEqual(before);
  });

  it('keeps nothing once the other page no longer waits', async () => {
    const handed = given();
    expect(await takeUpRun(page, handed, () => false)).toBe('late');
    expect(readKeptRun()).toBeNull();
    // Nor when that comes to pass as it is written.
    const still = vi.fn(() => false).mockReturnValueOnce(true);
    expect(await takeUpRun(page, { ...handed, ratings: rated('met') }, still)).toBe('late');
    expect(readKeptRun()).toBeNull();
    expect(ratingsOf(handed.run.sessionId)?.record ?? null).toBeNull();
  });

  it('takes no answer in time for a no', async () => {
    const answer = allowed(rules(() => new Promise(() => {})), 'AB2C', 50);
    await vi.advanceTimersByTimeAsync(51);
    expect(await answer).toBe('late');
    expect(await allowed(undefined, 'AB2C', 50)).toBeNull();
  });
});

describe('whose the run is that a tab has kept', () => {
  /** One browser's locks: held names, and who has them. */
  const browser = (): NameLocks => {
    const held = new Set<string>();
    return {
      request: (name, { signal }, holder) => {
        if (held.has(name)) {
          if (!signal) return Promise.resolve(holder(null));
          return new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('aborted'))));
        }
        held.add(name);
        return Promise.resolve(holder({ name })).then(() => held.delete(name));
      },
    };
  };
  /** The tab with a kept run, and a page on it that has not found its case yet. */
  const tab = (locks: NameLocks, isMine: (run: KeptRun) => boolean = () => true) => {
    let ready = () => {};
    const held: string[] = [];
    const found = findRun({
      locks,
      untilReady: () => new Promise<void>((go) => (ready = go)),
      isMine,
      live: () => true,
      hold: (name) => void held.push(name),
    });
    return { found, held, ready: () => ready() };
  };
  const settled = async (found: Promise<unknown>) => {
    let done = false;
    void found.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(5000);
    return done;
  };
  const kept = async () => {
    const handed = given();
    await takeUpRun(page, handed, () => true);
    return runName(handed.run);
  };

  it('a page reloaded holds it at once, and hosts only once it has found its case', async () => {
    const name = await kept();
    const locks = browser();
    const { found, held, ready } = tab(locks);
    expect(await settled(found)).toBe(false);
    expect(held).toEqual([name]);
    // No other page can take it meanwhile.
    expect(await holdRun(locks, name, 0)).toBeNull();
    ready();
    expect(await found).toEqual({ at: 'here' });
    expect(readKeptRun()).not.toBeNull();
  });

  it('a copy is known for one at once, and says so once the case is found', async () => {
    const name = await kept();
    const locks = browser();
    await holdRun(locks, name, 0);
    const { found, held, ready } = tab(locks);
    expect(await settled(found)).toBe(false);
    expect(isCopy(name)).toBe(true);
    ready();
    expect(await found).toEqual({ at: 'elsewhere', name });
    expect(held).toEqual([]);
  });

  it('a copy of another case’s run is let go of', async () => {
    const name = await kept();
    const locks = browser();
    await holdRun(locks, name, 0);
    const { found, ready } = tab(locks, () => false);
    await settled(found);
    ready();
    expect(await found).toEqual({ at: 'here' });
    expect(readKeptRun()).toBeNull();
  });

  describe('gone on with, the page that ran it being gone', () => {
    const resume = (locks: NameLocks, name: string, over: Partial<Parameters<typeof resumeCopy>[1]> & { moves?: MoveRules; canGoOn?: () => boolean } = {}) =>
      resumeCopy({ canGoOn: over.canGoOn ?? canGoOn, moves: over.moves }, { locks, name, recorded: () => false, stillHere: () => true, ...over });
    const isFree = async (locks: NameLocks, name: string) => (await holdRun(locks, name, 0)) !== null;

    it('is held, and the app is asked as it is now', async () => {
      const name = await kept();
      const locks = browser();
      const check = vi.fn(async () => null);
      expect(await resume(locks, name, { moves: rules(check) })).toMatchObject({ ok: true });
      expect(check).toHaveBeenCalledWith(name.split(':')[0], true);
      expect(await isFree(locks, name)).toBe(false);
    });

    it('is not, once another copy has gone on and ended, however it was told before', async () => {
      const name = await kept();
      const locks = browser();
      let ended = false;
      // It ends elsewhere while the app is still answering.
      const check = async () => ((ended = true), null);
      expect(await resume(locks, name, { moves: rules(check), recorded: () => ended })).toEqual({ ok: false, why: 'recorded' });
      expect(await isFree(locks, name)).toBe(true);
    });

    it('is not while another page has it', async () => {
      const name = await kept();
      const locks = browser();
      await holdRun(locks, name, 0);
      const check = vi.fn(async () => null);
      expect(await resume(locks, name, { moves: rules(check) })).toEqual({ ok: false, why: 'elsewhere' });
      expect(check).not.toHaveBeenCalled();
    });

    const no: [string, Parameters<typeof resume>[2], unknown][] = [
      ['the app refuses it now', { moves: rules(() => Promise.resolve('not here.')) }, { refused: 'not here.' }],
      ['the app never answers', { moves: rules(() => new Promise(() => {})) }, 'late'],
      ['the page has been left', { stillHere: () => false }, 'late'],
      ['the case has changed', { canGoOn: () => false }, 'changed'],
    ];
    it.each(no)('is not when %s, and the copy and the name are left as they were', async (_what, over, why) => {
      const name = await kept();
      const locks = browser();
      const before = new Map(items);
      const answer = resume(locks, name, over);
      await vi.advanceTimersByTimeAsync(ASK_CHECK_MS + 1);
      expect(await answer).toEqual({ ok: false, why });
      expect(items).toEqual(before);
      expect(await isFree(locks, name)).toBe(true);
    });
  });
});
