import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchivedSession, Scenario } from '../engine/types';
import { caseFor, stationCaseFor } from '../rules/builtin';
import { checkReplay } from '../rules/replayArchive';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import type { SyncChannel } from '../sync/types';

/**
 * What an instructor sets up before the start is not lost when a learner
 * station, or a case's rules, is turned on or off: it is given to the new
 * session again, and what cannot be is said before anything is changed.
 */

const kept = vi.hoisted(() => ({ archives: [] as unknown[] }));
const wire = vi.hoisted(() => ({ handlers: new Set<(m: unknown) => void>() }));

vi.mock('../sync/broadcast', () => ({
  createBroadcastChannel: (): SyncChannel => ({
    kind: 'broadcast',
    send: () => {},
    onMessage: (handler) => {
      wire.handlers.add(handler as (m: unknown) => void);
      return () => wire.handlers.delete(handler as (m: unknown) => void);
    },
    onStatus: () => () => {},
    getHealth: () => [{ kind: 'broadcast', state: 'connected' }],
    close: () => wire.handlers.clear(),
  }),
}));
vi.mock('./sessionArchive', () => ({
  archiveSession: (archive: unknown) => {
    kept.archives.push(archive);
    return { ok: true };
  },
}));

import { keepRunForReload, useControllerStore, type HostedRules } from './controllerStore';
import { resumable } from './resumeRun';
import { useToastStore } from './toastStore';

const store = () => useControllerStore.getState();
const plain: Scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'laryngospasm-lma')!;
const ruled: Scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension')!;
const station: HostedRules = { ...stationCaseFor(plain)!, level: 'manual' };
const rules: HostedRules = { ...caseFor(ruled)!, level: 'automatic' };

/** Something of everything an instructor can do before the start. */
function prepare() {
  store().addNote('First note');
  store().setVital('hr', 120, 0);
  store().setVital('spo2', 90, 30);
  store().setRhythm('sinus_tach');
  store().setAlarmProfile('pediatric');
  store().stepAlarmLimit('spo2', 'low', -1);
  store().setAlarmOff('etco2', true);
  store().setV5Lead(true);
  store().setArtLine(true);
  store().cycleNibp();
  store().addAdhocResult({ label: 'ABG', items: [{ name: 'pH', value: '7.2' }] });
  const id = store().addAdhocEvent({ label: 'Surprise', category: 'physiology', effects: [{ vitals: { hr: 140 }, overSec: 0 }] });
  expect(id).not.toBeNull();
  store().pinNextEvent(id);
  store().setPhase(store().engine!.scenario.phases[1].id);
  store().setAutoEvents(true);
  store().setPreBrief(true);
  store().addNote('Second note');
}
const stand = () => {
  const { engine, sessionId, sessionCode } = store();
  const { log: _log, learnerAlarmSetup: _asked, ...snapshot } = engine!.snapshot();
  return { sessionId, sessionCode, snapshot, events: engine!.getEvents(), next: engine!.getPinnedNextEventId() };
};

beforeEach(() => {
  vi.useFakeTimers();
  kept.archives.length = 0;
  const items = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  });
  useToastStore.setState({ toasts: [] });
});
afterEach(() => {
  store().teardown();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('turning a learner station on or off before the start', () => {
  for (const [way, from, to] of [
    ['on', undefined, station],
    ['off', station, undefined],
  ] as const) {
    it(`turned ${way}, keeps everything set up, and runs as if it had been so all along`, () => {
      store().loadScenario(plain, undefined, to);
      prepare();
      store().start();
      vi.advanceTimersByTime(20_000);
      const never = store().engine!.snapshot();
      store().teardown();

      store().loadScenario(plain, undefined, from);
      prepare();
      const before = stand();
      expect(store().changeSession(plain, to)).toEqual([]);
      expect(store().rules !== null).toBe(to !== undefined);
      expect(stand()).toEqual(before);
      expect(useToastStore.getState().toasts).toEqual([]);
      store().start();
      vi.advanceTimersByTime(20_000);
      expect(store().engine!.snapshot().vitals).toEqual(never.vitals);
      expect(store().engine!.snapshot().firedEventIds).toEqual(never.firedEventIds);
      store().endAndArchive();
      const record = kept.archives.at(-1) as ArchivedSession;
      expect(record.snapshot.notes.map((n) => n.text)).toEqual(['First note', 'Second note']);
      if (to) expect(checkReplay(record, plain)).toEqual({ state: 'same' });
    });
  }

  it('may be changed as often as one likes', () => {
    store().loadScenario(plain);
    prepare();
    const before = stand();
    for (const to of [station, undefined, station, undefined]) expect(store().changeSession(plain, to)).toEqual([]);
    expect(stand()).toEqual(before);
  });

  it('says what cannot be kept, and changes nothing until told to go ahead', () => {
    store().loadScenario(plain);
    store().addNote('First note');
    // A learner at a display set an alarm limit: it is not the instructor's to give again.
    for (const h of [...wire.handlers]) {
      h({ type: 'monitor', id: 'press-1', request: { kind: 'alarmLimitStep', vital: 'spo2', side: 'low', direction: -1 } });
    }
    const before = stand();
    const { engine } = store();
    expect(store().changeSession(plain, station)).toEqual(['alarm settings']);
    expect(store().engine).toBe(engine);
    expect(stand()).toEqual(before);
    expect(store().changeSession(plain, station, true)).toEqual([]);
    expect(store().rules?.byHand).toBe(true);
    expect(store().snapshot!.notes.map((n) => n.text)).toEqual(['First note']);
    expect(store().snapshot!.alarmLimits).not.toEqual(before.snapshot.alarmLimits);
  });

  it('after a reload keeps the notes, and says that the rest of the setup would be lost', () => {
    const reload = () => {
      keepRunForReload();
      store().teardown();
      store().loadScenario(plain, undefined, resumable(plain)!);
    };
    store().loadScenario(plain, undefined, station);
    store().addNote('First note');
    reload();
    const { notes } = store().snapshot!;
    expect(store().changeSession(plain, undefined)).toEqual([]);
    expect(store().snapshot!.notes).toEqual(notes);

    store().changeSession(plain, station);
    store().setVital('hr', 120, 30);
    reload();
    expect(store().changeSession(plain, undefined)).toEqual(['what you set before the page was reloaded']);
    expect(store().rules?.byHand).toBe(true);
  });

  it('is not for a run that has started', () => {
    store().loadScenario(plain);
    store().start();
    const { engine } = store();
    expect(store().changeSession(plain, station)).toEqual([]);
    expect(store().engine).toBe(engine);
  });

  it('leaves nothing of one run’s setup for the next', () => {
    store().loadScenario(plain);
    prepare();
    store().loadScenario(plain);
    expect(store().changeSession(plain, station)).toEqual([]);
    expect(store().snapshot!.notes).toEqual([]);
  });
});

describe('turning a case’s rules on or off before the start', () => {
  it('keeps what was set up, both ways', () => {
    store().loadScenario(ruled);
    store().addNote('First note');
    store().setAlarmOff('etco2', true);
    const before = stand();
    for (const to of [rules, undefined]) {
      expect(store().changeSession(ruled, to)).toEqual([]);
      expect(store().rules !== null).toBe(to !== undefined);
      expect(stand()).toMatchObject({ sessionId: before.sessionId, sessionCode: before.sessionCode });
      expect(store().snapshot!.notes).toEqual(before.snapshot.notes);
      expect(store().snapshot!.alarmsOff).toEqual(['etco2']);
    }
  });
});
