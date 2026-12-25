import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyRecord } from '../assessment/rating';
import { adoptRatings, leaveRatings, ratingsOf, useAssessmentStore } from './assessmentStore';
import { noteTry } from './trySession';

const run = vi.hoisted(() => ({ movedOut: 0 }));
vi.mock('./keptRun', () => ({
  giveUpRoom: () => {
    run.movedOut += 1;
    return false;
  },
}));

/**
 * What a tab keeps of the ratings, over a move of the session to another
 * page and beside a try of a draft.
 */
const KEYS = ['capno:assessment:v1', 'capno:assessment:whole:v1'];
const tab = new Map<string, string>();
let refuses: boolean | ((value: string) => boolean) = false;
let leaving = new Set<() => void>();

const store = () => useAssessmentStore.getState();
const held = () => KEYS.map((key) => tab.get(key) ?? null);
/** The page as a reload leaves it: only what the tab kept. */
const reloaded = (sessionId: string) => {
  useAssessmentStore.setState({ sessionId: '', record: emptyRecord(), notKept: false, lost: false });
  store().attend(sessionId, true);
};

beforeEach(() => {
  tab.clear();
  run.movedOut = 0;
  refuses = false;
  leaving = new Set();
  const sessionStorage = {
    getItem: (key: string) => tab.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (typeof refuses === 'function' ? refuses(value) : refuses) throw new Error('full');
      tab.set(key, value);
    },
    removeItem: (key: string) => void tab.delete(key),
  };
  vi.stubGlobal('sessionStorage', sessionStorage);
  vi.stubGlobal('window', {
    sessionStorage,
    addEventListener: (_: string, call: () => void) => void leaving.add(call),
    removeEventListener: (_: string, call: () => void) => void leaving.delete(call),
  });
  useAssessmentStore.setState({ sessionId: '', record: emptyRecord(), notKept: false, lost: false });
});
afterEach(() => {
  noteTry(null);
  vi.unstubAllGlobals();
});

describe('ratings of a session that is moved to another page', () => {
  it('go as they are on the page, also those its tab did not take', () => {
    store().attend('RUN1');
    store().rate('r1', undefined, { levelId: 'met' });
    refuses = true;
    store().rate('r1', undefined, { levelId: 'not-met' });
    expect(store().notKept).toBe('all');
    expect(ratingsOf('RUN1')).toMatchObject({ record: { ratings: [{ rowId: 'r1', levelId: 'not-met' }] }, lost: false });
  });

  it('come with the word that some were lost, and it outlasts a reload', () => {
    const record = { ...emptyRecord(), ratedBy: 'One' };
    expect(adoptRatings('RUN1', record, true)).toBe(true);
    expect(store()).toMatchObject({ sessionId: 'RUN1', record, lost: true, notKept: false });
    reloaded('RUN1');
    expect(store()).toMatchObject({ record, lost: true });
  });

  it('kept whole, are said to be whole after a reload, also when there are none yet', () => {
    expect(adoptRatings('RUN1', emptyRecord(), false)).toBe(true);
    reloaded('RUN1');
    expect(store().lost).toBe(false);
  });

  it('are not taken where the tab refuses them, and no earlier ones stay', () => {
    store().attend('RUN1');
    store().rate('r1', undefined, { levelId: 'met' });
    refuses = true;
    expect(adoptRatings('RUN1', emptyRecord(), false)).toBe(false);
    expect(held()).toEqual([null, null]);
  });

  it('leave nothing behind, and none is written again as the page is left', () => {
    store().attend('RUN1');
    store().rate('r1', undefined, { levelId: 'met' });
    refuses = true;
    store().rate('r1', undefined, { levelId: 'not-met' });
    expect(leaving.size).toBe(1);
    leaveRatings('RUN1');
    refuses = false;
    for (const call of leaving) call();
    expect(held()).toEqual([null, null]);
    expect(store()).toMatchObject({ sessionId: '', notKept: false, lost: false });
  });

  it('leave alone those of another session', () => {
    store().attend('RUN2');
    store().rate('r1', undefined, { levelId: 'met' });
    const before = held();
    leaveRatings('RUN1');
    expect(held()).toEqual(before);
    expect(store().sessionId).toBe('RUN2');
  });
});

it('a try writes no rating, takes no room and is at no risk', () => {
  store().attend('RUN1');
  store().rate('r1', undefined, { levelId: 'met' });
  const before = held();
  noteTry('TRY1');
  store().attend('TRY1');
  store().underWay();
  refuses = true;
  store().rate('r1', undefined, { levelId: 'not-met' });
  expect(store().record.ratings).toMatchObject([{ levelId: 'not-met' }]);
  expect(store()).toMatchObject({ notKept: false, lost: false });
  expect(leaving.size).toBe(0);
  expect(held()).toEqual(before);
});

describe('ratings kept before, where a later one is refused', () => {
  const add = () => {
    refuses = true;
    store().rate('r2', undefined, { levelId: 'met' });
    expect(store().notKept).toBe('some');
    reloaded('RUN1');
    expect(store()).toMatchObject({ record: { ratings: [{ rowId: 'r1', levelId: 'met' }] }, lost: true });
    expect(store().record.ratings).toHaveLength(1);
  };

  it('stay, and the loss is told, as they are usually kept', () => {
    store().attend('RUN1');
    store().rate('r1', undefined, { levelId: 'met' });
    add();
  });

  it('also where only the fewer words fitted, which alone tell of no loss', () => {
    refuses = (value) => value.includes('"marked"');
    store().attend('RUN1');
    store().rate('r1', undefined, { levelId: 'met' });
    expect(store().notKept).toBe(false);
    reloaded('RUN1');
    expect(store().lost).toBe(false);
    add();
  });

  it('also where no mark fitted at all', () => {
    refuses = (value) => value === 'RUN1' || /"(marked|m)"/.test(value);
    store().attend('RUN1');
    store().rate('r1', undefined, { levelId: 'met' });
    expect(store().notKept).toBe(false);
    add();
  });

  it('also where an earlier version of the app kept them, without a mark', () => {
    const record = { subjects: [], ratings: [{ rowId: 'r1', levelId: 'met', atSec: 0 }] };
    tab.set(KEYS[0], JSON.stringify({ sessionId: 'RUN1', record }));
    reloaded('RUN1');
    // It could not tell of a loss, so none is ruled out.
    expect(store()).toMatchObject({ record, lost: true });
    add();
  });
});

it('after a loss, a rating that fits does not move the run out of its room', () => {
  store().attend('RUN1', true);
  expect(store().lost).toBe(true);
  store().rate('r1', undefined, { levelId: 'met' });
  expect(store().notKept).toBe(false);
  expect(run.movedOut).toBe(0);
});
