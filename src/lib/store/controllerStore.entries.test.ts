import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchivedSession, LogEntry, Scenario } from '../engine/types';
import { hostedCaseFor } from '../rules/builtin';
import { checkReplay } from '../rules/replayArchive';
import { ownedVitalsSetBy } from '../rules/session/pack';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import { deviceId, keepNextSeq, keepWaitingInputs, nextSeq, waitingInputs, type TabStorage } from '../station/device';
import { learnersFeed } from '../station/feed';
import { Outbox } from '../station/outbox';
import type { HostMessage, StationMessage } from '../station/wire';
import type { SyncChannel } from '../sync/types';

/**
 * One thing a learner did is one line: once in the instructor's feed of
 * what the learners did, once in the record, at the same time and from the
 * same source, whether it was pressed at a station or entered by the
 * instructor in the Learners tab. Checked with the real store, session and
 * cases, on a run with a case's rules and on one with a station and no
 * rules, through what a lab does to it: a line that drops, a message sent
 * again, a page reloaded, a record run again. Only the wire is a recorder.
 */

const line = vi.hoisted(() => ({ sent: [] as unknown[], handlers: new Set<(m: unknown) => void>() }));
const display = vi.hoisted(() => ({ sent: [] as unknown[] }));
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
    send: (m: unknown) => void display.sent.push(JSON.parse(JSON.stringify(m))),
    onMessage: () => () => {},
    onStatus: () => () => {},
    getHealth: () => [{ kind: 'broadcast', state: 'connected' }],
    close: () => {},
  }),
}));

