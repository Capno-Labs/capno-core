import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import type { ArchivedSession, SimSnapshot } from '../engine/types';
import {
  mergeImported,
  parseSessionExport,
  serializeSessions,
} from './sessionExport';

function makeSession(sessionId: string, endedAtIso: string): ArchivedSession {
  const scenario = BUILT_IN_SCENARIOS[0];
  const snapshot: SimSnapshot = {
    scenarioId: scenario.id,
    sessionId,
    status: 'ended',
    elapsedSec: 300,
    phaseId: scenario.phases[0].id,
    phaseChangedAtSec: 0,
    vitals: { ...scenario.baselineVitals, rhythm: 'sinus' },
    nibp: { sbp: 120, dbp: 70, atSec: 280 },
    alarms: [],
    alarmsSilenced: false,
    actions: scenario.expectedActions.map((a) => ({ actionId: a.id, status: 'done' as const })),
    log: [{ t: 0, kind: 'session', label: 'Session started' }],
    notes: [],
    firedEventIds: [],
    autoEventsEnabled: false,
  };
  return {
    sessionId,
    scenario,
    snapshot,
    endedAtIso,
    score: {
      earned: 10,
      possible: 10,
      percent: 100,
      categories: [],
      criticalMissed: [],
      criticalDone: [],
    },
    history: [{ t: 0, hr: 70, sbp: 120, dbp: 70, spo2: 99, etco2: 36, rr: 12, temp: 36.6 }],
    learnerNames: ['A. Learner'],
    replay: { caseId: 'example', caseVersion: '1', protocol: 1, started: true, steps: 1, inputLog: [] },
  };
}

const key = 'capno:sessions:v1';
const local = new Map<string, string>();
const tab = new Map<string, string>();
let capacity = Infinity;
let whole = Infinity;
let unreadable = false;
let archive: typeof import('./sessionArchive');

const storage = (map: Map<string, string>) => ({
  getItem(k: string) {
    if (map === local && unreadable && k === key) throw new Error('read failed');
    return map.get(k) ?? null;
  },
  setItem(k: string, v: string) {
    if (map === local && v.length > capacity) throw new Error('QuotaExceededError');
    // What the other keys hold counts too, where a test gives a whole.
    const others = [...map].reduce((sum, [name, value]) => sum + (name === k ? 0 : value.length), 0);
    if (map === local && others + v.length > whole) throw new Error('QuotaExceededError');
    map.set(k, v);
  },
  removeItem(k: string) { map.delete(k); },
});

async function reload() {
  vi.resetModules();
  archive = await import('./sessionArchive');
}

beforeEach(async () => {
  local.clear();
  tab.clear();
  capacity = whole = Infinity;
  unreadable = false;
  vi.stubGlobal('window', { localStorage: storage(local), sessionStorage: storage(tab) });
  await reload();
});
afterEach(() => vi.unstubAllGlobals());

const id = (n: number) => 'S' + String(n).padStart(2, '0');
const record = (n: number, extra = 0) => {
  const s = makeSession(id(n), new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString());
  // Synthetic padding varies the saved size without relying on a particular real device.
  if (extra) s.snapshot.notes = [{ t: 0, text: 'x'.repeat(extra) }];
  return s;
};
const unit = JSON.stringify(record(1)).length;
const stored = () => JSON.parse(local.get(key) ?? '[]') as ArchivedSession[];
function seed(count: number, extra = 0) {
  const list = Array.from({ length: count }, (_, i) => record(count - i, i === 0 ? extra : 0));
  local.set(key, JSON.stringify(list));
  return list;
}

