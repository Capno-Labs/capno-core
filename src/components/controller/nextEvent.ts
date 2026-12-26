import type { ScenarioEvent, SimSnapshot, SimulationEngine } from '@/lib/engine';
import { finalEventId, nextUnfiredEvent } from '@/lib/engine/flow';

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
