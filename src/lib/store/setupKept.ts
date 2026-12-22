import type { ScenarioEvent, SimSnapshot } from '../engine/types';
import { ordered } from './keptRun';

/**
 * What an instructor has set up before the start, as it can be compared:
 * turning a learner station or a case's rules on or off starts the case
 * again on another kind of session, and what that one does not take has to
 * be said before it is lost.
 */
export interface SetupStand {
  snapshot: SimSnapshot;
  events: readonly ScenarioEvent[];
  nextEventId: string | null;
  /** The machine's settings, whether or not the monitor shows them. */
  machine: Record<string, number | boolean>;
}

/** What each part is called to the instructor, and what it is made of. */
const PARTS: [name: string, of: (stand: SetupStand) => object][] = [
  ['faculty notes', ({ snapshot }) => snapshot.notes.map((note) => note.text)],
  ['changes to the monitor', ({ snapshot: { vitals, nibp, gas, tof, v5Lead }, machine }) => ({ ...vitals, vent: null, ...machine, nibp, gas, tof, v5Lead })],
  [
    'alarm settings',
    ({ snapshot: { alarmLimits, alarmProfile, alarmsOff, alarmsSilenced } }) => ({
      ...alarmLimits,
      alarmProfile,
      alarmsOff,
      alarmsSilenced,
    }),
  ],
  ['results on the displays', ({ snapshot }) => snapshot.results ?? []],
  ['events you added', ({ events }) => events],
  ['the event you made next', ({ nextEventId }) => ({ nextEventId })],
  ['the phase you chose', ({ snapshot }) => ({ phase: snapshot.phaseId })],
];

const same = (a: unknown, b: unknown) => JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));

/**
 * The parts of a setup that would not be there afterwards: where what `now`
 * has and what `then` would have differ, and that is the setup's doing and
 * not the two kinds of run starting out differently (`atFirst`, `fresh`).
 */
export function setupLost(atFirst: SetupStand, now: SetupStand, fresh: SetupStand, then: SetupStand): string[] {
  // An alarm silenced now that would be heard again.
  const silenced = new Set(now.snapshot.alarms.filter((a) => a.acknowledged).map((a) => a.vital));
  const heard = then.snapshot.alarms.some((a) => !a.acknowledged && silenced.has(a.vital));
  return PARTS.filter(([name, of]) => {
    if (name === 'alarm settings' && heard) return true;
    const [was, is, start, willBe] = [atFirst, now, fresh, then].map(of) as Record<string, unknown>[];
    const keys = new Set([was, is, start, willBe].flatMap((stand) => Object.keys(stand)));
    return [...keys].some(
      (key) => !same(is[key], willBe[key]) && (!same(was[key], is[key]) || !same(start[key], willBe[key])),
    );
  }).map(([name]) => name);
}
