'use client';

import { isCloudFaculty, onSignedIn, useAuthStore } from './authStore';
import { supabaseConfigured } from '../sync/supabase';
import { migrateLegacyKey } from '../legacyStorage';

/**
 * Cloud push outbox — offline-first write-through queue.
 *
 * Local writes (localStorage) always happen first and are authoritative on
 * this device; cloud pushes are queued here and drained opportunistically
 * (app load, sign-in, after each enqueue). Ops reference ids only — the
 * drain re-reads the current local data at push time, so a scenario edited
 * three times while offline pushes once, with the latest state. One edited
 * while it is being pushed stays queued: a push is done with the change it
 * was of (`OutboxOp.change`), never with a later one.
 *
 * Permission failures (RLS: account lacks the faculty role, or the scenario
 * id belongs to another owner) drop the op with a message; network failures
 * keep it queued for the next drain.
 */

const OUTBOX_KEY = 'capno:cloud-outbox:v1';
const SYNC_META_KEY = 'capno:cloud-sync-meta:v1';

export type OutboxKind = 'scenario' | 'session';

export interface OutboxOp {
  kind: OutboxKind;
  id: string;
  /** Session: the `sessions` row it is for. `id` is short, and can be another
   *  run's by the time this is sent. Absent on one queued by an older version. */
  rowId?: string;
  /** The account whose work it is: sent under no other. Absent on one queued
   *  by an older version, which is sent once somebody says it is theirs. */
  owner?: string;
  /** Another each time it is queued. Absent on one queued by an older version. */
  change?: string;
  queuedAtIso: string;
  attempts: number;
}

/** Review state of a cloud scenario head (mirrors `scenarios.status`). */
export type CloudScenarioStatus = 'draft' | 'review' | 'published';

export function isCloudScenarioStatus(value: unknown): value is CloudScenarioStatus {
  return value === 'draft' || value === 'review' || value === 'published';
}

/**
 * Per-(kind,id) sync bookkeeping; a session's is under its row id, so that
 * runs that had the same short id one after the other each keep their own
 * (older versions used the short id). Scenario entries additionally remember what
 * the cloud knows about the head, so a run can pin its archive to the exact
 * version row and the editor can show review state offline. All fields after
 * `pushedAtIso` are additive (same `capno:cloud-sync-meta:v1` key; older
 * entries simply lack them).
 */
export interface SyncMetaEntry {
  /** Absent only on an entry that records a cloud delete and no push. */
  pushedAtIso?: string;
  /** Scenario: id of the `scenario_versions` row the cloud head currently equals. */
  cloudVersionId?: number;
  /** Scenario: `savedAtIso` of the local head when `cloudVersionId` was recorded. */
  pushedSavedAtIso?: string;
  /** Scenario: review state of the cloud head as last seen. */
  cloudStatus?: CloudScenarioStatus;
  /** Session: id of the `sessions` row this device's last push wrote. */
  cloudRowId?: string;
  /** Session: id of a `sessions` row deleted from this device; never pushed from here again. */
  cloudDeletedRowId?: string;
  /** The account this device's last push wrote the row under. Only that one
   *  may change a session's. */
  cloudOwnerId?: string;
}

type SyncMeta = Record<string, SyncMetaEntry>;

export type SyncMetaPatch = Partial<Omit<SyncMetaEntry, 'pushedAtIso'>>;

/** Executes one push. Registered by scenarioCloud/sessionCloud to avoid import cycles. */
export type PushHandler = (
  id: string,
  op: OutboxOp,
) => Promise<{ ok: true } | { ok: false; permanent: boolean; error: string }>;

const pushHandlers = new Map<OutboxKind, PushHandler>();
/** The row of what has this id now, or of what `op` is of. */
type RowIdOf = (id: string, op?: OutboxOp) => string | undefined;
const rowIdOf = new Map<OutboxKind, RowIdOf>();

/** `rowId`: the row that what has this id now goes to, where an id is not
 *  its own for good. */
export function registerPushHandler(
  kind: OutboxKind,
  handler: PushHandler,
  rowId?: RowIdOf,
): void {
  pushHandlers.set(kind, handler);
  if (rowId) rowIdOf.set(kind, rowId);
}

/** What a push is of, whatever id that has by now. */
const subject = (op: Pick<OutboxOp, 'id' | 'rowId'>) => op.rowId ?? op.id;

const newMark = () => Math.random().toString(36).slice(2);

/** Which change of it: queued again since, it is another. */
const changeOf = (op: OutboxOp) => `${op.kind} ${subject(op)} ${op.change ?? op.queuedAtIso}`;

