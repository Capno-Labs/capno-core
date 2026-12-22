import type { ArchivedSession } from '../../engine';
import { BrainSession, STEP_SEC, type Pack } from '../session';
import type { BrainOut, InputLogEntry, SessionMode, TraceSample } from '../protocol';
import type { VirtualLearner } from './learner';

export interface RunResult {
  archive: ArchivedSession;
  outcome: string;
  inputLog: InputLogEntry[];
  trace: TraceSample[];
  /** Everything the brain emitted, in order. */
  outs: BrainOut[];
}

/** A fixed end time, so two runs of the same session are byte-identical. */
export const TEST_ENDED_AT = '2026-01-01T00:00:00.000Z';

function finish(session: BrainSession, outs: BrainOut[]): RunResult {
  const archive = session.end(TEST_ENDED_AT);
  outs.push(...session.drain());
  const ended = outs.find((o) => o.type === 'ended');
  if (!ended || ended.type !== 'ended') throw new Error('session did not report its end');
  return { archive, outcome: ended.outcome, inputLog: ended.inputLog, trace: ended.trace, outs };
}

/** Run a pack against a scripted learner until the case ends or `maxSec` passes. */
export function runSession(opts: {
  pack: Pack;
  learner: VirtualLearner;
  mode?: SessionMode;
  maxSec: number;
  sessionId?: string;
}): RunResult {
  const session = new BrainSession(opts.pack, { sessionId: opts.sessionId ?? 'TEST', mode: opts.mode ?? 'exam' });
  const outs: BrainOut[] = [];
  session.start();
  const steps = Math.round(opts.maxSec / STEP_SEC);
  for (let i = 0; i < steps && session.endOutcome === null; i++) {
    opts.learner({ t: session.stepCount * STEP_SEC, facts: session.facts(), post: (a) => void session.post([a]) });
    session.step(STEP_SEC);
    outs.push(...session.drain());
  }
  return finish(session, outs);
}

/**
 * Feed a recorded input log back into a fresh session. `hostDt` gives the
 * frame time for each call (at most one step long), so a replay can be run
 * with uneven frame times and must still reproduce the original.
 */
export function replaySession(opts: {
  pack: Pack;
  inputLog: readonly InputLogEntry[];
  totalSteps: number;
  mode?: SessionMode;
  sessionId?: string;
  hostDt?: (call: number) => number;
}): RunResult {
  const session = new BrainSession(opts.pack, { sessionId: opts.sessionId ?? 'TEST', mode: opts.mode ?? 'exam' });
  const outs: BrainOut[] = [];
  // What an instructor set up before the start goes back in before it.
  let next = 0;
  for (; next < opts.inputLog.length; next++) {
    const entry = opts.inputLog[next];
    if (!('override' in entry) || entry.beforeStart !== true) break;
    session.replay(entry);
  }
  outs.push(...session.drain());
  session.start();
  for (let call = 0; session.stepCount < opts.totalSteps && session.endOutcome === null; call++) {
    while (next < opts.inputLog.length && opts.inputLog[next].step === session.stepCount) {
      session.replay(opts.inputLog[next]);
      next++;
    }
    const dt = opts.hostDt?.(call) ?? STEP_SEC;
    if (!(dt > 0 && dt <= STEP_SEC)) throw new Error('replay frame time must be within one step');
    session.step(dt);
    outs.push(...session.drain());
  }
  // What was given on the last step's clock, which no step took.
  for (; next < opts.inputLog.length; next++) session.replay(opts.inputLog[next]);
  return finish(session, outs);
}
