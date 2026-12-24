'use client';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { ArchivedSession } from '../engine/types';
import { runIdOf } from '../store/archiveStorage';
import { getSession, listSessions, updateSession } from '../store/sessionArchive';
import { validateArchivedSession } from '../store/sessionExport';
import { getSupabase } from '../sync/supabase';
import { isCloudFaculty, onSignedIn, useAuthStore } from './authStore';
import {
  account,
  cloudEligible,
  drain,
  dropUploadsOf,
  enqueue,
  getPushedAt,
  getSyncMeta,
  inTurn,
  markCloudDeleted,
  markPushed,
  queuedOwner,
  registerPushHandler,
  type OutboxOp,
} from './outbox';

/**
 * Session cloud sync — pushes archived debriefs to the `sessions` table.
 *
 * Cloud sessions are deliberately NOT merged into the capped local archive
 * (auto-pull could evict unsynced local sessions); the debrief list shows an
 * "Institution archive" section fetched live instead. The device that ran a
 * session stays authoritative; the cloud is the durable superset.
 *
 * Cloud row ids are `<sessionId>-<endedAtIso>`: 4-char codes recycle, so the
 * bare code would collide institution-wide over time. The suffix keeps the
 * id deterministic, so a device can tell which row its copy belongs to. The
 * code in it is the one the run was first kept under (`firstId`): the device
 * can give a run another when that one has come to be another run's too, and
 * it has one row all the same. What is queued, pushed and deleted is told by
 * the row, never by the code.
 *
 * A cloud row is created once. The first push from a device inserts it;
 * every later push (a debrief amendment) updates it and never inserts, so a
 * row deleted from the archive is not put back by a device that still holds
 * the debrief. A device that never pushed the row (a JSON import) has no such
 * record and can still create it.
 */

/** Id of the `sessions` row this debrief is, or would be, stored as. */
export function sessionCloudId(a: ArchivedSession): string {
  return runIdOf(a);
}

/** What versions before rows had their own entries wrote down, by the code. */
const olderMeta = (a: ArchivedSession) => getSyncMeta('session', a.firstId ?? a.sessionId);

/**
 * True when this device has already pushed exactly this row. Entries written
 * before `cloudRowId` existed carry only a time: a push recorded after the
 * session ended was a push of this session, because a newer session with the
 * same code replaces the older one on the device when it ends.
 */
export function sessionWasPushed(a: ArchivedSession): boolean {
  if (getSyncMeta('session', sessionCloudId(a))?.pushedAtIso !== undefined) return true;
  const meta = olderMeta(a);
  if (!meta) return false;
  if (meta.cloudRowId !== undefined) return meta.cloudRowId === sessionCloudId(a);
  return meta.pushedAtIso !== undefined && meta.pushedAtIso >= a.endedAtIso;
}

/** True when this row was deleted from this device: it is not put back. */
function rowWasDeleted(a: ArchivedSession): boolean {
  const rowId = sessionCloudId(a);
  return [getSyncMeta('session', rowId), olderMeta(a)].some((meta) => meta?.cloudDeletedRowId === rowId);
}

interface PushFailure {
  ok: false;
  permanent: boolean;
  error: string;
}

function classifyError(error: { code?: string; message?: string }, id: string): PushFailure {
  const msg = error.message ?? 'unknown error';
  if (error.code === '42501' || /row-level security/i.test(msg)) {
    return {
      ok: false,
      permanent: true,
      error: `Could not push session ${id}: your account lacks the faculty role. The debrief remains on this device.`,
    };
  }
  return { ok: false, permanent: false, error: msg };
}

/** The database has no `replay` column: it has not run migration 0006. */
function lacksReplayColumn(error: { code?: string; message?: string }): boolean {
  return (error.code === 'PGRST204' || error.code === '42703') && /replay/i.test(error.message ?? '');
}

/** How long a push waits for a run this tab does not have: it may wait to be
 *  saved in another tab. After that it was deleted, or its tab closed. */
