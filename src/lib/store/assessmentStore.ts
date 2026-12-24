'use client';

import { create } from 'zustand';
import { emptyRecord, rate, setSubjects, stillStands, type RatingChange } from '../assessment/rating';
import type { AssessmentRecord } from '../engine/types';
import { giveUpRoom } from './keptRun';
import { isTry } from './trySession';

/**
 * The ratings being made on the session this tab is running.
 *
 * They are faculty's record of the learners, not part of the simulation:
 * nothing here reaches the engine, a case's rules, a learner station or a
 * student display, and a rating is not an input to the session. So they are
 * kept beside the run, in their own store, and go into the session's
 * archive when it is kept (controllerStore's `keep`). After that the
 * archive is the record, and the debrief amends it there.
 *
 * Kept in this tab's sessionStorage as they are made, so that a run brought
 * back after a reload (a run with rules) has its ratings back too. In a tab
 * with no room for a change, the page says so (`notKept`) and tries again as
 * it is left; what the change replaced is not left there to come back. Those
 * of a try stay in the page: the tab keeps nothing of one, and what it
 * kept of another run is left as it was.
 */

const KEY = 'capno:assessment:v1';
/** Beside them, the session they are all there for. Taken away when one is
 *  not: a tab that takes nothing more still lets go of what it has. */
const WHOLE = 'capno:assessment:whole:v1';

interface Kept {
  sessionId: string;
  record: AssessmentRecord;
  /** There was more, that the tab had no room for. */
  lost: boolean;
  /** Room for the first of them, taken as the run starts. */
  room?: string;
}

/** Characters set aside for ratings to come: a scale's worth of them. */
const ROOM = 2000;

/** With something lost, in shorter words than without: a tab with no room
 *  takes that word too, in place of what it had. */
const written = ({ sessionId, record, lost, room }: Kept, marked: boolean): string =>
  JSON.stringify(lost ? { id: sessionId, r: record, lost: 1 } : { sessionId, record, room, ...(marked ? { marked: 1 } : {}) });

function parsed(raw: string | null, whole: string | null): Kept | null {
  const kept = raw ? (JSON.parse(raw) as Partial<Kept> & { id?: string; r?: AssessmentRecord; marked?: number }) : null;
  const sessionId = kept?.sessionId ?? kept?.id;
  const record = kept?.record ?? kept?.r;
  if (!sessionId || !Array.isArray(record?.subjects) || !Array.isArray(record?.ratings)) return null;
  return { sessionId, record, lost: Boolean(kept?.lost) || (Boolean(kept?.marked) && whole !== sessionId) };
}

function readKept(sessionId: string): Kept | null {
  if (typeof window === 'undefined') return null;
  try {
    const kept = parsed(window.sessionStorage.getItem(KEY), window.sessionStorage.getItem(WHOLE));
    return kept?.sessionId === sessionId ? kept : null;
  } catch {
    return null;
  }
}

/** False when they could not be kept: what was here before is here still. */
function writeKept(kept: Kept | null): boolean {
  if (typeof window === 'undefined') return false;
  const put = (key: string, value: string): boolean => {
    try {
      window.sessionStorage.setItem(key, value);
      return true;
    } catch {
      // Storage full or unavailable: the ratings stay in memory for this page.
      return false;
    }
  };
  if (!kept) {
    notWhole();
    try {
      window.sessionStorage.removeItem(KEY);
      return true;
    } catch {
      return false;
    }
  }
  return (!kept.lost && put(WHOLE, kept.sessionId) && put(KEY, written(kept, true))) || put(KEY, written(kept, false));
}

function notWhole(): void {
  try {
    window.sessionStorage.removeItem(WHOLE);
  } catch {
    // Nothing is kept where there is no storage.
  }
}

/** What a reload would lose: nothing, some of the last changes, or all. */
type AtRisk = false | 'some' | 'all';

/** Keep them, if need be in the room set aside for the run, which has
 *  another place to go. Where they do not fit, what still stands of those
 *  kept before is kept, and never what has changed: a tab that takes no
 *  word at all keeps the old ones only if every one of them stands. */
function keep(now: Kept): AtRisk {
  if (writeKept(now) || (giveUpRoom() && writeKept(now))) return false;
  const before = readKept(now.sessionId);
  if (!before) return 'all';
  const left = stillStands(before.record, now.record);
  if (!writeKept({ sessionId: now.sessionId, record: left, lost: true })) {
    if (!sameRecord(left, before.record)) {
      writeKept(null);
      return 'all';
    }
    notWhole();
  }
  return 'some';
}

const sameRecord = (a: AssessmentRecord, b: AssessmentRecord) =>
  a.subjects.length === b.subjects.length && a.ratings.length === b.ratings.length && a.ratedBy === b.ratedBy;

