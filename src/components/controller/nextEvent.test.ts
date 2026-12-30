import { describe, expect, it } from 'vitest';
import type { ScenarioEvent, SimulationEngine } from '@/lib/engine';
import { NO_STANDING, type EventStanding } from '@/lib/engine/flow';
import { awaitedOf, lastHasFired, nextEventOf, nowViewOf } from './nextEvent';

/**
 * What the run screen offers as next on a run whose case acts for itself:
 * the bar's Fire, the N key and the Now view ask here. The engine is a
 * stand-in that holds a script and a pin.
 */
const ev = (id: string, more: Partial<ScenarioEvent> = {}): ScenarioEvent => ({ id, label: id, category: 'other', effects: [], ...more });
const SCRIPT = [ev('a'), ev('b'), ev('c'), ev('d')];

function engineWith(pinned: string | null = null, events: ScenarioEvent[] = SCRIPT) {
  return {
    scenario: { phases: [], events, expectedActions: [] },
    getEvents: () => events,
    getOptionalEventIds: () => new Set(events.filter((e) => e.optional).map((e) => e.id)),
    getPinnedNextEventId: () => pinned,
    getFirings: () => [],
  } as unknown as SimulationEngine;
}
const standing = (over: Partial<EventStanding>): EventStanding => ({ ...NO_STANDING, ...over });
const snap = (...fired: string[]) => ({ firedEventIds: fired, phaseId: 'none' });
const next = (pinned: string | null, s: EventStanding, ...fired: string[]) => nextEventOf(engineWith(pinned), snap(...fired), s)?.id;
const nowNext = (pinned: string | null, s: EventStanding, ...fired: string[]) => nowViewOf(engineWith(pinned), snap(...fired), s).next?.id;

describe('an event the instructor made next', () => {
  it('is next while it is the instructor’s to start, on a case run by hand as it always was', () => {
    expect(next('c', NO_STANDING)).toBe('c');
    expect(nowNext('c', NO_STANDING)).toBe('c');
    expect(next('c', standing({ does: 'nothing' }))).toBe('c');
  });

  // Found by the independent review: pinned at Manual, then the level moved.
  it.each([
    ['a rule of the case will fire it', standing({ does: 'fires', byCase: ['c'] })],
    ['the case will offer it', standing({ does: 'offers', byCase: ['c'] })],
    ['the case is offering it', standing({ does: 'offers', offered: ['c'] })],
    ['the patient will not take it', standing({ refused: ['c'] })],
  ])('is passed by while %s: neither the bar and N nor the Now view hold it', (_, s) => {
    expect(next('c', s)).toBe('a');
    expect(nowNext('c', s)).toBe('a');
  });

  it('stands again once the event is the instructor’s again, with nothing pinned anew', () => {
    const engine = engineWith('c');
    expect(nextEventOf(engine, snap(), standing({ does: 'fires', byCase: ['c'] }))?.id).toBe('a');
    expect(nextEventOf(engine, snap(), standing({ does: 'nothing' }))?.id).toBe('c');
  });

  it('on an optional event of a case run by hand is next, as before', () => {
    const events = [ev('a'), ev('b', { optional: true }), ev('c')];
    expect(nextEventOf(engineWith('b', events), snap(), NO_STANDING)?.id).toBe('b');
  });
});

describe('what the case is waiting on', () => {
  it('is an event it is offering now, before an earlier one it only may offer', () => {
    const s = standing({ does: 'offers', byCase: ['a', 'd'], offered: ['b'] });
    expect(awaitedOf(engineWith(), snap(), s)?.id).toBe('b');
  });

  it('is otherwise the first unfired event it may still fire', () => {
    const s = standing({ does: 'fires', byCase: ['b', 'd'] });
    expect(awaitedOf(engineWith(), snap(), s)?.id).toBe('b');
    expect(awaitedOf(engineWith(), snap('b'), s)?.id).toBe('d');
  });

  it('is nothing on a case run by hand, and nothing once the case’s last event has fired', () => {
    expect(awaitedOf(engineWith(), snap(), NO_STANDING)).toBeUndefined();
    const s = standing({ does: 'fires', byCase: ['b', 'd'] });
    expect(lastHasFired(engineWith(), snap('d'), s)).toBe(true);
    expect(awaitedOf(engineWith(), snap('d'), s)).toBeUndefined();
  });
});
