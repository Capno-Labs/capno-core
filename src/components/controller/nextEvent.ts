import type { ScenarioEvent, SimSnapshot, SimulationEngine } from '@/lib/engine';
import { eventHand, finalEventId, inFiringOrder, inScriptOrder, NO_STANDING, notYours, nextUnfiredEvent, nowView, withRefused, type EventStanding, type NowView } from '@/lib/engine/flow';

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
    inScriptOrder(engine.getEvents(), standing),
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
  return finalEventId({ events: inScriptOrder(engine.scenario.events, standing) }, withRefused(engine.getOptionalEventIds(), standing));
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
 * The instructor's "make next", where it can stand: on an event that is
 * the instructor's to start as the run stands, and on no other. A pin made
 * at Manual on an event a rule fires does not put that event under Fire
 * and N once the rules act again: the pin is passed by while the event is
 * the case's (or the patient's), and stands again if it comes back to the
 * instructor. Firing such an event early is done on purpose, from its own
 * row. A case run by hand has only the instructor's events, so a pin there
 * is as it always was.
 */
function pinOf(engine: SimulationEngine, standing: EventStanding): string | null | undefined {
  const pinned = engine.getPinnedNextEventId();
  if (pinned == null) return pinned;
  return eventHand(pinned, standing) === 'you' ? pinned : null;
}

/**
 * What the case is waiting on, for a bar with nothing of the instructor's
 * to show: an event it is offering at this moment if there is one (that is
 * a fact, and the instructor's to answer), and otherwise the first event
 * it may still fire or offer that has not fired. Not a promise that it
 * comes.
 */
export function awaitedOf(
  engine: SimulationEngine,
  snapshot: Pick<SimSnapshot, 'firedEventIds'>,
  standing: EventStanding = NO_STANDING,
): ScenarioEvent | undefined {
  if (standing.byCase.length === 0 && standing.offered.length === 0) return undefined;
  if (lastHasFired(engine, snapshot, standing)) return undefined;
  const unfired = inScriptOrder(engine.getEvents(), standing).filter((e) => !snapshot.firedEventIds.includes(e.id));
  return unfired.find((e) => standing.offered.includes(e.id)) ?? unfired.find((e) => standing.byCase.includes(e.id));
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
