'use client';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { ArchivedSession } from '../engine/types';
import { runIdOf } from '../store/archiveStorage';
import { getSession, listSessions, updateSession } from '../store/sessionArchive';
import { validateArchivedSession } from '../store/sessionExport';
import { getSupabase, supabaseConfigured } from '../sync/supabase';
import { isCloudFaculty, onSignedIn, useAuthStore } from './authStore';
import {
  account,
  cloudEligible,
  doneWith,
  drain,
  dropUploadsOf,
  enqueue,
  forgetPrints,
  getPushedAt,
  getSyncMeta,
  inTurn,
  isQueued,
  markCloudDeleted,
  knownPrints,
  markPushed,
  noteArchived,
  noteRefused,
  noteSent,
  queuedOwner,
  registerPushHandler,
  waitingFor,
  waitsAfterTry,
  waitsForOwner,
  type NotUploaded,
  type OutboxOp,
} from './outbox';
import { programLabel } from './programLabel';
import { askPrograms, notePrograms, programsOf } from './programs';
import { printOfRow } from './sessionPrint';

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
 * A cloud row is created once. The first push from a device inserts it, and
 * only where there is none: a copy that is there already can say more than
 * this one, and is replaced only when somebody has said so (`replaceArchived`).
 * It is this device's own when it says what this device sent, and no answer
 * was heard.
 * Every later push (a debrief amendment) updates it, by itself while the
 * archive still says what it said when this copy and it were last the same:
 * one changed from another device since is not written over. That this device
 * once uploaded it says nothing of that. It never inserts, so a
 * row deleted from the archive is not put back by a device that still holds
 * the debrief. A device that never pushed the row (a JSON import) has no such
 * record and can still create it.
 *
 * Where the institution's database has programs, that first push names the
 * one the session was started for (`ArchivedSession.program`), and is made
 * only while the instructor still has access to it. With no program written
 * down it is not made, and none is worked out from those the instructor is
 * in by now: the session stays on the device, which says "Not uploaded".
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
  /** Said of a first upload that is given up. */
  notUploaded?: NotUploaded;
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

/** A `sessions` row as read. `org_id`: only where there are programs. */
type CloudRow = Record<string, unknown> & { faculty_id?: unknown; org_id?: unknown };

const readRow = async (supabase: SupabaseClient, rowId: string) => {
  const { data, error } = await supabase.from('sessions').select('*').eq('id', rowId).maybeSingle();
  return { row: data as CloudRow | null, error };
};

/** The same, where "no such row" is to be relied on. Asked after the sign-in
 *  has run out, the database answers with nothing and no error: so nothing
 *  counts only when the account can read its own profile, and is then asked
 *  for once more, as in `askPrograms`. */
async function readSurely(
  supabase: SupabaseClient,
  rowId: string,
  as: string,
): Promise<{ row: CloudRow | null; error: { code?: string; message: string } | null }> {
  const first = await readRow(supabase, rowId);
  if (first.row || first.error) return first;
  const { data, error } = await supabase.from('profiles').select('id').eq('id', as).maybeSingle();
  if (error || !data) return { row: null, error: error ?? { message: 'The institution did not answer as this account.' } };
  return readRow(supabase, rowId);
}

/** What a row says, whoever sends it. */
const saidOf = (session: ArchivedSession) => ({
  scenario_snapshot: session.scenario,
  // Its row says one code throughout, whatever it is here.
  sim_snapshot: session.firstId ? { ...session.snapshot, sessionId: session.firstId } : session.snapshot,
  score: session.score,
  history: session.history ?? null,
  learner_names: session.learnerNames ?? [],
  session_code: session.sessionCode ?? null,
  ended_at: session.endedAtIso,
});

/** Where the first upload of a session goes. */
type Destination =
  /** `program` is absent on a database that has none. */
  | { to: 'insert'; program?: string }
  /** It is there already. */
  | { to: 'there'; row: CloudRow }
  | PushFailure;

