import type { Phase, ScenarioEvent, SimSnapshot } from '@/lib/engine/types';
import { formatClock } from '@/lib/format';
import { phaseStartedBy } from '@/lib/scenarios/script';

const IMMINENT_SEC = 30;

export interface EventTiming {
  long: string;
  short: string | null;
  /** The event fires by itself within half a minute. */
  imminent: boolean;
}

/**
 * When an event is due, in words. One computation feeds both the timing
 * text and the orange "about to fire" treatment wherever an event is
 * shown, so they can never disagree. A past-due unfired auto will never
 * auto-fire (the engine schedules only future events when the toggle flips
 * on mid-run), so it shows as a suggestion, not a countdown.
 */
export function eventTiming(
  event: ScenarioEvent,
  phases: readonly Phase[],
  snapshot: Pick<SimSnapshot, 'status' | 'elapsedSec' | 'autoEventsEnabled' | 'firedEventIds'>,
): EventTiming {
  const starts = phaseStartedBy(phases, event.id);
  if (starts && !snapshot.firedEventIds.includes(event.id)) {
    return { long: `by itself when “${starts.label}” starts`, short: 'on phase', imminent: false };
  }
  if (event.autoAtSec === undefined) return { long: 'when ready', short: null, imminent: false };
  const remaining = event.autoAtSec - snapshot.elapsedSec;
  if (!snapshot.autoEventsEnabled || remaining <= 0) {
    const at = formatClock(event.autoAtSec);
    return { long: `suggested ~${at}`, short: `~${at}`, imminent: false };
  }
  if (snapshot.status !== 'running') {
    const at = formatClock(event.autoAtSec);
    return { long: `auto at ${at}`, short: `auto ${at}`, imminent: false };
  }
  const left = formatClock(remaining);
  return { long: `auto in ${left}`, short: `auto ${left}`, imminent: remaining <= IMMINENT_SEC };
}
