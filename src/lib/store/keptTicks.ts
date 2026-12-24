import { aTryIsOn } from './trySession';

/**
 * What the instructor ticked off on the run screen (lines said, lines of the
 * script), kept in the tab so that a reload does not put it all back. A
 * place-marker on this screen: not in the record, and sent nowhere. One
 * session's only, so the next learner starts with none. A try's ticks
 * stay in the page: the tab keeps nothing of a try.
 */

/** The lists there are: each screen that ticks has its own. */
export type TickList = 'said' | 'script';

const key = (list: TickList) => `capno:ticks:${list}:v1`;

function storage(): Storage | null {
  // While the page runs a try, the tab is not written to: its ticks last as
  // long as the page, and those kept of another run stay as they were.
  if (aTryIsOn()) return null;
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** The ticks as the page has them: the same set until it changes. */
const page = new Map<TickList, { sessionId: string; ids: ReadonlySet<string> }>();
const asking = new Set<() => void>();

/** Be told when a line is ticked or unticked. */
export function onTicks(changed: () => void): () => void {
  asking.add(changed);
  return () => void asking.delete(changed);
}

/** The ids ticked in this session. None from another one. */
export function readTicks(list: TickList, sessionId: string): ReadonlySet<string> {
  const had = page.get(list);
  if (had?.sessionId === sessionId) return had.ids;
  const ids = fromTab(list, sessionId);
  page.set(list, { sessionId, ids });
  return ids;
}

function fromTab(list: TickList, sessionId: string): ReadonlySet<string> {
  try {
    const kept: unknown = JSON.parse(storage()?.getItem(key(list)) ?? 'null');
    if (typeof kept !== 'object' || kept === null) return new Set();
    const { sessionId: of, ids } = kept as { sessionId?: unknown; ids?: unknown };
    if (of !== sessionId || !Array.isArray(ids)) return new Set();
    return new Set(ids.filter((id): id is string => typeof id === 'string'));
  } catch {
    return new Set();
  }
}

/** Keep them. Where the browser keeps nothing they last as long as the page,
 *  and this is false. */
export function writeTicks(list: TickList, sessionId: string, ids: ReadonlySet<string>): boolean {
  page.set(list, { sessionId, ids });
  let kept = false;
  try {
    const store = storage();
    store?.setItem(key(list), JSON.stringify({ sessionId, ids: [...ids] }));
    kept = store !== null;
  } catch {
    // Refused or full: the ticks are on the screen all the same.
  }
  for (const changed of asking) changed();
  return kept;
}