function readOutbox(): OutboxOp[] {
  if (typeof window === 'undefined') return [];
  migrateLegacyKey(OUTBOX_KEY);
  try {
    const raw = window.localStorage.getItem(OUTBOX_KEY);
    return raw ? (JSON.parse(raw) as OutboxOp[]) : [];
  } catch {
    return [];
  }
}

function writeOutbox(ops: OutboxOp[]): boolean {
  try {
    window.localStorage.setItem(OUTBOX_KEY, JSON.stringify(ops));
    return true;
  } catch {
    // Storage full — the queue is reconstructible (drain re-reads local data),
    // so losing it degrades to "push again on next save", not data loss.
    return false;
  }
}

const NOT_QUEUED_KEY = 'capno:cloud-owners:v1';
let notQueued: Record<string, string> | null = null;

/** Whose what there was no room to queue is: it is queued once there is, and
 *  another account may be signed in by then. Kept with the tab, as an unsaved
 *  session is. */
function ownersNotQueued(): Record<string, string> {
  if (notQueued) return notQueued;
  try {
    notQueued = JSON.parse(window.sessionStorage.getItem(NOT_QUEUED_KEY) ?? '{}') as Record<string, string>;
  } catch {
    notQueued = {};
  }
  return notQueued;
}

function rememberOwner(key: string, owner: string): void {
  ownersNotQueued()[key] = owner;
  try {
    window.sessionStorage.setItem(NOT_QUEUED_KEY, JSON.stringify(notQueued));
  } catch {
    // Known until the page is left.
  }
}

function readSyncMeta(): SyncMeta {
  if (typeof window === 'undefined') return {};
  migrateLegacyKey(SYNC_META_KEY);
  try {
    const raw = window.localStorage.getItem(SYNC_META_KEY);
    return raw ? (JSON.parse(raw) as SyncMeta) : {};
  } catch {
    return {};
  }
}

function writeSyncMeta(meta: SyncMeta): void {
  try {
    window.localStorage.setItem(SYNC_META_KEY, JSON.stringify(meta));
  } catch {
    // Badges degrade to "pending"; harmless.
  }
}

function metaKey(kind: OutboxKind, id: string): string {
  return `${kind}:${id}`;
}

/**
 * Record a successful push. Existing bookkeeping (version id, review state)
 * survives unless `patch` overrides it — drain calls this with no patch right
 * after a handler that may already have recorded the version it pushed.
 */
export function markPushed(kind: OutboxKind, id: string, patch: SyncMetaPatch = {}): void {
  const meta = readSyncMeta();
  const key = metaKey(kind, id);
  meta[key] = { ...meta[key], ...patch, pushedAtIso: new Date().toISOString() };
  writeSyncMeta(meta);
}

/**
 * Record that a cloud row was deleted on purpose from this device, and drop
 * any push still queued for it. The push handler reads `cloudDeletedRowId`
 * and refuses to put that row back.
 */
export function markCloudDeleted(kind: OutboxKind, cloudRowId: string): void {
  const meta = readSyncMeta();
  const key = metaKey(kind, cloudRowId);
  meta[key] = { ...meta[key], cloudDeletedRowId: cloudRowId };
  writeSyncMeta(meta);
  const ops = readOutbox();
  const kept = ops.filter((op) => !(op.kind === kind && subject(op) === cloudRowId));
  if (kept.length !== ops.length) writeOutbox(kept);
}

/** What was queued is not to be sent: it was deleted on this device. */
export function unqueue(kind: OutboxKind, id: string): void {
  const ops = readOutbox();
  const kept = ops.filter((op) => !(op.kind === kind && subject(op) === id));
  if (kept.length !== ops.length) writeOutbox(kept);
}

export function getPushedAt(kind: OutboxKind, id: string): string | null {
  return readSyncMeta()[metaKey(kind, id)]?.pushedAtIso ?? null;
}

export function getSyncMeta(kind: OutboxKind, id: string): SyncMetaEntry | null {
  return readSyncMeta()[metaKey(kind, id)] ?? null;
}

/**
 * The cloud version row a run of this scenario should pin to, or null when
 * the cloud copy may differ from the local head (never pushed, edited since
 * the last push, or a push still queued). `headSavedAtIso` is the local head's
 * `savedAtIso`; the pin is only trusted when it matches the push record.
 */