async function destination(supabase: SupabaseClient, session: ArchivedSession, owner: string): Promise<Destination> {
  const { sessionId, program } = session;
  const known = await askPrograms(owner);
  const later = (error: string): PushFailure => ({ ok: false, permanent: false, error });
  if (known.kind === 'unknown') return later('The institution could not be asked which programs this account is in.');
  if (known.kind === 'none') {
    // Run for a program, so of another database than this one.
    if (program) return later('The institution’s programs could not be read.');
    return { to: 'insert' };
  }
  notePrograms(owner, known);
  if (program && known.programs.some((p) => p.id === program.id)) return { to: 'insert', program: program.id };
  // Not to be sent. It can have landed already, though, and is then this
  // account's to change, as any session that was uploaded.
  const { row, error } = await readSurely(supabase, sessionCloudId(session), owner);
  if (error) return later(error.message);
  if (row && row.faculty_id === owner && (!program || row.org_id === program.id)) return { to: 'there', row };
  return {
    ok: false,
    permanent: true,
    notUploaded: program ? 'ended' : 'no-program',
    error: program
      ? `Session ${sessionId} was not uploaded: your account no longer has access to ${programLabel(program)}. The debrief remains on this device.`
      : `Session ${sessionId} was not uploaded: which program it was run for is not known. The debrief remains on this device.`,
  };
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

/** It waits: with nothing written down of it, it could be sent again over what
 *  has come to the archive since. */
const NO_ROOM: PushFailure = { ok: false, permanent: false, error: 'This device has no room to write down what is sent.' };

/** PostgreSQL's word that there is a row with this id. */
const ROW_IS_THERE = '23505';

function fieldsOf(session: ArchivedSession, owner: string | undefined) {
  // scenario_id only when the scenario row is known to exist (FK); the frozen
  // scenario_snapshot preserves the full definition either way.
  const scenarioPushed = Boolean(getPushedAt('scenario', session.scenario.id));
  return {
    scenario_id: scenarioPushed ? session.scenario.id : null,
    // Version pin (migration 0004). Only named when the run recorded one, so
    // offline runs still push to a database that has not run 0004. The
    // sessions_version_guard trigger nulls a pin that does not belong to
    // scenario_id rather than rejecting the push.
    ...(session.scenarioVersionId !== undefined
      ? { scenario_version_id: scenarioPushed ? session.scenarioVersionId : null }
      : {}),
    ...saidOf(session),
    // Never whoever is signed in by now: under another account the database
    // refuses the row, and it waits.
    faculty_id: owner,
  };
}

/** The inputs of a session run by a case's rules (migration 0006). Only
 *  named when the session has them, and left out on a second try if the
 *  database has no column for them: the session is saved either way. */
const replayOf = (session: ArchivedSession) => (session.replay !== undefined ? { replay: session.replay } : {});

async function updateRow(supabase: SupabaseClient, rowId: string, session: ArchivedSession, fields: ReturnType<typeof fieldsOf>) {
  const update = (row: typeof fields) => supabase.from('sessions').update(row).eq('id', rowId).select('id');
  const answer = await update({ ...fields, ...replayOf(session) });
  return answer.error && lacksReplayColumn(answer.error) ? update(fields) : answer;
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
  const fields = fieldsOf(session, op.owner);
  const print = printOfRow(fields);
  const landed = () => {
    markPushed('session', rowId, { cloudRowId: rowId, cloudOwnerId: op.owner, notUploaded: undefined });
    return { ok: true } as const;
  };
  /** The answer to what was sent is heard. If its turn was taken meanwhile,
   *  another tab has sent since, and the row says which of the two was last. */
  const heard = async () => {
    const known = knownPrints(rowId, session.imported);
    if (known.includes(print)) noteArchived(rowId, print, session.imported);
    else {
      const { row } = await readRow(supabase, rowId);
      const there = row && printOfRow(row);
      if (there && (there === print || known.includes(there))) noteArchived(rowId, there, session.imported);
    }
    return landed();
  };
  const gone = {
    ok: false,
    permanent: true,
    notUploaded: 'changes-kept',
    error: `Session ${sessionId} is no longer in the institution archive under this account, so the change was not uploaded. The debrief remains on this device.`,
  } as const;
  /** Refused for good, it is said: the changes are on this device only. */
  const kept = (error: { code?: string; message?: string }): PushFailure => {
    const failure = classifyError(error, sessionId);
    return failure.permanent ? { ...failure, notUploaded: 'changes-kept' } : failure;
  };
  /** In place. If the row is gone, it stays gone. */
  const change = async (): Promise<{ ok: true } | PushFailure> => {
    const { data, error } = await updateRow(supabase, rowId, session, fields);
    if (error?.code) noteRefused(rowId, print, session.imported);
    if (error) return kept(error);
    // No error and no row: deleted from the archive, or this account does
    // not own it. Either way this device must not create it again.
    return data && data.length > 0 ? heard() : gone;
  };
  // Before what is sent now is added to it.
  // Of two copies of the run that came the same way, it was known for one.
  const copies = listSessions().filter((s) => sessionCloudId(s) === rowId && Boolean(s.imported) === Boolean(session.imported));
  const known = copies.length > 1 ? [] : knownPrints(rowId, session.imported);
  /** There is a row. It is written over only if it is one this copy comes from. */
  const meet = async (row: CloudRow | null): Promise<{ ok: true } | PushFailure> => {
    if (!row || row.faculty_id !== op.owner || (session.program && row.org_id !== undefined && row.org_id !== session.program.id)) {
      return {
        ok: false,
        permanent: true,
        notUploaded: 'refused',
        error: `Session ${sessionId} was not uploaded: the institution archive has it, and not as this account's. The debrief remains on this device.`,
      };
    }
    const there = printOfRow(row);
    if (there === print) {
      noteArchived(rowId, print, session.imported);
      return landed();
    }
    if (known.includes(there)) {
      return noteSent(rowId, print, session.imported, there) ? change() : NO_ROOM;
    }
    // From here on it takes somebody's word, also if the archive comes to say
    // again what it said before. Until that is written down it is compared again.
    if (!forgetPrints(rowId)) return NO_ROOM;
    return {
      ok: false,
      permanent: true,
      notUploaded: 'differs',
      error: `Session ${sessionId} was not uploaded: the institution archive has a copy that differs, and it was not replaced. The debrief remains on this device.`,
    };
  };
  if (sessionWasPushed(session)) {
    const { row, error } = await readSurely(supabase, rowId, op.owner ?? '');
    if (error) return kept(error);
    // Nothing is written that was not compared with a row.
    return row && row.faculty_id === op.owner ? meet(row) : gone;
  }

  const goes = await destination(supabase, session, op.owner ?? '');
  if ('ok' in goes) return goes;
  if (goes.to === 'there') return meet(goes.row);

  if (!noteSent(rowId, print, session.imported)) return NO_ROOM;
  // Named on every try: what is not named is not to be filled in.
  const first = { id: rowId, ...fields, ...(goes.program ? { org_id: goes.program } : {}) };
  let { error } = await supabase.from('sessions').insert({ ...first, ...replayOf(session) });
  if (error && lacksReplayColumn(error)) ({ error } = await supabase.from('sessions').insert(first));
  // Deleted while this was on its way, by a tab that did not wait for it.
  // It can have landed although no answer came.
  if (rowWasDeleted(session)) {
    await supabase.from('sessions').delete().eq('id', rowId).select('id');
    if (error?.code === ROW_IS_THERE) return { ok: false, permanent: true, error: `Session ${sessionId} was deleted from the institution archive on this device.` };
  }
  if (error?.code === ROW_IS_THERE) {
    // This one did not land. `known` has those before it.
    noteRefused(rowId, print, session.imported);
    const read = await readSurely(supabase, rowId, op.owner ?? '');
    return read.error ? { ok: false, permanent: false, error: read.error.message } : meet(read.row);
  }
  if (error) {
    if (error.code) noteRefused(rowId, print, session.imported);
    const failure = classifyError(error, sessionId);
    if (!failure.permanent) return failure;
    const why = `Session ${sessionId} was not uploaded: ${session.program && programLabel(session.program)} refused it under this account. The debrief remains on this device.`;
    return { ...failure, notUploaded: 'refused', ...(goes.program ? { error: why } : {}) };
  }
  return heard();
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
 *  has said so of its upload, which can still wait. Not where there are
 *  programs: whose it is does not say which of them it was run for. */
export function mayClaim(a: ArchivedSession): string | null {
  const known = a.facultyId ?? queuedOwner('session', sessionCloudId(a));
  if (known || sessionWasPushed(a) || rowWasDeleted(a)) return null;
  const as = account();
  return programsOf(as).kind === 'programs' ? null : as;
}

/**
 * Whether a session's upload is outstanding, and why, for its debrief to say.
 * `waits`: tried, and to be tried again by itself. `unclaimed`: left waiting
 * by an older version, and sent once somebody says it is theirs, not before.
 * `changes-wait`: uploaded, and changes made since wait after a try.
 * `unheard`: nothing here says it ever arrived. Null when there is nothing to say: it is uploaded, on
 * its way, or not for an institution.
 */
export type UploadState = NotUploaded | 'waits' | 'changes-wait' | 'unclaimed' | 'unheard' | null;

export function uploadState(a: ArchivedSession): UploadState {
  if (!supabaseConfigured() || rowWasDeleted(a)) return null;
  const rowId = sessionCloudId(a);
  if (sessionWasPushed(a)) {
    if (waitsAfterTry('session', rowId)) return 'changes-wait';
    if (isQueued('session', rowId)) return null;
    // Why its first upload once failed is over, now that it is there.
    const since = getSyncMeta('session', rowId)?.notUploaded;
    return since === 'differs' || since === 'changes-kept' ? since : null;
  }
  if (waitsAfterTry('session', rowId)) return 'waits';
  if (waitsForOwner('session', rowId)) return 'unclaimed';
  if (isQueued('session', rowId)) return null;
  const why = getSyncMeta('session', rowId)?.notUploaded;
  if (why) return why;
  // A backup's session can have been uploaded where it was run.
  if (a.facultyId) return a.imported ? null : 'unheard';
  return programsOf(account()).kind === 'programs' ? 'no-program' : null;
}

/** Whether a first upload of it can go nowhere, whoever says it is theirs:
 *  there are programs, and none is written down for it. One an older version
 *  sent can have arrived with no answer heard: that can be looked up
 *  (`lookUp`). */
export function canOnlyCheck(a: ArchivedSession): boolean {
  return !a.program && !sessionWasPushed(a) && programsOf(account()).kind === 'programs';
}

/** `other`: there, as another account's or in another program. `none`: no
 *  such row that this account can see. `unknown`: no answer to go by, which is
 *  not `none`. */
export type LookedUp = 'found' | 'other' | 'none' | 'unknown';

/** The same, and what the row says where it is `found`. */
async function look(a: ArchivedSession, by: string): Promise<{ is: LookedUp; print?: string }> {
  const supabase = getSupabase();
  if (!supabase) return { is: 'unknown' };
  if (account() !== by) return { is: 'unknown' };
  try {
    const { row, error } = await readSurely(supabase, sessionCloudId(a), by);
    if (error || account() !== by) return { is: 'unknown' };
    if (!row) return { is: 'none' };
    if (row.faculty_id !== by || (a.program && row.org_id !== undefined && row.org_id !== a.program.id)) return { is: 'other' };
    return { is: 'found', print: printOfRow(row) };
  } catch {
    return { is: 'unknown' };
  }
}

/** Whether this run is in the institution archive, as `by` sees it. It only
 *  reads: the row, this copy, and what waits stay as they are. */
export const lookUp = async (a: ArchivedSession, by: string): Promise<LookedUp> => (await look(a, by)).is;

/** This run as it is on the device now. Its short code can be another's. */
function asItIsHere(a: ArchivedSession): ArchivedSession | undefined {
  const now = getSession(a.sessionId);
  return now && sessionCloudId(now) === sessionCloudId(a) && now.program?.id === a.program?.id ? now : undefined;
}

/** What somebody was asked about: this copy, and the archive's. */
export interface Compared {
  is: LookedUp | 'same';
  here: ArchivedSession;
  by: string;
  print?: string;
}

/** Looks before an upload somebody asks for. Null when the run is not here. */
export async function compareArchived(a: ArchivedSession, by: string): Promise<Compared | null> {
  const here = asItIsHere(a);
  if (!here) return null;
  const { is, print } = await look(here, by);
  return { is: print !== undefined && print === printOfRow(saidOf(here)) ? 'same' : is, here, by, print };
}

/** Whether what was asked about is still so on this device. */
export function stillHere({ here, by }: Compared): boolean {
  const now = asItIsHere(here);
  return (
    account() === by &&
    now !== undefined &&
    (now.facultyId ?? by) === by &&
    now.facultyId === here.facultyId &&
    printOfRow(saidOf(now)) === printOfRow(saidOf(here))
  );
}

/** The archive has it, as this copy or in its place: it is this account's, and
 *  what waited of it is done with. */
function settled({ here, by }: Compared, waited: string[]): void {
  const rowId = sessionCloudId(here);
  markPushed('session', rowId, { cloudRowId: rowId, cloudOwnerId: by, notUploaded: undefined });
  noteArchived(rowId, printOfRow(saidOf(here)), here.imported);
  updateSession(here.sessionId, (now) => (sessionCloudId(now) === rowId && !now.facultyId ? { facultyId: by } : null));
  doneWith(waited);
}

/** The archive was found to say what this copy says: there is nothing to send. */
export function noteSame(compared: Compared): boolean {
  if (compared.is !== 'same' || !stillHere(compared)) return false;
  settled(compared, waitingFor('session', sessionCloudId(compared.here), compared.by));
  return true;
}

/** One uploaded before anything was written down of what the archive says: its
 *  next change would be asked about. Opened, it is looked at while the two are
 *  the same, and that is written down. Nothing is sent. */
export async function learnArchived(a: ArchivedSession): Promise<void> {
  const by = account();
  const rowId = sessionCloudId(a);
  const wanted = () => sessionWasPushed(a) && !isQueued('session', rowId) && knownPrints(rowId, a.imported).length === 0;
  if (!by || a.facultyId !== by || !wanted()) return;
  const compared = await compareArchived(a, by);
  // Changed here meanwhile, it still comes from what was compared.
  if (compared?.is === 'same' && compared.print && asItIsHere(a) && knownPrints(rowId, a.imported).length === 0)
    noteArchived(rowId, compared.print, compared.here.imported);
}

/** `changed`: this copy, the archive's, or the account is not what was asked
 *  about. `gone`: the archive has it no more. `unknown`: no clear answer. */
export type Replaced = 'replaced' | 'changed' | 'gone' | 'unknown';

/**
 * Somebody has said that this copy is to replace the archive's, having been
 * told that there is one. It is done now or not at all: nothing is queued, so
 * the word is never used later, on something else. It changes the row that was
 * looked at and creates none.
 */
export async function replaceArchived(compared: Compared): Promise<Replaced> {
  const { here, by } = compared;
  const supabase = getSupabase();
  if (!supabase || compared.is !== 'found') return 'unknown';
  const rowId = sessionCloudId(here);
  try {
    return await inTurn(async () => {
      if (!stillHere(compared)) return 'changed';
      const now = await look(here, by);
      if (now.is === 'unknown') return 'unknown';
      if (now.is === 'none') return 'gone';
      if (now.is !== 'found' || now.print !== compared.print || !stillHere(compared)) return 'changed';
      const waited = waitingFor('session', rowId, by);
      const fields = fieldsOf(here, by);
      if (!noteSent(rowId, printOfRow(fields), here.imported)) return 'unknown';
      const { data, error } = await updateRow(supabase, rowId, here, fields);
      if (error?.code) noteRefused(rowId, printOfRow(fields), here.imported);
      if (error) return 'unknown';
      if (!data || data.length === 0) return 'gone';
      settled(compared, waited);
      return 'replaced';
    });
  } catch {
    return 'unknown';
  }
}

/** The instructor asks for it to be tried again: it goes where it would have
 *  gone, or nowhere. False when it is not theirs to ask. */
export function uploadAgain(a: ArchivedSession): boolean {
  const as = account();
  if (!as || a.facultyId !== as || asItIsHere(a)?.facultyId !== as) return false;
  enqueue('session', a.sessionId, as);
  void drain();
  return true;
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
    if (facultyId === user.id) updateSession(sessionId, () => ({ facultyId: undefined, program: undefined }));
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
