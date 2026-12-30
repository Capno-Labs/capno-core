import type { ArchivedSession, Scenario, SessionReplay } from '../engine';
import { hostedCaseFor } from './builtin';
import { PROTOCOL_VERSION, type InputLogEntry } from './protocol';
import { BrainSession, type Pack } from './session';

/**
 * Run a saved session again from its inputs and say whether it comes out
 * the same. A session that ran by a case's rules keeps every input it
 * accepted (`ArchivedSession.replay`); the rules runtime is deterministic,
 * so the same case given the same inputs must give the same record.
 *
 * What it can tell a debrief or a study: that the record is what the
 * inputs produce, or which part has changed since (marks amended after the
 * session are the usual reason), or why it cannot be run again here.
 */

export type ReplayCheck =
  | { state: 'same' }
  /** The parts of the record that differ from what the inputs produce. */
  | { state: 'differs'; parts: ('scenario' | 'snapshot' | 'marks' | 'score' | 'history')[] }
  | { state: 'cannot'; why: string };

/** A value with its objects' keys in one order, so that two records are
 *  compared by what they hold and not by the order it was written in (a
 *  record read back from a file or a database keeps no promise of order). */
function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (value === null || typeof value !== 'object') return value;
  const from = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(from)
      .sort()
      .filter((key) => from[key] !== undefined)
      .map((key) => [key, ordered(from[key])]),
  );
}

const same = (a: unknown, b: unknown) => JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));

/** Why a record's inputs cannot be read here at all, if they cannot. */
function unreadable({ replay }: ArchivedSession): ReplayCheck | null {
  if (!replay) return { state: 'cannot', why: 'this session did not run by a case’s rules, so its inputs were not kept' };
  if (replay.protocol !== PROTOCOL_VERSION) {
    return { state: 'cannot', why: `its inputs are in version ${replay.protocol} of the rules’ protocol; this app reads version ${PROTOCOL_VERSION}` };
  }
  return null;
}

/**
 * `bundled` is the scenario as the app ships it: a case is written for
 * that, not for the copy in the record (which carries whatever events were
 * added during the session).
 */
export function checkReplay(archive: ArchivedSession, bundled: Scenario | undefined): ReplayCheck {
  const unread = unreadable(archive);
  if (unread) return unread;
  const shipped = bundled ? hostedCaseFor(bundled) : null;
  // A record of rules this scenario no longer has did not run on the tray alone.
  if (!shipped || (shipped.pack.byHand && shipped.pack.id !== archive.replay?.caseId)) return { state: 'cannot', why: 'this app has no case for its scenario' };
  return checkReplayOf(archive, shipped.pack);
}

/**
 * The same check against a case the caller has: for a host that runs
 * cases the app does not ship, and so holds the case itself.
 */
export function checkReplayOf(archive: ArchivedSession, pack: Pack): ReplayCheck {
  const unread = unreadable(archive);
  if (unread) return unread;
  const replay = archive.replay as SessionReplay;
  if (pack.id !== replay.caseId || pack.version !== replay.caseVersion) {
    return { state: 'cannot', why: `it ran case ${replay.caseId} ${replay.caseVersion}; this app has ${pack.id} ${pack.version}` };
  }

  // Under the coaching it ran with: some rules are for one level only.
  // And under the rule for endings it ran with: a record with no word of
  // it ran when the rules stopped as soon as an ending's "when" held.
  const session = new BrainSession(pack, {
    sessionId: archive.sessionId,
    mode: replay.mode ?? 'practice',
    ...(replay.endings === 'carried' ? {} : { endings: 'held' as const }),
  });
  const log = replay.inputLog as unknown as InputLogEntry[];
  let next = 0;
  // What an instructor set up before the start goes back in before it.
  for (; next < log.length; next++) {
    const entry = log[next];
    if (!('override' in entry) || entry.beforeStart !== true) break;
    session.replay(entry);
  }
  if (replay.started) {
    session.start();
    const putBack = () => {
      while (next < log.length && log[next].step <= session.stepCount) {
        session.replay(log[next]);
        next++;
      }
    };
    while (session.stepCount < replay.steps && session.endOutcome === null) {
      putBack();
      // Held where the log holds it: nothing more can be stepped to.
      if (!session.stepOne()) break;
    }
    putBack();
  }
  const again = session.end(archive.endedAtIso);

  const parts: Extract<ReplayCheck, { state: 'differs' }>['parts'] = [];
  if (!same(again.scenario, archive.scenario)) parts.push('scenario');
  // Marks are looked at apart: they are what is amended after a session.
  const { actions: marksAgain, ...restAgain } = again.snapshot;
  const { actions: marks, ...rest } = archive.snapshot;
  // Who each entry came from is the host's to write in the log, and is in
  // the inputs. A record from before hosts wrote it says it of no line.
  if (rest.log.some((entry) => entry.from !== undefined)) {
    for (const { line, ...from } of session.learnerLines()) restAgain.log[line] = { ...restAgain.log[line], from };
  }
  if (!same(restAgain, rest)) parts.push('snapshot');
  if (!same(marksAgain, marks)) parts.push('marks');
  if (!same(again.score, archive.score)) parts.push('score');
  if (archive.history !== undefined && !same(again.history, archive.history)) parts.push('history');
  return parts.length === 0 ? { state: 'same' } : { state: 'differs', parts };
}
