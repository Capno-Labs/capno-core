import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchivedSession, Scenario } from '../engine/types';
import { caseFor, stationCaseFor } from '../rules/builtin';
import { checkReplay } from '../rules/replayArchive';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import type { HostMessage, StationMessage } from '../station/wire';
import type { SyncChannel } from '../sync/types';

/**
 * A run with a case's rules on, kept in the tab and brought back after the
 * controller's page is reloaded. "Reloaded" here is what a reload does to
 * the store: everything in memory is gone, and what the tab kept is not.
 */

const line = vi.hoisted(() => ({
  sent: [] as unknown[],
  handlers: new Set<(m: unknown) => void>(),
  opened: [] as { code: string; secret: string; here?: boolean }[],
}));
const kept = vi.hoisted(() => ({ archives: [] as unknown[] }));
const tab = vi.hoisted(() => {
  const items = new Map<string, string>();
  return {
    items,
    storage: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    },
  };
});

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

vi.mock('../station/line', async (original) => ({
  ...(await original<typeof import('../station/line')>()),
  hostEnd: (code: string, secret: string, here = false) => {
    // Each run's line has a key of its own: what is sent to one is not heard on the last.
    line.handlers.clear();
    const mine = new Set<(m: unknown) => void>();
    line.opened.push({ code, secret, ...(here ? { here } : {}) });
    return {
      send: (m: unknown) => void line.sent.push(JSON.parse(JSON.stringify(m))),
      onMessage: (h: (m: unknown) => void) => {
        const own = (m: unknown) => h(m);
        line.handlers.add(own);
        mine.add(own);
        return () => line.handlers.delete(own);
      },
      close: () => mine.forEach((own) => line.handlers.delete(own)),
    };
  },
}));

vi.mock('./sessionArchive', () => ({
  archiveSession: (archive: unknown) => {
    kept.archives.push(archive);
    return { ok: true };
  },
}));

import { keepRunForReload, useControllerStore } from './controllerStore';
import { readKeptRun } from './keptRun';
import { resumable } from './resumeRun';

const scenario: Scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension')!;
const shipped = caseFor(scenario)!;
const store = () => useControllerStore.getState();
const pass = (sec: number) => vi.advanceTimersByTime(sec * 1000);
const fromStation = (message: StationMessage) => {
  for (const h of [...line.handlers]) h(message);
};
const input = (seq: number, ...actions: unknown[]): StationMessage => ({ t: 'input', device: 'station-a', seq, actions });
const acks = () => (line.sent as HostMessage[]).filter((m) => m.t === 'ack');
const propofol = { type: 'give', item: 'propofol', amount: 100, unit: 'mg', route: 'iv' };

/** What a reload does: the page says it is leaving, its memory goes, and
 *  the tab's storage stays. A page that dies without saying so is `crash`. */
function reload({ crash = false } = {}) {
  if (!crash) keepRunForReload();
  store().teardown();
  line.sent.length = 0;
  const back = resumable(scenario);
  if (back) store().loadScenario(scenario, undefined, back);
  else store().loadScenario(scenario);
  return Boolean(back);
}

/** What of the session must come back the same: read from the session
 *  itself, since the store's copy is refreshed twice a second. */
const standing = () => {
  const s = store().engine!.snapshot();
  return {
    status: s.status,
    elapsedSec: s.elapsedSec,
    vitals: s.vitals,
    phaseId: s.phaseId,
    firedEventIds: s.firedEventIds,
    actions: s.actions,
    alarmsSilenced: s.alarmsSilenced,
  };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('sessionStorage', tab.storage);
  tab.items.clear();
  line.sent.length = 0;
  line.opened.length = 0;
  kept.archives.length = 0;
});

