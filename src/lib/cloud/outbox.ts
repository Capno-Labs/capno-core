'use client';

import { isCloudFaculty, onSignedIn, useAuthStore } from './authStore';
import { getSupabase, supabaseConfigured } from '../sync/supabase';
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
  /** Scenario: what that version says (`scenarioPrint`). A saving time is not
   *  a version's own: two saves can have the same. Absent on an older entry. */
  pushedPrint?: string;
  /** Scenario: review state of the cloud head as last seen. */
  cloudStatus?: CloudScenarioStatus;
  /** Session: id of the `sessions` row this device's last push wrote. */
  cloudRowId?: string;
  /** Session: id of a `sessions` row deleted from this device; never pushed from here again. */
  cloudDeletedRowId?: string;
  /** The account this device's last push wrote the row under. Only that one
   *  may change a session's. */
  cloudOwnerId?: string;
  /** Session: why its upload was given up. Of one uploaded before (`pushedAtIso`)
   *  it is `differs` or `changes-kept`, and only the changes since are on this device only. */
  notUploaded?: NotUploaded;
  /** Session: what this device tried to upload (`printOfRow`) and has no
   *  answer to. A row that says one of these is this device's own. */
  sentPrints?: string[];
  /** Session: what the archive's copy said when it last was the same as the
   *  copy here. Absent on an entry of an older version. */
  archivePrint?: string;
  /** Session: the copy here that the two above are of came from a backup. */
  ofImport?: true;
}

/** `no-program`: which program it was run for is not known. `ended`: its
 *  instructor has no access to that program any more. `refused`: the database
 *  would not take it. `differs`: the archive has another copy of it, and
 *  nobody has said that this one is to replace it. `changes-kept`: it was
 *  uploaded, and the archive has it no more, or takes no change to it from
 *  this account. */
export type NotUploaded = 'no-program' | 'ended' | 'refused' | 'differs' | 'changes-kept';

type SyncMeta = Record<string, SyncMetaEntry>;

export type SyncMetaPatch = Partial<Omit<SyncMetaEntry, 'pushedAtIso'>>;

/** Executes one push. Registered by scenarioCloud/sessionCloud to avoid import cycles. */
export type PushHandler = (
  id: string,
  op: OutboxOp,
) => Promise<{ ok: true } | { ok: false; permanent: boolean; error: string; notUploaded?: NotUploaded }>;

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

/** Called when what waits, or what is known of an upload, changes: here or in
 *  another tab. */
export function onUploadsChange(listener: () => void): () => void {
  const elsewhere = (event: StorageEvent) => {
    if (event.key === null || event.key === OUTBOX_KEY || event.key === SYNC_META_KEY) listener();
  };
  listeners.add(listener);
  window.addEventListener('storage', elsewhere);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', elsewhere);
  };
}

const pushHandlers = new Map<OutboxKind, PushHandler>();
/** The row that what has an id goes to, and the account that made it, where
 *  that is known. */
export interface PushTarget {
  rowId: string;
  owner?: string;
  /** From a backup file: the row can hold later changes than this copy. */
  imported?: boolean;
}
/** Of what has this id now, or of what `op` is of. */
type TargetOf = (id: string, op?: OutboxOp) => PushTarget | undefined;
const targetOf = new Map<OutboxKind, TargetOf>();
/** Writes on what `op` is of that it is `owner`'s. */
type Claimed = (op: OutboxOp, owner: string) => void;
const claimedOf = new Map<OutboxKind, Claimed>();

/** `target`: where an id is not its own for good. `claimed`: where what is
 *  uploaded says itself whose it is. */
export function registerPushHandler(
  kind: OutboxKind,
  handler: PushHandler,
  target?: TargetOf,
  claimed?: Claimed,
): void {
  pushHandlers.set(kind, handler);
  if (target) targetOf.set(kind, target);
  if (claimed) claimedOf.set(kind, claimed);
}

/** What a push is of, whatever id that has by now. */
const subject = (op: Pick<OutboxOp, 'id' | 'rowId'>) => op.rowId ?? op.id;

/** The same, of one queued by an older version too: that can have no row id,
 *  and which it is of is asked. */
const rowOf = (op: OutboxOp) => op.rowId ?? targetOf.get(op.kind)?.(op.id, op)?.rowId ?? op.id;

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

