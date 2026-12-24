'use client';

import { isCloudFaculty, onSignedIn } from './authStore';
import { supabaseConfigured } from '../sync/supabase';
import { migrateLegacyKey } from '../legacyStorage';

/**
 * Cloud push outbox — offline-first write-through queue.
 *
 * Local writes (localStorage) always happen first and are authoritative on
 * this device; cloud pushes are queued here and drained opportunistically
 * (app load, sign-in, after each enqueue). Ops reference ids only — the
 * drain re-reads the current local data at push time, so a scenario edited
 * three times while offline pushes once, with the latest state.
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
  /** Scenario: what that version says (`scenarioPrint`). A saving time is not
   *  a version's own: two saves can have the same. Absent on an older entry. */
  pushedPrint?: string;
  /** Scenario: review state of the cloud head as last seen. */
  cloudStatus?: CloudScenarioStatus;
  /** Session: id of the `sessions` row this device's last push wrote. */
  cloudRowId?: string;
  /** Session: id of a `sessions` row deleted from this device; never pushed from here again. */
  cloudDeletedRowId?: string;
}

type SyncMeta = Record<string, SyncMetaEntry>;

export type SyncMetaPatch = Partial<Omit<SyncMetaEntry, 'pushedAtIso'>>;

/** Executes one push. Registered by scenarioCloud/sessionCloud to avoid import cycles. */
export type PushHandler = (
  id: string,
  op: OutboxOp,
) => Promise<{ ok: true } | { ok: false; permanent: boolean; error: string }>;

const pushHandlers = new Map<OutboxKind, PushHandler>();
const rowIdOf = new Map<OutboxKind, (id: string) => string | undefined>();

/** `rowId`: the row that what has this id now goes to, where an id is not
 *  its own for good. */
export function registerPushHandler(
  kind: OutboxKind,
  handler: PushHandler,
  rowId?: (id: string) => string | undefined,
): void {
  pushHandlers.set(kind, handler);
  if (rowId) rowIdOf.set(kind, rowId);
}

/** What a push is of, whatever id that has by now. */
const subject = (op: Pick<OutboxOp, 'id' | 'rowId'>) => op.rowId ?? op.id;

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

function writeOutbox(ops: OutboxOp[]): void {
  try {
    window.localStorage.setItem(OUTBOX_KEY, JSON.stringify(ops));
  } catch {
    // Storage full — the queue is reconstructible (drain re-reads local data),
    // so losing it degrades to "push again on next save", not data loss.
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
 * the last push, or a push still queued). `ran` is the local version that was
 * run; the pin is only trusted when the push record is of that one, by when it
 * was saved and by what it says. A record that does not have what it said
 * names no version.
 */
export function pinnedVersionId(scenarioId: string, ran: { savedAtIso: string; print: string } | undefined): number | null {
  const entry = getSyncMeta('scenario', scenarioId);
  if (!entry || entry.cloudVersionId === undefined) return null;
  if (!ran || entry.pushedSavedAtIso !== ran.savedAtIso || entry.pushedPrint !== ran.print) return null;
  if (isQueued('scenario', scenarioId)) return null;
  return entry.cloudVersionId;
}

export function isQueued(kind: OutboxKind, id: string): boolean {
  return readOutbox().some((op) => op.kind === kind && (op.id === id || op.rowId === id));
}

/** Number of local changes waiting to upload on the next faculty sign-in. */
export function queuedCount(): number {
  return readOutbox().length;
}

/** Cloud pushes apply only when configured AND signed in as faculty/admin. */
export function cloudEligible(): boolean {
  return supabaseConfigured() && isCloudFaculty();
}

export function enqueue(kind: OutboxKind, id: string): void {
  const ops = readOutbox();
  const rowId = rowIdOf.get(kind)?.(id);
  const own = rowId === undefined ? { id } : { id, rowId };
  const queued = ops.find((op) => op.kind === kind && subject(op) === subject(own));
  if (queued) {
    // Once each. Of two copies of one session, the one changed last.
    queued.id = id;
    return writeOutbox(ops);
  }
  ops.push({ kind, ...own, queuedAtIso: new Date().toISOString(), attempts: 0 });
  writeOutbox(ops);
}

export interface DrainResult {
  pushed: number;
  failed: number;
  /** Human-readable messages for permanently dropped ops. */
  dropped: string[];
}

let draining = false;

// Queued ops from a previous offline period drain when the user signs in.
onSignedIn(() => {
  void drain();
});

export async function drain(): Promise<DrainResult> {
  const result: DrainResult = { pushed: 0, failed: 0, dropped: [] };
  if (draining || !cloudEligible()) return result;
  draining = true;
  try {
    const remaining: OutboxOp[] = [];
    for (const op of readOutbox()) {
      const handler = pushHandlers.get(op.kind);
      if (!handler) {
        remaining.push(op);
        continue;
      }
      try {
        const pushed = await handler(op.id, op);
        if (pushed.ok) {
          // A session's handler has marked the row it wrote. Its short id
          // would say it of any run that comes to have it.
          if (op.kind !== 'session') markPushed(op.kind, op.id);
          result.pushed += 1;
        } else if (pushed.permanent) {
          result.dropped.push(pushed.error);
        } else {
          result.failed += 1;
          remaining.push({ ...op, attempts: op.attempts + 1 });
        }
      } catch (e) {
        // Network or unexpected error — keep queued.
        result.failed += 1;
        remaining.push({ ...op, attempts: op.attempts + 1 });
        void e;
      }
    }
    writeOutbox(remaining);
  } finally {
    draining = false;
  }
  return result;
}