vi.mock('../station/line', async (original) => ({
  ...(await original<typeof import('../station/line')>()),
  // Each run's line has a key of its own: what is sent to one is not heard on the last.
  hostEnd: () => {
    line.handlers.clear();
    const mine = new Set<(m: unknown) => void>();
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

import { keepRunForReload, PAD_DEVICE, useControllerStore } from './controllerStore';
import { resumable } from './resumeRun';
import { RulesRun } from './rulesRun';

const store = () => useControllerStore.getState();
const pass = (sec: number) => vi.advanceTimersByTime(sec * 1000);
const give = (item: string, amount: number, unit: string) => ({ type: 'give', item, amount, unit });
const PROPOFOL = give('propofol', 100, 'mg');
const FLUID = give('crystalloid', 250, 'mL');

const toHost = (message: StationMessage) => {
  for (const h of [...line.handlers]) h(message);
};
const station = (seq: number, actions: unknown[], device = 'station-a') => toHost({ t: 'input', device, seq, actions });
const pad = (seq: number, ...actions: unknown[]) => store().learnerPad()!.send({ t: 'input', device: PAD_DEVICE, seq, actions });

/** The run's own log, whole, as the run screen reads it. */
const log = (): LogEntry[] => store().sessionLog();
const feed = () => learnersFeed(log());
const named = (lines: readonly { text: string }[], what: RegExp) => lines.filter((l) => what.test(l.text));
/** What the log says was given, whoever gave it. */
const given = (what: RegExp, from: readonly LogEntry[] = log()) => from.filter((l) => what.test(l.label));

const end = () => {
  store().endAndArchive();
  return kept.archives.at(-1) as ArchivedSession;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('sessionStorage', tab.storage);
  tab.items.clear();
  line.sent.length = 0;
  display.sent.length = 0;
  kept.archives.length = 0;
});

afterEach(() => {
  store().teardown();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe.each([
  ['a case with its rules on', 'induction-hypotension'],
  ['a case with a station and no rules', 'laryngospasm-lma'],
])('what the learners did, on %s', (_kind, scenarioId) => {
  const scenario: Scenario = BUILT_IN_SCENARIOS.find((s) => s.id === scenarioId)!;
  const found = hostedCaseFor(scenario)!;
  const level = found.pack.byHand ? ('manual' as const) : ('automatic' as const);
  const begin = (sec = 1) => {
    store().loadScenario(scenario, undefined, { ...found, level });
    store().start();
    pass(sec);
  };
  /** What a reload does. A page that dies without saying so is `crash`. */
  const reload = ({ crash = false } = {}) => {
    if (!crash) keepRunForReload();
    store().teardown();
    const back = resumable(scenario);
    expect(back, 'the run comes back').not.toBeNull();
    store().loadScenario(scenario, undefined, back!);
  };

  describe('attribution', () => {
    it('shows an entry at the pad and another at a station once each, each with its own source, in the feed and in the record', () => {
      begin();
      pad(1, PROPOFOL);
      pass(3);
      station(1, [FLUID]);
      pass(3);
      expect(feed().map((l) => [l.from, l.text])).toEqual([
        ['Station 1', expect.stringMatching(/Ringer.*250 mL/)],
        ['Entered by instructor', expect.stringMatching(/Propofol 100 mg/)],
      ]);
      expect(given(/Propofol 100 mg/)).toEqual([expect.objectContaining({ from: { via: 'voice', by: 'faculty' } })]);
      expect(given(/250 mL/)).toEqual([expect.objectContaining({ from: { via: 'touch', by: 'station-a' } })]);

      const live = feed();
      const record = end();
      expect(given(/Propofol 100 mg/, record.snapshot.log)).toHaveLength(1);
      expect(given(/250 mL/, record.snapshot.log)).toHaveLength(1);
      expect(learnersFeed(record.snapshot.log)).toEqual(live);
      const inputs = record.replay!.inputLog.filter((e) => 'action' in e);
      expect(inputs.map((e) => [e.via, e.by])).toEqual([
        ['voice', 'faculty'],
        ['touch', 'station-a'],
      ]);
    });

    it('tells two stations apart, and a station that takes the pad’s name from the instructor', () => {
      begin();
      station(1, [PROPOFOL], 'station-a');
      station(1, [FLUID], PAD_DEVICE);
      pass(1);
      expect(feed().map((l) => l.from)).toEqual(['Station 2', 'Station 1']);
    });

    it('leaves out what the instructor did as the instructor: a mark, an event, a vital, a note', () => {
      begin();
      const action = scenario.expectedActions[0].id;
      const event = store().engine!.getEvents()[0].id;
      store().markAction(action, 'done');
      store().triggerEvent(event);
      store().setVital('hr', 99);
      store().addNote('A note for the record');
      pass(1);
      expect(feed()).toEqual([]);
      pad(1, PROPOFOL);
      station(1, [FLUID]);
      pass(1);
      expect(feed()).toHaveLength(2);
      // In the record too, only what the learners did says who it came from.
      const { log: record } = end().snapshot;
      expect(record.filter((l) => 'from' in l)).toHaveLength(2);
      expect(record.filter((l) => l.kind === 'action' || l.kind === 'event' || l.kind === 'note').every((l) => !('from' in l))).toBe(true);
    });

    it('has nothing in the feed or the record of an entry that came to nothing', () => {
      begin();
      const before = log().length;
      station(1, [give('no-such-drug', 1, 'mg')]);
      pad(1, give('no-such-drug', 1, 'mg'));
      pass(1);
      expect(feed()).toEqual([]);
      expect(log().slice(before).filter((l) => /no-such-drug/.test(l.label))).toEqual([]);
    });
  });

  describe('timestamps', () => {
    it('gives an entry the time the record gives it, whichever tenth of a second it came on', () => {
      begin();
      // Past each whole second the clock's own sum of tenths falls a hair short of it.
      for (let seq = 1; seq <= 25; seq++) {
        if (seq % 2) station(seq, [give('crystalloid', seq, 'mL')]);
        else pad(seq, give('crystalloid', seq, 'mL'));
        pass(0.7);
      }
      const shown = feed();
      expect(shown).toHaveLength(25);
      const { log: record } = end().snapshot;
      for (let seq = 1; seq <= 25; seq++) {
        const [entry] = record.filter((l) => new RegExp(` ${seq} mL`).test(l.label));
        const [seen] = shown.filter((l) => new RegExp(` ${seq} mL`).test(l.text));
        expect(seen.atSec, `entry ${seq}`).toBe(entry.t);
        expect(seen.from, `entry ${seq}`).toBe(seq % 2 ? 'Station 1' : 'Entered by instructor');
        // And it is the session's clock when it came, not when the screen was next told.
        expect(Math.abs(entry.t - (1 + (seq - 1) * 0.7)), `entry ${seq}`).toBeLessThanOrEqual(1);
      }
    });
  });

  describe('a line that drops', () => {
    /** A real station's sender over a line that can lose either direction. */
    const tablet = (storage: TabStorage, code = 'AB2C') => {
      const wire = { out: true, back: true };
      const device = deviceId(storage, (bytes) => bytes.fill(7));
      const outbox = new Outbox({
        device,
        send: (message) => {
          if (!wire.out) return;
          const before = line.sent.length;
          toHost(message);
          if (!wire.back) return;
          for (const m of line.sent.slice(before) as HostMessage[]) if (m.t === 'ack') queueMicrotask(() => outbox.acknowledge(m.device, m.seq));
        },
        setTimer: (run, ms) => setTimeout(run, ms),
        clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
        changed: () => {},
        startAt: nextSeq(storage),
        numbered: (next) => keepNextSeq(storage, next),
        waiting: waitingInputs(storage, code, ''),
        kept: (waiting) => keepWaitingInputs(storage, code, '', waiting),
      });
      return { outbox, wire, device };
    };
    const ownTab = (): TabStorage => {
      const items = new Map<string, string>();
      return { getItem: (k) => items.get(k) ?? null, setItem: (k, v) => void items.set(k, v) };
    };
    const later = (sec: number) => vi.advanceTimersByTimeAsync(sec * 1000);

    it('loses nothing pressed while the line was down, and keeps the order', async () => {
      begin();
      const { outbox, wire } = tablet(ownTab());
      wire.out = false;
      outbox.enqueue([PROPOFOL]);
      outbox.enqueue([FLUID]);
      await later(4);
      expect(feed()).toEqual([]);
      wire.out = true;
      await later(4);
      expect(outbox.waiting).toBe(0);
      expect(feed().map((l) => l.text)).toEqual([expect.stringMatching(/250 mL/), expect.stringMatching(/Propofol/)]);
      expect(given(/Propofol 100 mg/)).toHaveLength(1);
    });

    it('takes a press once when only its acknowledgement was lost, however often it is sent again', async () => {
      begin();
      const { outbox, wire } = tablet(ownTab());
      wire.back = false;
      outbox.enqueue([PROPOFOL]);
      await later(5);
      expect(outbox.waiting).toBe(1);
      const seen = feed();
      expect(seen).toHaveLength(1);
      wire.back = true;
      await later(2);
      expect(outbox.waiting).toBe(0);
      expect(feed()).toEqual(seen);
      expect(given(/Propofol 100 mg/)).toHaveLength(1);
    });

    it('brings a reloaded station back as the same station, with what had not got through once and what had not twice', async () => {
      begin();
      const storage = ownTab();
      const first = tablet(storage);
      first.outbox.enqueue([PROPOFOL]);
      await later(1);
      // Taken by the controller, and its acknowledgement lost with the page.
      first.wire.back = false;
      first.outbox.enqueue([FLUID]);
      await later(1);
      // Never reached the controller.
      first.wire.out = false;
      first.outbox.enqueue([give('fentanyl', 50, 'mcg')]);
      first.outbox.close();

      const again = tablet(storage);
      expect(again.device).toBe(first.device);
      await later(3);
      again.outbox.enqueue([give('phenylephrine', 100, 'mcg')]);
      await later(2);
      expect(feed().map((l) => l.text)).toEqual([
        expect.stringMatching(/Phenylephrine/),
        expect.stringMatching(/Fentanyl/),
        expect.stringMatching(/250 mL/),
        expect.stringMatching(/Propofol/),
      ]);
      expect(new Set(feed().map((l) => l.from))).toEqual(new Set(['Station 1']));
    });

    it('takes what a station sends again after the controller was reloaded once, and what it pressed while the page was away', async () => {
      begin();
      const { outbox, wire } = tablet(ownTab());
      wire.back = false;
      outbox.enqueue([PROPOFOL]);
      await later(1);
      const seen = feed();
      wire.out = false;
      outbox.enqueue([FLUID]);
      reload();
      wire.out = true;
      wire.back = true;
      await later(4);
      expect(outbox.waiting).toBe(0);
      expect(feed()).toHaveLength(2);
      expect(feed().at(-1)).toEqual(seen[0]);
      expect(given(/Propofol 100 mg/)).toHaveLength(1);
      expect(given(/250 mL/)).toHaveLength(1);
    });
  });

  describe('a reload of the controller', () => {
    it('brings back the feed line for line, and neither the pad nor a station is taken twice', () => {
      begin();
      pad(1, PROPOFOL);
      pass(2);
      station(1, [FLUID]);
      pass(2);
      const seen = feed();
      expect(seen).toHaveLength(2);
      reload();
      expect(feed()).toEqual(seen);
      pad(1, PROPOFOL);
      station(1, [FLUID]);
      pass(1);
      expect(feed()).toEqual(seen);
      // And it goes on from there: one more is one more.
      pad(2, PROPOFOL);
      pass(1);
      expect(named(feed(), /Propofol 100 mg/)).toHaveLength(2);
      expect(feed()).toHaveLength(3);
    });

    it.each([
      ['a reload', false],
      ['a page that died', true],
    ])('brings back what was entered once a step has taken it, through %s with the clock held', (_how, crash) => {
      begin();
      station(1, [PROPOFOL]);
      pad(1, FLUID);
      pass(0.2);
      store().pause();
      pass(3);
      reload({ crash });
      station(1, [PROPOFOL]);
      pad(1, FLUID);
      store().start();
      pass(1);
      expect(named(feed(), /Propofol 100 mg/)).toHaveLength(1);
      expect(named(feed(), /250 mL/)).toHaveLength(1);
      expect(given(/Propofol 100 mg/)).toHaveLength(1);
      expect(given(/250 mL/)).toHaveLength(1);
      expect(checkReplay(end(), scenario)).toEqual({ state: 'same' });
    });

    it.each([
      ['entered while the clock was held, through a reload', true, false],
      ['entered while the clock was held, through a page that died', true, true],
      ['entered the moment before a reload', false, false],
      ['entered the moment before the page died', false, true],
    ])('loses nothing that %s, and takes nothing twice', (_how, held, crash) => {
      const of = (what: RegExp) => feed().filter((l) => what.test(l.text)).map((l) => l.from);
      begin();
      if (held) {
        store().pause();
        pass(1);
      }
      station(1, [PROPOFOL]);
      pad(1, FLUID);
      reload({ crash });
      // Both were told it was taken: neither has to send it again.
      store().start();
      pass(1);
      expect(of(/Propofol 100 mg/)).toEqual(['Station 1']);
      expect(of(/250 mL/)).toEqual(['Entered by instructor']);
      // And one that does is not taken again.
      station(1, [PROPOFOL]);
      pad(1, FLUID);
      pass(1);
      expect(feed()).toHaveLength(2);
      expect(checkReplay(end(), scenario)).toEqual({ state: 'same' });
    });

    it.each([false, true])('has what was entered on a held clock in the record when the session is ended after a reload (page died: %s)', (crash) => {
      begin();
      store().pause();
      station(1, [PROPOFOL]);
      pad(1, FLUID);
      reload({ crash });
      const ended = end();
      expect(learnersFeed(ended.snapshot.log).map((l) => l.from)).toEqual(['Entered by instructor', 'Station 1']);
      expect(checkReplay(ended, scenario)).toEqual({ state: 'same' });
    });

    it('leaves the record a run that was not reloaded leaves, but for the note that says so', () => {
      const whole = (interrupted: boolean) => {
        begin();
        station(1, [PROPOFOL]);
        pass(0.5);
        store().pause();
        if (interrupted) reload();
        store().start();
        pass(2);
        pad(1, FLUID);
        pass(2);
        const lines = end().snapshot.log.filter((l) => l.kind !== 'note');
        store().teardown();
        return lines;
      };
      expect(whole(true)).toEqual(whole(false));
    });
  });

  describe('a record run again', () => {
    const recorded = () => {
      begin();
      pad(1, PROPOFOL);
      pass(1.3);
      station(1, [FLUID]);
      station(1, [FLUID]);
      store().setVital('hr', 99);
      pass(1.4);
      station(2, [FLUID], 'station-b');
      pass(3);
      return end();
    };

    it('comes out the same, and its feed with it', () => {
      const saved = JSON.parse(JSON.stringify(recorded())) as ArchivedSession;
      expect(checkReplay(saved, scenario)).toEqual({ state: 'same' });
      const { replay } = saved;
      const again = new RulesRun(found.pack, saved.sessionId, level, 'faculty', found.view, {
        started: true,
        steps: replay!.steps,
        inputLog: replay!.inputLog as never,
        stationMessages: 0,
      });
      const shown = learnersFeed(saved.snapshot.log);
      expect(shown).toHaveLength(3);
      expect(learnersFeed(again.log())).toEqual(shown);
    });

    it('still runs again to the same record when it was made before the log kept who an entry came from', () => {
      const saved = recorded();
      const before = {
        ...saved,
        snapshot: { ...saved.snapshot, log: saved.snapshot.log.map(({ from: _from, ...entry }) => entry) },
      } as ArchivedSession;
      expect(checkReplay(before, scenario)).toEqual({ state: 'same' });
    });
  });

  describe('ended before another step was taken', () => {
    it.each([
      ['with the clock held', true],
      ['the moment after it was entered', false],
    ])('has what was entered in the record once, %s', (_how, held) => {
      begin();
      pass(5);
      if (held) store().pause();
      station(1, [PROPOFOL]);
      pad(1, FLUID);
      if (held) pass(3);
      const ended = end();
      const lines = learnersFeed(ended.snapshot.log);
      expect(lines.map((l) => [l.from, l.atSec])).toEqual([
        ['Entered by instructor', 5],
        ['Station 1', 5],
      ]);
      expect(named(lines, /Propofol 100 mg/)).toHaveLength(1);
      expect(named(lines, /250 mL/)).toHaveLength(1);
      expect(ended.snapshot.log.at(-1)!.label).toBe('Scenario ended');
      expect(checkReplay(ended, scenario)).toEqual({ state: 'same' });
    });

    /** Run for five seconds, enter `actions`, and end: at once, held first,
     *  entered while held, or a tenth of a second later. */
    const finish = (actions: unknown[], how: 'at once' | 'held after' | 'held before' | 'a tenth later') => {
      store().teardown();
      begin();
      pass(5);
      if (how === 'held before') store().pause();
      station(1, actions);
      if (how === 'held after') store().pause();
      if (how === 'a tenth later') pass(0.1);
      const ended = end();
      expect(checkReplay(ended, scenario)).toEqual({ state: 'same' });
      return ended;
    };
    const marks = ({ snapshot, score }: ArchivedSession) => ({ actions: snapshot.actions.map((a) => [a.actionId, a.status]), score });

    it.each([
      ['a fluid bolus', [FLUID], 'give-fluid-bolus', 'done'],
      ['too much propofol', [give('propofol', 400, 'mg')], 'titrate-induction-dose', 'incorrect'],
      ['a vasopressor before it was called for', [give('phenylephrine', 100, 'mcg')], 'administer-vasopressor', 'missed'],
      ['a drug and a fluid', [PROPOFOL, FLUID], 'give-fluid-bolus', 'done'],
    ])('marks and scores %s as a run that went on a tenth of a second does', (_what, actions, actionId, status) => {
      const later = marks(finish(actions, 'a tenth later'));
      if (level === 'automatic') expect(later.actions).toContainEqual([actionId, status]);
      for (const how of ['at once', 'held after', 'held before'] as const) expect(marks(finish(actions, how)), how).toEqual(later);
    });

    it('does nothing else about it: no event, no phase', () => {
      for (const how of ['at once', 'held after', 'held before'] as const) {
        const bare = finish([], how).snapshot;
        const { snapshot } = finish([PROPOFOL, FLUID, give('phenylephrine', 100, 'mcg')], how);
        expect([snapshot.firedEventIds, snapshot.phaseId], how).toEqual([bare.firedEventIds, bare.phaseId]);
      }
    });
  });

  describe('what the instructor did, ended from Pause before a step was taken', () => {
    const [first, second] = scenario.expectedActions.map((a) => a.id);
    /** An event that writes nothing the patient computes: one a run with
     *  rules takes from an instructor. */
    const free = scenario.events.find((e) => ownedVitalsSetBy(e, found.pack.kind).length === 0)!.id;
    const settled = (act: () => void) => () => {
      act();
      pass(0.3);
    };
    const finish = (act: () => void) => {
      store().teardown();
      begin();
      pass(5);
      act();
      store().pause();
      const ended = end();
      expect(checkReplay(ended, scenario)).toEqual({ state: 'same' });
      return ended;
    };
    const status = (a: ArchivedSession, id: string) => a.snapshot.actions.find((x) => x.actionId === id)?.status;
    const outcome = ({ snapshot, score }: ArchivedSession) => ({
      actions: snapshot.actions.map((a) => [a.actionId, a.status]),
      fired: snapshot.firedEventIds,
      phase: snapshot.phaseId,
      score,
    });

    it.each<[string, () => void, (a: ArchivedSession) => void]>([
      ['a mark', () => store().markAction(first, 'done'), (a) => expect(status(a, first)).toBe('done')],
      [
        'a mark taken back',
        () => {
          store().markAction(first, 'done');
          pass(0.3);
          store().markAction(first, 'pending');
        },
        (a) => expect(status(a, first)).toBe('missed'),
      ],
      [
        'a mark made and taken back',
        () => {
          store().markAction(first, 'done');
          store().markAction(first, 'pending');
        },
        (a) => expect(status(a, first)).toBe('missed'),
      ],
      [
        'a mark changed, and another made',
        () => {
          store().markAction(first, 'done');
          store().markAction(second, 'done');
          store().markAction(first, 'incorrect');
        },
        (a) => expect([status(a, first), status(a, second)]).toEqual(['incorrect', 'done']),
      ],
      ['an event', () => store().triggerEvent(free), (a) => expect(a.snapshot.firedEventIds).toContain(free)],
      ['a note', () => store().addNote('Asked for help early'), (a) => expect(a.snapshot.notes.map((n) => n.text)).toEqual(['Asked for help early'])],
      [
        'an event, then a note',
        () => {
          store().triggerEvent(free);
          store().addNote('Seen at once');
        },
        (a) => expect([a.snapshot.firedEventIds.includes(free), a.snapshot.notes.length]).toEqual([true, 1]),
      ],
      ['a phase', () => store().setPhase(scenario.phases[1].id), (a) => expect(a.snapshot.phaseId).toBe(scenario.phases[1].id)],
    ])('keeps %s, and scores as if a step had been taken', (_what, act, holds) => {
      const last = finish(act);
      holds(last);
      expect(outcome(last)).toEqual(outcome(finish(settled(act))));
    });

    it.each([false, true])('leaves a mark that was made, taken back and paused on taken back once the case goes on (reloaded: %s)', (reloaded) => {
      begin();
      pass(5);
      store().markAction(first, 'done');
      pass(0.01);
      store().markAction(first, 'pending');
      pass(0.01);
      store().pause();
      if (reloaded) reload();
      store().start();
      pass(1);
      const ended = end();
      expect(status(ended, first)).toBe('missed');
      expect(checkReplay(ended, scenario)).toEqual({ state: 'same' });
    });

    it('keeps the order of what the instructor and the learners did', () => {
      const ended = finish(() => {
        station(1, [PROPOFOL]);
        store().triggerEvent(free);
        pad(1, FLUID);
      });
      const at = (what: RegExp | string) => ended.snapshot.log.findIndex((l) => (typeof what === 'string' ? l.label === what : what.test(l.label)));
      const event = scenario.events.find((e) => e.id === free)!.label;
      expect([at(/Propofol 100 mg/), at(event), at(/250 mL/)].every((n) => n > 0)).toBe(true);
      expect(at(/Propofol 100 mg/)).toBeLessThan(at(event));
      expect(at(event)).toBeLessThan(at(/250 mL/));
      expect(learnersFeed(ended.snapshot.log)).toHaveLength(2);
    });
  });

  describe('real repeats', () => {
    it('keeps the same drug and dose given twice on purpose as two, at a station, at the pad, and one at each', () => {
      begin();
      station(1, [FLUID]);
      station(2, [FLUID]);
      pad(1, PROPOFOL);
      pad(2, PROPOFOL);
      pass(1);
      station(3, [PROPOFOL]);
      pass(1);
      expect(named(feed(), /250 mL/)).toHaveLength(2);
      expect(named(feed(), /Propofol 100 mg/)).toHaveLength(3);
      const { log: record } = end().snapshot;
      expect(given(/250 mL/, record)).toHaveLength(2);
      expect(given(/Propofol 100 mg/, record)).toHaveLength(3);
      // Two lines that read alike are still two lines to the screen that draws them.
      const lines = learnersFeed(record);
      expect(new Set(lines.map((l) => l.n)).size).toBe(lines.length);
    });
  });

  it('is the instructor’s: no display and no station is sent any of it', () => {
    begin();
    pad(1, PROPOFOL);
    station(1, [FLUID]);
    pass(2);
    reload();
    pass(2);
    end();
    expect(display.sent.length).toBeGreaterThan(0);
    for (const word of ['station-a', 'Station 1', 'instructor', '"via"', 'Propofol 100 mg', '"log"']) {
      expect(JSON.stringify(display.sent), word).not.toContain(word);
    }
    // A station is acknowledged by its own name, and hears nothing of what the pad sent.
    const others = (line.sent as HostMessage[]).filter((m) => m.t !== 'ack' && m.t !== 'view');
    for (const word of ['station-a', 'Station 1', '"via"', 'Entered by', 'Propofol 100 mg']) {
      expect(JSON.stringify(others), word).not.toContain(word);
    }
    expect((line.sent as HostMessage[]).filter((m) => m.t === 'ack').map((m) => ('device' in m ? m.device : ''))).toEqual(['station-a']);
  });
});
