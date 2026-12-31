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

// Found by the independent review of the linked rows: the case's version of
// an event is added at the end of the list, and Next went by the list.
describe('a version drawn where its event stood is come to there, by every control', () => {
  // The patient takes no "a"; the case made "a2" of it, added last; "b" and "c" are the instructor's.
  const LINKED = [ev('a'), ev('b'), ev('c'), ev('a2')];
  const manual = standing({ refused: ['a'], copies: { a2: 'a' } });
  const order = (s: EventStanding, events = LINKED, pinned: string | null = null) => {
    const fired: string[] = [];
    for (;;) {
      const next = nextEventOf(engineWith(pinned, events), snap(...fired), s);
      expect(nowViewOf(engineWith(pinned, events), snap(...fired), s).next?.id, 'Now and the bar agree').toBe(next?.id);
      if (!next) return fired;
      fired.push(next.id);
    }
  };

  it('at Manual: the version first, then the rest, each once, and never the event the patient will not take', () => {
    expect(order(manual)).toEqual(['a2', 'b', 'c']);
  });

  it('firing the version, though it is last in the list, does not end what is next', () => {
    expect(lastHasFired(engineWith(null, LINKED), snap('a2'), manual)).toBe(false);
    expect(nextEventOf(engineWith(null, LINKED), snap('a2'), manual)?.id).toBe('b');
    expect(lastHasFired(engineWith(null, LINKED), snap('a2', 'b', 'c'), manual)).toBe(true);
  });

  it('a version already fired is passed, and the rest go on in order', () => {
    expect(nextEventOf(engineWith(null, LINKED), snap('a2'), manual)?.id).toBe('b');
  });

  it('a pack with no link kept goes by the list as before: two rows, the version last', () => {
    expect(order(standing({ refused: ['a'] }))).toEqual(['b', 'c', 'a2']);
  });

  it('a pin still wins, and the order goes on from the version', () => {
    expect(order(manual, LINKED, 'b')).toEqual(['b', 'a2', 'c']);
    // The script's last event fired out of turn ends what is next, as on any case: the version is not the last.
    expect(order(manual, LINKED, 'c')).toEqual(['c']);
  });

  it('an optional event keeps out of it, wherever the version stands', () => {
    const events = [ev('a'), ev('b', { optional: true }), ev('c'), ev('a2')];
    expect(order(manual, events)).toEqual(['a2', 'c']);
  });

  it('at Automatic and Suggest the case waits on the version first, and nothing of the instructor’s jumps it', () => {
    for (const does of ['fires', 'offers'] as const) {
      const s = standing({ refused: ['a'], copies: { a2: 'a' }, does, byCase: ['a2', 'c'] });
      expect(awaitedOf(engineWith(null, LINKED), snap(), s)?.id).toBe('a2');
      expect(nowViewOf(engineWith(null, LINKED), snap(), s).awaited?.id).toBe('a2');
      expect(nextEventOf(engineWith(null, LINKED), snap(), s)?.id).toBe('b');
      expect(awaitedOf(engineWith(null, LINKED), snap('a2'), s)?.id).toBe('c');
    }
  });

  it('follows a change of level both ways with nothing kept from before', () => {
    const auto = standing({ refused: ['a'], copies: { a2: 'a' }, does: 'fires', byCase: ['a2'] });
    const engine = engineWith(null, LINKED);
    expect(nextEventOf(engine, snap(), manual)?.id).toBe('a2');
    expect(nextEventOf(engine, snap(), auto)?.id).toBe('b');
    expect(nextEventOf(engine, snap(), manual)?.id).toBe('a2');
  });

  it('an unpaired event the patient will not take is passed, and a second version keeps its own place', () => {
    const events = [ev('a'), ev('x'), ev('b'), ev('a2'), ev('a3')];
    const s = standing({ refused: ['a', 'x'], copies: { a2: 'a', a3: 'a' } });
    expect(order(s, events)).toEqual(['a2', 'b', 'a3']);
  });

  it('the lines before the version are found by the event it stands for', () => {
    const events = [ev('a', { phaseHint: 'p2' }), ev('b', { phaseHint: 'p2' }), ev('a2', { phaseHint: 'p2' })];
    const engine = {
      ...engineWith(null, events),
      scenario: {
        phases: [
          { id: 'p1', label: 'One', script: [] },
          { id: 'p2', label: 'Two', script: [{ kind: 'say', text: 'before a' }, { kind: 'sim', text: 'a', eventId: 'a' }, { kind: 'say', text: 'after a' }] },
        ],
        events,
        expectedActions: [],
      },
    } as unknown as SimulationEngine;
    const view = nowViewOf(engine, { firedEventIds: [], phaseId: 'p1' }, standing({ refused: ['a'], copies: { a2: 'a' } }));
    expect(view.next?.id).toBe('a2');
    expect(view.lines.map((l) => l.text)).toEqual(['before a']);
  });
});
