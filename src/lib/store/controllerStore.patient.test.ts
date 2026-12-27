import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchivedSession, Scenario } from '../engine/types';
import { caseFor } from '../rules/builtin';
import { checkReplayOf } from '../rules/replayArchive';
import { parsePack, type Pack, type Patient, type PatientKind } from '../rules/session';
import { SCRIPTED_FIXTURE_PACK } from '../rules/testkit';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import type { HostMessage } from '../station/wire';
import type { SyncChannel } from '../sync/types';

/**
 * Two things a host can ask of the faculty controller's store on a run
 * with a case's rules on, which the app's own screens do not use yet:
 *
 * - what the case's patient reports of itself, and a way to tell it
 *   something has happened, for a host whose cases run a patient of its
 *   own kind and draw a panel for it;
 * - how much the run coaches (guided, practice, exam), through the run, a
 *   reload of the page and the saved record.
 *
 * The transports are recorders and the tab's storage is a map, so the real
 * store and the real session run on top of them. The patient and the rules
 * here are stand-ins made up for the test: not physiology, not teaching
 * content.
 */

const display = vi.hoisted(() => ({ sent: [] as unknown[] }));
const line = vi.hoisted(() => ({ sent: [] as unknown[] }));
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
    send: (m) => void display.sent.push(JSON.parse(JSON.stringify(m))),
    onMessage: () => () => {},
    onStatus: () => () => {},
    getHealth: () => [{ kind: 'broadcast', state: 'connected' }],
    close: () => {},
  }),
}));

vi.mock('../station/line', async (original) => ({
  ...(await original<typeof import('../station/line')>()),
  hostEnd: () => ({
    send: (m: unknown) => void line.sent.push(JSON.parse(JSON.stringify(m))),
    onMessage: () => () => {},
    close: () => {},
  }),
}));

vi.mock('./sessionArchive', () => ({
  archiveSession: (archive: unknown) => {
    kept.archives.push(archive);
    return { ok: true };
  },
}));

import { keepRunForReload, useControllerStore } from './controllerStore';
import { readKeptRun } from './keptRun';
import { validateArchivedSession } from './sessionExport';
import { useToastStore } from './toastStore';

const store = () => useControllerStore.getState();
const pass = (sec: number) => vi.advanceTimersByTime(sec * 1000);
const toasts = () => useToastStore.getState().toasts.map((t) => t.message);
const archive = () => kept.archives[kept.archives.length - 1] as ArchivedSession;

/**
 * A stand-in for a patient of a host's own kind: it computes the heart
 * rate, adds a made-up 10 to it for each "poke", and reports how many
 * pokes it has had.
 */
const poked: PatientKind = {
  id: 'poked',
  ownedVitals: ['hr'],
  usesFormulary: false,
  parseSpec: (raw) => ({ ok: true, spec: raw }),
  signalNames: () => ['poke'],
  create: (): Patient => {
    const pokes: number[] = [];
    return {
      apply: () => ({}),
      step: () => undefined,
      project: () => ({ vitals: { hr: 60 + pokes.reduce((sum, p) => sum + p, 0) } }),
      facts: () => ({ pokes: pokes.length }),
      traceSample: () => ({ pokes: pokes.length }),
      glotticExposure: () => 0,
      signal: (_name, value) => void pokes.push(value ?? 10),
    };
  },
};

function parsed(raw: unknown, kinds: PatientKind[] = []): Pack {
  const result = parsePack(raw, kinds);
  if (!result.ok) throw new Error(result.errors.join('; '));
  return result.pack;
}

const END = [{ outcome: 'time', when: { fact: 'elapsedSec', gte: 60 } }];
const { formulary: _none, autoEvents: _off, ...FIXTURE } = SCRIPTED_FIXTURE_PACK;
const pokedPack = () => parsed({ ...FIXTURE, id: 'test-poked', patient: 'poked', director: { end: END } }, [poked]);
const scriptedPack = () => parsed({ ...SCRIPTED_FIXTURE_PACK, id: 'test-scripted', autoEvents: false, director: { end: END } });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('sessionStorage', tab.storage);
  tab.items.clear();
  display.sent.length = 0;
  line.sent.length = 0;
  kept.archives.length = 0;
  useToastStore.setState({ toasts: [] });
});