export function pinnedVersionId(scenarioId: string, headSavedAtIso: string | undefined): number | null {
  const entry = getSyncMeta('scenario', scenarioId);
  if (!entry || entry.cloudVersionId === undefined) return null;
  if (!headSavedAtIso || entry.pushedSavedAtIso !== headSavedAtIso) return null;
  if (isQueued('scenario', scenarioId)) return null;
  return entry.cloudVersionId;
}

export function isQueued(kind: OutboxKind, id: string): boolean {
  return readOutbox().some((op) => op.kind === kind && (op.id === id || op.rowId === id));
}

/** True while it waits for another account than the one signed in, or for
 *  somebody to say whose it is. */
export function waitsForOther(kind: OutboxKind, id: string): boolean {
  const as = account();
  return as !== null && readOutbox().some((op) => op.kind === kind && (op.id === id || op.rowId === id) && op.owner !== as);
}

/** What waits and is not sent while this account is signed in: that of other
 *  accounts, and that of which it is not known whose it is. */
export function notMine(): { others: number; unowned: OutboxOp[] } {
  const ops = readOutbox();
  const as = account();
  return {
    others: ops.filter((op) => op.owner !== undefined && op.owner !== as).length,
    unowned: ops.filter((op) => op.owner === undefined),
  };
}

/** Somebody signed in says that it is theirs. */
export function claim(op: OutboxOp): void {
  const as = account();
  if (!as) return;
  writeOutbox(readOutbox().map((o) => (o.owner === undefined && changeOf(o) === changeOf(op) ? { ...o, owner: as, change: newMark() } : o)));
  void drain();
}

/** Number of local changes waiting to upload, each under its own account. */
export function queuedCount(): number {
  return readOutbox().length;
}

/** Cloud pushes apply only when configured AND signed in as faculty/admin. */
export function cloudEligible(): boolean {
  return supabaseConfigured() && isCloudFaculty();
}

/** The faculty account that is signed in, by its id. */
export function account(): string | null {
  return cloudEligible() ? (useAuthStore.getState().user?.id ?? null) : null;
}

/** `owner`: whose it is, when that is not the account signed in by now. What
 *  is queued, and a session in the archive, already has its owner, whoever
 *  changes it. A case in the cloud is its owner's to change: another's change
 *  that waits (and may be refused) does not hold up theirs. */
export function enqueue(kind: OutboxKind, id: string, owner = account() ?? undefined): void {
  const ops = readOutbox();
  const rowId = rowIdOf.get(kind)?.(id);
  const own = rowId === undefined ? { id } : { id, rowId };
  const now = { change: newMark(), queuedAtIso: new Date().toISOString() };
  // One queued by an older version can have no row id: which it is of is asked.
  const queued = ops.find(
    (op) => op.kind === kind && (op.rowId ?? rowIdOf.get(kind)?.(op.id, op) ?? op.id) === subject(own),
  );
  // Once each. Of two copies of one session, the one changed last.
  const inCloud = getSyncMeta(kind, subject(own))?.cloudOwnerId;
  if (queued) Object.assign(queued, own, now, owner && owner === inCloud ? { owner } : {});
  else {
    const known = (kind === 'session' ? inCloud : undefined) ?? ownersNotQueued()[`${kind} ${subject(own)}`];
    ops.push({ kind, ...own, owner: known ?? owner, ...now, attempts: 0 });
  }
  if (!writeOutbox(ops) && !queued && owner) rememberOwner(`${kind} ${subject(own)}`, ops[ops.length - 1].owner ?? owner);
}

export interface DrainResult {
  pushed: number;
  failed: number;
  /** Human-readable messages for permanently dropped ops. */
  dropped: string[];
}

// Queued ops from a previous offline period drain when the user signs in.
let signIns = 0;
onSignedIn(() => {
  signIns += 1;
  void drain();
});

let running: Promise<DrainResult> | null = null;

/** Send what is queued. While one is under way, that one takes what is
 *  queued since, and its result is the answer. */
export function drain(): Promise<DrainResult> {
  if (!cloudEligible()) return Promise.resolve({ pushed: 0, failed: 0, dropped: [] });
  running ??= sendAll();
  return running;
}

async function sendAll(): Promise<DrainResult> {
  const result: DrainResult = { pushed: 0, failed: 0, dropped: [] };
  const tried = new Set<string>();
  await null; // `running` is set before this can end
  try {
    for (;;) {
      // Read again each time: more can be queued, here or in another tab,
      // while one is being sent.
      const as = account();
      const op = readOutbox().find((o) => pushHandlers.has(o.kind) && !tried.has(changeOf(o)) && o.owner === as);
      if (!op || !as) return result;
      tried.add(changeOf(op));
      try {
        await inTurn(() => send(op, result), () => sendAgain(op));
      } catch {
        result.failed += 1; // its turn was taken from it: it stays queued
      }
    }
  } finally {
    running = null;
    retryLater(result.failed > 0);
  }
}

