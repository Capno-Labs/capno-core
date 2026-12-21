import { z } from 'zod';
import type { SimStatus } from '@/lib/engine/types';

/**
 * What the faculty run screen remembers between runs, on this device: how
 * the instructor likes the screen, never anything about a case.
 *
 * Three things today:
 *  - the **ramp** on the vitals card (how long a change takes to arrive);
 *  - which of the vitals card's **folded groups** are open (rhythm, ECG
 *    complex, and so on: `CONTROL_GROUPS`). The sliders are never folded.
 *    Kept whenever one is opened or closed, before the start too: which
 *    groups an instructor keeps open is how they like the card, not a
 *    layout for reading a case through;
 *  - **Critical only** on the Flow, once the instructor has set it with its
 *    own button. Until then the Flow turns it on when a case first runs.
 *    It is kept only when it is set once the case has started
 *    (`keepsChoices`). Before the start the screen is laid out for reading
 *    the case through (every action shown), and what is pressed then is not
 *    remembered; the same goes for what is pressed after Reset, until the
 *    case is started again.
 *
 * What is chosen for one run only (the panel's tab, which of the Flow's
 * cards are open) is not kept here. The panel opens on Set up before the
 * start and on Run from it. (Until 2026-12-21 the screen had a dock of its
 * own and kept its tab here as `dockTab`. A layout stored then still reads:
 * that field is dropped, and the rest kept.)
 *
 * Framework-free; storage is injected so it tests in Node. Whatever is read
 * back is checked for shape, and anything that does not fit falls back to
 * its default: a stored layout can never stop the screen opening.
 */

export const RUN_LAYOUT_KEY = 'capno:run-layout:v1';

/** The longest ramp that can be typed, in seconds. */
export const MAX_RAMP_SEC = 1800;

/** The vitals card's groups that fold, in the order the card draws them. */
export const CONTROL_GROUPS = ['rhythm', 'ecg', 'capno', 'machine', 'alarms', 'twitch', 'leads'] as const;
export type ControlGroup = (typeof CONTROL_GROUPS)[number];

export interface RunLayout {
  /** Seconds a change made on the vitals card takes to arrive. */
  rampSec: number;
  /** "Critical only" as the instructor last set it once a case had started;
   *  null until they have. */
  criticalOnly: boolean | null;
  /** The vitals card's groups the instructor keeps open; none until they
   *  open one. */
  openControls: ControlGroup[];
}

export const DEFAULT_RUN_LAYOUT: RunLayout = { rampSec: 3, criticalOnly: null, openControls: [] };

// Each field falls back by itself, so one bad value does not lose the rest.
const layoutSchema = z.object({
  rampSec: z.number().int().min(0).max(MAX_RAMP_SEC).catch(DEFAULT_RUN_LAYOUT.rampSec),
  criticalOnly: z.boolean().nullable().catch(DEFAULT_RUN_LAYOUT.criticalOnly),
  // A group this version does not know (one a later version adds, or a
  // stray value) is dropped by itself, and the rest are kept, in the
  // card's order and once each.
  openControls: z
    .array(z.unknown())
    .transform((groups) => CONTROL_GROUPS.filter((g) => groups.includes(g)))
    .catch([]),
});

/** The layout a stored string holds; the defaults for anything that is not one. */
export function parseRunLayout(raw: string | null): RunLayout {
  if (!raw) return { ...DEFAULT_RUN_LAYOUT, openControls: [] };
  try {
    const parsed = layoutSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : { ...DEFAULT_RUN_LAYOUT, openControls: [] };
  } catch {
    return { ...DEFAULT_RUN_LAYOUT, openControls: [] };
  }
}

/** The open groups with one group opened or closed. */
export function toggleControlGroup(open: readonly ControlGroup[], group: ControlGroup): ControlGroup[] {
  return CONTROL_GROUPS.filter((g) => (g === group ? !open.includes(g) : open.includes(g)));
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
 * Whether the Flow trims to the critical actions when a case first runs.
 * It does unless the instructor has said otherwise during an earlier run.
 */
export function criticalOnlyAtStart(layout: RunLayout): boolean {
  return layout.criticalOnly ?? true;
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
    return storage ? readRunLayout(storage) : { ...DEFAULT_RUN_LAYOUT, openControls: [] };
  } catch {
    return { ...DEFAULT_RUN_LAYOUT, openControls: [] };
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
