import { getScenario } from '../scenarios';
import type { NameLocks } from '../station/device';
import { adoptRatings, leaveRatings, ratingsOf } from './assessmentStore';
import { keepRunForReload, useControllerStore } from './controllerStore';
import { adoptKeptRun, clearKeptRun, fetchKeptRun, isCopy, keptRunIsAway, noteCopy, readKeptRun, type KeptRun } from './keptRun';
import { readTicks, writeTicks } from './keptTicks';
import { resumable } from './resumeRun';
import { holdRun, runName, RUN_WAIT_MS, type Handed, type Kept, type Refused } from './runHost';

/**
 * What a page does with the run it hosts, or asks for, when it is moved
 * between two pages of one browser (`runHost.ts`): what `useRunHost` does
 * apart from drawing anything.
 */

/**
 * The rules of an app in which not every page that has the case may have the
 * run. A reason is the rest of a sentence that begins "Not moved:", with its
 * full stop, shown to whoever asked on a screen that learners may see too: no
 * case, no name.
 */
export interface MoveRules {
  /** The page that asks: what it would do with the run, in the app's own
   *  words, for the page that hosts it to judge by. */
  asks: () => string;
  /** The page that hosts it: null when the run may go to a page that asks
   *  so; otherwise why not. Answered at once, before anything stops. */
  refuses: (asks: string | undefined, sessionId: string) => string | null;
  /** The page that asks: null when it may still have it; otherwise why not.
   *  Asked before it asks for the run, and again once it has come, before
   *  any of it is kept. No answer in time is a no. `resuming`: no page has
   *  the run any more, and this one would go on with its own copy. */
  check: (sessionId: string, resuming: boolean) => Promise<string | null>;
}

export interface PageRules {
  /** Whether this page's case and app are the ones the run began with. */
  canGoOn: (run: KeptRun) => boolean;
  moves?: MoveRules;
}

/** How long the app has to say whether this page may have a run: before it
 *  is asked for, and while the page that had it waits. */
export const ASK_CHECK_MS = 8000;
export const KEEP_CHECK_MS = 2500;

/** `canGoOn` for the cases of this app. */
export function ownCase(run: KeptRun): boolean {
  const scenario = getScenario(run.scenarioId);
  return scenario !== undefined && resumable(scenario, run) !== null;
}

/** What the app says of this page having the run: null when it may. */
export function allowed(rules: MoveRules | undefined, sessionId: string, withinMs: number, resuming = false): Promise<Refused | 'late' | null> {
  if (!rules) return Promise.resolve(null);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve('late'), withinMs);
    const say = (answer: Refused | 'late' | null) => {
      clearTimeout(timer);
      resolve(answer);
    };
    rules.check(sessionId, resuming).then(
      (why) => say(why === null ? null : { refused: why }),
      () => say('late'),
    );
  });
}

/** What is kept in this tab, as the page that hosts it gives it away, or why it does not. */
export function giveRun({ canGoOn, moves }: PageRules, asks?: string): Handed | 'over' | 'stays' | 'ending' | Refused {
  const { snapshot, ending, sessionId: here, teardown } = useControllerStore.getState();
  if (!snapshot || snapshot.status === 'ended') return 'over';
  // Its last entries are waited for here, and its record is made here.
  if (ending) return 'ending';
  const why = moves?.refuses(asks, here) ?? null;
  if (why !== null) return { refused: why };
  keepRunForReload();
  const run = readKeptRun();
  // A case edited since the start: the run goes on here, where it is
  // loaded, and could be loaded nowhere else, nor here again.
  if (!run || !canGoOn(run)) return 'stays';
  teardown();
  const { sessionId } = run;
  const ratings = ratingsOf(sessionId);
  return { run, ratings: ratings?.record ?? null, ratingsLost: ratings?.lost, said: [...readTicks('said', sessionId)], script: [...readTicks('script', sessionId)] };
}

/** Keep a run that was given to this page: all of it, or none. `inTime`:
 *  whether the page that gave it still waits. */
