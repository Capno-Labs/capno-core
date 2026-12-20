import { z } from 'zod';
import type { SimStatus } from '@/lib/engine/types';

/**
 * What the faculty run screen remembers between runs, on this device: how
 * the instructor likes the screen, never anything about a case.
 *
 * Three things today:
 *  - the **ramp** on the vitals card (how long a change takes to arrive);
 *  - **Critical only** on the Flow, once the instructor has set it with its
 *    own button. Until then the Flow turns it on when a case first runs;
 *  - the **dock's tab** (notes, log or results), once the instructor has
 *    chosen one. Until then the dock turns to the notes and the log when a
 *    case first runs.
 *
 * The last two are kept only when they are chosen once the case has
 * started (`keepsChoices`). Before the start the screen is laid out for
 * reading the case through (every action shown, the patient open), and
 * what is pressed then is not remembered; the same goes for what is
 * pressed after Reset, until the case is started again.
 *
 * The dock's Patient tab is never the one remembered. It is where the dock
 * sits before the start, and a look at it during a case is a look, not the
 * tab the instructor works from: kept, it would stop the dock turning to
 * the notes and the log at the next start.
 *
 * What is chosen for one run only (the left rail's tab, which cards are
 * open) is not kept here.
 *
 * Framework-free; storage is injected so it tests in Node. Whatever is read
 * back is checked for shape, and anything that does not fit falls back to
 * its default: a stored layout can never stop the screen opening.
 */

export const RUN_LAYOUT_KEY = 'capno:run-layout:v1';

/** The longest ramp that can be typed, in seconds. */
export const MAX_RAMP_SEC = 1800;

/** The dock's tabs. Notes is a tab only where the dock shows one pane at a
 *  time; on a wide screen it sits beside the other three. */
export const DOCK_TABS = ['notes', 'log', 'results', 'patient'] as const;
export type DockTab = (typeof DOCK_TABS)[number];
/** The three that share the dock's card. */
export type DockSide = Exclude<DockTab, 'notes'>;
/** The dock tabs that can be the one remembered: every tab but Patient. */
export const KEPT_DOCK_TABS = ['notes', 'log', 'results'] as const;
export type KeptDockTab = (typeof KEPT_DOCK_TABS)[number];

export interface RunLayout {
  /** Seconds a change made on the vitals card takes to arrive. */
  rampSec: number;
  /** "Critical only" as the instructor last set it once a case had started;
   *  null until they have. */
  criticalOnly: boolean | null;
  /** The dock tab the instructor last chose once a case had started; null
   *  until they have. */
  dockTab: KeptDockTab | null;
}

export const DEFAULT_RUN_LAYOUT: RunLayout = { rampSec: 3, criticalOnly: null, dockTab: null };

// Each field falls back by itself, so one bad value does not lose the rest.
const layoutSchema = z.object({
  rampSec: z.number().int().min(0).max(MAX_RAMP_SEC).catch(DEFAULT_RUN_LAYOUT.rampSec),
  criticalOnly: z.boolean().nullable().catch(DEFAULT_RUN_LAYOUT.criticalOnly),
  dockTab: z.enum(KEPT_DOCK_TABS).nullable().catch(DEFAULT_RUN_LAYOUT.dockTab),
});

/** The layout a stored string holds; the defaults for anything that is not one. */
export function parseRunLayout(raw: string | null): RunLayout {
  if (!raw) return { ...DEFAULT_RUN_LAYOUT };
  try {
    const parsed = layoutSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : { ...DEFAULT_RUN_LAYOUT };
  } catch {
    return { ...DEFAULT_RUN_LAYOUT };
  }
}

type LayoutStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function readRunLayout(storage: LayoutStorage): RunLayout {
  return parseRunLayout(storage.getItem(RUN_LAYOUT_KEY));
}

/** Change part of the stored layout and keep the rest. Returns what is now stored. */
export function writeRunLayout(patch: Partial<RunLayout>, storage: LayoutStorage): RunLayout {
  const next = parseRunLayout(JSON.stringify({ ...readRunLayout(storage), ...patch }));
  storage.setItem(RUN_LAYOUT_KEY, JSON.stringify(next));
  return next;
}

/** A ramp as it is kept: whole seconds, from none to the longest allowed. */
export function clampRampSec(sec: number): number {
  if (!Number.isFinite(sec)) return DEFAULT_RUN_LAYOUT.rampSec;
  return Math.min(MAX_RAMP_SEC, Math.max(0, Math.round(sec)));
}

/**
 * Whether a choice made now is one to remember. It is once the case has
 * started. Before the first start, and again between Reset and the next
 * start, the screen is being read or set up, and nothing pressed then is
 * kept.
 */
export function keepsChoices(status: SimStatus): boolean {
  return status !== 'idle';
}

/**
 * The dock tab to store for a tab chosen now, or null where the choice is
 * not one to keep: made before the start, or the Patient tab.
 */
export function dockTabToKeep(tab: DockTab, status: SimStatus): KeptDockTab | null {
  return keepsChoices(status) && tab !== 'patient' ? tab : null;
}

/**
 * Whether the Flow trims to the critical actions when a case first runs.
 * It does unless the instructor has said otherwise during an earlier run.
 */
export function criticalOnlyAtStart(layout: RunLayout): boolean {
  return layout.criticalOnly ?? true;
}

/**
 * What the dock turns to when a case first runs: the tab the instructor
 * chose during an earlier run, or the notes and the log. `showNotes` is
 * for the layouts that show one pane at a time; `side` is the card beside
 * the notes on a wide screen.
 */
export function dockAtStart(layout: RunLayout): { showNotes: boolean; side: DockSide } {
  const tab = layout.dockTab;
  if (tab === null || tab === 'notes') return { showNotes: true, side: 'log' };
  return { showNotes: false, side: tab };
}

/** This browser's storage, or null where there is none to use. */
function browserStorage(): LayoutStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The layout stored in this browser; the defaults where nothing can be read. */
export function loadRunLayout(): RunLayout {
  try {
    const storage = browserStorage();
    return storage ? readRunLayout(storage) : { ...DEFAULT_RUN_LAYOUT };
  } catch {
    return { ...DEFAULT_RUN_LAYOUT };
  }
}

/** Store part of the layout in this browser. Where storage is full or
 *  refused the choice holds for this page and is not remembered. */
export function saveRunLayout(patch: Partial<RunLayout>): void {
  try {
    const storage = browserStorage();
    if (storage) writeRunLayout(patch, storage);
  } catch {
    // Nothing to do: the screen works the same without it.
  }
}
