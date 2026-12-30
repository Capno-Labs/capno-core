'use client';

import { create } from 'zustand';
import type { SessionProgram } from '../engine/types';
import { getSupabase } from '../sync/supabase';
import { onSignedIn, useAuthStore } from './authStore';
import { account, uploadsAs } from './outbox';

/**
 * The programs an instructor's account runs sessions for, where the
 * institution's database has programs (`org_members`). One set up from
 * `db/schema.sql` has none, and nothing here changes how it is used.
 *
 * A session is uploaded to the program that was on the screen when it was
 * started, which is written down then (`ArchivedSession.program`), or
 * nowhere. What this module knows later is only ever used to ask whether the
 * account still has access to that one: never to find one for a session that
 * has none.
 */

export type Known =
  /** Not asked yet, or no answer. */
  | { kind: 'unknown' }
  /** The database has no programs: its `sessions` have no column for one. */
  | { kind: 'none' }
  | { kind: 'programs'; programs: SessionProgram[] };

const UNKNOWN: Known = { kind: 'unknown' };

/** What the database last said, by account: a lab with no connection can
 *  start a session too. */
const KEY = 'capno:programs:v1';
/** What the run on this tab's screen is for (`Choice`). The tab's own. */
const CHOICE = 'capno:program-choice:v1';
/** Another each time an account signs out, or another takes its place, in any
 *  tab: a choice made before is not one made since. */
const SIGN_IN = 'capno:program-choice-since:v1';

const isProgram = (p: unknown): p is SessionProgram =>
  typeof (p as SessionProgram)?.id === 'string' && (p as SessionProgram).id !== '' && typeof (p as SessionProgram).name === 'string' &&
  ['string', 'undefined'].includes(typeof (p as SessionProgram).short);

function readKept(): Record<string, Known> {
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? '{}') as Record<string, Known> | null;
    return Object.fromEntries(
      Object.entries(raw ?? {}).filter(
        ([, k]) => k?.kind === 'none' || (k?.kind === 'programs' && Array.isArray(k.programs) && k.programs.every(isProgram)),
      ),
    );
  } catch {
    return {};
  }
}

/** A run as "Run next student" carries it on: the same case, on the same code. */
export interface RunKey {
  caseId: string;
  code: string;
}

/**
 * The program shown for a run before its start: chosen by an instructor of
 * several, or the only one there was. It holds for that run and for those of
 * the next learners on the same case and code, under the same sign-in. When
 * the account is not in that program any more, nothing takes its place until
 * the instructor chooses.
 */
interface Choice extends RunKey {
  account: string;
  since: string;
  program: SessionProgram;
}

const since = (): string => {
  try {
    return window.localStorage.getItem(SIGN_IN) ?? '';
  } catch {
    return '';
  }
};

function readChoice(): Choice | null {
  try {
    const raw = JSON.parse(window.sessionStorage.getItem(CHOICE) ?? 'null') as Choice | null;
    return raw && [raw.account, raw.since, raw.caseId, raw.code].every((v) => typeof v === 'string') && isProgram(raw.program) ? raw : null;
  } catch {
    return null;
  }
}

function writeChoice(choice: Choice | null): void {
  usePrograms.setState({ choice });
  try {
    if (choice) window.sessionStorage.setItem(CHOICE, JSON.stringify(choice));
    else window.sessionStorage.removeItem(CHOICE);
  } catch {
    // Known for as long as the page is open.
  }
}

interface ProgramsState {
  /** By account, as heard on this page. */
  heard: Record<string, Known>;
  /** The run on the screen. */
  run: RunKey | null;
  choice: Choice | null;
}

/** For screens to follow. Read it through the functions below. */
export const usePrograms = create<ProgramsState>(() => ({ heard: {}, run: null, choice: null }));

const sameRun = (choice: Choice, run: RunKey | null) => choice.caseId === run?.caseId && choice.code === run.code;

/** What is settled for the run on the screen, by this account. */
function choiceOf(who: string | null): Choice | null {
  const { choice, run } = usePrograms.getState();
  return choice && choice.account === who && choice.since === since() && sameRun(choice, run) ? choice : null;
}

/** The only program there is needs no choosing, but once it has been shown
 *  for a run another does not come in its place unasked. */
function settle(who: string | null): void {
  const known = programsOf(who);
  const { run } = usePrograms.getState();
  if (!who || !run || choiceOf(who) || known.kind !== 'programs' || known.programs.length !== 1) return;
  writeChoice({ account: who, since: since(), ...run, program: known.programs[0] });
}

/** A run is on the screen, to be started. What was settled for another case,
 *  or on another code, is not asked of it. */
export function openRun(run: RunKey): void {
  const kept = usePrograms.getState().choice ?? readChoice();
  usePrograms.setState({ run, choice: kept });
  if (kept && !sameRun(kept, run)) writeChoice(null);
  settle(uploadsAs());
}