export async function takeUpRun({ canGoOn, moves }: PageRules, { run, ratings, ratingsLost = false, said, script }: Handed, inTime: () => boolean): Promise<Kept> {
  // Asked first: what this page could not bring back would be lost with it.
  if (!canGoOn(run)) return 'changed';
  const why = await allowed(moves, run.sessionId, KEEP_CHECK_MS);
  if (why !== null) return why;
  if (!inTime()) return 'late';
  // The run last: where the tab is full it has the spare room to go to, and
  // the rest has only the tab.
  clearKeptRun();
  const whole =
    adoptRatings(run.sessionId, ratings, ratingsLost) &&
    writeTicks('said', run.sessionId, new Set(said)) &&
    writeTicks('script', run.sessionId, new Set(script)) &&
    (await adoptKeptRun(run));
  if (whole && inTime()) return 'kept';
  leaveRatings(run.sessionId);
  clearKeptRun();
  return whole ? 'late' : 'no-room';
}

/**
 * Go on with this tab's copy of a run that no page hosts, for somebody who
 * was told so a while ago. Its name is held first, so that nothing can come
 * of the run elsewhere; then all of it is asked as it is now, for another
 * copy may have gone on and ended, and the page may no longer have the run.
 */
export async function resumeCopy(
  { canGoOn, moves }: PageRules,
  { locks, name, recorded, stillHere }: { locks: NameLocks; name: string; recorded: () => boolean; stillHere: () => boolean },
): Promise<{ ok: true; letGo: () => void } | { ok: false; why: 'elsewhere' | 'recorded' | 'changed' | 'late' | Refused }> {
  const letGo = await holdRun(locks, name, 0);
  if (!letGo) return { ok: false, why: 'elsewhere' };
  const no = await allowed(moves, name.split(':')[0], ASK_CHECK_MS, true);
  const copy = readKeptRun();
  const why = !stillHere() ? 'late' : recorded() ? 'recorded' : (no ?? (copy && runName(copy) === name && canGoOn(copy) ? null : 'changed'));
  if (why === null) return { ok: true, letGo };
  letGo();
  return { ok: false, why };
}

export type Found =
  /** Nothing here is another page's: this page may host. */
  | { at: 'here' }
  /** What the tab has is a copy: of a run another page hosts, or (`free`)
   *  one that no page hosts now. */
  | { at: 'elsewhere' | 'free'; name: string };

/**
 * Whose the run is that this tab has kept. Its name is held at once, so that
 * no other page takes a reloaded page's run while that one is still finding
 * its case (`untilReady`); what to do with a copy is decided after.
 */
export async function findRun({
  locks,
  untilReady,
  isMine,
  live,
  hold,
}: {
  /** None: the page does not ask, or the browser cannot tell. */
  locks: NameLocks | undefined;
  untilReady: () => Promise<void>;
  /** Whether a copy is of what this page was asked for: another is of no use to it. */
  isMine: (run: KeptRun) => boolean;
  /** Whether the page still wants to know. */
  live: () => boolean;
  /** The run is this page's, and its name is held. */
  hold: (name: string, letGo: () => void) => void;
}): Promise<Found> {
  if (keptRunIsAway()) await fetchKeptRun();
  const kept = readKeptRun();
  if (!locks || !kept) {
    await untilReady();
    return { at: 'here' };
  }
  const name = runName(kept);
  const free = (await holdRun(locks, name, 0)) ?? (await holdRun(locks, name, RUN_WAIT_MS));
  if (!live()) {
    free?.();
    return { at: 'here' };
  }
  if (free && !isCopy(name)) {
    hold(name, free);
    await untilReady();
    return { at: 'here' };
  }
  free?.();
  // Said at once: a page that goes before it has found its case has a copy all the same.
  noteCopy(name);
  await untilReady();
  if (!live()) return { at: 'here' };
  if (!isMine(kept)) {
    clearKeptRun();
    return { at: 'here' };
  }
  return { at: free ? 'free' : 'elsewhere', name };
}
