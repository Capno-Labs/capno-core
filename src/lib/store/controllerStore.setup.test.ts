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
const wire = vi.hoisted(() => ({ handlers: new Set<(m: unknown) => void>(), sent: [] as { type: string }[] }));

vi.mock('../sync/broadcast', () => ({
  createBroadcastChannel: (): SyncChannel => ({
    kind: 'broadcast',
    send: (m) => void wire.sent.push(m as { type: string }),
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

/** The controller's page is loaded again. */
const reload = (scenario: Scenario) => {
  keepRunForReload();
  store().teardown();
  store().loadScenario(scenario, undefined, resumable(scenario)!);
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
    expect(store().changeSession(plain, station, ['alarm settings'])).toEqual([]);
    expect(store().rules?.byHand).toBe(true);
    expect(store().snapshot!.notes.map((n) => n.text)).toEqual(['First note']);
    expect(store().snapshot!.alarmLimits).not.toEqual(before.snapshot.alarmLimits);
  });

  it('after a reload keeps all of it, and what was undone stays undone', () => {
    store().loadScenario(plain, undefined, station);
    prepare();
    store().setV5Lead(false);
    store().stepAlarmLimit('spo2', 'low', 1);
    const by = (at: ReturnType<typeof stand>) => ({ ...at, snapshot: { ...at.snapshot, notes: at.snapshot.notes.map((n) => n.text) } });
    reload(plain);
    const before = by(stand());
    expect(before.snapshot.v5Lead).toBe(false);
    for (const to of [undefined, station, undefined]) {
      expect(store().changeSession(plain, to)).toEqual([]);
      expect(by(stand())).toEqual(before);
    }
  });

  it.each([
    ['nothing', () => {}, false],
    ['a lead added and taken off again', () => [store().setV5Lead(true), store().setV5Lead(false)], false],
    ['a limit stepped down and up', () => [store().stepAlarmLimit('spo2', 'low', -1), store().stepAlarmLimit('spo2', 'low', 1)], false],
    ['a lead left on', () => store().setV5Lead(true), true],
  ])('after a reload, with %s, the station goes off in one tap', (_what, act, v5) => {
    store().loadScenario(plain, undefined, station);
    act();
    reload(plain);
    expect(store().changeSession(plain, undefined)).toEqual([]);
    expect(store().snapshot!.v5Lead).toBe(v5);
  });

  it('after a reload, a number still on its way goes on to where it was going', () => {
    store().loadScenario(plain, undefined, station);
    const was = store().snapshot!.vitals.hr;
    store().setVital('hr', 140, 20);
    reload(plain);
    expect(store().snapshot!.vitals.hr).toBe(was);
    expect(store().changeSession(plain, undefined)).toEqual([]);
    expect(store().snapshot!.vitals.hr).toBe(was);
    store().start();
    vi.advanceTimersByTime(25_000);
    expect(store().snapshot!.vitals.hr).toBe(140);
  });

  it('after a reload, a phase chosen before a case with rules still takes effect as it starts', () => {
    const phase = ruled.phases[1].id;
    for (const to of [null, undefined, rules]) {
      store().loadScenario(ruled, undefined, rules);
      store().setPhase(phase);
      reload(ruled);
      if (to !== null) expect(store().changeSession(ruled, to)).toEqual([]);
      store().start();
      vi.advanceTimersByTime(500);
      expect(store().snapshot!.phaseId).toBe(phase);
    }
  });

  it.each([
    ['the page is reloaded', true],
    ['the page dies without a word', false],
  ])('what a learner did while the clock was held is there, once, when %s', (_what, told) => {
    store().loadScenario(plain, undefined, station);
    store().start();
    vi.advanceTimersByTime(1000);
    store().pause();
    const press = { t: 'act', device: 'pad', seq: 1, actions: [{ type: 'call_help' }] } as const;
    store().learnerPad()!.send(press as never);
    vi.advanceTimersByTime(300);
    if (told) keepRunForReload();
    const left = sessionStorage.getItem('capno:rules-run:v1')!;
    store().teardown();
    sessionStorage.setItem('capno:rules-run:v1', left);
    store().loadScenario(plain, undefined, resumable(plain)!);
    // Sent again, as it would be if the answer had not come: it is known.
    store().learnerPad()!.send(press as never);
    store().start();
    vi.advanceTimersByTime(1000);
    expect(store().engine!.getFullLog().filter((l) => l.kind === 'learner')).toHaveLength(1);
    store().endAndArchive();
    expect(checkReplay(kept.archives.at(-1) as ArchivedSession, plain)).toEqual({ state: 'same' });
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

describe('nothing is lost without a word, and nothing kept is said to be lost', () => {
  it('Auto events and the pre-brief, carried over a Reset or a reload', () => {
    const on = () => [store().engine!.getAutoEventsEnabled(), store().engine!.getPreBriefEnabled()];
    store().loadScenario(ruled);
    store().setAutoEvents(true);
    store().setPreBrief(true);
    store().start();
    store().reset();
    for (const to of [rules, undefined, rules]) {
      expect(store().changeSession(ruled, to)).toEqual([]);
      expect(on()).toEqual([true, true]);
    }
    keepRunForReload();
    store().teardown();
    store().loadScenario(ruled, undefined, resumable(ruled)!);
    expect(store().changeSession(ruled, undefined)).toEqual([]);
    expect(on()).toEqual([true, true]);
  });

  it('a case’s own timeline is not taken for the instructor’s choice', () => {
    store().loadScenario(ruled);
    store().changeSession(ruled, { ...rules, pack: { ...rules.pack, autoEvents: true } });
    expect(store().engine!.getAutoEventsEnabled()).toBe(true);
    store().changeSession(ruled, undefined);
    expect(store().engine!.getAutoEventsEnabled()).toBe(false);
  });

  it('an added event, in whatever order its fields were written', () => {
    store().loadScenario(plain);
    store().addAdhocEvent({ effects: [{ overSec: 5, vitals: { spo2: 80, hr: 140 }, rhythm: 'sinus_tach' }], label: 'Surprise', category: 'airway' });
    expect(store().changeSession(plain, station)).toEqual([]);
    expect(store().engine!.getEvents().some((e) => e.label === 'Surprise')).toBe(true);
  });

  it('a typed result with a row left empty, sent by either kind of run', () => {
    const typed = { label: 'ABG', items: [{ name: 'pH', value: '7.2' }, { name: '', value: '' }] };
    store().loadScenario(plain);
    store().addAdhocResult(typed);
    expect(store().changeSession(plain, station)).toEqual([]);
    store().addAdhocResult(typed);
    expect(store().snapshot!.results).toHaveLength(2);
  });

  it('what has been set up since it asked is asked about too', () => {
    store().loadScenario(plain);
    store().setVital('spo2', 70, 0);
    const press = (request: object, id: string) => {
      for (const h of [...wire.handlers]) h({ type: 'monitor', id, request });
    };
    press({ kind: 'alarmLimitStep', vital: 'spo2', side: 'low', direction: -1 }, 'a');
    const asked = store().changeSession(plain, station);
    expect(asked).toEqual(['alarm settings']);
    const { engine } = store();
    engine!.addNote('Written past the store');
    expect(store().changeSession(plain, station, asked)).toEqual(['faculty notes', 'alarm settings']);
    expect(store().engine).toBe(engine);
  });

  it('an alarm a learner silenced at a display', () => {
    store().loadScenario(plain);
    store().setVital('spo2', 70, 0);
    for (const h of [...wire.handlers]) h({ type: 'monitor', id: 'a', request: { kind: 'silence' } });
    expect(store().changeSession(plain, station)).toEqual(['alarm settings']);
  });

  it('a phase chosen before a case with rules takes effect as it starts', () => {
    store().loadScenario(ruled);
    const phase = ruled.phases[1].id;
    store().setPhase(phase);
    for (const to of [rules, undefined, rules]) expect(store().changeSession(ruled, to)).toEqual([]);
    store().start();
    vi.advanceTimersByTime(500);
    expect(store().snapshot!.phaseId).toBe(phase);
  });

  it('learners kept from the alarm setup, over a reload with a station on', () => {
    store().loadScenario(plain);
    store().setLearnerAlarmSetup(false);
    store().changeSession(plain, station);
    keepRunForReload();
    store().teardown();
    store().loadScenario(plain, undefined, resumable(plain)!);
    expect(store().changeSession(plain, undefined)).toEqual([]);
    expect(store().engine!.getLearnerAlarmSetup()).toBe(false);
  });

  it('a machine setting, though a run by hand does not show the machine', () => {
    store().loadScenario(ruled, undefined, rules);
    store().setVent({ pip: 35 });
    expect(store().changeSession(ruled, undefined)).toEqual([]);
    expect(store().engine!.getVentTarget('pip')).toBe(35);
  });

  it('an alarm of the machine, silenced, though a run by hand does not show the machine', () => {
    store().loadScenario(ruled, undefined, rules);
    store().setVent({ pip: 60 });
    store().acknowledgeAlarms();
    expect(store().snapshot!.alarms.some((a) => a.acknowledged)).toBe(true);
    expect(store().changeSession(ruled, undefined)).toEqual([]);
  });

  it('a station that has joined, when it is turned off and on again', () => {
    store().loadScenario(plain, undefined, station);
    const key = store().stationSecret;
    store().changeSession(plain, undefined);
    expect(store().stationSecret).toBeNull();
    store().changeSession(plain, station);
    expect(store().stationSecret).toBe(key);
    // The next learner's run has a key of its own.
    store().loadScenario(plain, store().sessionCode, station);
    expect(store().stationSecret).not.toBe(key);
  });

  it('the displays are told once, of the run as it stands, and never that it has gone', () => {
    store().loadScenario(plain);
    prepare();
    const before = wire.sent.at(-1);
    wire.sent.length = 0;
    store().skipAhead(60);
    wire.sent.length = 0;
    store().changeSession(plain, station);
    expect(wire.sent).toHaveLength(1);
    expect(wire.sent[0]).toMatchObject({ type: 'snapshot', snapshot: { results: (before as unknown as { snapshot: { results: unknown } }).snapshot.results } });
    expect(useToastStore.getState().toasts).toEqual([]);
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