/** It landed after others had their turn: what they sent of the same thing
 *  may be newer, and has to be the last. */
function sendAgain(op: OutboxOp): void {
  const rowId = rowIdOf.get(op.kind);
  if (rowId && !rowId(op.id)) return; // deleted here since
  if (getSyncMeta(op.kind, subject(op))?.cloudDeletedRowId) return;
  const others = readOutbox().filter((o) => o.kind !== op.kind || subject(o) !== subject(op));
  writeOutbox([...others, { ...op, change: newMark() }]);
  // Not at once: on a slow line two tabs would take each other's turn for good.
  if (!running) retryLater(true);
}

async function send(op: OutboxOp, result: DrainResult): Promise<void> {
  const handler = pushHandlers.get(op.kind);
  // Signed out while it waited, or another account is in by now.
  const as = account();
  if (!as || as !== op.owner) {
    result.failed += 1;
    return;
  }
  // Sent from another tab, changed or deleted, while it waited for its turn.
  if (!handler || !readOutbox().some((o) => changeOf(o) === changeOf(op))) return;
  const signIn = signIns;
  // A network or an unexpected error keeps it queued.
  const pushed = await handler(op.id, op).catch(() => ({ ok: false, permanent: false, error: '' }) as const);
  // Nor is a refusal the last word when the account signed out meanwhile.
  if (!pushed.ok && (!pushed.permanent || account() !== as || signIns !== signIn)) {
    result.failed += 1;
    writeOutbox(readOutbox().map((o) => (subject(o) === subject(op) && o.kind === op.kind ? { ...o, attempts: o.attempts + 1 } : o)));
    return;
  }
  // This change is done with. One made to the same thing meanwhile is not.
  writeOutbox(readOutbox().filter((o) => changeOf(o) !== changeOf(op)));
  if (!pushed.ok) {
    result.dropped.push(pushed.error);
    return;
  }
  // A session's handler has marked the row it wrote. Its short id would say
  // it of any run that comes to have it.
  if (op.kind !== 'session') markPushed(op.kind, op.id);
  result.pushed += 1;
}

const RETRY_FIRST_MS = 30_000;
const RETRY_MOST_MS = 10 * 60_000;
let retryMs = RETRY_FIRST_MS;
let retry: ReturnType<typeof setTimeout> | undefined;

/** What could not be sent is tried again by itself, less and less often. */
function retryLater(failed: boolean): void {
  clearTimeout(retry);
  if (!failed) {
    retryMs = RETRY_FIRST_MS;
    return;
  }
  retry = setTimeout(() => void drain(), retryMs);
  retryMs = Math.min(retryMs * 2, RETRY_MOST_MS);
}

const TURN = 'capno-cloud-write';
/** A tab the browser has put to sleep can keep its turn. */
const WAIT_FOR_TURN_MS = 60_000;
let lastTurn: Promise<unknown> = Promise.resolve();

/**
 * One write to the institution's rows at a time, over all of this browser's
 * tabs: of two at once the older could land last, and one under way could
 * put back a row that is being deleted. Without Web Locks (an old browser, a
 * page not on HTTPS) it holds for this tab only.
 *
 * A turn that takes too long is taken away, and the promise rejects. What the
 * task had begun can still land: `late` is called when it has ended.
 */
export async function inTurn<T>(task: () => Promise<T>, late?: () => void): Promise<T> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks) {
    const mine = lastTurn.then(task);
    lastTurn = mine.catch(() => {});
    return mine;
  }
  let work: Promise<T> | undefined;
  let ended = false;
  const begin = () => {
    work = task().finally(() => {
      ended = true;
    });
    return work;
  };
  const request = async (options: LockOptions) => {
    try {
      return await locks.request(TURN, options, begin);
    } catch (error) {
      if (work && !ended && late) void work.then(late, late);
      throw error;
    }
  };
  const waited = new AbortController();
  const timer = setTimeout(() => waited.abort(), WAIT_FOR_TURN_MS);
  try {
    return await request({ signal: waited.signal });
  } catch (error) {
    if (work || !waited.signal.aborted) throw error;
    return await request({ steal: true });
  } finally {
    clearTimeout(timer);
  }
}
