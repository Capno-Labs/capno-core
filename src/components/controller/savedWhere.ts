import { programLabel } from '@/lib/cloud/programLabel';
import type { Known } from '@/lib/cloud/programs';
import type { SessionProgram } from '@/lib/engine/types';

/** What the Set up tab says of where this run's debrief goes. */
export function savedWhere(run: {
  tryRun: boolean;
  started: boolean;
  /** The account it is for: the one that started it, or before the start the
   *  one signed in. Null for nobody's. */
  runBy: string | null;
  /** The account signed in. */
  as: string | null;
  /** The program it is for, where one is settled. */
  program: SessionProgram | undefined;
  /** What is known of the programs of `runBy`. */
  known: Known;
}): { label: string; detail: string } {
  const { tryRun, started, runBy, as, program, known } = run;
  if (tryRun) {
    return {
      label: 'A try: nothing is kept',
      detail: 'This is your draft from the case editor. Ending it saves no debrief and uploads nothing, and your draft stays as it is.',
    };
  }
  if (!runBy) {
    return as
      ? {
          label: 'This device only',
          detail:
            known.kind === 'programs'
              ? 'Nobody was signed in when this session started, so its program is not known. The debrief stays in this browser; export it to keep a copy elsewhere.'
              : 'Nobody was signed in when this session started. The debrief saves in this browser; if you ran the session, you can upload it from there.',
        }
      : {
          label: 'This device only',
          detail: 'The debrief saves in this browser. Sign in on the Account page to enable the institution archive.',
        };
  }
  if (!program && known.kind === 'programs') {
    if (started) {
      return {
        label: 'Not uploaded',
        detail: 'No program was set when this session started. The debrief stays on this device; export it to keep a copy elsewhere.',
      };
    }
    return known.programs.length > 0
      ? {
          label: 'No program chosen',
          detail: 'Choose one at the top of this tab before you start. Without one, the debrief stays on this device and is not uploaded.',
        }
      : { label: 'This device only', detail: 'Your account is not an instructor in any program now, so the debrief is not uploaded.' };
  }
  if (!program && known.kind === 'unknown') {
    return {
      label: 'Institution archive not checked yet',
      detail:
        'The debrief saves on this device. If your institution has programs and yours is not known when you start, it stays here, marked “Not uploaded”.',
    };
  }
  // What the database last answered. No answer leaves the one before it, or
  // `unknown`, and is never taken for access that has ended.
  if (program && runBy === as && known.kind === 'programs' && !known.programs.some((p) => p.id === program.id)) {
    return {
      label: 'Not uploaded',
      detail: `This session is for ${programLabel(program)}, and your account no longer has access there. The debrief stays on this device and goes to no other program. If your access comes back, you can upload it from the debrief.`,
    };
  }
  if (program && runBy === as && known.kind === 'unknown') {
    return {
      label: 'Institution archive not checked yet',
      detail: `The debrief saves on this device. It uploads to ${programLabel(program)} once your access there can be checked.`,
    };
  }
  return {
    label: 'Institution archive enabled',
    detail:
      runBy === as
        ? `The debrief saves on this device and syncs to ${program ? `the archive of ${programLabel(program)}` : 'your institution archive'}.`
        : 'The debrief saves on this device. It uploads when the account that started this session is signed in here.',
  };
}