const WAIT_FOR_RUN_MS = 24 * 60 * 60 * 1000;

/** The run a queued push is of, whatever its code is by now, or undefined.
 *  Another run with the code it had is never taken for it. Of two copies of
 *  the run, the one it was queued for. */
export function sessionOf({ id, rowId, queuedAtIso }: OutboxOp): ArchivedSession | undefined {
  if (rowId !== undefined) {
    const copies = listSessions().filter((s) => sessionCloudId(s) === rowId);
    return copies.find((s) => s.sessionId === id) ?? copies[0];
  }
  // Queued by an older version, with the code only: sent when no other run
  // here had it, and it had ended by then.
  const had = listSessions().filter((s) => (s.firstId ?? s.sessionId) === id);
  return had.length === 1 && had[0].endedAtIso <= queuedAtIso ? had[0] : undefined;
}

async function pushSession(id: string, op: OutboxOp): Promise<{ ok: true } | PushFailure> {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, permanent: false, error: 'Supabase unavailable.' };
  const session = sessionOf(op);
  if (!session) {
    return {
      ok: false,
      permanent: op.rowId === undefined || Date.now() - Date.parse(op.queuedAtIso) > WAIT_FOR_RUN_MS,
      error: `Session ${id} no longer exists on this device.`,
    };
  }
  const { sessionId } = session;
  const rowId = sessionCloudId(session);
  if (session.facultyId && session.facultyId !== op.owner) {
    // Such as a backup of the run, opened here since: it says whose it is.
    return { ok: false, permanent: true, error: `Session ${sessionId} is another account's and was not uploaded under this one.` };
  }
  if (rowWasDeleted(session)) {
    return {
      ok: false,
      permanent: true,
      error: `Session ${sessionId} was deleted from the institution archive on this device and is not uploaded again. The debrief remains on this device.`,
    };
  }
  // scenario_id only when the scenario row is known to exist (FK); the frozen
  // scenario_snapshot preserves the full definition either way.
  const scenarioPushed = Boolean(getPushedAt('scenario', session.scenario.id));
  const fields = {
    scenario_id: scenarioPushed ? session.scenario.id : null,
    // Version pin (migration 0004). Only named when the run recorded one, so
    // offline runs still push to a database that has not run 0004. The
    // sessions_version_guard trigger nulls a pin that does not belong to
    // scenario_id rather than rejecting the push.
    ...(session.scenarioVersionId !== undefined
      ? { scenario_version_id: scenarioPushed ? session.scenarioVersionId : null }
      : {}),
    scenario_snapshot: session.scenario,
    // Its row says one code throughout, whatever it is here.
    sim_snapshot: session.firstId ? { ...session.snapshot, sessionId: session.firstId } : session.snapshot,
    score: session.score,
    history: session.history ?? null,
    // Never whoever is signed in by now: under another account the database
    // refuses the row, and it waits.
    faculty_id: op.owner,
    learner_names: session.learnerNames ?? [],
    session_code: session.sessionCode ?? null,
    ended_at: session.endedAtIso,
  };
  // The inputs of a session run by a case's rules (migration 0006). Only
  // named when the session has them, and left out on a second try if the
  // database has no column for them: the session is saved either way.
  const replay = session.replay !== undefined ? { replay: session.replay } : {};
  if (sessionWasPushed(session)) {
    // An amendment. Update only: if the row is gone, it stays gone.
    const update = (row: typeof fields) => supabase.from('sessions').update(row).eq('id', rowId).select('id');
    let { data, error } = await update({ ...fields, ...replay });
    if (error && lacksReplayColumn(error)) ({ data, error } = await update(fields));
    if (error) return classifyError(error, sessionId);
    if (!data || data.length === 0) {
      // No error and no row: deleted from the archive, or this account does
      // not own it. Either way this device must not create it again.
      return {
        ok: false,
        permanent: true,
        error: `Session ${sessionId} is no longer in the institution archive under this account, so the change was not uploaded. The debrief remains on this device.`,
      };
    }
  } else {
    let { error } = await supabase.from('sessions').upsert({ id: rowId, ...fields, ...replay });
    if (error && lacksReplayColumn(error)) ({ error } = await supabase.from('sessions').upsert({ id: rowId, ...fields }));
    // Deleted while this was on its way, by a tab that did not wait for it.
    // It can have landed although no answer came.
    if (rowWasDeleted(session)) await supabase.from('sessions').delete().eq('id', rowId).select('id');
    if (error) return classifyError(error, sessionId);
  }
  markPushed('session', rowId, { cloudRowId: rowId, cloudOwnerId: op.owner });
  return { ok: true };
}