describe('archive retention', () => {
  it('keeps 51 complete records when they fit', () => {
    const initial = seed(50);
    expect(archive.archiveSession(record(51)).ok).toBe(true);
    expect(stored()).toHaveLength(51);
    expect(stored().slice(1)).toEqual(initial);
  });

  it('never pays for a new record with older vitals or replay', () => {
    const old = seed(40);
    capacity = local.get(key)!.length + unit - 30;
    expect(archive.archiveSession(record(41)).ok).toBe(false);
    expect(stored()).toEqual(old);
    expect(archive.unsaved(id(41))?.where).toBe('tab');
  });

  it('does not shrink the archive on Save again', () => {
    const old = seed(50);
    capacity = 0;
    archive.archiveSession(record(51, 2 * unit));
    capacity = local.get(key)!.length;
    expect(archive.saveUnsaved(id(51))).toEqual([]);
    expect(stored()).toEqual(old);
    expect(archive.listUnsaved()).toEqual([id(51)]);
  });

  it('deleting one record never authorizes a second deletion during auto-retry', async () => {
    const before = seed(50, 3 * unit);
    const waiting = record(51, 27 * unit);
    expect(parseSessionExport(serializeSessions([waiting, ...before])).ok).toBe(true);
    // A single fixed limit throughout. Removing S50 can only fit S51 if other records are lost.
    capacity = local.get(key)!.length;
    expect(archive.archiveSession(waiting).ok).toBe(false);
    expect(archive.unsaved(id(51))?.where).toBe('tab');
    const result = archive.deleteSession(id(50));
    expect(stored()).toHaveLength(49);
    expect(stored()).toEqual(before.slice(1));
    expect(result).toEqual([]);
    await reload();
    expect(archive.getSession(id(51))).toEqual(waiting);
    expect(archive.unsaved(id(51))?.where).toBe('tab');
    capacity = Infinity;
    expect(archive.saveUnsaved(id(51))).toEqual([id(51)]);
    expect(archive.saveUnsaved(id(51))).toEqual([]);
    expect(stored()).toEqual([waiting, ...before.slice(1)]);
  });

  it('an edit that cannot fit leaves every saved record intact and the edit waiting', () => {
    const before = seed(50);
    capacity = local.get(key)!.length;
    archive.updateSession(id(50), { snapshot: record(50, 2 * unit).snapshot });
    expect(stored()).toHaveLength(50);
    expect(stored()).toEqual(before);
    expect(archive.unsaved(id(50))?.kind).toBe('changes');
  });

  it('refuses an import that would evict a session', () => {
    const old = seed(49);
    capacity = local.get(key)!.length;
    const { merged } = mergeImported(archive.listSessions(), [record(50, 2 * unit)]);
    expect(archive.replaceAllSessions(merged)).toBe(false);
    expect(stored()).toEqual(old);
  });

  it('keeps a pending edit if a delete cannot be written', async () => {
    const before = seed(2);
    capacity = 0;
    archive.updateSession(id(1), { learnerNames: ['Updated'] });
    expect(archive.deleteSession(id(1))).toBeNull();
    await reload();
    expect(stored()).toEqual(before);
    expect(archive.getSession(id(1))?.learnerNames).toEqual(['Updated']);
    expect(archive.unsaved(id(1))?.kind).toBe('changes');
  });

  it('does not replace a malformed archive with just the next session', () => {
    local.set(key, '[broken');
    expect(archive.archiveSession(record(1)).ok).toBe(false);
    expect(archive.archiveReadable()).toBe(false);
    expect(archive.deleteSession(id(2))).toBeNull();
    expect(archive.replaceAllSessions([record(1)])).toBe(false);
    expect(archive.saveUnsaved(id(1))).toEqual([]);
    expect(archive.getSession(id(1))?.sessionId).toBe(id(1));
    expect(local.get(key)).toBe('[broken');
    expect(archive.unsaved(id(1))?.where).toBe('tab');
  });

  it('does not treat a failed read as permission to overwrite the archive', () => {
    const old = seed(2);
    unreadable = true;
    const result = archive.archiveSession(record(3));
    unreadable = false;
    expect(result.ok).toBe(false);
    expect(stored()).toEqual(old);
    expect(archive.unsaved(id(3))?.where).toBe('tab');
  });

  it('retains the original recovery when an explicit deletion frees enough room', () => {
    const before = seed(3);
    capacity = local.get(key)!.length;
    expect(archive.archiveSession(record(4)).ok).toBe(false);
    expect(archive.deleteSession(id(1))).toEqual([id(4)]);
    expect(stored()).toEqual([record(4), ...before.slice(0, 2)]);
    expect(archive.listUnsaved()).toEqual([]);
  });

  it('imports a whole backup of more than 50 beside what is here', () => {
    const here = seed(3);
    const backup = Array.from({ length: 60 }, (_, i) => record(i + 1));
    const { merged, added, skipped } = mergeImported(archive.listSessions(), backup);
    expect([added, skipped]).toEqual([57, 3]);
    expect(archive.replaceAllSessions(merged)).toBe(true);
    expect(stored()).toHaveLength(63 - 3);
    expect(stored().slice(-3)).toEqual(here);
  });

  it('does not take a list merged before another session was saved', () => {
    const old = seed(2);
    const { merged } = mergeImported(archive.listSessions(), [record(9)]);
    local.set(key, JSON.stringify([record(3), ...old]));
    expect(archive.replaceAllSessions(merged)).toBe(false);
    expect(stored().map((s) => s.sessionId)).toEqual([id(3), id(2), id(1)]);
  });

  it('says of an import how many are another session with an id used here', () => {
    seed(2);
    const other = { ...record(1), endedAtIso: '2025-05-05T00:00:00.000Z' };
    expect(mergeImported(archive.listSessions(), [record(2), other, record(3)])).toMatchObject({ added: 1, skipped: 2, clashing: 1 });
  });

  it('while the archive cannot be read, a change that waits is still called that, and one never saved can be let go', () => {
    seed(1);
    capacity = 0;
    archive.updateSession(id(1), { learnerNames: ['Updated'] });
    archive.archiveSession(record(2));
    unreadable = true;
    expect(archive.unsaved(id(1))?.kind).toBe('changes');
    expect(archive.unsaved(id(2))?.kind).toBe('new');
    expect(archive.deleteSession(id(1))).toBeNull();
    expect(archive.deleteSession(id(2))).toEqual([]);
    expect(archive.listUnsaved()).toEqual([id(1)]);
  });

  it('what cannot be read can be kept a copy of, and is deleted only when asked; then what waited is saved', async () => {
    const { unreadableArchive } = await import('./archiveStorage');
    seed(1);
    expect(unreadableArchive()).toBeNull();
    expect(archive.deleteUnreadableArchive()).toEqual([]);
    expect(stored()).toHaveLength(1);
    local.set(key, '[{"no":"id"}]');
    archive.archiveSession(record(2));
    expect(unreadableArchive()).toBe('[{"no":"id"}]');
    expect(archive.deleteUnreadableArchive()).toEqual([id(2)]);
    expect(stored()).toEqual([record(2)]);
  });
});