function writeOutbox(ops: OutboxOp[]): void {
  try {
    window.localStorage.setItem(OUTBOX_KEY, JSON.stringify(ops));
  } catch {
    // Storage full — the queue is reconstructible (drain re-reads local data),
    // so losing it degrades to "push again on next save", not data loss.
  }
  changed();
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

/** False when the device had no room. Badges then degrade to "pending"; what
 *  allows a change to go by itself may not be left as it was (`noteSent`). */
function writeSyncMeta(meta: SyncMeta): boolean {
  let written = true;
  try {
    window.localStorage.setItem(SYNC_META_KEY, JSON.stringify(meta));
  } catch {
    written = false;
  }
  changed();
  return written;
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

/** What is known of the archive's copy goes with the copy it was learned for:
 *  a backup opened here can be older, and starts with nothing known. */
const knownFor = (entry: SyncMetaEntry | null | undefined, imported = false): Pick<SyncMetaEntry, 'sentPrints' | 'archivePrint'> =>
  entry && Boolean(entry.ofImport) === imported ? { sentPrints: entry.sentPrints, archivePrint: entry.archivePrint } : {};

/** What the archive's copy can say and be the one this copy comes from. With
 *  no answer to a change that was sent, it is that change and not the one
 *  before: that can be there because it never landed, or because somebody has
 *  put it back since. */
export function knownPrints(rowId: string, imported?: boolean): string[] {
  const { sentPrints = [], archivePrint } = knownFor(getSyncMeta('session', rowId), imported);
  return sentPrints.length > 0 || archivePrint === undefined ? sentPrints : [archivePrint];
}

function notePrints(rowId: string, imported: boolean | undefined, now: (was: string[]) => Pick<SyncMetaEntry, 'sentPrints' | 'archivePrint'>): boolean {
  const meta = readSyncMeta();
  const key = metaKey('session', rowId);
  const was = knownFor(meta[key], imported);
  meta[key] = { ...meta[key], ...was, ofImport: imported ? true : undefined, ...now(was.sentPrints ?? []) };
  return writeSyncMeta(meta);
}

/** Written down before it is sent: it can land and the answer be lost. `base`:
 *  what the archive said just now, being one this copy comes from. What was
 *  sent before has then landed or not, and says nothing any more. With no room
 *  to write it down, nothing is left known: what was known before would pass
 *  for what the archive says after this. False when not even that could be
 *  done, and it is not to be sent. */
export function noteSent(rowId: string, print: string, imported?: boolean, base?: string): boolean {
  const noted = notePrints(rowId, imported, (was) =>
    base === undefined ? { sentPrints: [...was.filter((p) => p !== print), print].slice(-20) } : { archivePrint: base, sentPrints: [print] },
  );
  return noted || forgetPrints(rowId);
}

/** The database has answered that it did not take it. */
export function noteRefused(rowId: string, print: string, imported?: boolean): void {
  notePrints(rowId, imported, (was) => ({ sentPrints: was.filter((p) => p !== print) }));
}

/** The archive says this, and this copy does or did: that alone counts now. */
export function noteArchived(rowId: string, print: string, imported?: boolean): void {
  notePrints(rowId, imported, () => ({ archivePrint: print, sentPrints: undefined }));
}

/** The copy it was known for is not here any more, or the archive has said
 *  something else since. False when that could not be written down. */
export function forgetPrints(rowId: string): boolean {
  const meta = readSyncMeta();
  const key = metaKey('session', rowId);
  if (!meta[key]?.sentPrints && !meta[key]?.archivePrint) return true;
  meta[key] = { ...meta[key], sentPrints: undefined, archivePrint: undefined, ofImport: undefined };
  return writeSyncMeta(meta);
}

/** An upload was given up, and why. */
function markNotUploaded(kind: OutboxKind, id: string, why: NotUploaded): void {
  const meta = readSyncMeta();
  const key = metaKey(kind, id);
  meta[key] = { ...meta[key], notUploaded: why };
  writeSyncMeta(meta);
}

/** Whether an upload of this row waits after a try that did not get through,
 *  and is tried again by itself: it is known whose it is. */
export function waitsAfterTry(kind: OutboxKind, rowId: string): boolean {
  return readOutbox().some((op) => op.kind === kind && op.owner !== undefined && op.attempts > 0 && rowOf(op) === rowId);
}

/** Whether an upload of this row waits for somebody to say it is theirs, and
 *  is never sent before. */
export function waitsForOwner(kind: OutboxKind, rowId: string): boolean {
  const ops = readOutbox().filter((op) => op.kind === kind && rowOf(op) === rowId);
  return ops.length > 0 && ops.every((op) => op.owner === undefined);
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
  const kept = ops.filter((op) => !(op.kind === kind && rowOf(op) === cloudRowId));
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

/** True while a case waits for another account than the one signed in, or
 *  for somebody to say whose it is. In the cloud it is its owner's, whatever
 *  another account's change waits for. */
export function waitsForOther(scenarioId: string): boolean {
  const as = account();
  const ops = readOutbox().filter((op) => op.kind === 'scenario' && op.id === scenarioId);
  if (!as || ops.some((op) => op.owner === as) || getSyncMeta('scenario', scenarioId)?.cloudOwnerId === as) return false;
  return ops.length > 0;
}

/** True while a change to it by the account signed in waits to be uploaded. */
export function waitsHere(kind: OutboxKind, id: string): boolean {
  const as = uploadsAs();
  return as !== null && readOutbox().some((op) => op.kind === kind && (op.id === id || op.rowId === id) && op.owner === as);
}

/**
 * What an older version queued by a short code is written down as what it is
 * of, while that is here to be asked. The code can be another run's later, and
 * what is said of this one, or its deletion, must not come to be of that.
 */
export function nameRows(): OutboxOp[] {
  let named = false;
  const ops = readOutbox().map((op) => {
    const target = op.rowId === undefined ? targetOf.get(op.kind)?.(op.id, op) : undefined;
    if (!target) return op;
    named = true;
    return { ...op, rowId: target.rowId };
  });
  if (named) writeOutbox(ops);
  return ops;
}

/** What waits and is not sent while this account is signed in: that of other
 *  accounts, and that of which it is not known whose it is. */
export function notMine(): { others: number; unowned: OutboxOp[] } {
  const ops = nameRows();
  const as = account();
  return {
    others: ops.filter((op) => op.owner !== undefined && op.owner !== as).length,
    unowned: ops.filter((op) => op.owner === undefined),
  };
}

/** What waits of this row and is this account's, or nobody's yet. */
export function waitingFor(kind: OutboxKind, rowId: string, as: string): string[] {
  return readOutbox()
    .filter((op) => op.kind === kind && rowOf(op) === rowId && (op.owner === undefined || op.owner === as))
    .map(changeOf);
}

/** These changes are done with, and none made since. */
export function doneWith(changes: string[]): void {
  writeOutbox(readOutbox().filter((op) => !changes.includes(changeOf(op))));
}

/** The account an upload of this row waits for, where one is known. */
export function queuedOwner(kind: OutboxKind, rowId: string): string | undefined {
  return readOutbox().find((op) => op.kind === kind && op.owner !== undefined && rowOf(op) === rowId)?.owner;
}

/** Somebody signed in says that it is theirs: of what they were shown, and of
 *  nothing else that has its short code by now. Said once: what has come to be
 *  another account's since it was shown stays that account's. */
export function claim(op: OutboxOp): void {
  const as = account();
  if (!as) return;
  const target = targetOf.get(op.kind)?.(op.id, op);
  // A run that is not here, or was not named when it was shown.
  if (targetOf.has(op.kind) && (!target || op.rowId === undefined)) return;
  const owner = target?.owner ?? as;
  // A backup of another account's session is not sent for it.
  if (owner !== as && target?.imported) return;
  let claimed = false;
  const ops = readOutbox().map((o) => {
    if (o.owner !== undefined || changeOf(o) !== changeOf(op)) return o;
    claimed = true;
    return { ...o, owner, change: newMark() };
  });
  if (!claimed) return;
  writeOutbox(ops);
  if (owner === as) claimedOf.get(op.kind)?.(op, as);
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

/** The account that what is made now belongs to. Its role can still be unknown
 *  (the page was opened with no connection): nothing is sent until it is known,
 *  but what is made meanwhile is that account's. */
export function uploadsAs(): string | null {
  const { status, user, profile } = useAuthStore.getState();
  const mayBe = supabaseConfigured() && (status === 'signed_in' || status === 'loading') && !profile?.role;
  return account() ?? (mayBe ? (user?.id ?? null) : null);
}

/**
 * Whose it is: a session's own account (`PushTarget.owner`), whoever changes
 * it, or `by`, who asks for this. Once each. Until it has been uploaded, one
 * that waits keeps its owner. What is in the cloud is its owner's to change,
 * and this device may not know who that is: a change by another account waits
 * apart, so that when it is refused the owner's is not lost with it.
 *
 * Nothing is queued with no institution, for nobody, or for a backup of
 * another account's session that somebody else changes: sent later as its
 * owner's, it could write over what the owner did since.
 */
export function enqueue(kind: OutboxKind, id: string, by = uploadsAs() ?? undefined): void {
  if (!supabaseConfigured()) return;
  const ops = readOutbox();
  const target = targetOf.get(kind)?.(id);
  const own = target ? { id, rowId: target.rowId } : { id };
  const meta = getSyncMeta(kind, subject(own));
  const known = kind === 'session' ? (target?.owner ?? meta?.cloudOwnerId) : undefined;
  const owner = known ?? by;
  const uploaded = Boolean(meta?.pushedAtIso);
  if (!owner || (target?.imported && !uploaded && owner !== by)) return;
  const queued = ops.find(
    (op) =>
      op.kind === kind &&
      rowOf(op) === subject(own) &&
      (op.owner === undefined || op.owner === owner || !uploaded),
  );
  const now = { change: newMark(), queuedAtIso: new Date().toISOString() };
  // Of two copies of one session, the one changed last.
  if (queued) Object.assign(queued, own, now, { owner: queued.owner ?? known });
  else ops.push({ kind, ...own, owner, ...now, attempts: 0 });
  writeOutbox(ops);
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

/** An account that turns out not to be faculty's: what it made before that was
 *  known is not to be uploaded. */
export function dropUploadsOf(owner: string): void {
  const ops = readOutbox();
  const kept = ops.filter((op) => op.owner !== owner);
  if (kept.length !== ops.length) writeOutbox(kept);
}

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
  const target = targetOf.get(op.kind);
  if (target && !target(op.id)) return; // deleted here since
  if (getSyncMeta(op.kind, subject(op))?.cloudDeletedRowId) return;
  const ops = readOutbox();
  const queued = ops.find((o) => o.kind === op.kind && subject(o) === subject(op) && o.owner === op.owner);
  if (queued) queued.change = newMark();
  else ops.push({ ...op, change: newMark() });
  writeOutbox(ops);
  // Not at once: on a slow line two tabs would take each other's turn for good.
  if (!running) retryLater(true);
}

/** Whether requests are made as this account. Its token can have run out with
 *  no way to renew it yet, and another tab can have signed another account in
 *  without this one knowing: a refusal then says nothing of this account. */
async function requestsAre(as: string | undefined): Promise<boolean> {
  try {
    const answer = await getSupabase()?.auth?.getSession?.();
    return !answer || answer.data.session?.user.id === as;
  } catch {
    return false;
  }
}

async function send(op: OutboxOp, result: DrainResult): Promise<void> {
  const handler = pushHandlers.get(op.kind);
  const known = await requestsAre(op.owner);
  // Signed out while it waited, or another account is in by now.
  const as = account();
  if (!as || as !== op.owner || !known) {
    result.failed += 1;
    return;
  }
  // Sent from another tab, changed or deleted, while it waited for its turn.
  if (!handler || !readOutbox().some((o) => changeOf(o) === changeOf(op))) return;
  const signIn = signIns;
  // A network or an unexpected error keeps it queued.
  const pushed: Awaited<ReturnType<PushHandler>> = await handler(op.id, op).catch(() => ({ ok: false, permanent: false, error: '' }));
  // Nor is a refusal the last word when the account signed out meanwhile.
  const heard = pushed.ok || (pushed.permanent && (await requestsAre(as)) && account() === as && signIns === signIn);
  if (!heard) {
    result.failed += 1;
    writeOutbox(readOutbox().map((o) => (subject(o) === subject(op) && o.kind === op.kind ? { ...o, attempts: o.attempts + 1 } : o)));
    return;
  }
  if (!pushed.ok && pushed.notUploaded) markNotUploaded(op.kind, subject(op), pushed.notUploaded);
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
