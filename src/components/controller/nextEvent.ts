import type { ScenarioEvent, SimSnapshot, SimulationEngine } from '@/lib/engine';
import { nextUnfiredEvent } from '@/lib/engine/flow';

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
  return nextUnfiredEvent(
    engine.getEvents(),
    snapshot.firedEventIds,
    engine.scenario.events.at(-1)?.id,
    engine.getPinnedNextEventId(),
  );
}