/** What is known of this account's programs, here or from an earlier visit. */
export function programsOf(who: string | null): Known {
  if (!who) return UNKNOWN;
  return usePrograms.getState().heard[who] ?? readKept()[who] ?? UNKNOWN;
}

/** The program the run on the screen is for, if this account starts it now.
 *  Undefined where that is not settled, or the account is not in it. */
export function programNow(who: string | null): SessionProgram | undefined {
  const known = programsOf(who);
  const choice = choiceOf(who);
  return known.kind === 'programs' && choice ? known.programs.find((p) => p.id === choice.program.id) : undefined;
}

/** The program that was settled for it, and that the account is not in now. */
export function programGone(who: string | null): SessionProgram | undefined {
  const known = programsOf(who);
  const choice = choiceOf(who);
  return known.kind === 'programs' && choice && !known.programs.some((p) => p.id === choice.program.id) ? choice.program : undefined;
}

/** The instructor chooses, before the start. */
export function chooseProgram(who: string, id: string): void {
  const known = programsOf(who);
  const { run } = usePrograms.getState();
  const program = known.kind === 'programs' ? known.programs.find((p) => p.id === id) : undefined;
  if (run && program) writeChoice({ account: who, since: since(), ...run, program });
}

/** PostgREST's word, and PostgreSQL's, that there is no such table. */
const noTable = (error: { code?: string }) => error.code === 'PGRST205' || error.code === '42P01';

interface Org {
  name?: unknown;
  slug?: unknown;
}

interface MemberRow {
  org_id?: unknown;
  role?: unknown;
  organizations?: Org | Org[] | null;
}

/** PostgreSQL's own word that a column is not there. PostgREST's, out of what
 *  it remembers of the tables (PGRST204), will not do. */
const noColumn = (error: { code?: string }) => error.code === '42703';

/**
 * Ask the database, now, which programs this account may save sessions to.
 * `unknown` when there is no answer to go by, which is never read as "none
 * any more": a request made after the sign-in has run out is answered with
 * an empty list and no error, so an empty list counts only when the account
 * can read its own profile, and is then asked for once more.
 *
 * Nor is a missing `org_members` enough for `none`: the interface can say so
 * of a table that is there, while it reads the schema again, and a session
 * sent then without a program would be filed under whichever one the database
 * picks. Where `sessions` has no `org_id` none can be: only that is `none`.
 */
export async function askPrograms(who: string): Promise<Known> {
  const supabase = getSupabase();
  if (!supabase) return UNKNOWN;
  const ask = async (): Promise<Known> => {
    const { data, error } = await supabase.from('org_members').select('org_id, role, organizations(name, slug)').eq('user_id', who);
    if (error) {
      if (!noTable(error)) return UNKNOWN;
      const column = await supabase.from('sessions').select('org_id').limit(1);
      return column.error && noColumn(column.error) ? { kind: 'none' } : UNKNOWN;
    }
    if (!Array.isArray(data)) return UNKNOWN;
    const programs = (data as MemberRow[])
      .filter((row) => typeof row.org_id === 'string' && (row.role === 'owner' || row.role === 'faculty'))
      .map((row) => {
        const org = Array.isArray(row.organizations) ? row.organizations[0] : row.organizations;
        return {
          id: row.org_id as string,
          name: typeof org?.name === 'string' && org.name ? org.name : 'Unnamed program',
          ...(typeof org?.slug === 'string' && org.slug ? { short: org.slug } : {}),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name) || (a.short ?? a.id).localeCompare(b.short ?? b.id));
    return { kind: 'programs', programs };
  };
  try {
    const first = await ask();
    if (first.kind !== 'programs' || first.programs.length > 0) return first;
    const { data, error } = await supabase.from('profiles').select('id').eq('id', who).maybeSingle();
    return error || !data ? UNKNOWN : await ask();
  } catch {
    return UNKNOWN;
  }
}

/** Write down what the database said. */
export function notePrograms(who: string, known: Known): void {
  if (known.kind === 'unknown') return;
  usePrograms.setState((s) => ({ heard: { ...s.heard, [who]: known } }));
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...readKept(), [who]: known }));
  } catch {
    // Known for as long as the page is open.
  }
  settle(who);
}

/** Ask for the account that is signed in, for what is started next. */
export async function loadPrograms(): Promise<void> {
  // With no connection: from what it said before.
  settle(uploadsAs());
  const who = account();
  if (who) notePrograms(who, await askPrograms(who));
}

onSignedIn(() => void loadPrograms());

// A new sign-in is asked again, though it is the same account's.
useAuthStore.subscribe((now, before) => {
  if (!before.user || now.user?.id === before.user.id) return;
  try {
    window.localStorage.setItem(SIGN_IN, Math.random().toString(36).slice(2));
  } catch {
    // This page forgets it below.
  }
  writeChoice(null);
});
