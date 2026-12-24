'use client';

import type { SupabaseClient } from '@supabase/supabase-js';
import { validateScenario, parseScenario } from '../engine/schema';
import type { Scenario } from '../engine/types';
import {
  getCustomScenario,
  getVersionHistory,
  saveCustomScenario,
} from '../scenarios/customStore';
import { scenarioPrint } from '../store/keptRun';
import { getSupabase } from '../sync/supabase';
import {
  account,
  cloudEligible,
  drain,
  enqueue,
  inTurn,
  isCloudScenarioStatus,
  isQueued,
  markPushed,
  registerPushHandler,
  waitsForOther,
  type CloudScenarioStatus,
  type SyncMetaPatch,
} from './outbox';

/**
 * Scenario cloud sync — mirrors the local head+history model onto the
 * `scenarios` (upsert head) and `scenario_versions` (append) tables.
 *
 * Pulls are on-view and validated with the same zod schema as file imports:
 * never trust the cloud more than a local file. Conflicts are last-writer-
 * wins by timestamp; the losing head is preserved in the local version
 * history (both sides are append-only, so LWW cannot destroy work). A
 * `published` cloud head wins exact timestamp ties — a stale device must not
 * silently demote an approved scenario.
 *
 * Review state (`scenarios.status`, `approved_version_id`) is owned by the
 * database trigger `scenarios_review_guard` (db/migrations/0004). The head
 * upsert deliberately never names `status` or `approved_*`: an unchanged
 * client keeps working, and editing a published head demotes it to a draft
 * server-side. Approval is a separate explicit update (`approveScenario`).
 */

interface PushFailure {
  ok: false;
  permanent: boolean;
  error: string;
}

/** Shown when the database refuses an approval (errcode 42501). */
export const APPROVAL_DENIED_MESSAGE =
  "Your account can't approve scenarios in this organization";

function classifyError(
  error: { code?: string; message?: string },
  scenarioId: string,
  permanentMessage = `Could not push "${scenarioId}": your account lacks the faculty role, or this scenario id is owned by another faculty member. It remains saved on this device.`,
): PushFailure {
  const msg = error.message ?? 'unknown error';
  if (error.code === '42501' || /row-level security/i.test(msg)) {
    return { ok: false, permanent: true, error: permanentMessage };
  }
  return { ok: false, permanent: false, error: msg };
}

async function pushScenarioById(
  id: string,
  { owner }: { owner?: string },
): Promise<{ ok: true; versionId: number } | PushFailure> {
  const supabase = getSupabase();
  const head = getVersionHistory(id)[0];
  const scenario = head?.scenario ?? getCustomScenario(id);
  if (!supabase) return { ok: false, permanent: false, error: 'Supabase unavailable.' };
  if (!scenario) {
    // Deleted locally since it was queued — nothing to push.
    return { ok: false, permanent: true, error: `Scenario "${id}" no longer exists locally.` };
  }
  // Never name status / approved_* here (see module comment).
  const { error } = await supabase.from('scenarios').upsert({
    id: scenario.id,
    title: scenario.title,
    definition: scenario,
    owner_id: owner,
    updated_at: new Date().toISOString(),
  });
  if (error) return classifyError(error, id);
  const { data: version, error: versionError } = await supabase
    .from('scenario_versions')
    .insert({
      scenario_id: scenario.id,
      version: scenario.version,
      definition: scenario,
      saved_by: owner,
    })
    .select('id')
    .single();
  if (versionError) return classifyError(versionError, id);
  const versionId = Number(version.id);
  // The trigger may have demoted a published head we just edited; read back
  // the review state so the editor pill is right. Failure here (e.g. a
  // self-hosted DB without migration 0004) only leaves the state unknown.
  const { data: headRow } = await supabase
    .from('scenarios')
    .select('status')
    .eq('id', scenario.id)
    .maybeSingle();
  markPushed('scenario', id, {
    cloudOwnerId: owner,
    cloudVersionId: versionId,
    pushedSavedAtIso: head?.savedAtIso,
    pushedPrint: scenarioPrint(scenario),
    cloudStatus: isCloudScenarioStatus(headRow?.status) ? headRow.status : undefined,
  });
  return { ok: true, versionId };
}