afterEach(() => {
  store().teardown();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('what the patient of a run with rules reports, on the controller', () => {
  it('is not there on a run without rules, and is let go with the run', () => {
    const pack = pokedPack();
    store().loadScenario(pack.scenario);
    expect(store().patient).toBeNull();
    store().loadScenario(pack.scenario, undefined, { pack, level: 'automatic' });
    expect(store().patient).not.toBeNull();
    store().teardown();
    expect(store().patient).toBeNull();
  });

  it('is the facts the case’s rules read', () => {
    const pack = pokedPack();
    store().loadScenario(pack.scenario, undefined, { pack, level: 'automatic' });
    store().start();
    pass(3);
    expect(store().patient?.facts.pokes).toBe(0);
    expect(store().patient?.facts.elapsedSec).toBeCloseTo(3, 6);
    expect(store().patient?.held).toEqual([]);
  });

  it('shows a number the instructor is holding, with the patient’s own underneath', () => {
    const pack = pokedPack();
    store().loadScenario(pack.scenario, undefined, { pack, level: 'automatic' });
    store().start();
    pass(1);
    store().setVital('hr', 100, 0);
    pass(1);
    expect(store().snapshot?.vitals.hr).toBe(100);
    expect(store().patient?.held).toEqual([{ key: 'hr', value: 100, own: 60 }]);
  });

  it('takes a number the patient computes over, and gives it back, by the same two inputs', () => {
    const pack = pokedPack();
    store().loadScenario(pack.scenario, undefined, { pack, level: 'automatic' });
    store().start();
    pass(1);
    store().takeVitals({ hr: 100 }, 0, 'Tachycardia');
    pass(1);
    expect(store().patient?.held).toEqual([{ key: 'hr', value: 100, own: 60 }]);
    // One that is not held is left alone, and says nothing.
    store().returnVitals(['hr', 'spo2'], 0);
    pass(1);
    expect(store().patient?.held).toEqual([]);
    expect(store().snapshot?.vitals.hr).toBe(60);
    expect(toasts()).toEqual([]);
  });

  it('sets, and does not hold, a number of a scripted patient on a run with rules', () => {
    const read = parsePack(SCRIPTED_FIXTURE_PACK);
    if (!read.ok) throw new Error(read.errors.join('; '));
    const { pack } = read;
    store().loadScenario(pack.scenario, undefined, { pack, level: 'automatic' });
    store().start();
    pass(1);
    const before = store().snapshot!.vitals;
    store().takeVitals({ sbp: 72, dbp: 40 }, 0, 'Pressure drop');
    pass(1);
    expect(store().snapshot!.vitals).toMatchObject({ sbp: 72, dbp: 40, hr: before.hr, spo2: before.spo2 });
    expect(store().engine!.getVitalCourse('sbp').manual).toBe(false);
    expect(store().patient?.held).toEqual([]);
    expect(toasts()).toEqual([]);
  });

  it('lets a held number go: it goes back to the patient’s own, and the record has it', () => {
    const pack = pokedPack();
    store().loadScenario(pack.scenario, undefined, { pack, level: 'automatic' });
    store().start();
    pass(1);
    store().setVital('hr', 100, 0);
    pass(1);
    store().releaseVital('hr', 0);
    pass(1);
    expect(store().snapshot?.vitals.hr).toBe(60);
    expect(store().patient?.held).toEqual([]);
    expect(toasts()).toEqual([]);
    keepRunForReload();
    expect(
      readKeptRun()!.inputLog.some(
        (e) => 'override' in e && e.override.type === 'command' && e.override.command.name === 'release_vital',
      ),
    ).toBe(true);
    store().endAndArchive();
    expect(checkReplayOf(JSON.parse(JSON.stringify(archive())), pack)).toEqual({ state: 'same' });
  });

  it('is not offered a return to the start values: such a patient runs its own numbers, and the session refuses one that is sent', () => {
    const pack = pokedPack();
    store().loadScenario(pack.scenario, undefined, { pack, level: 'automatic' });
    expect(store().returnsToStart).toBe(false);
    // Before the start, while it runs and while it is held.
    store().returnToStart();
    store().start();
    pass(1);
    expect(store().returnsToStart).toBe(false);
    store().returnToStart(3);
    pass(1);
    store().pause();
    store().returnToStart();
    const refusal = 'Not done: the poked patient runs its own numbers, so it has no start values to go back to.';
    expect(toasts()).toEqual([refusal, refusal, refusal]);
    const labels = store().engine!.getFullLog().map((l) => l.label);
    expect(labels).not.toContain('Returned to start values');
    expect(labels).not.toContain('Instructor override');
    expect(store().snapshot?.vitals.hr).toBe(60);
    // Refused, and in the record all the same: it is refused again when the record is run again.
    store().endAndArchive();
    expect(archive().replay?.inputLog.map((e) => (e.override as { type: string }).type)).toEqual(['command', 'command', 'pause', 'command']);
    expect(checkReplayOf(JSON.parse(JSON.stringify(archive())), pack)).toEqual({ state: 'same' });
    // A scripted patient is offered it, and a run with no rules always is.
    const scripted = scriptedPack();
    store().loadScenario(scripted.scenario, undefined, { pack: scripted, level: 'automatic' });
    expect(store().returnsToStart).toBe(true);
    store().loadScenario(pack.scenario, undefined, { pack, level: 'automatic' });
    expect(store().returnsToStart).toBe(false);
    store().teardown();
    expect(store().returnsToStart).toBe(true);
  });

  it('is told when there is nothing to let go; without rules a release does nothing', () => {
    const pack = pokedPack();
    store().loadScenario(pack.scenario, undefined, { pack, level: 'automatic' });
    store().start();
    pass(1);
    store().releaseVital('hr');
    pass(1);
    expect(toasts()).toEqual(['Not done: hr is not being held.']);
    store().teardown();
    useToastStore.setState({ toasts: [] });
    store().loadScenario(pack.scenario);
    store().start();
    store().setVital('hr', 100, 0);
    store().releaseVital('hr');
    pass(1);
    expect(store().snapshot?.vitals.hr).toBe(100);
    expect(toasts()).toEqual([]);
  });

  it('stays on the controller: a display is sent none of it', () => {
    const pack = pokedPack();
    store().loadScenario(pack.scenario, undefined, { pack, level: 'automatic' });
    store().start();
    store().signalPatient('poke');
    pass(2);
    expect(store().patient?.facts.pokes).toBe(1);
    expect(display.sent.length).toBeGreaterThan(0);
    expect(JSON.stringify(display.sent)).not.toMatch(/pokes|"facts"|"held"/);
  });
});

describe('telling the patient something has happened', () => {
  describe.each([
    ['', false],
    [', after a reload', true],
  ])('set up before the start, and the rules then turned off%s', (_when, reloaded) => {
    const pack = pokedPack();
    const on = { pack, level: 'automatic' } as const;
    const off = (agreed: string[] = []) => store().changeSession(pack.scenario, undefined, agreed);
    const settle = () => {
      if (!reloaded) return;
      keepRunForReload();
      const back = readKeptRun()!;
      store().teardown();
      store().loadScenario(pack.scenario, undefined, { ...on, resume: back });
    };
    const added = (label: string, vitals: object) => ({ label, category: 'physiology' as const, effects: [{ vitals, overSec: 0 }] });

    it('an event the session refused is not added after all, and the next one keeps its name', () => {
      store().loadScenario(pack.scenario, undefined, on);
      store().addAdhocEvent(added('Refused', { hr: 150 }));
      expect(toasts()).toHaveLength(1);
      const id = store().addAdhocEvent(added('Taken', { spo2: 80 }));
      store().pinNextEvent(id);
      settle();
      expect(off()).toEqual([]);
      expect(store().engine!.getEvents().filter((e) => e.id.startsWith('adhoc')).map((e) => [e.id, e.label])).toEqual([[id, 'Taken']]);
      expect(store().engine!.getPinnedNextEventId()).toBe(id);
    });

    it('a number held and let go is where it was, and stays there', () => {
      store().loadScenario(pack.scenario, undefined, on);
      const start = pack.scenario.baselineVitals.hr;
      store().setVital('hr', 120, 3);
      store().releaseVital('hr');
      settle();
      const lost = off();
      expect(off(lost)).toEqual([]);
      store().start();
      pass(10);
      expect(store().snapshot?.vitals.hr).toBe(start);
    });

    it('a signal that would be lost is said, whatever else is', () => {
      store().loadScenario(pack.scenario, undefined, on);
      store().setVital('hr', 120, 0);
      store().signalPatient('poke');
      settle();
      expect(off()).toContain('a change this kind of run does not take');
    });
  });

  it('a control that was refused is not asked about when only the level changes', () => {
    const pack = pokedPack();
    const on = { pack, level: 'automatic' } as const;
    store().loadScenario(pack.scenario, undefined, on);
    store().releaseVital('hr');
    expect(toasts()).toHaveLength(1);
    expect(store().changeSession(pack.scenario, { ...on, mode: 'guided' })).toEqual([]);
  });

  it('before the start, is said before it is lost with the rules, also after a reload', () => {
    const pack = pokedPack();
    const on = { pack, level: 'automatic' } as const;
    store().loadScenario(pack.scenario, undefined, on);
    store().signalPatient('poke');
    const asked = ['a change this kind of run does not take'];
    expect(store().changeSession(pack.scenario, undefined)).toEqual(asked);
    keepRunForReload();
    const back = readKeptRun()!;
    store().teardown();
    store().loadScenario(pack.scenario, undefined, { ...on, resume: back });
    expect(store().changeSession(pack.scenario, undefined)).toEqual(asked);
    expect(store().rules).not.toBeNull();
    // From rules to rules it is kept.
    expect(store().changeSession(pack.scenario, on)).toEqual([]);
    store().start();
    pass(1);
    expect(store().snapshot?.vitals.hr).toBe(70);
  });

  it('reaches the patient on the session’s next step, and the patient answers', () => {
    const pack = pokedPack();
    store().loadScenario(pack.scenario, undefined, { pack, level: 'automatic' });
    store().start();
    pass(1);
    store().signalPatient('poke');
    store().signalPatient('poke', 25);
    pass(1);
    expect(store().patient?.facts.pokes).toBe(2);
    expect(store().snapshot?.vitals.hr).toBe(95);
    expect(toasts()).toEqual([]);
  });

  it('is an instructor’s input: it is kept, and comes back with the run after a reload', () => {
    const pack = pokedPack();
    store().loadScenario(pack.scenario, undefined, { pack, level: 'automatic' });
    store().start();
    pass(1);
    store().signalPatient('poke', 25);
    pass(2);
    keepRunForReload();
    store().teardown();
    const back = readKeptRun()!;
    expect(back.inputLog.some((e) => 'override' in e && e.override.type === 'signal')).toBe(true);
    store().loadScenario(pack.scenario, undefined, { pack, level: 'automatic', resume: back });
    expect(store().patient?.facts.pokes).toBe(1);
    expect(store().engine!.snapshot().vitals.hr).toBe(85);
  });

  it('is in the saved record, which runs again to the same record', () => {
    const pack = pokedPack();
    store().loadScenario(pack.scenario, undefined, { pack, level: 'automatic' });
    store().start();
    pass(1);
    store().signalPatient('poke', 25);
    pass(2);
    store().endAndArchive();
    expect(archive().snapshot.vitals.hr).toBe(85);
    expect(checkReplayOf(JSON.parse(JSON.stringify(archive())), pack)).toEqual({ state: 'same' });
  });

  it('is refused, and said so, by a patient that takes no such thing', () => {
    const scripted = scriptedPack();
    store().loadScenario(scripted.scenario, undefined, { pack: scripted, level: 'automatic' });
    store().start();
    store().signalPatient('poke');
    pass(1);
    expect(toasts()).toEqual(['Not done: a scripted patient takes no signals.']);
  });

  it('does nothing on a run without rules', () => {
    const pack = pokedPack();
    store().loadScenario(pack.scenario);
    store().start();
    store().signalPatient('poke');
    pass(1);
    expect(store().patient).toBeNull();
    expect(toasts()).toEqual([]);
  });
});

describe('how much a run coaches', () => {
  /** A case that waits for a vasopressor from the first second, with an
   *  early hint and a last one, and one rule that is for a guided run only. */
  const GUIDED_ONLY = 'Guided: the pressure was pointed out';
  const coached = () =>
    parsed({
      ...SCRIPTED_FIXTURE_PACK,
      id: 'test-coached',
      autoEvents: false,
      director: {
        detectors: [
          {
            actionId: 'administer-vasopressor',
            opens: { fact: 'elapsedSec', gte: 1 },
            done: { action: 'drug', where: { class: 'vasopressor' } },
            hints: [
              { tier: 1, afterSec: 2, say: 'Look at the pressure.' },
              { tier: 3, afterSec: 4, say: 'Give a vasopressor.' },
            ],
          },
        ],
        rules: [{ id: 'guided-only', modes: ['guided'], when: { fact: 'elapsedSec', gte: 2 }, do: [{ log: GUIDED_ONLY }] }],
        end: END,
      },
    });
  const scenario: Scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension')!;
  /** Any view will do: with one, the run takes learner stations. */
  const view = caseFor(scenario)!.view;
  const cues = () =>
    (line.sent as HostMessage[])
      .flatMap((m) => (m.t === 'out' ? m.outs : []))
      .flatMap((out) => (out.type === 'cue' ? [out.say] : []));
  const labels = () => store().engine!.getFullLog().map((l) => l.label);
  const open = (mode?: 'guided' | 'practice' | 'exam') => {
    const pack = coached();
    store().loadScenario(pack.scenario, undefined, { pack, level: 'automatic', view, ...(mode ? { mode } : {}) });
    store().start();
    return pack;
  };

  it('is said on the controller while the run has rules, and not otherwise', () => {
    const pack = coached();
    store().loadScenario(pack.scenario);
    expect(store().coaching).toBeNull();
    store().loadScenario(pack.scenario, undefined, { pack, level: 'automatic' });
    expect(store().coaching).toBe('practice');
    store().loadScenario(pack.scenario, undefined, { pack, level: 'automatic', mode: 'exam' });
    expect(store().coaching).toBe('exam');
    store().teardown();
    expect(store().coaching).toBeNull();
  });

  it('is practice when nothing is said: a station is shown only the last hint', () => {
    open();
    pass(8);
    expect(cues()).toEqual(['Give a vasopressor.']);
    expect(labels()).not.toContain(GUIDED_ONLY);
  });

  it('shows a station every hint when guided, and runs the rules that are for a guided run', () => {
    open('guided');
    pass(8);
    expect(cues()).toEqual(['Look at the pressure.', 'Give a vasopressor.']);
    expect(labels()).toContain(GUIDED_ONLY);
  });

  it('shows a station no hint in an exam', () => {
    open('exam');
    pass(8);
    expect(cues()).toEqual([]);
    expect(labels()).not.toContain(GUIDED_ONLY);
  });

  it('comes back after a reload at the level it ran at, whatever is asked for then', () => {
    const pack = open('guided');
    pass(4);
    expect(cues()).toEqual(['Look at the pressure.']);
    keepRunForReload();
    store().teardown();
    const back = readKeptRun()!;
    expect(back.mode).toBe('guided');
    line.sent.length = 0;
    store().loadScenario(pack.scenario, undefined, { pack, level: 'automatic', view, resume: back, mode: 'exam' });
    expect(store().coaching).toBe('guided');
    expect(labels()).toContain(GUIDED_ONLY);
    pass(5);
    // The early hint was shown before the reload; the last one comes after it.
    expect(cues()).toEqual(['Give a vasopressor.']);
  });

  it('leaves what is kept for a reload, and the saved record, as they were for a practice run', () => {
    open();
    pass(3);
    keepRunForReload();
    expect(readKeptRun()).not.toHaveProperty('mode');
    store().endAndArchive();
    expect(archive().replay).not.toHaveProperty('mode');
  });

  it('is written in the saved record, which runs again only under it', () => {
    const pack = open('guided');
    pass(6);
    store().endAndArchive();
    const saved = JSON.parse(JSON.stringify(archive())) as ArchivedSession;
    expect(saved.replay?.mode).toBe('guided');
    // A record with the level in it is still a record the app reads back.
    const valid = validateArchivedSession(saved);
    expect(valid.ok, valid.ok ? '' : valid.errors.join('; ')).toBe(true);
    expect(checkReplayOf(saved, pack)).toEqual({ state: 'same' });
    const { mode: _mode, ...asPractice } = saved.replay!;
    expect(checkReplayOf({ ...saved, replay: asPractice }, pack)).toMatchObject({ state: 'differs' });
  });
});
