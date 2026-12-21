import { z } from 'zod';
import { SESSION_MODES, type InputLogEntry } from '../rules/protocol';
import type { RunPlace } from './rulesRun';

/**
 * A run with a case's rules on, kept in the tab that hosts it so that
 * reloading the controller's page does not lose it. Everything needed to
 * bring it back is here: which case, the session's id and code, the key
 * its learner stations joined by, and where it stood (`RunPlace`).
 *
 * It is the tab's own (`sessionStorage`): it is gone when the tab is
 * closed, and no other tab can pick it up, so a session never has two
 * hosts. What is read back is checked for shape here and its inputs are
 * parsed again by the session, as any input is.
 */

const KEY = 'capno:rules-run:v1';

const id = z.string().min(1).max(64);
/** One accepted input: its step, and the learner's action or the
 *  instructor's override, which the session parses again when it is put back. */
const entry = z
  .object({ step: z.number().int().min(0) })
  .passthrough()
  .refine((e) => 'action' in e || 'override' in e);

const keptRunSchema = z
  .object({
    scenarioId: id,
    /** The case it ran, and its version: a kept run is only brought back
     *  into the same case. */
    packId: id,
    packVersion: z.string().min(1).max(64),
    sessionId: id,
    sessionCode: id,
    stationSecret: z.string().min(1).max(64).nullable(),
    /** How much the run coached, when it was not `practice`: it comes back
     *  at the level it ran at. Absent in a run kept before the level could
     *  be chosen, and for a `practice` run. */
    mode: z.enum(SESSION_MODES).optional(),
    /** Its learner stations are kept to this machine: it comes back so. */
    stationsHere: z.literal(true).optional(),
    /** Its monitor is told to this machine's displays only: it comes back so. */
    displaysHere: z.literal(true).optional(),
    started: z.boolean(),
    steps: z.number().int().min(0),
    inputLog: z.array(entry).max(100_000),
    stationMessages: z.number().int().min(0),
    /** The last message taken from each station, by its own count. */
    stationSeen: z.record(z.string().min(1).max(64), z.number().int().positive()),
    /** The last message taken from what the instructor entered for the
     *  learners, by its own count. Absent until the instructor has entered
     *  one, and in a run kept before they could. */
    padSeen: z.number().int().positive().optional(),
    /** The word its results are tagged with on the displays, so that a
     *  reload does not announce again what learners have read. Absent in a
     *  run kept before results were tagged: it comes back with a new one. */
    displayTag: z
      .string()
      .regex(/^[0-9a-f]{8}$/)
      .optional(),
  })
  .strict();

export type KeptRun = Omit<z.infer<typeof keptRunSchema>, 'inputLog'> & { inputLog: InputLogEntry[] };

/** Where a kept run stood, as a `RulesRun` takes it. */
export const placeOf = (kept: KeptRun): RunPlace => ({
  started: kept.started,
  steps: kept.steps,
  inputLog: kept.inputLog,
  stationMessages: kept.stationMessages,
});

function storage(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** The run this tab was hosting, if it left one unfinished. */
export function readKeptRun(): KeptRun | null {
  try {
    const raw = storage()?.getItem(KEY);
    if (!raw) return null;
    const parsed = keptRunSchema.safeParse(JSON.parse(raw));
    return parsed.success ? (parsed.data as unknown as KeptRun) : null;
  } catch {
    return null;
  }
}

/** Keep where the run stands. False when it could not be kept (storage
 *  refused or full): the run goes on, and a reload would lose it. */
export function writeKeptRun(run: KeptRun): boolean {
  try {
    const store = storage();
    if (!store) return false;
    store.setItem(KEY, JSON.stringify(run));
    return true;
  } catch {
    return false;
  }
}

export function clearKeptRun(): void {
  try {
    storage()?.removeItem(KEY);
  } catch {
    // Nothing to clear where there is no storage.
  }
}