interface AssessmentState {
  /** The session these ratings are for ('' before any). */
  sessionId: string;
  record: AssessmentRecord;
  /** What is on this page only: a reload would lose it. */
  notKept: AtRisk;
  /** A reload did lose something. */
  lost: boolean;
  /** Point the store at a session: a new one starts empty, the one this tab
   *  was already rating (or had kept before a reload) keeps its ratings.
   *  `broughtBack`: it was under way before a reload, so there is a word of
   *  them in the tab, or something was lost. */
  attend: (sessionId: string, broughtBack?: boolean) => void;
  /** The run being rated is under way: take room for its ratings while there
   *  is some. */
  underWay: () => void;
  rate: (rowId: string, subject: string | undefined, change: RatingChange) => void;
  setSubjects: (subjects: string[]) => void;
  setRatedBy: (name: string) => void;
}

export const useAssessmentStore = create<AssessmentState>((set, get) => {
  const change = (next: AssessmentRecord) => {
    set({ record: next });
    keepNow();
  };
  const keepNow = () => {
    const { sessionId, record, lost } = get();
    if (isTry(sessionId)) return;
    const notKept = keep({ sessionId, record, lost });
    if (typeof window !== 'undefined') window[notKept ? 'addEventListener' : 'removeEventListener']('pagehide', onceMore);
    set({ notKept });
  };
  // There may be room by the time the page is left.
  const onceMore = () => {
    if (get().notKept) keepNow();
  };
  return {
    sessionId: '',
    record: emptyRecord(),
    notKept: false,
    lost: false,
    attend: (sessionId, broughtBack = false) => {
      if (!sessionId || sessionId === get().sessionId) return;
      const kept = readKept(sessionId);
      set({ sessionId, record: kept?.record ?? emptyRecord(), notKept: false, lost: kept ? kept.lost : broughtBack });
    },
    underWay: () => {
      const { sessionId, record, notKept, lost } = get();
      if (!sessionId || isTry(sessionId) || notKept || readKept(sessionId)) return;
      const none = { sessionId, record, lost };
      if (!writeKept({ ...none, room: ' '.repeat(ROOM) })) writeKept(none);
    },
    rate: (rowId, subject, what) => change(rate(get().record, rowId, subject, what)),
    setSubjects: (subjects) => change(setSubjects(get().record, subjects)),
    setRatedBy: (name) => {
      const { ratedBy: _old, ...rest } = get().record;
      change(name.trim() ? { ...rest, ratedBy: name.trim() } : rest);
    },
  };
});

/**
 * The ratings made for a session, handed over as it is archived. Whatever
 * was kept for a reload is cleared: the archive has them now. An empty
 * record is still a record: the debrief fills it in.
 */
/**
 * Throw away the ratings made for a session that is being discarded (a
 * Reset on a hand-run case): the learners named and every rating, here and
 * in what this tab kept for a reload. Nothing of them reaches a record.
 */
export function discardAssessment(sessionId: string): void {
  const state = useAssessmentStore.getState();
  if (state.sessionId === sessionId) useAssessmentStore.setState({ record: emptyRecord(), notKept: false, lost: false });
  if (readKept(sessionId)) writeKept(null);
}

export function takeAssessment(sessionId: string): AssessmentRecord {
  const state = useAssessmentStore.getState();
  const record = state.sessionId === sessionId ? state.record : (readKept(sessionId)?.record ?? emptyRecord());
  writeKept(null);
  if (state.sessionId === sessionId) useAssessmentStore.setState({ notKept: false });
  return record;
}

/** The ratings made on this session, to go with it to another page, and
 *  whether some were lost before. */
export function ratingsOf(sessionId: string): { record: AssessmentRecord; lost: boolean } | null {
  const state = useAssessmentStore.getState();
  return state.sessionId === sessionId ? { record: state.record, lost: state.lost } : readKept(sessionId);
}

/** Ratings that came with a session from another page, in place of any here.
 *  False when this tab cannot keep them: a reload would lose them, so the
 *  session is not to be taken either, and no earlier ones are left here. */
export function adoptRatings(sessionId: string, record: AssessmentRecord | null, lost: boolean): boolean {
  if (!writeKept(record && { sessionId, record, lost })) {
    writeKept(null);
    return false;
  }
  useAssessmentStore.setState({ sessionId, record: record ?? emptyRecord(), notKept: false, lost });
  return true;
}

/** The session is another page's now, or was not taken: this page has none
 *  of its ratings, and writes none of them again as it is left. */
export function leaveRatings(sessionId: string): void {
  const kept = readKept(sessionId);
  if (kept) writeKept(null);
  if (useAssessmentStore.getState().sessionId === sessionId)
    useAssessmentStore.setState({ sessionId: '', record: emptyRecord(), notKept: false, lost: false });
}
