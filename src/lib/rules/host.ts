import type { Scenario } from '../engine';
import { catalog, standing, type AuthorOptions, type Draft, type Standing } from './case';

/**
 * Whose library a case is written against. The learner-station form of the
 * editor (`src/components/editor/LearnerStationForm.tsx`) reads the library
 * only through a host, so a page that keeps a library of its own can hand
 * the same form that library and nothing in the form changes.
 *
 * A host is data and two optional functions. No library is fetched here and
 * none is kept here: the app's own host is `OPEN_HOST` in `builtin.ts`, so
 * a page with a library of its own takes this file without the app's.
 *
 * A page makes its host once and hands the form the same object each time:
 * the form checks the case again whenever the host it is given is another.
 */
export interface RulesHost {
  /** The host's library items by id: what a case names in `use`. */
  library: Record<string, unknown>;
  /** The host's own kinds of patient and paces, when it has any. */
  options?: AuthorOptions;
  /**
   * The library as an author browses it for one scenario, when the host
   * lists more than `catalog` finds in `library` (or lists it another
   * way). `like` is the case being written.
   */
  catalog?: (scenario: Scenario, like: Draft) => ListedItem[];
  /**
   * Whether a case stands, when the host holds a case to checks of its
   * own besides the ones every case is held to. Like `standing`, it does
   * not throw.
   */
  standing?: (draft: Draft, scenario: Scenario) => Standing;
  /**
   * The host's standard tray: the library items a new case's learner
   * station starts with, in the order their shelves are shown. A host with
   * none offers no standard tray, and a new case starts with an empty one.
   */
  standardTray?: readonly string[];
  /** Something an author should know of that tray before using it, said on its card. */
  standardTrayNote?: string;
}

/** One thing an author can put in a case, as the form lists it. */
export interface ListedItem {
  /** What a case names in `use`. */
  id: string;
  /** The heading it is listed under. Items of a heading are kept together. */
  kindLabel: string;
  label: string;
  note?: string;
  /** What it lays down in a case, by part, in words. */
  brings: { part: string; what: string[] }[];
  /** The items it uses itself, which come with it. */
  uses: string[];
  /** Why it cannot go in the case being written, when it cannot. */
  unfit?: string;
}

/** What the host offers an author for this scenario and a case like `like`. */
export function listedBy(host: RulesHost, scenario: Scenario, like: Draft): ListedItem[] {
  return host.catalog ? host.catalog(scenario, like) : catalog(host.library, scenario, like, host.options);
}

/** Whether a draft stands on this host. Never throws. */
export function standsOn(host: RulesHost, draft: Draft, scenario: Scenario): Standing {
  if (!host.standing) return standing(draft, scenario, host.library, host.options);
  try {
    return host.standing(draft, scenario);
  } catch (error) {
    return { errors: [`case: this file could not be checked (${error instanceof Error ? error.message : 'unknown error'})`], unmarked: [], unfired: [] };
  }
}

/**
 * The items that are in a case because something it names uses them, however
 * far down: an item that came with another is not offered again.
 */
export function cameWith(listed: ListedItem[], used: string[]): Set<string> {
  const uses = new Map(listed.map((item) => [item.id, item.uses]));
  const seen = new Set<string>();
  const walk = (id: string) => {
    for (const next of uses.get(id) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      walk(next);
    }
  };
  used.forEach(walk);
  // What the case names itself is in it by its own word, whatever else uses it.
  for (const id of used) seen.delete(id);
  return seen;
}

/**
 * The ids a case can name in `use`, each with its label when it has one:
 * the host's library in its own order, then whatever else the host lists.
 */
export function namesOf(host: RulesHost, listed: ListedItem[]): { id: string; label?: string }[] {
  const out = new Map<string, { id: string; label?: string }>();
  for (const [id, item] of Object.entries(host.library)) {
    const label = typeof item === 'object' && item !== null ? (item as { label?: unknown }).label : undefined;
    out.set(id, typeof label === 'string' ? { id, label } : { id });
  }
  for (const item of listed) if (!out.has(item.id)) out.set(item.id, { id: item.id, label: item.label });
  return [...out.values()];
}

/** How much of the host's standard tray a case names: all of it, some, or none. */
export type TrayState = 'on' | 'part' | 'off';

/** The host's tray, each item once. */
const trayOf = (host: RulesHost): string[] => [...new Set(host.standardTray ?? [])];

/**
 * What a draft names, as it is written: a list, with whatever is in it. A
 * draft being written can hold an entry that is not an item's id; such an
 * entry is not the tray's and is never touched here. Null where `use` is
 * written and is not a list at all: there is then nothing to put the tray
 * into without throwing away what is there.
 */
const namedBy = (draft: Draft): unknown[] | null => (draft.use === undefined ? [] : Array.isArray(draft.use) ? (draft.use as unknown[]) : null);

/**
 * How a case stands to the host's standard tray, or null where the host has
 * none. `missing` are the items of it the case does not name, in the tray's
 * order. An item that only came with another (`cameWith`) is not the case's
 * own word, and is counted as missing: taking the other out would take it
 * too. `unreadable` is set where what the case names is not a list: the
 * tray then cannot be put on or taken off until that is put right.
 */
export function standardTray(host: RulesHost, draft: Draft): { state: TrayState; missing: string[]; unreadable?: true } | null {
  const tray = trayOf(host);
  if (tray.length === 0) return null;
  const named = namedBy(draft);
  const used = new Set(named ?? []);
  const missing = tray.filter((id) => !used.has(id));
  return { state: missing.length === 0 ? 'on' : missing.length === tray.length ? 'off' : 'part', missing, ...(named === null ? { unreadable: true as const } : {}) };
}

/**
 * Put the host's standard tray in a case: every item of it, together and in
 * the tray's own order (the order its shelves are shown in), where the first
 * of them the case already names stands, or last where it names none.
 * Everything else the case names keeps its place and is left exactly as it
 * is written, whatever it is. A case that has all of it in that order comes
 * back as it was, and so does one whose `use` is not a list.
 */
export function withStandardTray(host: RulesHost, draft: Draft): Draft {
  const tray = trayOf(host);
  const named = namedBy(draft);
  if (tray.length === 0 || named === null) return draft;
  const of = new Set<unknown>(tray);
  const first = named.findIndex((entry) => of.has(entry));
  const rest = named.filter((entry) => !of.has(entry));
  const at = first === -1 ? rest.length : named.slice(0, first).filter((entry) => !of.has(entry)).length;
  const use = [...rest.slice(0, at), ...tray, ...rest.slice(at)];
  return draft.use !== undefined && use.length === named.length && use.every((entry, i) => entry === named[i]) ? draft : { ...draft, use };
}

/** Take the host's standard tray out of a case: every item of it the case
 *  names, and nothing else. What else is in `use` stays as it is written. */
export function withoutStandardTray(host: RulesHost, draft: Draft): Draft {
  const of = new Set<unknown>(trayOf(host));
  const named = namedBy(draft);
  if (named === null) return draft;
  const use = named.filter((entry) => !of.has(entry));
  return use.length === named.length ? draft : { ...draft, use };
}
