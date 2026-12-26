import type { ScenarioEvent, SimSnapshot, SimulationEngine } from '@/lib/engine';
import { finalEventId, inFiringOrder, nextUnfiredEvent, nowView, type NowView } from '@/lib/engine/flow';

/**
 * The event the run screen offers as next, by itself: the bar's Fire, the N
 * key and the event list's large card all ask here, so none can offer what
 * another does not. Undefined once the case's last event has fired, unless
 * the instructor has made one next.
 */
export function nextEventOf(
  engine: SimulationEngine,
  snapshot: Pick<SimSnapshot, 'firedEventIds'>,
): ScenarioEvent | undefined {
  const optional = engine.getOptionalEventIds();
  return nextUnfiredEvent(
    engine.getEvents(),
    snapshot.firedEventIds,
    finalEventId(engine.scenario, optional),
    engine.getPinnedNextEventId(),
    optional,
  );
}

/** Where this run is: what the Now view shows, and the run sheet in its place. */
export function nowViewOf(engine: SimulationEngine, snapshot: Pick<SimSnapshot, 'firedEventIds' | 'phaseId'>): NowView {
  return nowView(
    engine.scenario,
    engine.getEvents(),
    inFiringOrder(snapshot.firedEventIds, engine.getFirings()),
    snapshot.phaseId,
    engine.getPinnedNextEventId(),
    engine.getOptionalEventIds(),
  );
}
