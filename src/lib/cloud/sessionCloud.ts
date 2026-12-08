'use client';

import type { ArchivedSession } from '../engine/types';
import { getSession, listSessions } from '../store/sessionArchive';
import { validateArchivedSession } from '../store/sessionExport';
import { getSupabase } from '../sync/supabase';
import { useAuthStore } from './authStore';
import {
  cloudEligible,
  getPushedAt,
  getSyncMeta,
  markCloudDeleted,
  markPushed,
  registerPushHandler,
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
 * id deterministic, so a device can tell which row its copy belongs to.
 *
 * A cloud row is created once. The first push from a device inserts it;
 * every later push (a debrief amendment) updates it and never inserts, so a
 * row deleted from the archive is not put back by a device that still holds
 * the debrief. A device that never pushed the row (a JSON import) has no such
 * record and can still create it.
 */

/** Id of the `sessions` row this debrief is, or would be, stored as. */
export function sessionCloudId(a: ArchivedSession): string {
  return `${a.sessionId}-${a.endedAtIso}`;
}

/**
 * True when this device has already pushed exactly this row. Entries written
 * before `cloudRowId` existed carry only a time: a push recorded after the
 * session ended was a push of this session, because a newer session with the
 * same code replaces the older one on the device when it ends.
 */
export function sessionWasPushed(a: ArchivedSession): boolean {
  const meta = getSyncMeta('session', a.sessionId);
  if (!meta) return false;
  if (meta.cloudRowId !== undefined) return meta.cloudRowId === sessionCloudId(a);
  return meta.pushedAtIso !== undefined && meta.pushedAtIso >= a.endedAtIso;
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

async function pushSessionById(sessionId: string): Promise<{ ok: true } | PushFailure> {
  const supabase = getSupabase();
  const session = getSession(sessionId);
  if (!supabase) return { ok: false, permanent: false, error: 'Supabase unavailable.' };
  if (!session) {
    return {
      ok: false,
      permanent: true,
      error: `Session ${sessionId} no longer exists on this device.`,
    };
  }
  const rowId = sessionCloudId(session);
  if (getSyncMeta('session', sessionId)?.cloudDeletedRowId === rowId) {
    return {
      ok: false,
      permanent: true,
      error: `Session ${sessionId} was deleted from the institution archive on this device and is not uploaded again. The debrief remains on this device.`,
    };
  }
  const uid = useAuthStore.getState().user?.id;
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
    sim_snapshot: session.snapshot,
    score: session.score,
    history: session.history ?? null,
    faculty_id: uid,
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
    if (error) return classifyError(error, sessionId);
  }
  markPushed('session', sessionId, { cloudRowId: rowId });
  return { ok: true };
}

registerPushHandler('session', pushSessionById);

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

/**
 * Delete one session from the institution archive. The database decides who
 * may (the account that ran the session, or an administrator; a hosted
 * deployment may add its own rule) and reports a refusal as "no rows, no
 * error", so the outcome is read from the rows returned and, when there are
 * none, from whether the row can still be seen.
 *
 * Needs the network: a delete is never queued. Copies on devices are not
 * touched; a copy on this device is marked so it is not uploaded again.
 */
export async function deleteCloudSession(cloudId: string): Promise<CloudDeleteResult> {
  const supabase = getSupabase();
  if (!supabase || !cloudEligible()) {
    return {
      ok: false,
      reason: 'unavailable',
      error: 'Sign in with a faculty account to delete from the institution archive.',
    };
  }
  try {
    const { data, error } = await supabase.from('sessions').delete().eq('id', cloudId).select('id');
    if (error) return { ok: false, reason: 'error', error: error.message ?? 'unknown error' };
    if (data && data.length > 0) {
      for (const local of listSessions()) {
        if (sessionCloudId(local) === cloudId) markCloudDeleted('session', local.sessionId, cloudId);
      }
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
  } catch (e) {
    return { ok: false, reason: 'error', error: e instanceof Error ? e.message : 'unknown error' };
  }
}
