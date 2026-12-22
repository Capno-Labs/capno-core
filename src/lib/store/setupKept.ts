import type { ScenarioEvent, SimSnapshot } from '../engine/types';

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
}

/** What each part is called to the instructor, and what it is made of. */
const PARTS: [name: string, of: (stand: SetupStand) => object][] = [
  ['faculty notes', ({ snapshot }) => snapshot.notes.map((note) => note.text)],
  ['changes to the monitor', ({ snapshot: { vitals, nibp, gas, tof, v5Lead } }) => ({ ...vitals, nibp, gas, tof, v5Lead })],
  [
    'alarm settings',
    ({ snapshot: { alarmLimits, alarmProfile, alarmsOff, alarmsSilenced } }) => ({
      ...alarmLimits,
      alarmProfile,
      alarmsOff,
      alarmsSilenced,
    }),
  ],
  ['results on the displays', ({ snapshot }) => (snapshot.results ?? []).map(({ releaseId, ...result }) => ({ ...result, releaseId: undefined }))],
  ['events you added', ({ events }) => events],
  ['the event you made next', ({ nextEventId }) => ({ nextEventId })],
  ['the phase you chose', ({ snapshot }) => ({ phase: snapshot.phaseId })],
];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The parts of a setup that would not be there afterwards: what `now` has
 * that the run did not start with (`atFirst`), and `then` does not have.
 */
export function setupLost(atFirst: SetupStand, now: SetupStand, then: SetupStand): string[] {
  return PARTS.filter(([, of]) => {
    const [was, is, willBe] = [of(atFirst), of(now), of(then)] as Record<string, unknown>[];
    const keys = new Set([...Object.keys(was), ...Object.keys(is)]);
    return [...keys].some((key) => !same(was[key], is[key]) && !same(is[key], willBe[key]));
  }).map(([name]) => name);
}
