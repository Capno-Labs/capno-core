import { describe, expect, it } from 'vitest';
import type { Phase, ScenarioEvent } from '@/lib/engine/types';
import { eventTiming } from './eventTiming';

const event = (extra: Partial<ScenarioEvent> = {}): ScenarioEvent => ({ id: 'e', label: 'E', category: 'other', effects: [], ...extra });
const phases: Phase[] = [{ id: 'a', label: 'A' }, { id: 'b', label: 'Second', onEnter: 'e' }];
const at = (elapsedSec: number, extra = {}) => ({ status: 'running' as const, elapsedSec, autoEventsEnabled: true, firedEventIds: [], ...extra });

describe('eventTiming', () => {
  it('an event with no time of its own is the instructor’s to fire', () => {
    expect(eventTiming(event(), [], at(5))).toEqual({ long: 'when ready', short: null, imminent: false });
  });

  it('counts down to an automatic event, and says when it is close', () => {
    expect(eventTiming(event({ autoAtSec: 100 }), [], at(60))).toEqual({ long: 'auto in 0:40', short: 'auto 0:40', imminent: false });
    expect(eventTiming(event({ autoAtSec: 100 }), [], at(75)).imminent).toBe(true);
    expect(eventTiming(event({ autoAtSec: 100 }), [], at(75, { status: 'paused' }))).toMatchObject({ long: 'auto at 1:40', imminent: false });
  });

  it('is a suggestion with auto events off, or once its time has passed', () => {
    expect(eventTiming(event({ autoAtSec: 100 }), [], at(75, { autoEventsEnabled: false })).long).toBe('suggested ~1:40');
    expect(eventTiming(event({ autoAtSec: 100 }), [], at(101)).long).toBe('suggested ~1:40');
  });

  it('names the phase that fires it, until it has fired', () => {
    expect(eventTiming(event(), phases, at(5)).long).toBe('by itself when “Second” starts');
    expect(eventTiming(event(), phases, at(5, { firedEventIds: ['e'] })).long).toBe('when ready');
  });
});
