import { describe, expect, it } from 'vitest';

import type { ActionRecord, ExpectedAction, LogEntry, ScenarioEvent } from '../engine/types';
import { deriveActionOutcomes, isGap, type ActionOutcomeInput } from './actionOutcomes';
import { GAP_NOTE } from './recordGap';

const action = (id: string, over: Partial<ExpectedAction> = {}): ExpectedAction => ({
  id,
  label: `Action ${id}`,
  critical: false,
  points: 10,
  ...over,
});

const event = (id: string, label: string, actionIds?: string[]): ScenarioEvent => ({
  id,
  label,
  category: 'airway',
  effects: [],
  ...(actionIds ? { actionIds } : {}),
});

const fired = (t: number, label: string): LogEntry => ({ t, kind: 'event', label });

const input = (over: {
  actions?: ExpectedAction[];
  records?: ActionRecord[];
  events?: ScenarioEvent[];
  log?: LogEntry[];
  firedIds?: string[];
}): ActionOutcomeInput => ({
  scenario: {
    expectedActions: over.actions ?? [],
    events: over.events ?? [],
    phases: [{ id: 'crisis', label: 'Crisis' }],
  },
  snapshot: {
    actions: over.records ?? [],
    log: over.log ?? [],
    // As the engine keeps them; a test of two events with one label says which.
    firedEventIds:
      over.firedIds ??
      (over.events ?? []).filter((e) => over.log?.some((l) => l.kind === 'event' && l.label === e.label)).map((e) => e.id),
  },
});

describe('deriveActionOutcomes', () => {
  it('keeps the scenario order and carries the mark and its time', () => {
    const outcomes = deriveActionOutcomes(
      input({
        actions: [action('a'), action('b')],
        records: [
          { actionId: 'b', status: 'delayed', markedAtSec: 90 },
          { actionId: 'a', status: 'done', markedAtSec: 30 },
        ],
      }),
    );
    expect(outcomes.map((o) => [o.action.id, o.status, o.markedAtSec])).toEqual([
      ['a', 'done', 30],
      ['b', 'delayed', 90],
    ]);
  });

  it('reads an unmarked or pending action as missed', () => {
    const outcomes = deriveActionOutcomes(
      input({
        actions: [action('a'), action('b')],
        records: [{ actionId: 'a', status: 'pending' }],
      }),
    );
    expect(outcomes.map((o) => o.status)).toEqual(['missed', 'missed']);
    expect(outcomes[0].markedAtSec).toBeUndefined();
  });

  it('times the trigger from the first firing of an event linked by actionIds', () => {
    const outcomes = deriveActionOutcomes(
      input({
        actions: [action('a'), action('b')],
        events: [event('e2', 'Desaturation', ['a']), event('e1', 'Spasm', ['a'])],
        log: [fired(200, 'Spasm'), fired(250, 'Desaturation'), fired(400, 'Spasm')],
        firedIds: ['e1', 'e2'],
      }),
    );
    expect(outcomes[0].triggeredAtSec).toBe(200);
    expect(outcomes[0].triggerLabel).toBe('Spasm');
    expect(outcomes[1].triggeredAtSec).toBeUndefined();
  });

  describe('two events with the same label', () => {
    const actions = [action('a'), action('b')];
    const named = (over: Partial<ScenarioEvent>[]) =>
      ['e1', 'e2'].map((id, i) => ({ ...event(id, 'Check', [actions[i].id]), ...over[i] }));
    const times = (events: ScenarioEvent[], log: LogEntry[], firedIds: string[]) =>
      deriveActionOutcomes(input({ actions, events, log, firedIds })).map((o) => o.triggeredAtSec);

    it('gives none of one that fired to one that did not', () => {
      expect(times(named([]), [fired(30, 'Check')], ['e1'])).toEqual([30, undefined]);
    });

    it('tells them apart by the line beside the label', () => {
      const log = [
        { ...fired(30, 'Check'), detail: 'One' },
        { ...fired(50, 'Check'), detail: 'automatic' },
        { ...fired(70, 'Check'), detail: 'One' },
      ];
      expect(times(named([{ description: 'One' }, { description: 'Two', autoAtSec: 50 }]), log, ['e1', 'e2'])).toEqual([30, 50]);
    });

    it('goes by the order they first fired where the line beside is the same', () => {
      expect(times(named([]), [fired(30, 'Check'), fired(50, 'Check')], ['e2', 'e1'])).toEqual([50, 30]);
    });

    it('gives no time to the later one where one of them fired again and nothing tells them apart', () => {
      const log = [fired(30, 'Check'), fired(50, 'Check'), fired(70, 'Check')];
      expect(times(named([]), log, ['e1', 'e2'])).toEqual([30, undefined]);
    });

    it('does not put a later event in place of one it cannot time', () => {
      const events = [...named([]), event('e3', 'Worse', ['b'])];
      const log = [fired(30, 'Check'), fired(50, 'Check'), fired(70, 'Check'), fired(90, 'Worse')];
      expect(times(events, log, ['e1', 'e2', 'e3'])).toEqual([30, undefined]);
    });
  });

  it('leaves the trigger out when the linked event never fired', () => {
    const [outcome] = deriveActionOutcomes(
      input({ actions: [action('a')], events: [event('e1', 'Spasm', ['a'])] }),
    );
    expect(outcome.triggeredAtSec).toBeUndefined();
  });

  it('resolves the phase label', () => {
    const [known, unknown] = deriveActionOutcomes(
      input({ actions: [action('a', { phase: 'crisis' }), action('b', { phase: 'nope' })] }),
    );
    expect(known.phaseLabel).toBe('Crisis');
    expect(unknown.phaseLabel).toBeUndefined();
  });
});

describe('isGap', () => {
  it('is everything except done', () => {
    const outcomes = deriveActionOutcomes(
      input({
        actions: [action('a'), action('b'), action('c'), action('d')],
        records: [
          { actionId: 'a', status: 'done' },
          { actionId: 'b', status: 'delayed' },
          { actionId: 'c', status: 'incorrect' },
        ],
      }),
    );
    expect(outcomes.map(isGap)).toEqual([false, true, true, true]);
  });
});

describe('a record that lacks the last of what was done before a reload', () => {
  const records: ActionRecord[] = [
    { actionId: 'done', status: 'done', markedAtSec: 20 },
    { actionId: 'missed before', status: 'missed', markedAtSec: 30 },
    { actionId: 'late after', status: 'delayed', markedAtSec: 90 },
    // By the rules of the case, which did not see what was lost.
    { actionId: 'missed after', status: 'missed', markedAtSec: 90 },
    { actionId: 'never marked', status: 'missed' },
    { actionId: 'said at the debrief', status: 'missed', judged: true },
  ];
  const statuses = (log: LogEntry[]) =>
    deriveActionOutcomes(input({ actions: [...records.map((r) => action(r.actionId)), action('not there')], records, log })).map((o) => o.status);

  it('says nothing of an action that is not in it', () => {
    expect(statuses([{ t: 60, kind: 'note', label: GAP_NOTE }])).toEqual(['done', 'missed', 'delayed', 'unknown', 'unknown', 'missed', 'unknown']);
  });

  it('is told from a whole one, where unmarked reads as missed', () => {
    expect(statuses([{ t: 60, kind: 'event', label: GAP_NOTE }])).toEqual(['done', 'missed', 'delayed', 'missed', 'missed', 'missed', 'missed']);
  });
});