afterEach(() => {
  store().teardown();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a run with rules, after the controller’s page is reloaded', () => {
  it('tags its results on the displays with the word it had, and a new run with a new one', () => {
    store().loadScenario(scenario, undefined, { ...shipped, level: 'suggest' });
    store().start();
    pass(1);
    const tag = readKeptRun()?.displayTag;
    expect(tag).toMatch(/^[0-9a-f]{8}$/);
    expect(reload()).toBe(true);
    pass(1);
    expect(readKeptRun()?.displayTag).toBe(tag);
    store().loadScenario(scenario, undefined, { ...shipped, level: 'suggest' });
    pass(1);
    expect(readKeptRun()?.displayTag).not.toBe(tag);
  });

  it('comes back as the same session, where it stood', () => {
    store().loadScenario(scenario, undefined, { ...shipped, level: 'suggest' });
    const { sessionId, sessionCode, stationSecret } = store();
    store().start();
    pass(2);
    fromStation(input(1, { type: 'perform', what: 'verify_iv' }, propofol));
    pass(1);
    store().setRhythm('sinus_brady');
    store().markAction('preoxygenate', 'missed');
    store().triggerEvent(scenario.events[0].id);
    pass(3);
    const before = standing();
    const firings = store().engine!.getFirings();
    expect(firings.map((f) => f.eventId)).toEqual([scenario.events[0].id]);
    const level = store().rules?.level;
    const offered = store().rules?.suggestions.map((s) => s.what);

    expect(reload()).toBe(true);
    expect(store().resumed).toBe(true);
    expect({ sessionId: store().sessionId, sessionCode: store().sessionCode, stationSecret: store().stationSecret }).toEqual({
      sessionId,
      sessionCode,
      stationSecret,
    });
    expect(standing()).toEqual(before);
    // What fired last, and when, is worked out again with the rest.
    expect(store().engine!.getFirings()).toEqual(firings);
    expect(store().rules?.level).toBe(level);
    expect(store().rules?.suggestions.map((s) => s.what)).toEqual(offered);
    // Its stations are on the same line, under the same key.
    expect(line.opened.at(-1)).toEqual({ code: sessionCode, secret: stationSecret });
    // And the record says it happened, from the session's next step.
    pass(0.2);
    expect(store().engine!.snapshot().notes.some((n) => /resumed after the page hosting it/.test(n.text))).toBe(true);
  });

  it('carries on: the clock runs, the instructor’s controls and the station’s presses are taken', () => {
    store().loadScenario(scenario, undefined, { ...shipped, level: 'automatic' });
    store().start();
    pass(2);
    reload();
    pass(3);
    // Two seconds before the reload and three after.
    expect(store().engine!.getElapsedSec()).toBeCloseTo(5, 6);
    fromStation(input(1, propofol));
    store().setCapnoShape('bronchospasm');
    pass(0.5);
    expect(store().snapshot?.firedEventIds).toContain('propofol-induction');
    expect(store().snapshot?.vitals.capnoShape).toBe('bronchospasm');
  });

  it('does not take again what a station sent before the reload, and still says it has it', () => {
    store().loadScenario(scenario, undefined, { ...shipped, level: 'automatic' });
    store().start();
    pass(1);
    const half = { type: 'give', item: 'crystalloid', amount: 125, unit: 'mL', route: 'iv' };
    const bolus = () => store().snapshot?.actions.find((a) => a.actionId === 'give-fluid-bolus')?.status;
    fromStation(input(1, half));
    pass(0.5);
    reload();
    // The station did not hear the acknowledgement and sends it again.
    fromStation(input(1, half));
    pass(0.5);
    expect(acks()).toEqual([{ t: 'ack', device: 'station-a', seq: 1 }]);
    expect(bolus()).toBe('pending');
    fromStation(input(2, half));
    pass(0.5);
    expect(bolus()).toBe('done');
  });

  it('comes back held when it was held, and not started when it was not', () => {
    store().loadScenario(scenario, undefined, { ...shipped, level: 'automatic' });
    store().start();
    pass(4);
    store().pause();
    pass(1);
    reload();
    expect(store().snapshot?.status).toBe('paused');
    expect(store().snapshot?.elapsedSec).toBe(4);
    pass(5);
    expect(store().snapshot?.elapsedSec).toBe(4);
    store().start();
    pass(2);
    expect(store().engine!.getElapsedSec()).toBeCloseTo(6, 6);

    store().loadScenario(scenario, undefined, { ...shipped, level: 'suggest' });
    store().setRhythm('sinus_brady');
    reload();
    expect(store().snapshot?.status).toBe('idle');
    expect(store().rules?.level).toBe('suggest');
    expect(store().snapshot?.vitals.rhythm).toBe('sinus_brady');
  });

  it('comes back at most a couple of seconds earlier when the page died without warning', () => {
    store().loadScenario(scenario, undefined, { ...shipped, level: 'automatic' });
    store().start();
    pass(7.5);
    reload({ crash: true });
    const elapsed = store().engine!.getElapsedSec();
    expect(elapsed).toBeGreaterThanOrEqual(5.4);
    expect(elapsed).toBeLessThanOrEqual(7.5);
  });

  it('keeps what it needs as inputs arrive, so little is lost to a reload', () => {
    store().loadScenario(scenario, undefined, { ...shipped, level: 'automatic' });
    store().start();
    pass(1);
    fromStation(input(1, propofol));
    // One step for the session to take it, one tick for the tab to keep it.
    pass(0.3);
    const run = readKeptRun();
    expect(run?.inputLog.some((entry) => 'action' in entry && entry.action.type === 'give')).toBe(true);
    expect(run?.stationSeen).toEqual({ 'station-a': 1 });
  });

  it('is in the archive, not kept, once it has ended: by the instructor or by its rules', () => {
    store().loadScenario(scenario, undefined, { ...shipped, level: 'automatic' });
    store().start();
    pass(2);
    reload();
    pass(1);
    const id = store().endAndArchive();
    expect(kept.archives).toHaveLength(1);
    expect((kept.archives[0] as ArchivedSession).sessionId).toBe(id);
    expect(readKeptRun()).toBeNull();
    expect(resumable(scenario)).toBeNull();
  });

  it('keeps its learner stations where they were: a reload does not open it to other devices, or close it', () => {
    store().loadScenario(scenario, undefined, { ...shipped, level: 'automatic', stationsHere: true });
    const { sessionCode, stationSecret } = store();
    expect(store().stationsHere).toBe(true);
    expect(line.opened.at(-1)).toEqual({ code: sessionCode, secret: stationSecret, here: true });
    store().start();
    pass(1);
    expect(readKeptRun()?.stationsHere).toBe(true);
    // Brought back with nothing said, and then with the opposite asked for.
    expect(reload()).toBe(true);
    expect(store().stationsHere).toBe(true);
    expect(line.opened.at(-1)).toEqual({ code: sessionCode, secret: stationSecret, here: true });
    keepRunForReload();
    store().teardown();
    store().loadScenario(scenario, undefined, { ...resumable(scenario)!, stationsHere: false });
    expect(store().stationsHere).toBe(true);
    expect(line.opened.at(-1)).toEqual({ code: sessionCode, secret: stationSecret, here: true });

    // A run open to other devices is not closed to them by a reload either,
    // and keeps nothing more than it did.
    store().loadScenario(scenario, undefined, { ...shipped, level: 'automatic' });
    store().start();
    pass(1);
    expect(store().stationsHere).toBe(false);
    expect(readKeptRun()).not.toHaveProperty('stationsHere');
    keepRunForReload();
    store().teardown();
    store().loadScenario(scenario, undefined, { ...resumable(scenario)!, stationsHere: true });
    expect(store().stationsHere).toBe(false);
    expect(line.opened.at(-1)).toEqual({ code: store().sessionCode, secret: store().stationSecret });
  });

  it('keeps its monitor where it was told: a reload does not open it to displays on other devices, or close it', () => {
    store().loadScenario(scenario, undefined, { ...shipped, level: 'automatic', stationsHere: true, displaysHere: true });
    expect(store().displaysHere).toBe(true);
    store().start();
    pass(1);
    expect(readKeptRun()?.displaysHere).toBe(true);
    // Brought back with nothing said, and then with the opposite asked for.
    expect(reload()).toBe(true);
    expect(store().displaysHere).toBe(true);
    keepRunForReload();
    store().teardown();
    expect(store().displaysHere).toBe(false);
    store().loadScenario(scenario, undefined, { ...resumable(scenario)!, displaysHere: false });
    expect(store().displaysHere).toBe(true);

    // A run told to every display is not closed to them by a reload either,
    // and keeps nothing more than it did.
    store().loadScenario(scenario, undefined, { ...shipped, level: 'automatic' });
    store().start();
    pass(1);
    expect(store().displaysHere).toBe(false);
    expect(readKeptRun()).not.toHaveProperty('displaysHere');
    keepRunForReload();
    store().teardown();
    store().loadScenario(scenario, undefined, { ...resumable(scenario)!, displaysHere: true });
    expect(store().displaysHere).toBe(false);
  });

  it('is replaced by a run started afresh, with rules or without', () => {
    store().loadScenario(scenario, undefined, { ...shipped, level: 'automatic' });
    const first = store().sessionId;
    store().loadScenario(scenario, undefined, { ...shipped, level: 'suggest' });
    expect(readKeptRun()?.sessionId).toBe(store().sessionId);
    expect(store().sessionId).not.toBe(first);
    store().loadScenario(scenario);
    expect(readKeptRun()).toBeNull();
    expect(reload()).toBe(false);
    expect(store().resumed).toBe(false);
  });

  it('is not brought back into another scenario, another case, or from something that is not a run', () => {
    store().loadScenario(scenario, undefined, { ...shipped, level: 'automatic' });
    store().start();
    pass(1);
    const other = BUILT_IN_SCENARIOS.find((s) => s.id !== scenario.id)!;
    expect(resumable(other)).toBeNull();
    const key = [...tab.items.keys()][0];
    const run = JSON.parse(tab.items.get(key)!);
    tab.items.set(key, JSON.stringify({ ...run, packVersion: '0.0.0-other' }));
    expect(resumable(scenario)).toBeNull();
    tab.items.set(key, JSON.stringify({ ...run, steps: -1 }));
    expect(resumable(scenario)).toBeNull();
    tab.items.set(key, 'not json');
    expect(resumable(scenario)).toBeNull();
    tab.items.set(key, JSON.stringify({ ...run, extra: true }));
    expect(resumable(scenario)).toBeNull();
  });

  it('drops an input it kept that the session would not take, as it would on arrival', () => {
    store().loadScenario(scenario, undefined, { ...shipped, level: 'automatic' });
    store().start();
    pass(1);
    fromStation(input(1, propofol));
    pass(0.5);
    const key = [...tab.items.keys()][0];
    const run = JSON.parse(tab.items.get(key)!);
    run.inputLog.push({ step: 5, action: { type: 'give', item: 'propofol', amount: -1, unit: 'mg' } });
    run.inputLog.push({ step: 6, override: { type: 'command', command: { name: 'no_such_control' } } });
    tab.items.set(key, JSON.stringify(run));
    expect(reload()).toBe(true);
    expect(store().snapshot?.firedEventIds).toContain('propofol-induction');
    expect(store().snapshot?.status).toBe('running');
  });
});