registerPushHandler('scenario', pushScenarioById);

const ID_LOOKUP_TIMEOUT_MS = 4000;

/**
 * Which of `candidates` are already scenario ids in the cloud — in any
 * organization, since ids are unique across the whole database and row-level
 * security hides other organizations' rows from a plain select. Answered by
 * the `scenario_ids_taken` function (db/migrations/0005).
 *
 * Null means "could not tell": not signed in as faculty, offline, slow, or a
 * database without the function. Callers then save as before, and a refused
 * push is still reported.
 */
export async function cloudTakenScenarioIds(candidates: string[]): Promise<ReadonlySet<string> | null> {
  const supabase = getSupabase();
  if (!supabase || !cloudEligible() || candidates.length === 0) return null;
  try {
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), ID_LOOKUP_TIMEOUT_MS));
    const answer = await Promise.race([supabase.rpc('scenario_ids_taken', { candidates }), timeout]);
    if (!answer || answer.error || !Array.isArray(answer.data)) return null;
    return new Set(answer.data.filter((id: unknown): id is string => typeof id === 'string'));
  } catch {
    return null;
  }
}

export interface CloudScenario {
  scenario: Scenario;
  updatedAtIso: string;
  /** Review state of the cloud head; absent when the row predates migration 0004. */
  status?: CloudScenarioStatus;
  /** Pinned version when `status` is 'published'. */
  approvedVersionId?: number;
  /** The account whose case it is. */
  ownerId?: string;
}

/** Fetch all scenarios visible to this account; invalid definitions are skipped. */
export async function pullScenarios(): Promise<CloudScenario[]> {
  const supabase = getSupabase();
  if (!supabase || !cloudEligible()) return [];
  const { data, error } = await supabase
    .from('scenarios')
    .select('id, definition, updated_at, status, approved_version_id, owner_id');
  if (error || !data) return [];
  const valid: CloudScenario[] = [];
  for (const row of data) {
    const check = validateScenario(row.definition);
    if (!check.ok) {
      console.warn(`Capno: skipping invalid cloud scenario "${row.id}":`, check.errors);
      continue;
    }
    const entry: CloudScenario = {
      scenario: parseScenario(row.definition),
      updatedAtIso: row.updated_at,
    };
    if (isCloudScenarioStatus(row.status)) entry.status = row.status;
    if (typeof row.approved_version_id === 'number') {
      entry.approvedVersionId = row.approved_version_id;
    }
    if (typeof row.owner_id === 'string') entry.ownerId = row.owner_id;
    valid.push(entry);
  }
  return valid;
}

/** What the sync meta should remember about a cloud head the local head now equals. */
function metaFor(pulled: CloudScenario, headSavedAtIso: string | undefined): SyncMetaPatch {
  const patch: SyncMetaPatch = { cloudStatus: pulled.status, ...(pulled.ownerId ? { cloudOwnerId: pulled.ownerId } : {}) };
  // Only a published head tells us which version row it equals (the trigger
  // guarantees approved_version_id matches the head). Drafts keep whatever
  // version id a previous push recorded, if the head is unchanged.
  if (pulled.status === 'published' && pulled.approvedVersionId !== undefined) {
    patch.cloudVersionId = pulled.approvedVersionId;
    patch.pushedSavedAtIso = headSavedAtIso;
    patch.pushedPrint = scenarioPrint(pulled.scenario);
  }
  return patch;
}

/**
 * Merge pulled scenarios into local storage. Newer side wins the head;
 * a replaced local head survives in the local version history. Local-only
 * newer edits are re-queued for push. A published cloud head wins ties.
 */
