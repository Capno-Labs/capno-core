import type { Scenario } from '../engine/types';
import { parseScenario } from '../engine/schema';
import { getScenario } from '../scenarios';

/**
 * A try: the case editor's draft, opened on the run screen to be rehearsed.
 * The draft travels in the tab's own storage, never through the library:
 * nothing is saved as a version, and the editor's working draft is neither
 * read nor written by the run. A run loaded as a try leaves no record (the
 * controller store's `tryRun`).
 *
 * What is read back is untrusted, like anything from storage: it is parsed
 * against the scenario schema, and the way back is taken only if it leads
 * to the editor.
 */

const KEY = 'capno:try:v1';

export interface TryRun {
  scenario: Scenario;
  /** Where the editor was, to go back to: a path in this app, under `/editor`. */
  back: string;
}

const EDITOR = '/editor';

/** The way back as it may be followed: the editor's own page, whatever was written. */
const wayBack = (back: unknown): string =>
  typeof back === 'string' && (back === EDITOR || back.startsWith(`${EDITOR}?`) || back.startsWith(`${EDITOR}#`)) ? back : EDITOR;

function storage(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** Put the draft where the run screen of this tab will find it. False when the tab could not hold it. */
export function writeTry(scenario: Scenario, back: string): boolean {
  try {
    const tab = storage();
    if (!tab) return false;
    tab.setItem(KEY, JSON.stringify({ scenario, back: wayBack(back) } satisfies TryRun));
    return true;
  } catch {
    return false;
  }
}

/** The draft this tab was given to try, or null: none, or not a case. */
export function readTry(): TryRun | null {
  try {
    const raw = storage()?.getItem(KEY);
    if (!raw) return null;
    const kept: unknown = JSON.parse(raw);
    if (typeof kept !== 'object' || kept === null) return null;
    // Throws on anything that is not a case: caught below.
    const scenario = parseScenario((kept as { scenario?: unknown }).scenario);
    return { scenario, back: wayBack((kept as { back?: unknown }).back) };
  } catch {
    return null;
  }
}

export function clearTry(): void {
  try {
    storage()?.removeItem(KEY);
  } catch {
    // Nothing to clear.
  }
}

/** The editor on the case with this id where this device has it, or on a new case. */
export const editorOf = (scenarioId: string | undefined): string =>
  scenarioId && getScenario(scenarioId) ? `${EDITOR}?id=${encodeURIComponent(scenarioId)}` : EDITOR;

/** The run screen's address for a try of the case with this id. */
export const tryHref = (scenarioId: string): string => `/faculty/run/${encodeURIComponent(scenarioId)}?try=1`;