describe('sessions saved under the app’s old name', () => {
  const legacy = 'labsim:sessions:v1';
  const ids = () => archive.listSessions().map((s) => s.sessionId);

  it('are moved whole', () => {
    const old = [record(2), record(1)];
    local.set(legacy, JSON.stringify(old));
    expect(archive.listSessions()).toEqual(old);
    expect(stored()).toEqual(old);
    expect(local.has(legacy)).toBe(false);
  });

  it('are kept and used where they are when there is no room to move them', async () => {
    const old = [record(3), record(2), record(1)];
    local.set(legacy, JSON.stringify(old));
    whole = 5 * unit;
    expect(ids()).toEqual([id(3), id(2), id(1)]);
    expect(archive.archiveSession(record(4)).ok).toBe(true);
    expect(ids()).toEqual([id(4), id(3), id(2), id(1)]);
    expect(archive.archiveSession(record(5, unit)).ok).toBe(false);
    archive.dropUnsaved(id(5));
    expect(archive.deleteSession(id(4))).toEqual([]);
    expect(archive.deleteSession(id(3))).toEqual([]);
    await reload();
    // Room for both now: moved.
    expect(ids()).toEqual([id(2), id(1)]);
    expect(stored()).toEqual(old.slice(1));
    expect(local.has(legacy)).toBe(false);
  });

  it('join those under the new name, and one deleted since does not come back', () => {
    local.set(legacy, JSON.stringify([record(2), record(1)]));
    seed(0);
    local.set(key, JSON.stringify([record(3)]));
    expect(ids()).toEqual([id(3), id(2), id(1)]);
    archive.deleteSession(id(2));
    expect(ids()).toEqual([id(3), id(1)]);
    expect(local.has(legacy)).toBe(false);
  });
});

describe('the id of a new session', () => {
  it('is never one that a session here has, saved or waiting', async () => {
    vi.doMock('../engine/engine', () => {
      const next = [id(1), id(2), id(1), 'FREE'];
      return { generateSessionId: () => next.shift() };
    });
    await reload();
    seed(1);
    capacity = 0;
    archive.archiveSession(record(2));
    const { newSessionId } = await import('./newSessionId');
    expect(newSessionId()).toBe('FREE');
    vi.doUnmock('../engine/engine');
  });
});
