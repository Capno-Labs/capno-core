import { describe, expect, it } from 'vitest';
import { RulesRun } from '../store/rulesRun';
import { checkReplayOf } from './replayArchive';
import { BrainSession, parsePack, STEP_SEC, type Pack } from './session';
import { SCRIPTED_FIXTURE_PACK } from './testkit';

/**
 * A run long enough for the rounding of a clock kept in tenths of a second
 * to matter. A tenth cannot be written exactly in binary, so tenths added
 * one after another drift from the count of them: after 13,146 (21 minutes
 * 54.6 seconds) the sum is a hair under the next whole step, and a session
 * given one more tenth takes no step for it. Anything that puts a run back
 * a step at a time must not read that as a held clock.
 */

/** The test fixture, made to run for 25 minutes. */
const pack: Pack = (() => {
  const parsed = parsePack({
    ...SCRIPTED_FIXTURE_PACK,
    id: 'test-long-run',
    director: { ...SCRIPTED_FIXTURE_PACK.director, end: [{ outcome: 'time', when: { fact: 'elapsedSec', gte: 1500 } }] },
  });
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.pack;
})();

const ENDED = '2026-01-01T00:30:00.000Z';
/** Where tenths added one after another first come up short of a step. */
const SHORT_AT = 13_147;
const LATE_PRESS_SEC = 22 * 60 + 30;
const RELOAD_SEC = 23 * 60;

/** A run as the controller's page hosts it, in quarter-second frames, with
 *  a learner's press late in it; reloaded at `reloadAtSec` if given. */
function hostedRun(reloadAtSec?: number) {
  let live = new RulesRun(pack, 'L0NG', 'automatic', 'faculty', null);
  live.send([{ type: 'start' }]);
  let pressed = false;
  let reloaded = reloadAtSec === undefined;
  let atReload: { before: ReturnType<RulesRun['place']>; after: ReturnType<RulesRun['place']>; beforeSec: number; afterSec: number } | null = null;
  while (live.state !== 'ended' && live.endedBy === null) {
    if (!pressed && live.elapsedSec >= LATE_PRESS_SEC) pressed = live.post([{ type: 'call_help' }], 'station-a') > 0;
    if (!reloaded && live.elapsedSec >= reloadAtSec!) {
      reloaded = true;
      const before = live.place();
      const beforeSec = live.elapsedSec;
      // The page is reloaded: the run is rebuilt from where it stood.
      live = new RulesRun(pack, 'L0NG', 'automatic', 'faculty', null, before!);
      atReload = { before, after: live.place(), beforeSec, afterSec: live.elapsedSec };
    }
    live.advance(0.25);
  }
  return { archive: live.end(ENDED), atReload, pressed };
}

describe('a session stepped a tenth of a second at a time', () => {
  it('comes up one step short over a long run when it is given the time, and not when it is told to step', () => {
    const byTime = new BrainSession(pack, { sessionId: 'T', mode: 'practice' });
    byTime.start();
    for (let call = 0; call < 14_000; call++) byTime.step(STEP_SEC);
    expect(byTime.stepCount).toBe(13_999);

    const byStep = new BrainSession(pack, { sessionId: 'T', mode: 'practice' });
    byStep.start();
    for (let call = 0; call < 14_000; call++) expect(byStep.stepOne()).toBe(true);
    expect(byStep.stepCount).toBe(14_000);
  });

  it('takes no step while the clock is held, before the start, or after the case has ended, and says so', () => {
    const session = new BrainSession(pack, { sessionId: 'T', mode: 'practice' });
    expect(session.stepOne()).toBe(false);
    session.start();
    expect(session.stepOne()).toBe(true);
    session.override([{ type: 'pause' }]);
    expect(session.stepOne()).toBe(false);
    expect(session.stepCount).toBe(1);
    session.override([{ type: 'resume' }]);
    expect(session.stepOne()).toBe(true);
    while (session.endOutcome === null) session.stepOne();
    const ended = session.stepCount;
    expect(session.stepOne()).toBe(false);
    expect(session.stepCount).toBe(ended);
  });

  it('goes on by the host’s time from wherever it was stepped to', () => {
    const session = new BrainSession(pack, { sessionId: 'T', mode: 'practice' });
    session.start();
    for (let i = 0; i < 20; i++) session.stepOne();
    session.step(0.25);
    expect(session.stepCount).toBe(22);
    session.step(0.05);
    expect(session.stepCount).toBe(23);
  });
});

describe('a run of more than 21 minutes 55 seconds', () => {
  it('takes every step of its time while it runs', () => {
    const { archive, pressed } = hostedRun();
    expect(pressed).toBe(true);
    // To its end at 25 minutes: no step of that time is dropped on the way.
    expect(archive.replay!.steps).toBeGreaterThan(SHORT_AT);
    expect(archive.replay!.steps).toBeGreaterThanOrEqual(15_000);
    expect(archive.snapshot.elapsedSec).toBe(1500);
  });

  it('comes back from a reload where it stood, with what was done late in it', () => {
    const { atReload } = hostedRun(RELOAD_SEC);
    expect(atReload!.beforeSec).toBeGreaterThanOrEqual(RELOAD_SEC);
    expect(atReload!.afterSec).toBe(atReload!.beforeSec);
    expect(atReload!.after).toEqual(atReload!.before);
    expect(atReload!.after!.inputLog.some((e) => e.step >= LATE_PRESS_SEC * 10)).toBe(true);
  });

  it('gives the same record reloaded as not', () => {
    expect(JSON.stringify(hostedRun(RELOAD_SEC).archive)).toBe(JSON.stringify(hostedRun().archive));
  });

  it('runs again from its inputs to the same record', () => {
    expect(checkReplayOf(hostedRun().archive, pack)).toEqual({ state: 'same' });
    expect(checkReplayOf(hostedRun(RELOAD_SEC).archive, pack)).toEqual({ state: 'same' });
  });
});
