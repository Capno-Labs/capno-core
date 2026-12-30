import { Button } from '@/components/ui/Button';
import { formatClock } from '@/lib/format';
import type { RunHost } from '@/lib/hooks/useRunHost';

/** Why it was not done: the rest of the sentence. */
const WHY = {
  'no-room': 'this browser has no room to keep it here.',
  changed: 'the scenario or the app has changed since the session began. If the app was updated, reload this page and try again.',
  'no-answer': 'the other page did not answer. Go to that page, then try again.',
  ending: 'the session is ending. It finishes on the page where it was ended.',
  late: 'it took too long to check whether this page may run it. Try again.',
};

/**
 * Shown in place of a run that another page hosts: a duplicated tab does
 * not run it a second time. Moving it here is somebody's choice. The room
 * screen shows this too, where learners look, so it names no case.
 */
export function RunElsewhere({
  host: { state, move, carryOn, startOther },
  recorded = 'It ended on another page. Its record is in Debriefs.',
}: {
  host: RunHost;
  /** What is said of one that has ended: where its record is. */
  recorded?: string;
}) {
  if (state.at !== 'elsewhere' && state.at !== 'gone') return null;
  const failed = state.failed && (state.failed === 'refused' ? state.says : WHY[state.failed]);
  const other = (
    <Button variant="secondary" onClick={startOther}>
      Start another session here
    </Button>
  );
  return (
    <div className="mx-auto mt-10 max-w-xl card space-y-4 !p-5" role="group" aria-labelledby="run-elsewhere" data-testid="run-elsewhere">
      {state.at === 'elsewhere' ? (
        <>
          <h1 id="run-elsewhere" className="text-xl font-bold">
            {state.lent ? 'This session was moved to another page' : 'This session is open on another page'}
          </h1>
          <p className="text-sm text-ink-2">
            One page at a time runs a session, so nothing is recorded here. Moving it here takes everything done so far
            with it, and the other page stops.
          </p>
          {failed && (
            <p className="text-sm font-semibold text-ink" role="alert">
              Not moved: {failed} It goes on where it was.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={move} disabled={state.moving}>
              {state.moving ? 'Moving…' : state.lent ? 'Move it back here' : 'Move it here'}
            </Button>
            {!state.moving && other}
          </div>
        </>
      ) : (
        <>
          <h1 id="run-elsewhere" className="text-xl font-bold">
            {state.recorded ? 'This session has ended' : 'No page is running this session now'}
          </h1>
          <p className="text-sm text-ink-2">
            {state.recorded
              ? recorded
              : state.copyAtSec === null
                ? 'The page that ran it was closed or left.'
                : `The page that ran it was closed or left. The copy in this tab stands at ${formatClock(Math.round(state.copyAtSec))}: nothing done on the other page since is in it.`}
          </p>
          {failed && (
            <p className="text-sm font-semibold text-ink" role="alert">
              Not continued: {failed} The copy in this tab stays as it was.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {!state.recorded && state.copyAtSec !== null && (
              <Button variant="primary" onClick={carryOn} disabled={state.moving}>
                {state.moving ? 'Checking…' : `Go on from ${formatClock(Math.round(state.copyAtSec))}`}
              </Button>
            )}
            {!state.moving && other}
          </div>
        </>
      )}
    </div>
  );
}