registerPushHandler(
  'session',
  pushSession,
  (id, op) => {
    const session = op ? sessionOf(op) : getSession(id);
    return session && { rowId: sessionCloudId(session), owner: session.facultyId, imported: session.imported };
  },
  // Said of an upload that waits, it is said of the run: its debrief asks nobody again.
  (op, owner) => {
    const session = sessionOf(op);
    if (!session) return;
    updateSession(session.sessionId, (current) =>
      sessionCloudId(current) === sessionCloudId(session) && !current.facultyId ? { facultyId: owner } : null,
    );
  },
);

/** The account that can say this session is its own: nobody was signed in when
 *  it was started, or an older version did not write down who was, and it has
 *  not been uploaded from here, nor deleted from the archive, and no account
 *  has said so of its upload, which can still wait. */
export function mayClaim(a: ArchivedSession): string | null {
  const known = a.facultyId ?? queuedOwner('session', sessionCloudId(a));
  return known || sessionWasPushed(a) || rowWasDeleted(a) ? null : account();
}

/** `by` says that this run is theirs. The word is that account's, on this
 *  run: with another signed in by now, or another run under its code, it
 *  says nothing. */
export function claimSession(a: ArchivedSession, by: string): ArchivedSession | null {
  if (account() !== by) return null;
  let claimed = false;
  const now = updateSession(a.sessionId, (current) => {
    if (sessionCloudId(current) !== sessionCloudId(a) || mayClaim(current) !== by) return null;
    claimed = true;
    return { facultyId: by };
  });
  if (!claimed || !now) return null;
  enqueue('session', now.sessionId, by);
  void drain();
  return now;
}

// Opened with no connection, an account can pass for a faculty one until its
// role is known. What it ran is then nobody's upload, as if run signed out.
onSignedIn(() => {
  const { user, profile } = useAuthStore.getState();
  if (!user || !profile?.role || isCloudFaculty()) return;
  dropUploadsOf(user.id);
  for (const { sessionId, facultyId } of listSessions()) {
    if (facultyId === user.id) updateSession(sessionId, () => ({ facultyId: undefined }));
  }
});

export interface CloudSessionSummary {
  cloudId: string;
  title: string;
  endedAtIso: string;
  learnerNames: string[];
}

/** Light projection for the "Institution archive" list. */
export async function listCloudSessions(): Promise<CloudSessionSummary[]> {
  const supabase = getSupabase();
  if (!supabase || !cloudEligible()) return [];
  const { data, error } = await supabase
    .from('sessions')
    .select('id, scenario_snapshot->>title, ended_at, learner_names')
    .order('ended_at', { ascending: false })
    .limit(200);
  if (error || !data) return [];
  return (data as Record<string, unknown>[]).map((row) => ({
    cloudId: String(row.id),
    title: String(row.title ?? 'Untitled scenario'),
    endedAtIso: String(row.ended_at ?? ''),
    learnerNames: Array.isArray(row.learner_names) ? (row.learner_names as string[]) : [],
  }));
}

