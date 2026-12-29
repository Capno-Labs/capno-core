import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchivedSession } from '../engine/types';
import { checkReplayOf } from '../rules/replayArchive';
import { TIMED_PACK } from '../rules/testkit/endingPacks';
import { keepRunForReload, useControllerStore } from './controllerStore';
import { adoptKeptRun, readKeptRun } from './keptRun';
import { parseSessionExport, serializeSessions } from './sessionExport';

/**
 * Which rule for endings a run is under is fixed as it begins, and goes
 * with it wherever it is put back: a reload of its tab, a move to another
 * tab, its record, and a record saved again. A run that began before an
 * ending had to be carried out says nothing of it, and stays as it began.
 *
 * New runs still begin under the old rule here (`NEW_RUNS`), so a run
 * under the new one is made as it would be kept: with the word in its place.
 */
const saved = vi.hoisted(() => [] as unknown[]);
vi.mock('./sessionArchive', () => ({
  archiveSession: (archive: unknown) => {
    saved.push(archive);
    return { ok: true };
  },
}));

const KEY = 'capno:rules-run:v1';
const items = new Map<string, string>();
const store = () => useControllerStore.getState();
const scenario = TIMED_PACK.scenario;
const pass = (sec: number) => vi.advanceTimersByTime(sec * 1000);
const offered = () => store().rules!.suggestions.map((s) => s.what.kind);

beforeEach(() => {
  vi.useFakeTimers();
  items.clear();
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  });
  saved.length = 0;
});
afterEach(() => {
  store().teardown();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const begin = () => {
  store().loadScenario(scenario, undefined, { pack: TIMED_PACK, level: 'suggest' });
  store().start();
};
/** What a reload does to the store; `how` changes what the tab kept first. */
const reload = (how: (kept: Record<string, unknown>) => void = () => {}) => {
  keepRunForReload();
  store().teardown();
  const kept = JSON.parse(items.get(KEY)!) as Record<string, unknown>;
  how(kept);
  items.set(KEY, JSON.stringify(kept));
  store().loadScenario(scenario, undefined, { pack: TIMED_PACK, level: 'automatic', resume: readKeptRun()! });
};
/** As a run that began under the rule that an ending is carried out is kept. */
const asCarried = (kept: Record<string, unknown>) => void (kept.endings = 'carried');
const end = () => {
  store().endAndArchive();
  return saved.at(-1) as ArchivedSession;
};

describe('a run kept under the rule that an ending is carried out', () => {
  it('comes back under it, goes on under it, and is recorded under it', () => {
    begin();
    pass(2);
    reload(asCarried);
    pass(4);
    // Past its ending, offered at three seconds, the rules went on: the move at five is offered too.
    expect(offered()).toEqual(['end', 'phase']);
    reload();
    expect(readKeptRun()?.endings).toBe('carried');
    expect(offered()).toEqual(['end', 'phase']);
    const archive = end();
    expect(archive.replay?.endings).toBe('carried');
    expect(checkReplayOf(archive, TIMED_PACK)).toEqual({ state: 'same' });
    // Read and saved again, it still says so.
    const read = parseSessionExport(serializeSessions([archive]));
    if (!read.ok) throw new Error(read.errors.join('; '));
    expect(read.sessions[0]!.replay?.endings).toBe('carried');
  });

  it('given to another tab, is under the same rule there', async () => {
    begin();
    pass(2);
    keepRunForReload();
    const given = { ...readKeptRun()!, endings: 'carried' as const };
    store().teardown();
    items.clear();
    await adoptKeptRun(given);
    expect(readKeptRun()?.endings).toBe('carried');
    store().loadScenario(scenario, undefined, { pack: TIMED_PACK, level: 'automatic', resume: readKeptRun()! });
    pass(4);
    expect(offered()).toEqual(['end', 'phase']);
  });

  it('its ending, accepted, ends the run as the case’s own ending does, and its record runs again the same', () => {
    begin();
    pass(2);
    reload(asCarried);
    pass(2);
    const offer = store().rules!.suggestions.find((s) => s.what.kind === 'end')!;
    expect(saved).toEqual([]);
    store().answerSuggestion(offer.id, true);
    pass(1);
    expect(store().rules?.endedBy).toBe('time');
    expect(store().snapshot?.status).toBe('ended');
    const archive = saved.at(-1) as ArchivedSession;
    expect(archive.replay?.endings).toBe('carried');
    expect(checkReplayOf(archive, TIMED_PACK)).toEqual({ state: 'same' });
  });
});

describe('a run with no word of it: one kept before, and for now every new one', () => {
  it('comes back as it was, goes on under the rule it began with, and its record says nothing of the new one', () => {
    begin();
    pass(2);
    reload();
    expect(readKeptRun()).not.toHaveProperty('endings');
    pass(4);
    // Its rules stopped at its ending: no move is offered.
    expect(offered()).toEqual(['end']);
    reload();
    expect(readKeptRun()).not.toHaveProperty('endings');
    expect(offered()).toEqual(['end']);
    pass(2);
    expect(offered()).toEqual(['end']);
    const archive = end();
    expect(archive.replay).not.toHaveProperty('endings');
    expect(checkReplayOf(archive, TIMED_PACK)).toEqual({ state: 'same' });
    // Read and saved again, it still says nothing, and still runs again the same.
    const read = parseSessionExport(serializeSessions([archive]));
    if (!read.ok) throw new Error(read.errors.join('; '));
    const [again] = read.sessions;
    expect(again!.replay).not.toHaveProperty('endings');
    expect(checkReplayOf(again!, TIMED_PACK)).toEqual({ state: 'same' });
  });

  it('given to another tab, is under its own rule there', async () => {
    begin();
    pass(2);
    keepRunForReload();
    const given = readKeptRun()!;
    expect(given).not.toHaveProperty('endings');
    store().teardown();
    items.clear();
    await adoptKeptRun(given);
    store().loadScenario(scenario, undefined, { pack: TIMED_PACK, level: 'automatic', resume: readKeptRun()! });
    pass(4);
    expect(offered()).toEqual(['end']);
  });
});
