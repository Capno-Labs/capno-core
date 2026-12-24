import type { ArchivedSession } from '../engine/types';
import { giveUpRoom } from './keptRun';

/**
 * Sessions, or changes to them, that the device could not store. They are
 * put aside: in the page's memory, and in the tab's own storage, which has
 * its own room, so that a reload keeps them. `sessionArchive.ts` decides
 * when one is saved; nothing here writes to the archive.
 */

const KEY = 'capno:sessions-unsaved:v1';

/** Characters of the tab's storage that what is put aside leaves free: the
 *  run that is on keeps itself there for a reload (`keptRun.ts`), and an
 *  ended session must not cost the next learner's that. */
export const ROOM_FOR_A_RUN = 256_000;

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

/** `adding`: it has one the tab did not have, which may not take the last of
 *  the room. */
function toTab(list: Aside[], adding = false): boolean {
  try {
    if (list.length === 0) window.sessionStorage.removeItem(KEY);
    else {
      const text = JSON.stringify(list);
      if (adding) window.sessionStorage.setItem(KEY, text + ' '.repeat(ROOM_FOR_A_RUN));
      window.sessionStorage.setItem(KEY, text);
    }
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
  // Written again as it is: a page that died in `toTab` left the room it was
  // only trying taken.
  toTab(entries);
  return entries;
}

export function setAside(next: Aside[]): void {
  const before = fromTab();
  entries = next;
  // One given another id (`apart` in sessionArchive.ts) is no new one: the
  // room it has in the tab is its own.
  const gone = before.filter((e) => !next.some((n) => idOf(n) === idOf(e)));
  const had = (entry: Aside) =>
    before.find((e) => idOf(e) === idOf(entry)) ?? gone.find((e) => e.session.endedAtIso === entry.session.endedAtIso);
  const all = () => toTab(next, next.some((e) => !had(e)));
  if (all() || (giveUpRoom() && all())) {
    inTab = new Set(next.map(idOf));
    return;
  }
  // Not all of them fit. Those the tab had stay in it, and of one whose
  // latest change is what does not fit, the tab keeps it as it was.
  let fit = next.flatMap((e) => had(e) ?? []);
  toTab(fit);
  inTab = new Set();
  for (const entry of [...next].sort((a, b) => Number(!had(a)) - Number(!had(b)))) {
    const older = had(entry);
    const more = older ? fit.map((e) => (e === older ? entry : e)) : [...fit, entry];
    if (!toTab(more, !older)) continue;
    fit = more;
    inTab.add(idOf(entry));
  }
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
 * same. Its vitals history and inputs are left out: nobody changes them, and
 * earlier versions dropped them from older sessions to make room. The order
 * of its fields says nothing: an imported copy has them in the schema's.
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