/** Full fetch for the read-only cloud debrief view. Rendered from memory only. */
export async function fetchCloudSession(cloudId: string): Promise<ArchivedSession | null> {
  const supabase = getSupabase();
  if (!supabase || !cloudEligible()) return null;
  const { data, error } = await supabase
    .from('sessions')
    .select(
      'id, scenario_snapshot, sim_snapshot, score, history, learner_names, session_code, scenario_version_id, ended_at',
    )
    .eq('id', cloudId)
    .single();
  if (error || !data) return null;
  // Asked for apart: a database that has not run migration 0006 has no
  // such column, and the session is still to be read.
  const inputs = await supabase.from('sessions').select('replay').eq('id', cloudId).maybeSingle();
  const replay = inputs.error ? null : (inputs.data as { replay?: unknown } | null)?.replay;
  const candidate = {
    sessionId: String((data.sim_snapshot as { sessionId?: string })?.sessionId ?? data.id),
    scenario: data.scenario_snapshot,
    snapshot: data.sim_snapshot,
    endedAtIso: String(data.ended_at),
    score: data.score,
    ...(data.session_code ? { sessionCode: String(data.session_code) } : {}),
    ...(typeof data.scenario_version_id === 'number'
      ? { scenarioVersionId: data.scenario_version_id }
      : {}),
    ...(data.history ? { history: data.history } : {}),
    ...(replay ? { replay } : {}),
    ...(Array.isArray(data.learner_names) && data.learner_names.length > 0
      ? { learnerNames: data.learner_names }
      : {}),
  };
  const check = validateArchivedSession(candidate);
  if (!check.ok) {
    console.warn(`Capno: cloud session ${cloudId} failed validation:`, check.errors);
    return null;
  }
  return check.session;
}

export type CloudDeleteResult =
  /** `deleted`: the row was removed. `not-found`: no row this account can see. */
  | { ok: true; outcome: 'deleted' | 'not-found' }
  /**
   * `refused`: the row is there and this account may not delete it.
   * `unavailable`: no backend, or not signed in as faculty. `error`: the
   * request failed (offline, server error) and nothing is known to have changed.
   */
  | { ok: false; reason: 'refused' | 'unavailable' | 'error'; error: string };

const SIGNED_OUT: CloudDeleteResult = {
  ok: false,
  reason: 'unavailable',
  error: 'Sign in with a faculty account to delete from the institution archive.',
};

/**
 * Delete one session from the institution archive. The database decides who
 * may (the account that ran the session, or an administrator; a hosted
 * deployment may add its own rule) and reports a refusal as "no rows, no
 * error", so the outcome is read from the rows returned and, when there are
 * none, from whether the row can still be seen.
 *
 * Needs the network: a delete is never queued. Copies on devices are not
 * touched; the row is marked so that no copy on this device, here now or
 * later, puts it back. An upload that is under way is waited for: it could
 * land after the delete.
 */
export async function deleteCloudSession(cloudId: string): Promise<CloudDeleteResult> {
  const supabase = getSupabase();
  const as = account();
  if (!supabase || !as) return SIGNED_OUT;
  try {
    return await inTurn(async () => (account() === as ? deleteRow(supabase, cloudId) : SIGNED_OUT));
  } catch (e) {
    return { ok: false, reason: 'error', error: e instanceof Error ? e.message : 'unknown error' };
  }
}

async function deleteRow(supabase: SupabaseClient, cloudId: string): Promise<CloudDeleteResult> {
  const { data, error } = await supabase.from('sessions').delete().eq('id', cloudId).select('id');
  if (error) return { ok: false, reason: 'error', error: error.message ?? 'unknown error' };
  if (data && data.length > 0) {
    // Whether or not a copy is seen here: one can wait to be saved in
    // another tab.
    markCloudDeleted('session', cloudId);
    return { ok: true, outcome: 'deleted' };
  }
  const still = await supabase.from('sessions').select('id').eq('id', cloudId).maybeSingle();
  if (still.error) {
    return { ok: false, reason: 'error', error: still.error.message ?? 'unknown error' };
  }
  if (still.data) {
    return {
      ok: false,
      reason: 'refused',
      error: 'This account is not allowed to delete that session.',
    };
  }
  return { ok: true, outcome: 'not-found' };
}
