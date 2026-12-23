import { isStationSecret, secretFromHash } from './line';
import { stationMessageSchema, type StationMessage } from './wire';

type StationInput = Extract<StationMessage, { t: 'input' }>;

/**
 * What a learner station keeps in its browser tab, and how it reads its
 * link. Everything here is the tab's own (`sessionStorage`): it is gone
 * when the tab closes and is not shared with other tabs.
 *
 * A browser copies all of it into a tab that is opened from this one or
 * duplicated from it. Two windows with one name would number their
 * messages alike, and the controller would take what was pressed in the
 * second for a repeat of the first: `claimDevice` gives the copy a name of
 * its own.
 *
 * No browser API in here: the storage and the locks are handed in, and may
 * be absent (a browser that blocks them). Without storage a station works
 * until it is reloaded.
 */

/** The part of `sessionStorage` used here. */
export interface TabStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** This tab's name on the line. */
export const DEVICE_KEY = 'capno:station-device:v1';
/** The next number this tab's device will give a message. */
export const SEQ_KEY = 'capno:station-seq:v1';
/** Where the join secret for one session is kept once it is out of the link. */
export const stationKeyName = (code: string): string => `capno:station-key:v1:${code.toUpperCase()}`;

const DEVICE_PATTERN = /^station-[a-z0-9]{16}$/;

function read(storage: TabStorage | null, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(storage: TabStorage | null, key: string, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch {
    // Storage blocked or full: it lasts until the page is reloaded.
  }
}

export interface StationLink {
  /** The session's code, in capitals. */
  code: string;
  secret: string;
  /** Whether the secret came from the link's fragment, which the page then
   *  takes out of the address bar. */
  fromLink: boolean;
}

/**
 * Read a station's link: the code from the query, the secret from the
 * fragment. A secret found in the link is kept for the tab, so the page
 * can take it out of the address bar and still find it after a reload.
 * Null when there is no code, or no secret in the link or kept.
 */
export function readStationLink(
  search: string,
  hash: string,
  storage: TabStorage | null,
  validCode: (code: string) => boolean,
): StationLink | null {
  const code = (new URLSearchParams(search).get('code') ?? '').trim().toUpperCase();
  if (!validCode(code)) return null;
  const fromLink = secretFromHash(hash);
  if (fromLink) {
    write(storage, stationKeyName(code), fromLink);
    return { code, secret: fromLink, fromLink: true };
  }
  const kept = read(storage, stationKeyName(code));
  return isStationSecret(kept) ? { code, secret: kept, fromLink: false } : null;
}

/**
 * A name for this tab, the same for as long as the tab is open. Random,
 * so two stations in one session do not answer to each other's
 * acknowledgements. `random` fills the bytes it is given.
 */
export function deviceId(storage: TabStorage | null, random: (bytes: Uint8Array) => Uint8Array): string {
  const kept = read(storage, DEVICE_KEY);
  if (kept && DEVICE_PATTERN.test(kept)) return kept;
  return newDevice(storage, random);
}

function newDevice(storage: TabStorage | null, random: (bytes: Uint8Array) => Uint8Array): string {
  const made = `station-${Array.from(random(new Uint8Array(16)), (n) => (n % 36).toString(36)).join('')}`;
  write(storage, DEVICE_KEY, made);
  return made;
}

/** The part of the browser's Web Locks used here. */
export interface NameLocks {
  request(
    name: string,
    options: { ifAvailable?: boolean; signal?: AbortSignal },
    held: (lock: unknown) => Promise<void> | undefined,
  ): Promise<unknown>;
}

/** The names this page itself holds, by the locks it holds them with: a part
 *  of the page drawn a second time is the same station. */
const held = new WeakMap<NameLocks, Set<string>>();

/** How long a page waits for the page before it to let its name go. */
export const NAME_WAIT_MS = 1000;

/**
 * This tab's name (`deviceId`), held for as long as the page is open. A
 * reloaded page finds its own name free, since the page before it has
 * gone, and goes on under it. A copy of an open tab finds it held: it
 * takes a new name and counts from 1, and what was waiting under the old
 * one stays the first window's to send.
 *
 * A browser without locks (an old one, or a page not served over HTTPS)
 * gives the kept name, as `deviceId` does: a copied tab is then not told
 * from the first.
 */
export async function claimDevice(
  storage: TabStorage | null,
  random: (bytes: Uint8Array) => Uint8Array,
  locks: NameLocks | null,
): Promise<string> {
  const name = deviceId(storage, random);
  if (!locks) return name;
  const ours = held.get(locks) ?? new Set<string>();
  held.set(locks, ours);
  if (ours.has(name)) return name;
  const hold = (of: string, options: { ifAvailable?: boolean; signal?: AbortSignal }) =>
    new Promise<boolean>((resolve) => {
      locks
        .request(`capno-station:${of}`, options, (lock) => {
          if (lock !== null) ours.add(of);
          resolve(lock !== null);
          // Never settled: the browser lets it go with the page.
          return lock === null ? undefined : new Promise<void>(() => {});
        })
        .catch(() => resolve(false));
    });
  if (await hold(name, { ifAvailable: true })) return name;
  // The page before this one may be a moment in going.
  const wait = new AbortController();
  const timer = setTimeout(() => wait.abort(), NAME_WAIT_MS);
  const free = await hold(name, { signal: wait.signal });
  clearTimeout(timer);
  if (free) return name;
  const own = newDevice(storage, random);
  keepNextSeq(storage, 1);
  await hold(own, { ifAvailable: true });
  return own;
}

/**
 * The number this tab's device gives its next message: 1 until it has sent
 * one. Kept so that a reloaded page, which has the same device name, does
 * not start again from 1: the controller has taken those numbers once and
 * would take what was pressed after the reload for a repeat.
 */
export function nextSeq(storage: TabStorage | null): number {
  const kept = Number(read(storage, SEQ_KEY));
  return Number.isSafeInteger(kept) && kept >= 1 ? kept : 1;
}

export function keepNextSeq(storage: TabStorage | null, next: number): void {
  write(storage, SEQ_KEY, String(next));
}

const queueKey = (code: string, secret: string) => `capno:station-queue:v2:${code.toUpperCase()}:${secret}`;

/**
 * What this tab's station had sent to a session and not had acknowledged,
 * oldest first, so that a reloaded page sends it again. Kept by the
 * session's code and its secret: the next learner's session can have the
 * same code, and a message is for the session it was pressed in. What is
 * read back is checked like anything that arrives.
 */
export function waitingInputs(storage: TabStorage | null, code: string, secret: string): StationInput[] {
  try {
    const raw: unknown = JSON.parse(read(storage, queueKey(code, secret)) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((item) => {
      const parsed = stationMessageSchema.safeParse(item);
      return parsed.success && parsed.data.t === 'input' ? [parsed.data] : [];
    });
  } catch {
    return [];
  }
}

export function keepWaitingInputs(
  storage: TabStorage | null,
  code: string,
  secret: string,
  waiting: readonly StationInput[],
): void {
  write(storage, queueKey(code, secret), JSON.stringify(waiting));
}
