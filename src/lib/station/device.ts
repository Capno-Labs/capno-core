import { isStationSecret, secretFromHash } from './line';
import { stationMessageSchema, type StationMessage } from './wire';

type StationInput = Extract<StationMessage, { t: 'input' }>;

/**
 * What a learner station keeps in its browser tab, and how it reads its
 * link. Everything here is the tab's own (`sessionStorage`): it is gone
 * when the tab closes and is not shared with other tabs.
 *
 * No browser API in here: the storage is handed in, and may be absent (a
 * browser that blocks it). A station then works until it is reloaded.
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
  const made = `station-${Array.from(random(new Uint8Array(16)), (n) => (n % 36).toString(36)).join('')}`;
  write(storage, DEVICE_KEY, made);
  return made;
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

const queueKey = (code: string) => `capno:station-queue:v1:${code.toUpperCase()}`;

/**
 * What this tab's station had sent to a session and not had acknowledged,
 * oldest first, so that a reloaded page sends it again. Kept by session
 * code: a message is for the session it was pressed in. What is read back
 * is checked like anything that arrives.
 */
export function waitingInputs(storage: TabStorage | null, code: string): StationInput[] {
  try {
    const raw: unknown = JSON.parse(read(storage, queueKey(code)) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((item) => {
      const parsed = stationMessageSchema.safeParse(item);
      return parsed.success && parsed.data.t === 'input' ? [parsed.data] : [];
    });
  } catch {
    return [];
  }
}

export function keepWaitingInputs(storage: TabStorage | null, code: string, waiting: readonly StationInput[]): void {
  write(storage, queueKey(code), JSON.stringify(waiting));
}
