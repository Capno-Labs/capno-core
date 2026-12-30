import type { ScenarioEvent, SimSnapshot, SimulationEngine } from '@/lib/engine';
import { finalEventId, inFiringOrder, NO_STANDING, notYours, nextUnfiredEvent, nowView, withRefused, type EventStanding, type NowView } from '@/lib/engine/flow';

/**
 * The event the run screen offers as next, by itself: the bar's Fire, the N
 * key and the event list's large card all ask here, so none can offer what
 * another does not. Undefined once the case's last event has fired, unless
 * the instructor has made one next.
 */
export function nextEventOf(
  engine: SimulationEngine,
  snapshot: Pick<SimSnapshot, 'firedEventIds'>,
  standing: EventStanding = NO_STANDING,
): ScenarioEvent | undefined {
  const passed = passedOf(engine, standing);
  return nextUnfiredEvent(
    engine.getEvents(),
    snapshot.firedEventIds,
    lastOf(engine, standing),
    pinOf(engine, standing),
    passed,
  );
}

/**
 * The case's last event: the last its author wrote that can happen and is
 * not optional, whoever starts it. Once it has fired the case is over for
 * the bar, as on a case run by hand, though events of the instructor's own
 * were passed over on the way.
 */
function lastOf(engine: SimulationEngine, standing: EventStanding): string | undefined {
  return finalEventId(engine.scenario, withRefused(engine.getOptionalEventIds(), standing));
}

/** Whether the case's last event has fired. */
export function lastHasFired(
  engine: SimulationEngine,
  snapshot: Pick<SimSnapshot, 'firedEventIds'>,
  standing: EventStanding = NO_STANDING,
): boolean {
  const last = lastOf(engine, standing);
  return last !== undefined && snapshot.firedEventIds.includes(last);
}

/**
 * What is never next by itself on this run as it stands: the optional
 * events, and those that are not the instructor's to start (the patient
 * takes no such event, or a rule of the case will fire or offer it).
 */
function passedOf(engine: SimulationEngine, standing: EventStanding): ReadonlySet<string> {
  const optional = engine.getOptionalEventIds();
  const held = notYours(standing);
  return held.size === 0 ? optional : new Set([...optional, ...held]);
}

/**
 * The instructor's "make next", where it can stand. An event a rule will
 * fire may be made next on purpose. One the patient will not take, and one
 * the case is offering at this moment (answered where the offer is), may
 * not: the pin is passed by while that is so.
 */
function pinOf(engine: SimulationEngine, standing: EventStanding): string | null | undefined {
  const pinned = engine.getPinnedNextEventId();
  if (pinned == null) return pinned;
  return standing.refused.includes(pinned) || standing.offered.includes(pinned) ? null : pinned;
}

/**
 * The first event the case may still fire or offer that has not fired, for
 * a bar with nothing of the instructor's to show: what the case is waiting
 * on. Not a promise that it comes.
 */
export function awaitedOf(
  engine: SimulationEngine,
  snapshot: Pick<SimSnapshot, 'firedEventIds'>,
  standing: EventStanding = NO_STANDING,
): ScenarioEvent | undefined {
  if (standing.byCase.length === 0 && standing.offered.length === 0) return undefined;
  if (lastHasFired(engine, snapshot, standing)) return undefined;
  return engine
    .getEvents()
    .find((e) => !snapshot.firedEventIds.includes(e.id) && (standing.offered.includes(e.id) || standing.byCase.includes(e.id)));
}

/** Where this run is: what the Now view shows, and the run sheet in its place. */
export function nowViewOf(
  engine: SimulationEngine,
  snapshot: Pick<SimSnapshot, 'firedEventIds' | 'phaseId'>,
  standing: EventStanding = NO_STANDING,
): NowView {
  return nowView(
    engine.scenario,
    engine.getEvents(),
    inFiringOrder(snapshot.firedEventIds, engine.getFirings()),
    snapshot.phaseId,
    pinOf(engine, standing),
    engine.getOptionalEventIds(),
    undefined,
    standing,
  );
}
