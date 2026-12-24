import type { ActionRecord, ActionStatus, ExpectedAction, LogEntry, Scenario, ScenarioEvent, SimSnapshot } from '../engine/types';
import { recordGapAt } from './recordGap';

/**
 * What became of each expected action, read straight from the archive: the
 * mark faculty gave it, when, and when the event that called for it fired.
 * Pure presentation data for the debrief — nothing here is a judgement the
 * app made, and nothing reads the stored score.
 */

/** A finished session has no pending actions: unmarked reads as missed. In
 *  a record that lacks part of what was done it reads as `unknown`. */
export type OutcomeStatus = Exclude<ActionStatus, 'pending'> | 'unknown';

export interface ActionOutcome {
  action: ExpectedAction;
  status: OutcomeStatus;
  /** Scenario seconds when faculty marked it, if they did. */
  markedAtSec?: number;
  /** Scenario seconds when the first event linked to this action fired. */
  triggeredAtSec?: number;
  /** That event's label — what the learner was facing at the time. */
  triggerLabel?: string;
  phaseLabel?: string;
}

/** Structural subset of ArchivedSession so tests stay light. */
export interface ActionOutcomeInput {
  scenario: Pick<Scenario, 'expectedActions' | 'events' | 'phases'>;
  snapshot: Pick<SimSnapshot, 'actions' | 'log' | 'firedEventIds'>;
}

/** Whether a line of the log can be this event's: its label, and beside it
 *  what the engine writes there when it fires. */
const canBe = (event: ScenarioEvent, entry: LogEntry): boolean =>
  entry.label === event.label &&
  (entry.detail === event.description || (event.autoAtSec !== undefined && entry.detail === 'automatic'));

/**
 * When an event first fired. The log names an event by its label, and
 * others that fired may have the same one (`namesakes`: all of them, this
 * one included, in the order they first fired). The first line is the
 * first one's. With a line for each, the rest follow in order; with more,
 * some were fired again, and the line beside the label tells them apart.
 * Where that does not either, no time is given in place of a wrong one.
 */
function firstFiredAt(event: ScenarioEvent, namesakes: readonly ScenarioEvent[], log: readonly LogEntry[]): number | undefined {
  const named = log.filter((entry) => entry.kind === 'event' && entry.label === event.label);
  const place = namesakes.indexOf(event);
  if (place === 0 || named.length === namesakes.length) return named[place]?.t;
  const own = named.slice(place).find((entry) => canBe(event, entry));
  return own && !namesakes.some((e) => e !== event && canBe(e, own)) ? own.t : undefined;
}

/** Without a mark, or marked as missed by the rules of the case after part
 *  of the record was lost, an action may have been done all the same. */
function statusOf(record: ActionRecord | undefined, gapAt: number | null): OutcomeStatus {
  const status = !record || record.status === 'pending' ? 'missed' : record.status;
  if (status !== 'missed' || gapAt === null || record?.judged) return status;
  return record?.markedAtSec !== undefined && record.markedAtSec < gapAt ? 'missed' : 'unknown';
}

export function deriveActionOutcomes(session: ActionOutcomeInput): ActionOutcome[] {
  const { scenario, snapshot } = session;
  const gapAt = recordGapAt(snapshot);
  const recordById = new Map(snapshot.actions.map((r) => [r.actionId, r]));
  const phaseLabelById = new Map(scenario.phases.map((p) => [p.id, p.label]));

  // In the order they first fired, as the record keeps them: the first of
  // an action's events to fire is the one that called for it.
  const fired = snapshot.firedEventIds.flatMap((id) => scenario.events.find((e) => e.id === id) ?? []);
  const triggerFor = (actionId: string): { t: number; label: string } | undefined => {
    const event = fired.find((e) => e.actionIds?.includes(actionId));
    if (!event) return undefined;
    const t = firstFiredAt(event, fired.filter((e) => e.label === event.label), snapshot.log);
    return t === undefined ? undefined : { t, label: event.label };
  };

  return scenario.expectedActions.map((action) => {
    const record = recordById.get(action.id);
    const status = statusOf(record, gapAt);
    const phaseLabel = action.phase ? phaseLabelById.get(action.phase) : undefined;
    const trigger = triggerFor(action.id);
    return {
      action,
      status,
      ...(record?.markedAtSec !== undefined ? { markedAtSec: record.markedAtSec } : {}),
      ...(trigger ? { triggeredAtSec: trigger.t, triggerLabel: trigger.label } : {}),
      ...(phaseLabel ? { phaseLabel } : {}),
    };
  });
}

/** An action the debrief should come back to: anything not cleanly done. */
export function isGap(outcome: ActionOutcome): boolean {
  return outcome.status !== 'done';
}
