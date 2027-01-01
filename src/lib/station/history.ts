import { z } from 'zod';
import type { TabStorage } from './device';
import { NOTICES_KEPT, type Entry, type EntryKind, type Notice } from './tablet';

/**
 * What a learner station has on its screen of one attempt, kept in its
 * browser tab so that a reloaded page shows it again: the lines it was
 * told, the entries it recorded, and where it left each control.
 *
 * It is the station's own copy of what it already had. Nothing is asked of
 * the controller for it, nothing more is sent to a station, and nothing
 * read back from it is sent anywhere: an entry that comes back is drawn,
 * never sent again (what was still on its way is the outbox's to send,
 * once, under the number it had). An entry that was on its way and is not
 * in the outbox that comes back is not taken for delivered: the tab may
 * have had no room to keep it for sending. It is shown as not confirmed.
 *
 * It is kept by the session's code, its secret and this tab's name. The
 * next learner's session has a secret of its own even where the display's
 * code is handed on, so nothing of one learner's attempt is read into the
 * next; a copied tab takes a name of its own (`claimDevice`), so it does
 * not take the first window's entries for its own. One attempt is kept at a
 * time: taking up another lets the one before it go.
 *
 * Like everything in the tab it can be missing (a browser that blocks
 * storage) or refused (no room). A station that cannot keep its history
 * says so in what it keeps, where it can, and a page that comes back to a
 * running case with none says that what went before is not shown. What is
 * read back is checked like anything that arrives.
 */

/** Which attempt's history this tab holds. */
export const HISTORY_AT_KEY = 'capno:station-history-at:v1';
const historyKey = (code: string, secret: string, device: string) => `capno:station-history:v1:${code.toUpperCase()}:${secret}:${device}`;

/** The most entries read back: far above what a learner records in a case. */
export const ENTRIES_KEPT = 2000;

export interface StationHistory {
  entries: readonly Entry[];
  notices: readonly Notice[];
  /** What the controller was last told each control is at, by its id. */
  settings: Readonly<Record<string, number>>;
  /** The session time this page first heard a case that was already under
   *  way with nothing kept of it, seconds: what went before is not here. */
  sinceSec: number | null;
}

/** `none`: nothing was kept of this attempt (a first visit). `lost`: there
 *  was something and it could not be kept, or cannot be read. */
export type HistoryRead = { kind: 'none' } | { kind: 'lost' } | { kind: 'kept'; history: StationHistory };

/**
 * Every kind of entry a station makes, a device put on or taken off among
 * them. One the list does not have would fail the whole read, and a page
 * that comes back would say its history is lost though it is all there:
 * the type check fails here until a new kind is listed.
 */
const ENTRY_KINDS = ['drug', 'fluid', 'step', 'ask', 'say', 'help', 'set', 'device'] as const satisfies readonly EntryKind[];
const everyKind: (typeof ENTRY_KINDS)[number] = null as unknown as EntryKind;
void everyKind;

/** Longer than any line a case says or a station writes. */
const text = z.string().max(4000);
const sec = z.number().finite().min(0);
const entrySchema = z.object({
  ref: z.string().min(1).max(80),
  kind: z.enum(ENTRY_KINDS),
  key: z.string().max(200),
  text,
  atSec: sec,
  state: z.enum(['held', 'waiting', 'sent', 'refused', 'unconfirmed']),
  reason: text.optional(),
});
const noticeSchema = z.object({
  atSec: sec,
  kind: z.enum(['told', 'refused', 'cue']),
  text,
  ref: z.string().max(80).optional(),
});
const historySchema = z.object({
  v: z.literal(1),
  entries: z.array(entrySchema).max(ENTRIES_KEPT),
  notices: z.array(noticeSchema).max(NOTICES_KEPT),
  settings: z.record(z.string().max(200), z.number().finite()),
  sinceSec: sec.nullable(),
});
const LOST = JSON.stringify({ v: 1, lost: true });

function read(storage: TabStorage | null, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(storage: TabStorage | null, key: string, value: string): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/** What this tab kept of this attempt. */
export function stationHistory(storage: TabStorage | null, code: string, secret: string, device: string): HistoryRead {
  const raw = read(storage, historyKey(code, secret, device));
  if (raw === null || raw === '') return { kind: 'none' };
  try {
    const parsed = historySchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return { kind: 'lost' };
    const { entries, notices, settings, sinceSec } = parsed.data;
    // Only this station's own entries are its to show.
    return { kind: 'kept', history: { entries: entries.filter((e) => e.ref.startsWith(`${device}-`)), notices, settings, sinceSec } };
  } catch {
    return { kind: 'lost' };
  }
}

/**
 * Keep what the station shows of this attempt. An attempt this tab held
 * before is let go first. Where there is no room for it, a word that it
 * was lost is kept in its place, so the page that comes back says so.
 */
export function keepStationHistory(storage: TabStorage | null, code: string, secret: string, device: string, history: StationHistory): void {
  const key = historyKey(code, secret, device);
  const before = read(storage, HISTORY_AT_KEY);
  if (before !== key) {
    if (before && before.startsWith('capno:station-history:v1:')) write(storage, before, '');
    write(storage, HISTORY_AT_KEY, key);
  }
  const whole = JSON.stringify({
    v: 1,
    entries: history.entries.slice(-ENTRIES_KEPT),
    notices: history.notices.slice(-NOTICES_KEPT),
    settings: history.settings,
    sinceSec: history.sinceSec,
  });
  if (!write(storage, key, whole)) write(storage, key, LOST);
}
