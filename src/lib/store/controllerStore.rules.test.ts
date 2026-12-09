import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchivedSession, Scenario } from '../engine/types';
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
    expect(store().rules).toEqual({ level: 'automatic', suggestions: [], endedBy: null });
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

  it('says what it does not do yet, and does none of it', () => {
    store().loadScenario(scenario(), undefined, { pack: pack(), level: 'automatic' });
    store().start();
    pass(2);
    store().reset();
    store().skipAhead(60);
    store().setLearnerAlarmSetup(true);
    store().markAction('administer-vasopressor', 'pending');
    pass(0.2);
    expect(toasts()).toEqual([
      expect.stringContaining('Reset is not available'),
      expect.stringContaining('Skipping ahead is not available'),
      expect.stringContaining('alarm setup from a display is not available'),
      expect.stringContaining('A mark cannot be cleared'),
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
