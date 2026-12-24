/**
 * Who wrote the archive as it is, and what of the other tabs' writes it was
 * made from.
 *
 * The archive is one text, written whole, and what one tab writes reaches
 * another a little later: a few milliseconds, or as long as that tab was
 * frozen or the computer asleep. So a session that is gone from it was
 * either deleted by someone who had seen it, or left out by someone who had
 * not. No clock tells the two apart. Each tab therefore numbers its writes,
 * and leaves beside the archive a print of each text it wrote with the
 * number of the last write it had seen of every other tab.
 */

const STAMP = 'capno:sessions-wrote:v1:';
/** The stamp comes just before the text: another tab may have the one and
 *  not yet the other, so the last write stays beside it. */
const KEPT = 2;
/** The stamp of a tab that is long closed goes after this. */
const STALE_MS = 24 * 3600_000;

/** What the archive has of a session (`markOf`); null for not being there. */
export type Mark = string | null;
/** One session as a write left it, and what it had been before. */
export interface Change {
  run: string;
  now: Mark;
  before: Mark[];
}
/** By tab, the number of its last write. */
type Seen = Record<string, number>;
interface Write {
  n: number;
  print: string;
  /** Written knowing of these. */
  saw: Seen;
  /** Perhaps knowing of these: made from a text nobody has a print of (an
   *  older version of this app leaves none). */
  maybe: Seen;
  did: Change[];
}
interface Stamp {
  at: number;
  wrote: Write[];
}

const tab = Math.random().toString(36).slice(2, 10);
let wrote: Write[] = [];
let saw: Seen = {};
let maybe: Seen = {};
/** Whether this tab's stamp is beside the archive, as far as it knows. */
let stamped = false;

let last = { text: '', print: '' };
export function printOf(text: string): string {
  if (last.text === text) return last.print;
  let a = 0x811c9dc5;
  let b = 0x050c5d1f;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ text.charCodeAt(i), 0x01000193) ^ (b >>> 15);
  }
  last = { text, print: `${text.length}:${(a >>> 0).toString(16)}${(b >>> 0).toString(16)}` };
  return last.print;
}

const isWrite = (w: Write | null) => typeof w?.n === 'number' && Boolean(w.saw && w.maybe) && Array.isArray(w.did);

function stamps(): Map<string, Stamp> {
  const found = new Map<string, Stamp>();
  for (const key of Object.keys(window.localStorage)) {
    if (!key.startsWith(STAMP) || key === STAMP + tab) continue;
    try {
      const stamp = JSON.parse(window.localStorage.getItem(key) ?? 'null') as Stamp | null;
      if (stamp && Array.isArray(stamp.wrote) && stamp.wrote.every(isWrite)) found.set(key.slice(STAMP.length), stamp);
    } catch {
      // Not a stamp: it says nothing.
    }
  }
  return found;
}

/** The last write of each other tab that left the archive as this text. */
export function writersOf(text: string): { by: string; write: Write }[] {
  const print = printOf(text);
  return [...stamps()].flatMap(([by, stamp]) => {
    const write = stamp.wrote.findLast((w) => w.print === print);
    return write ? [{ by, write }] : [];
  });
}

const add = (to: Seen, by: string, n: number) => {
  if (by !== tab) to[by] = Math.max(to[by] ?? 0, n);
};

/** This tab has what another's write says, and all that one had seen. */
export function hasSeen({ by, write }: { by: string; write: Write }): void {
  add(saw, by, write.n);
  Object.entries(write.saw).forEach(([t, n]) => add(saw, t, n));
  Object.entries(write.maybe).forEach(([t, n]) => add(maybe, t, n));
}
export const seenOf = (by: string): number => saw[by] ?? 0;

/** The number of this tab's last write. */
export const lastWrite = (): number => wrote.at(-1)?.n ?? 0;

/** Whether this tab was the last to write the archive, as it is now. */
export const isMine = (text: string): boolean => wrote.at(-1)?.print === printOf(text);

/**
 * Whether the archive, as this text, was written by someone who had seen
 * this tab's write `n`: null when that is not known. Gone with the browser's
 * data, or let go of after a day, this tab's stamp says that nothing it
 * wrote is to come back: seen, then.
 */
export function sawMine(text: string, n: number): boolean | null {
  if (stamped && window.localStorage.getItem(STAMP + tab) === null) return true;
  if (isMine(text)) return true;
  const writers = writersOf(text).map(({ write }) => write);
  if (writers.some((w) => (w.saw[tab] ?? 0) >= n)) return true;
  return stamped && writers.length > 0 && writers.every((w) => (w.maybe[tab] ?? 0) < n) ? false : null;
}

/** Before the archive, as `base`, becomes `text`: leaves this tab's stamp.
 *  To be told whether it was then written. */
export function stamp(base: string | null, text: string, did: Change[]): (written: boolean) => void {
  const others = stamps();
  const writers = base === null ? [] : writersOf(base);
  writers.forEach(hasSeen);
  if (base !== null && writers.length === 0 && !wrote.some((w) => w.print === printOf(base))) {
    others.forEach((s, by) => add(maybe, by, s.wrote.at(-1)?.n ?? 0));
  }
  // A tab long closed, whose last write this one has seen, is done with.
  others.forEach((s, by) => {
    if (Date.now() - s.at > STALE_MS && seenOf(by) >= (s.wrote.at(-1)?.n ?? 0)) {
      window.localStorage.removeItem(STAMP + by);
      others.delete(by);
    }
  });
  for (const seen of [saw, maybe]) Object.keys(seen).forEach((by) => !others.has(by) && delete seen[by]);

  const before = wrote;
  const leave = (list: Write[]) => {
    wrote = list;
    try {
      if (list.length === 0) window.localStorage.removeItem(STAMP + tab);
      else window.localStorage.setItem(STAMP + tab, JSON.stringify({ at: Date.now(), wrote: list } satisfies Stamp));
      stamped = list.length > 0;
      return true;
    } catch {
      return false; // No room for it.
    }
  };
  const write: Write = { n: lastWrite() + 1, print: printOf(text), saw: { ...saw }, maybe: { ...maybe }, did };
  if (!leave([...before, write].slice(-KEPT))) leave([write]);
  return (written) => {
    if (!written) leave(before);
  };
}