export function mergeCloudScenarios(pulled: CloudScenario[]): { updated: number } {
  let updated = 0;
  for (const entry of pulled) {
    const { scenario, updatedAtIso } = entry;
    const localHead = getVersionHistory(scenario.id)[0];
    const adopt = (): void => {
      if (saveCustomScenario(scenario).ok) {
        markPushed('scenario', scenario.id, metaFor(entry, getVersionHistory(scenario.id)[0]?.savedAtIso));
        updated += 1;
      }
    };
    if (!localHead) {
      adopt();
      continue;
    }
    if (JSON.stringify(localHead.scenario) === JSON.stringify(scenario)) {
      markPushed('scenario', scenario.id, metaFor(entry, localHead.savedAtIso));
      continue;
    }
    const cloudNewer = updatedAtIso > localHead.savedAtIso;
    const publishedTie = updatedAtIso === localHead.savedAtIso && entry.status === 'published';
    if (cloudNewer || publishedTie) {
      adopt();
    } else {
      // Local head is newer than the cloud — push it. One queued already is
      // on its way: this is no change of it, to be pushed once more.
      if (!isQueued('scenario', scenario.id)) enqueue('scenario', scenario.id);
    }
  }
  return { updated };
}

export type ApproveResult = { ok: true; versionId: number } | PushFailure;

const SIGNED_OUT: PushFailure = { ok: false, permanent: false, error: 'Sign in with a faculty account to approve.' };

/**
 * Approve and publish the local head of a scenario: push it (so a version row
 * equal to the head exists), then pin that version as approved. The database
 * trigger checks the approver's permission and the pin; a refusal comes back
 * as a permanent failure carrying APPROVAL_DENIED_MESSAGE. An upload under way
 * is waited for: landing after the approval it would undo it.
 */
export async function approveScenario(id: string): Promise<ApproveResult> {
  const supabase = getSupabase();
  const as = account();
  if (!supabase || !as) return SIGNED_OUT;
  const asked = getVersionHistory(id)[0]?.savedAtIso;
  const approve = async (): Promise<ApproveResult> => {
    if (account() !== as) return SIGNED_OUT;
    if (waitsForOther(id)) {
      return { ok: false, permanent: false, error: 'it has changes that wait to be uploaded by the account that made them.' };
    }
    // Only what was on screen when it was asked for is approved.
    if (getVersionHistory(id)[0]?.savedAtIso !== asked) {
      return { ok: false, permanent: false, error: 'the case was saved again meanwhile. Approve it once more.' };
    }
    return approveHead(supabase, id, as);
  };
  try {
    return await inTurn(approve, () => {
      enqueue('scenario', id, as);
      void drain();
    });
  } catch (e) {
    return { ok: false, permanent: false, error: e instanceof Error ? e.message : 'unknown error' };
  }
}

async function approveHead(supabase: SupabaseClient, id: string, owner: string): Promise<ApproveResult> {
  const pushed = await pushScenarioById(id, { owner });
  if (!pushed.ok) return pushed;
  const { data, error } = await supabase
    .from('scenarios')
    .update({ status: 'published', approved_version_id: pushed.versionId })
    .eq('id', id)
    .select('status');
  if (error) return classifyError(error, id, APPROVAL_DENIED_MESSAGE);
  // RLS filters rows it will not let us update instead of erroring.
  if (!data || data.length === 0) {
    return { ok: false, permanent: true, error: APPROVAL_DENIED_MESSAGE };
  }
  markPushed('scenario', id, { cloudStatus: 'published', cloudVersionId: pushed.versionId });
  return { ok: true, versionId: pushed.versionId };
}

/**
 * Refresh the remembered review state of one scenario from the cloud (editor
 * on open). Returns the status, or null when unknown / not eligible.
 */
export async function refreshScenarioStatus(id: string): Promise<CloudScenarioStatus | null> {
  const supabase = getSupabase();
  if (!supabase || !cloudEligible()) return null;
  const { data, error } = await supabase
    .from('scenarios')
    .select('status')
    .eq('id', id)
    .maybeSingle();
  if (error || !data || !isCloudScenarioStatus(data.status)) return null;
  markPushed('scenario', id, { cloudStatus: data.status });
  return data.status;
}
