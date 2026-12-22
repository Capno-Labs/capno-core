import type { ArchivedSession } from '../engine/types';

/**
 * Sessions, or changes to them, that the device could not store. They are
 * put aside: in the page's memory, and in the tab's own storage, which has
 * its own room, so that a reload keeps them. `sessionArchive.ts` decides
 * when one is saved; nothing here writes to the archive.
 */

const KEY = 'capno:sessions-unsaved:v1';

export interface Aside {
  session: ArchivedSession;
  /** What the archive held of it as it was put aside (`markOf`), or null for
   *  nothing: another tab may have saved, changed or deleted it since. */
  base: string | null;
}

let entries: Aside[] | null = null;
/** Those the tab's storage has as they are here. */
let inTab = new Set<string>();

const idOf = (entry: Aside) => entry.session.sessionId;

function fromTab(): Aside[] {
  try {
    const kept: unknown = JSON.parse(window.sessionStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(kept)) return [];
    return (kept as (Partial<Aside> | null)[]).filter(
      (e): e is Aside => typeof e?.session?.sessionId === 'string' && (e.base === null || typeof e.base === 'string'),
    );
  } catch {
    return [];
  }
}

function toTab(list: Aside[]): boolean {
  try {
    if (list.length === 0) window.sessionStorage.removeItem(KEY);
    else window.sessionStorage.setItem(KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

export function readAside(): Aside[] {
  if (entries) return entries;
  if (typeof window === 'undefined') return [];
  entries = fromTab();
  inTab = new Set(entries.map(idOf));
  return entries;
}

export function setAside(next: Aside[]): void {
  const before = fromTab();
  entries = next;
  if (toTab(next)) {
    inTab = new Set(next.map(idOf));
    return;
  }
  // Not all of them fit. Those the tab had stay in it, and of one whose
  // latest change is what does not fit, the tab keeps it as it was.
  const had = (entry: Aside) => before.find((e) => idOf(e) === idOf(entry));
  const fit: Aside[] = [];
  inTab = new Set();
  for (const entry of [...next].sort((a, b) => Number(!had(a)) - Number(!had(b)))) {
    const older = had(entry);
    if (toTab([...fit, entry])) {
      fit.push(entry);
      inTab.add(idOf(entry));
    } else if (older && toTab([...fit, older])) fit.push(older);
  }
  if (fit.length === 0) toTab([]);
}

/** Try the tab again for what is in the page's memory only: something else
 *  has given up its room. */
export function holdInTab(): void {
  const all = readAside();
  if (all.some((e) => !inTab.has(idOf(e)))) setAside(all);
}

/** Whether a reload keeps it as it is here. */
export const heldInTab = (sessionId: string) => inTab.has(sessionId);

/**
 * A short mark of what a session says, to tell whether two copies are the
 * same. Its vitals history and inputs are left out: the archive drops them
 * from older sessions to make room, and nobody changes them. The order of
 * its fields says nothing: an imported copy has them in the schema's.
 */
export function markOf(session: ArchivedSession | undefined): string | null {
  if (!session) return null;
  const { history: _history, replay: _replay, ...said } = session;
  const text = JSON.stringify(said, (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([x], [y]) => (x < y ? -1 : 1)))
      : value,
  );
  let a = 0x811c9dc5;
  let b = 0x050c5d1f;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ text.charCodeAt(i), 0x01000193) ^ (b >>> 15);
  }
  return `${text.length}:${(a >>> 0).toString(16)}${(b >>> 0).toString(16)}`;
}
