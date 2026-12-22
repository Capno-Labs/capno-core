import type { ActionStatus, ExpectedAction, LogEntry, Scenario, ScenarioEvent, SimSnapshot } from '../engine/types';

/**
 * What became of each expected action, read straight from the archive: the
 * mark faculty gave it, when, and when the event that called for it fired.
 * Pure presentation data for the debrief — nothing here is a judgement the
 * app made, and nothing reads the stored score.
 */

/** A finished session has no pending actions: unmarked reads as missed. */
export type OutcomeStatus = Exclude<ActionStatus, 'pending'>;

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
 * When an event first fired. The log names an event by its label; where
 * another that fired has the same one, the line beside the label tells them
 * apart. Where that does not either, there is no saying which it was, and
 * no time is given in place of a wrong one.
 */
function firstFiredAt(event: ScenarioEvent, fired: readonly ScenarioEvent[], log: readonly LogEntry[]): number | undefined {
  const named = log.filter((entry) => entry.kind === 'event' && entry.label === event.label);
  const others = fired.filter((e) => e.id !== event.id && e.label === event.label);
  if (others.length === 0) return named[0]?.t;
  const own = named.filter((entry) => canBe(event, entry));
  return own.some((entry) => others.some((e) => canBe(e, entry))) ? undefined : own[0]?.t;
}

export function deriveActionOutcomes(session: ActionOutcomeInput): ActionOutcome[] {
  const { scenario, snapshot } = session;
  const recordById = new Map(snapshot.actions.map((r) => [r.actionId, r]));
  const phaseLabelById = new Map(scenario.phases.map((p) => [p.id, p.label]));

  const fired = scenario.events.filter((e) => snapshot.firedEventIds.includes(e.id));
  const triggerByActionId = new Map<string, { t: number; label: string }>();
  for (const event of fired) {
    const firedAt = firstFiredAt(event, fired, snapshot.log);
    if (firedAt === undefined) continue;
    for (const actionId of event.actionIds ?? []) {
      const prior = triggerByActionId.get(actionId);
      if (prior === undefined || firedAt < prior.t) {
        triggerByActionId.set(actionId, { t: firedAt, label: event.label });
      }
    }
  }

  return scenario.expectedActions.map((action) => {
    const record = recordById.get(action.id);
    const status: OutcomeStatus = !record || record.status === 'pending' ? 'missed' : record.status;
    const phaseLabel = action.phase ? phaseLabelById.get(action.phase) : undefined;
    const trigger = triggerByActionId.get(action.id);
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
