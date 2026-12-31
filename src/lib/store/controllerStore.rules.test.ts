import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchivedSession, Scenario } from '../engine/types';
import { checkReplayOf } from '../rules/replayArchive';
import { parsePack, type Pack } from '../rules/session';
import { SCRIPTED_FIXTURE_PACK } from '../rules/testkit';
import { DISPLAY_FIELDS } from '../sync/displaySnapshot';
import type { SyncChannel, SyncMessage } from '../sync/types';

/**
 * The faculty controller's store on a run with a case's rules on, and on a
 * run without. The transport is a recorder and the archive is a list, so
 * the real store and the real session run on top of them.
 *
 * The pack is the rules runtime's test fixture with two rules on the clock
 * and a short end. A test fixture, not teaching content: the times are made
 * up for the test.
 */

const wire = vi.hoisted(() => ({ sent: [] as unknown[], handlers: new Set<(m: unknown) => void>() }));
const kept = vi.hoisted(() => ({ archives: [] as unknown[] }));

vi.mock('../sync/broadcast', () => ({
  createBroadcastChannel: (): SyncChannel => ({
    kind: 'broadcast',
    send: (m) => {
      wire.sent.push(JSON.parse(JSON.stringify(m)));
    },
    onMessage: (h) => {
      wire.handlers.add(h as (m: unknown) => void);
      return () => wire.handlers.delete(h as (m: unknown) => void);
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

import { useControllerStore } from './controllerStore';
import { useToastStore } from './toastStore';

const MARK = 'Instructor override';
const EVENT = 'phenylephrine-effect';
const END_SEC = 20;

function pack(): Pack {
  const parsed = parsePack({
    ...SCRIPTED_FIXTURE_PACK,
    id: 'test-store-rules',
    autoEvents: false,
    director: {
      rules: [{ id: 'on-the-clock', when: { fact: 'elapsedSec', gte: 5 }, do: [{ fireEvent: EVENT }] }],
      end: [{ outcome: 'time', when: { fact: 'elapsedSec', gte: END_SEC } }],
    },
  });
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.pack;
}

const store = () => useControllerStore.getState();
const scenario = (): Scenario => pack().scenario;
const labels = () => store().engine!.getFullLog().map((l) => l.label);
const toasts = () => useToastStore.getState().toasts.map((t) => t.message);

function snapshotsSent(): Record<string, unknown>[] {
  return wire.sent
    .filter((m): m is { type: 'snapshot'; snapshot: Record<string, unknown> } => (m as SyncMessage).type === 'snapshot')
    .map((m) => m.snapshot);
}

/** Let the page's clock run. */
const pass = (sec: number) => vi.advanceTimersByTime(sec * 1000);

beforeEach(() => {
  vi.useFakeTimers();
  wire.sent.length = 0;
  kept.archives.length = 0;
  useToastStore.setState({ toasts: [] });
});

afterEach(() => {
  store().teardown();
  vi.useRealTimers();
});

describe('a run without rules', () => {
  it('is the engine, driven directly, as before', () => {
    store().loadScenario(scenario());
    expect(store().rules).toBeNull();
    store().start();
    store().setRhythm('sinus_brady');
    expect(store().snapshot?.vitals.rhythm).toBe('sinus_brady');
    expect(labels()).not.toContain(MARK);
    pass(3);
    expect(store().snapshot?.elapsedSec).toBe(3);
    const id = store().endAndArchive();
    expect(id).toBe(store().sessionId);
    expect(kept.archives).toHaveLength(1);
  });

  it('takes nothing from the rules’ two controls', () => {
    store().loadScenario(scenario());
    store().setRulesLevel('suggest');
    store().answerSuggestion('nothing', true);
    expect(store().rules).toBeNull();
    expect(labels()).not.toContain(MARK);
  });
});

describe('a run with rules', () => {
  it('says how the rules stand, and hands out the engine for reading only', () => {
    store().loadScenario(scenario(), undefined, { pack: pack(), level: 'automatic' });
    const { events, ...rules } = store().rules!;
    expect(rules).toEqual({ level: 'automatic', byHand: false, suggestions: [], spoken: [], endedBy: null });
    // Whose each event is to start, as the running case says it: none refused on the scripted patient.
    expect(events).toMatchObject({ refused: [], does: 'fires', offered: [] });
    store().setRulesLevel('manual');
    expect(store().rules!.events).toEqual({ refused: [], does: 'nothing', byCase: [], offered: [], computed: [], copies: {} });
    store().setRulesLevel('automatic');
    expect(store().rules!.events).toEqual(events);
    expect(store().snapshot?.status).toBe('idle');
    expect(store().engine!.getStatus()).toBe('idle');
    expect(() => store().engine!.setRhythm('sinus_brady')).toThrow(/send the session a command/);
  });

  it('sends each control to the session, which does it and says an instructor did', () => {
    store().loadScenario(scenario(), undefined, { pack: pack(), level: 'automatic' });
    // Before the start a control is carried out at once.
    store().setRhythm('sinus_brady');
    expect(store().snapshot?.vitals.rhythm).toBe('sinus_brady');
    store().start();
    pass(1);
    // While it runs, on the session's next step.
    store().setCapnoShape('bronchospasm');
    pass(0.2);
    expect(store().snapshot?.vitals.capnoShape).toBe('bronchospasm');
    expect(labels().filter((l) => l === MARK)).toHaveLength(2);
  });

  it('keeps the clock with the page’s, in tenths of a second', () => {
    store().loadScenario(scenario(), undefined, { pack: pack(), level: 'manual' });
    store().start();
    pass(3);
    expect(store().snapshot?.status).toBe('running');
    expect(store().snapshot?.elapsedSec).toBe(3);
    store().pause();
    pass(3);
    expect(store().snapshot?.status).toBe('paused');
    expect(store().snapshot?.elapsedSec).toBe(3);
    store().start();
    pass(2);
    // The snapshot counts whole seconds; the engine's own clock is exact
    // to a rounding error of its tenths.
    expect(store().engine!.getElapsedSec()).toBeCloseTo(5, 6);
  });

  it('fires an event by the case’s rules when they are automatic', () => {
    store().loadScenario(scenario(), undefined, { pack: pack(), level: 'automatic' });
    store().start();
    pass(4);
    expect(store().snapshot?.firedEventIds).not.toContain(EVENT);
    pass(2);
    expect(store().snapshot?.firedEventIds).toContain(EVENT);
    expect(labels()).not.toContain(MARK);
  });

  it('offers it instead when they only suggest, and does it when it is accepted', () => {
    store().loadScenario(scenario(), undefined, { pack: pack(), level: 'suggest' });
    expect(store().rules?.level).toBe('suggest');
    store().start();
    pass(6);
    expect(store().snapshot?.firedEventIds).not.toContain(EVENT);
    const [offered] = store().rules!.suggestions;
    expect(offered?.what).toEqual({ kind: 'event', eventId: EVENT });
    store().answerSuggestion(offered.id, true);
    pass(0.2);
    expect(store().snapshot?.firedEventIds).toContain(EVENT);
    expect(store().rules?.suggestions).toEqual([]);
  });

  it('leaves it undone when the suggestion is passed over', () => {
    store().loadScenario(scenario(), undefined, { pack: pack(), level: 'suggest' });
    store().start();
    pass(6);
    store().answerSuggestion(store().rules!.suggestions[0].id, false);
    pass(1);
    expect(store().snapshot?.firedEventIds).not.toContain(EVENT);
    expect(store().rules?.suggestions).toEqual([]);
  });

  it('changes how much the rules do while the case runs', () => {
    store().loadScenario(scenario(), undefined, { pack: pack(), level: 'manual' });
    store().start();
    pass(6);
    expect(store().snapshot?.firedEventIds).not.toContain(EVENT);
    expect(store().rules?.suggestions).toEqual([]);
    store().setRulesLevel('automatic');
    pass(0.2);
    expect(store().rules?.level).toBe('automatic');
  });

  it('starts the case when an event is fired or an action marked before the start', () => {
    store().loadScenario(scenario(), undefined, { pack: pack(), level: 'manual' });
    store().triggerEvent(EVENT);
    pass(0.2);
    expect(store().snapshot?.status).toBe('running');
    expect(store().snapshot?.firedEventIds).toContain(EVENT);
    store().markAction('administer-vasopressor', 'done');
    pass(0.2);
    expect(store().snapshot?.actions.find((a) => a.actionId === 'administer-vasopressor')?.status).toBe('done');
  });

  it('ends by its rules, keeps the record once, and End then gives that record', () => {
    store().loadScenario(scenario(), undefined, { pack: pack(), level: 'automatic' });
    store().start();
    pass(END_SEC + 1);
    expect(store().snapshot?.status).toBe('ended');
    expect(store().rules?.endedBy).toBe('time');
    expect(kept.archives).toHaveLength(1);
    const archive = kept.archives[0] as ArchivedSession;
    expect(archive.sessionId).toBe(store().sessionId);
    expect(archive.snapshot.log.some((l) => l.label === 'Scenario ended')).toBe(true);
    expect(store().endAndArchive()).toBe(store().sessionId);
    expect(kept.archives).toHaveLength(1);
    // Nothing is taken after the end.
    store().setRhythm('sinus_brady');
    pass(1);
    expect(store().snapshot?.vitals.rhythm).not.toBe('sinus_brady');
  });

  it('keeps the record when the instructor ends it', () => {
    store().loadScenario(scenario(), undefined, { pack: pack(), level: 'automatic' });
    store().start();
    pass(2);
    const id = store().endAndArchive();
    expect(id).toBe(store().sessionId);
    expect(store().snapshot?.status).toBe('ended');
    expect(kept.archives).toHaveLength(1);
    expect((kept.archives[0] as ArchivedSession).sessionCode).toBe(store().sessionCode);
  });

  it('keeps every input with the record, and none for a run without rules', () => {
    store().loadScenario(scenario(), undefined, { pack: pack(), level: 'suggest' });
    store().setRhythm('sinus_brady');
    store().start();
    pass(1);
    store().addNote('A note for the record');
    pass(1);
    store().endAndArchive();
    const { replay } = kept.archives[0] as ArchivedSession;
    expect(replay).toMatchObject({ caseId: 'test-store-rules', started: true, steps: 20 });
    expect(replay?.inputLog.map((e) => (e.override as { type: string }).type)).toEqual(['set_rules', 'command', 'command']);

    store().loadScenario(scenario());
    store().start();
    pass(1);
    store().endAndArchive();
    expect('replay' in (kept.archives[1] as ArchivedSession)).toBe(false);
  });

  it('still does not reset, skip ahead or let learners set the alarms, and says so', () => {
    store().loadScenario(scenario(), undefined, { pack: pack(), level: 'automatic' });
    store().start();
    pass(2);
    store().reset();
    store().skipAhead(60);
    store().setLearnerAlarmSetup(true);
    pass(0.2);
    expect(toasts()).toEqual([
      expect.stringContaining('Reset is not available'),
      expect.stringContaining('Skipping ahead is not available'),
      expect.stringContaining('alarm setup from a display is not available'),
    ]);
    expect(store().snapshot?.status).toBe('running');
    expect(store().snapshot?.elapsedSec).toBe(2);
    expect(labels()).not.toContain(MARK);
  });

  it('tells the instructor when the session will not do something', () => {
    store().loadScenario(scenario(), undefined, { pack: pack(), level: 'automatic' });
    store().start();
    pass(1);
    store().releaseResult('no-such-result');
    pass(0.2);
    expect(toasts()).toEqual(['Not done: this case has no result "no-such-result".']);
  });

  it('sends a display the monitor only, and never the offer to set the alarms', () => {
    store().loadScenario(scenario(), undefined, { pack: pack(), level: 'automatic' });
    store().start();
    store().addNote('A note for the record');
    pass(2);
    const sent = snapshotsSent();
    expect(sent.length).toBeGreaterThan(2);
    for (const snapshot of sent) {
      expect(Object.keys(snapshot).every((key) => (DISPLAY_FIELDS as readonly string[]).includes(key))).toBe(true);
      expect(snapshot.learnerAlarmSetup).toBe(false);
    }
    // A display's alarm request is not taken.
    const before = store().snapshot?.alarmsSilenced;
    for (const h of [...wire.handlers]) h({ type: 'monitor', id: 'x1', request: { kind: 'silence' } });
    pass(0.5);
    expect(store().snapshot?.alarmsSilenced).toBe(before);
  });
});

/**
 * Taking a mark back, and taking the patient back to its start values, on
 * a run with rules. The pack is the same fixture with two expected actions
 * the rules mark on the clock by themselves, so no learner is needed. The
 * times are made up for the test.
 */
describe('a run with rules: a mark taken back', () => {
  const FIRST = 'preoxygenate';
  const SECOND = 'verify-iv';
  const FIRST_AT = 3;
  const SECOND_AT = 12;

  function marking(): Pack {
    const parsed = parsePack({
      ...SCRIPTED_FIXTURE_PACK,
      id: 'test-store-marks',
      autoEvents: false,
      director: {
        detectors: [
          { actionId: FIRST, done: { fact: 'elapsedSec', gte: FIRST_AT } },
          { actionId: SECOND, done: { fact: 'elapsedSec', gte: SECOND_AT } },
        ],
        end: [{ outcome: 'time', when: { fact: 'elapsedSec', gte: 480 } }],
      },
    });
    if (!parsed.ok) throw new Error(parsed.errors.join('; '));
    return parsed.pack;
  }
  const load = (level: 'automatic' | 'suggest' | 'manual' = 'automatic') => {
    const rules = marking();
    store().loadScenario(rules.scenario, undefined, { pack: rules, level });
    return rules;
  };
  const labelOf = (id: string) => scenario().expectedActions.find((a) => a.id === id)!.label;
  const status = (id: string) => store().snapshot?.actions.find((a) => a.actionId === id)?.status;
  const said = (id: string) => `The rules leave “${labelOf(id)}” to you for the rest of this run. Mark it yourself, here or at the debrief.`;
  /** The log's lines about an action, each as the engine wrote it. */
  const lines = (id: string) =>
    store()
      .engine!.getFullLog()
      .filter((l) => l.kind === 'action' && l.label === labelOf(id))
      .map((l) => l.detail);

  it('clears the rules’ own mark, leaves the action unmarked for the rest of the run, and says so once', () => {
    load();
    store().start();
    pass(FIRST_AT + 1);
    expect(status(FIRST)).toBe('done');
    store().markAction(FIRST, 'pending');
    pass(0.2);
    expect(status(FIRST)).toBe('pending');
    expect(toasts()).toEqual([said(FIRST)]);
    // Tapped again there is nothing to clear: the session says so, and that is all that is said.
    store().markAction(FIRST, 'pending');
    pass(0.2);
    expect(toasts()).toEqual([said(FIRST), `Not done: "${labelOf(FIRST)}" is not marked.`]);
    // The rules do not mark it again, however long what earned it stays true.
    pass(5);
    expect(status(FIRST)).toBe('pending');
    expect(lines(FIRST)).toEqual(['done', 'mark cleared (was done)']);
    const all = labels();
    expect(all[all.lastIndexOf(labelOf(FIRST)) - 1]).toBe(MARK);
    store().endAndArchive();
    const archive = kept.archives[0] as ArchivedSession;
    expect(archive.snapshot.actions.find((a) => a.actionId === FIRST)?.status).toBe('missed');
    expect(archive.replay?.inputLog.map((e) => e.override)).toEqual(Array(2).fill({ type: 'clear_mark', actionId: FIRST }));
  });

  it('clears the instructor’s own mark with nothing said, and the rules carry on with the action', () => {
    load();
    store().start();
    pass(1);
    // A mark of the instructor's, and the rules reach their own verdict under it.
    store().markAction(FIRST, 'missed');
    pass(FIRST_AT + 1);
    expect(status(FIRST)).toBe('missed');
    store().markAction(FIRST, 'pending');
    pass(0.2);
    expect(status(FIRST)).toBe('done');
    expect(toasts()).toEqual([]);
    expect(lines(FIRST)).toEqual(['missed', 'mark cleared (was missed)', 'done']);
    // One the rules have reached nothing on yet: unmarked, until they do.
    store().markAction(SECOND, 'incorrect');
    pass(1);
    store().markAction(SECOND, 'pending');
    pass(0.2);
    expect(status(SECOND)).toBe('pending');
    expect(toasts()).toEqual([]);
    pass(SECOND_AT);
    expect(status(SECOND)).toBe('done');
  });

  it('a second tap before the session has carried a clearing out is the same tap: one clearing, and nothing more is said', () => {
    const rules = load();
    store().start();
    pass(1);
    // The instructor's own mark, the rules' verdict reached under it, and
    // a double click on the mark inside one step of the session.
    store().markAction(FIRST, 'missed');
    pass(FIRST_AT + 1);
    store().markAction(FIRST, 'pending');
    store().markAction(FIRST, 'pending');
    pass(0.2);
    // The rules' verdict stands: the second tap did not clear it.
    expect(status(FIRST)).toBe('done');
    expect(toasts()).toEqual([]);
    expect(lines(FIRST)).toEqual(['missed', 'mark cleared (was missed)', 'done']);
    // A double click on the rules' own mark: the line once, and no refusal.
    pass(SECOND_AT);
    expect(status(SECOND)).toBe('done');
    store().markAction(SECOND, 'pending');
    store().markAction(SECOND, 'pending');
    pass(0.2);
    expect(status(SECOND)).toBe('pending');
    expect(toasts()).toEqual([said(SECOND)]);
    store().endAndArchive();
    const archive = JSON.parse(JSON.stringify(kept.archives[0])) as ArchivedSession;
    expect(archive.snapshot.actions.find((a) => a.actionId === FIRST)?.status).toBe('done');
    expect(archive.replay?.inputLog.filter((e) => (e.override as { type: string }).type === 'clear_mark')).toHaveLength(2);
    expect(checkReplayOf(archive, rules)).toEqual({ state: 'same' });
  });

  it('a clearing tapped and the clock held: carried out before it holds, and the next tap is a tap of its own', () => {
    load();
    store().start();
    pass(1);
    store().markAction(FIRST, 'missed');
    pass(FIRST_AT + 1);
    store().markAction(FIRST, 'pending');
    store().pause();
    // The row shows what the clearing brought back while the clock is held.
    expect(store().snapshot?.status).toBe('paused');
    expect(status(FIRST)).toBe('done');
    expect(toasts()).toEqual([]);
    expect(lines(FIRST)).toEqual(['missed', 'mark cleared (was missed)', 'done']);
    // So a tap on it is about that: the rules' mark is cleared.
    store().markAction(FIRST, 'pending');
    expect(status(FIRST)).toBe('pending');
    expect(toasts()).toEqual([said(FIRST)]);
    store().start();
    pass(0.2);
    expect(status(FIRST)).toBe('pending');
  });

  it('says so too when the instructor’s mark stood on an action the rules had already judged', () => {
    load();
    store().start();
    pass(FIRST_AT + 1);
    store().markAction(FIRST, 'incorrect');
    pass(0.2);
    expect(status(FIRST)).toBe('incorrect');
    expect(toasts()).toEqual([]);
    store().markAction(FIRST, 'pending');
    pass(2);
    expect(status(FIRST)).toBe('pending');
    expect(toasts()).toEqual([said(FIRST)]);
  });

  it.each([
    ['at once', () => {}],
    [
      'after the clock was held and let go',
      () => {
        store().pause();
        store().start();
      },
    ],
  ])('a mark made again and taken back again, %s, is taken back: only a second tap on one mark is the same tap', (_when, between) => {
    load();
    store().start();
    pass(1);
    store().markAction(FIRST, 'missed');
    store().markAction(FIRST, 'pending');
    between();
    store().markAction(FIRST, 'missed');
    store().markAction(FIRST, 'pending');
    store().markAction(FIRST, 'pending');
    pass(0.2);
    expect(status(FIRST)).toBe('pending');
    expect(lines(FIRST)).toEqual(['missed', 'mark cleared (was missed)', 'missed', 'mark cleared (was missed)']);
  });

  it('a clearing tapped, the clock held and let go, and the mark that came back cleared on the same tenth: a tap of its own', () => {
    load();
    store().start();
    pass(1);
    store().markAction(FIRST, 'missed');
    pass(FIRST_AT + 1);
    store().markAction(FIRST, 'pending');
    store().pause();
    expect(status(FIRST)).toBe('done');
    store().start();
    store().markAction(FIRST, 'pending');
    pass(0.2);
    expect(status(FIRST)).toBe('pending');
    expect(toasts()).toEqual([said(FIRST)]);
    expect(lines(FIRST)).toEqual(['missed', 'mark cleared (was missed)', 'done', 'mark cleared (was done)']);
  });

  it('does not start a case that is waiting: there is nothing to clear, and the session says so', () => {
    load();
    store().markAction(FIRST, 'pending');
    pass(1);
    expect(store().snapshot?.status).toBe('idle');
    expect(store().snapshot?.elapsedSec).toBe(0);
    expect(toasts()).toEqual([`Not done: "${labelOf(FIRST)}" is not marked.`]);
    expect(labels()).not.toContain(MARK);
  });

  it('does not let a held clock run: the mark is cleared at once, and the clock stays held', () => {
    load();
    store().start();
    pass(FIRST_AT + 1);
    store().pause();
    expect(store().snapshot?.status).toBe('paused');
    store().markAction(FIRST, 'pending');
    // At once, with no step taken.
    expect(status(FIRST)).toBe('pending');
    expect(store().snapshot?.status).toBe('paused');
    pass(3);
    expect(store().snapshot?.status).toBe('paused');
    expect(store().snapshot?.elapsedSec).toBe(FIRST_AT + 1);
    // A mark, by contrast, is live-session work and lets it run.
    store().markAction(FIRST, 'done');
    pass(0.2);
    expect(store().snapshot?.status).toBe('running');
  });

  it('is refused by the session, in its words, for an action that is not marked', () => {
    load();
    store().start();
    pass(1);
    store().markAction(SECOND, 'pending');
    pass(0.2);
    expect(toasts()).toEqual([`Not done: "${labelOf(SECOND)}" is not marked.`]);
    expect(labels()).not.toContain(MARK);
  });

  it('after the end nothing happens and nothing is said', () => {
    load();
    store().start();
    pass(FIRST_AT + 1);
    store().endAndArchive();
    store().markAction(FIRST, 'pending');
    pass(1);
    expect(toasts()).toEqual([]);
    expect(status(FIRST)).toBe('done');
    expect(kept.archives).toHaveLength(1);
  });

  it('while the rules only suggest, a verdict reached under the instructor’s mark is offered when the mark is cleared', () => {
    load('suggest');
    store().start();
    pass(1);
    store().markAction(FIRST, 'missed');
    pass(FIRST_AT + 1);
    expect(store().rules?.suggestions).toEqual([]);
    store().markAction(FIRST, 'pending');
    pass(0.2);
    expect(status(FIRST)).toBe('pending');
    expect(store().rules?.suggestions.map((s) => s.what)).toEqual([expect.objectContaining({ kind: 'mark', actionId: FIRST, status: 'done' })]);
    expect(toasts()).toEqual([]);
  });

  it('on a case run by hand a clearing tap is what it was: no line in the log, and it starts the case', () => {
    store().loadScenario(scenario());
    store().markAction(FIRST, 'done');
    const before = store().engine!.getFullLog().length;
    store().markAction(FIRST, 'pending');
    expect(status(FIRST)).toBe('pending');
    expect(store().engine!.getFullLog()).toHaveLength(before);
    expect(store().snapshot?.status).toBe('running');
    expect(toasts()).toEqual([]);
  });

  it('a record with marks cleared in it runs again to the same record', () => {
    const rules = load();
    store().start();
    pass(1);
    store().markAction(SECOND, 'missed');
    pass(FIRST_AT);
    // The rules' own mark, while the clock runs.
    store().markAction(FIRST, 'pending');
    pass(SECOND_AT);
    store().pause();
    // The instructor's own, while it is held: the rules' verdict comes.
    store().markAction(SECOND, 'pending');
    // Refused: it is not marked any more.
    store().markAction(FIRST, 'pending');
    store().start();
    pass(2);
    store().endAndArchive();
    const archive = JSON.parse(JSON.stringify(kept.archives[0])) as ArchivedSession;
    expect(archive.snapshot.actions.find((a) => a.actionId === FIRST)?.status).toBe('missed');
    expect(archive.snapshot.actions.find((a) => a.actionId === SECOND)?.status).toBe('done');
    expect(archive.replay?.inputLog.filter((e) => (e.override as { type: string }).type === 'clear_mark')).toHaveLength(3);
    expect(checkReplayOf(archive, rules)).toEqual({ state: 'same' });
  });
});

describe('a run with rules: the patient taken back to its start values', () => {
  const RETURNED = 'Returned to start values';

  it('can be offered for the scripted patient, as on a case run by hand', () => {
    expect(store().returnsToStart).toBe(true);
    store().loadScenario(scenario());
    expect(store().returnsToStart).toBe(true);
    store().loadScenario(scenario(), undefined, { pack: pack(), level: 'automatic' });
    expect(store().returnsToStart).toBe(true);
    store().start();
    pass(3);
    expect(store().returnsToStart).toBe(true);
  });

  it('is one command in the record: the session does it, and says an instructor did', () => {
    const rules = pack();
    store().loadScenario(rules.scenario, undefined, { pack: rules, level: 'automatic' });
    store().start();
    pass(1);
    store().setVital('spo2', 85, 0);
    pass(1);
    expect(store().snapshot?.vitals.spo2).toBe(85);
    store().returnToStart(2);
    pass(3);
    expect(store().snapshot?.vitals.spo2).toBe(rules.scenario.baselineVitals.spo2);
    expect(toasts()).toEqual([]);
    const all = labels();
    expect(all.filter((l) => l === RETURNED)).toHaveLength(1);
    expect(all[all.indexOf(RETURNED) - 1]).toBe(MARK);
    // The clock is not put back.
    expect(store().engine!.getElapsedSec()).toBeCloseTo(5, 6);
    store().endAndArchive();
    const archive = JSON.parse(JSON.stringify(kept.archives[0])) as ArchivedSession;
    expect(archive.replay?.inputLog.map((e) => (e.override as { command: unknown }).command)).toEqual([
      { name: 'set_vital', key: 'spo2', value: 85, overSec: 0 },
      { name: 'return_to_start', overSec: 2 },
    ]);
    expect(checkReplayOf(archive, rules)).toEqual({ state: 'same' });
  });

  it('is carried out at once while the clock is held, and before the start', () => {
    store().loadScenario(scenario(), undefined, { pack: pack(), level: 'automatic' });
    store().setVital('hr', 100, 0);
    store().returnToStart();
    expect(store().snapshot?.status).toBe('idle');
    expect(store().snapshot?.vitals.hr).toBe(scenario().baselineVitals.hr);
    store().start();
    pass(1);
    store().setVital('hr', 100, 0);
    pass(1);
    store().pause();
    store().returnToStart();
    expect(store().snapshot?.status).toBe('paused');
    expect(store().snapshot?.vitals.hr).toBe(scenario().baselineVitals.hr);
  });

  it('on a case run by hand it is the engine’s own, as before', () => {
    store().loadScenario(scenario());
    store().start();
    store().setVital('spo2', 85, 0);
    store().returnToStart();
    expect(store().snapshot?.vitals.spo2).toBe(scenario().baselineVitals.spo2);
    expect(labels()).toContain(RETURNED);
    expect(labels()).not.toContain(MARK);
  });
});