describe('a learner station on a case with no rules', () => {
  const plain: Scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'laryngospasm-lma')!;
  const tray = stationCaseFor(plain)!;
  const withStation = () => store().loadScenario(plain, store().sessionCode, { ...tray, level: 'manual' });

  it('keeps the code and the instructor’s settings when it is turned on, and off again', () => {
    store().loadScenario(plain);
    const code = store().sessionCode;
    store().setAutoEvents(true);
    store().setPreBrief(true);
    store().setLearnerAlarmSetup(false);
    withStation();
    expect(store()).toMatchObject({ sessionCode: code, rules: { level: 'manual', byHand: true } });
    expect(store().stationSecret).not.toBeNull();
    expect(store().snapshot).toMatchObject({ autoEventsEnabled: true, preBrief: { patient: plain.patient } });
    // The machine's tiles only where the scenario has them.
    expect(store().snapshot!.vitals.vent === undefined).toBe(plain.baselineVitals.vent === undefined);
    store().loadScenario(plain, code);
    expect(store()).toMatchObject({ sessionCode: code, rules: null, stationSecret: null });
    expect(store().snapshot).toMatchObject({ autoEventsEnabled: true, learnerAlarmSetup: false, preBrief: { patient: plain.patient } });
  });

  it('is not brought back into a case that has been edited since, whatever its version says', () => {
    withStation();
    store().start();
    pass(2);
    keepRunForReload();
    store().teardown();
    // Out of storage its fields may come in another order: the same case.
    const again = Object.fromEntries(Object.entries(structuredClone(plain)).reverse()) as unknown as Scenario;
    expect(resumable(again)).not.toBeNull();
    expect(resumable({ ...plain, baselineVitals: { ...plain.baselineVitals, hr: plain.baselineVitals.hr + 20 } })).toBeNull();
  });

  it('is off, with nothing sent to anyone, unless it is chosen', () => {
    store().loadScenario(plain);
    expect(store()).toMatchObject({ rules: null, stationSecret: null });
    expect(line.opened).toEqual([]);
  });

  it('comes back after a reload as it stood, and its record runs again', () => {
    store().loadScenario(plain);
    store().setAutoEvents(true);
    withStation();
    const { sessionId, stationSecret } = store();
    store().start();
    pass(2);
    fromStation(input(1, propofol, { type: 'call_help' }));
    pass(2);
    store().triggerEvent(plain.events[0].id);
    store().markAction(plain.expectedActions[0].id, 'done');
    pass(2);
    const before = standing();
    keepRunForReload();
    store().teardown();
    const back = resumable(plain);
    expect(back?.pack.byHand).toBe(true);
    store().loadScenario(plain, undefined, back!);
    expect(store()).toMatchObject({ sessionId, stationSecret, resumed: true, rules: { byHand: true } });
    expect(standing()).toEqual(before);
    // The same press again, after the reload, is the same press.
    fromStation(input(1, propofol, { type: 'call_help' }));
    pass(1);
    store().endAndArchive();
    const record = kept.archives.at(-1) as ArchivedSession;
    const lines = record.snapshot.log.map((entry) => entry.label);
    expect(lines.filter((l) => l === 'Called for help')).toHaveLength(1);
    expect(lines.filter((l) => l === 'Propofol 100 mg IV')).toHaveLength(1);
    expect(checkReplay(record, plain)).toEqual({ state: 'same' });
  });
});
