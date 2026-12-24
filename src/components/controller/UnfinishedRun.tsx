import { Button } from '@/components/ui/Button';
import { formatClock } from '@/lib/format';
import type { LeftRun } from '@/lib/store/resumeRun';

/**
 * Asked before a session is opened in a tab that holds an unfinished one:
 * the next learner does not start in the last one's, and the last one's is
 * not lost. One that has started is ended and saved; one only prepared has
 * no record to save.
 */
export function UnfinishedRun({ left, onOpen, onBack }: { left: LeftRun; onOpen: () => void; onBack: () => void }) {
  return (
    <div className="mx-auto mt-10 max-w-xl card space-y-4 !p-5" role="group" aria-labelledby="unfinished-run" data-testid="unfinished-run">
      <h1 id="unfinished-run" className="text-xl font-bold">
        {left.started ? 'A session in this tab is not finished' : 'You had prepared a session in this tab'}
      </h1>
      <p className="text-sm text-ink-2">
        {left.started ? (
          <>
            “{left.scenario.title}” stands at {formatClock(Math.round(left.atSec))}, with its marks and notes. Starting a
            new session ends it there and saves it in Debriefs.
          </>
        ) : (
          <>“{left.scenario.title}” is set up and has not started. Starting a new session discards that setup.</>
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={onOpen}>
          {left.started ? 'Save it and start a new session' : 'Discard the setup and start a new session'}
        </Button>
        <Button variant="secondary" onClick={onBack}>
          {left.started ? 'Go back to it' : 'Use what I prepared'}
        </Button>
      </div>
    </div>
  );
}
