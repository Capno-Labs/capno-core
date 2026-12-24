'use client';

import { create } from 'zustand';
import { emptyRecord, rate, setSubjects, type RatingChange } from '../assessment/rating';
import type { AssessmentRecord } from '../engine/types';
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
 * back after a reload (a run with rules) has its ratings back too. Those
 * of a try stay in the page: the tab keeps nothing of one, and what it
 * kept of another run is left as it was.
 */

const KEY = 'capno:assessment:v1';

interface Kept {
  sessionId: string;
  record: AssessmentRecord;
}

function readKept(sessionId: string): AssessmentRecord | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(KEY);
    const kept = raw ? (JSON.parse(raw) as Kept) : null;
    if (!kept || kept.sessionId !== sessionId) return null;
    if (!Array.isArray(kept.record?.subjects) || !Array.isArray(kept.record?.ratings)) return null;
    return kept.record;
  } catch {
    return null;
  }
}

/** False when they could not be kept: what was here before is here still. */
function writeKept(kept: Kept | null): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (kept) window.sessionStorage.setItem(KEY, JSON.stringify(kept));
    else window.sessionStorage.removeItem(KEY);
    return true;
  } catch {
    // Storage full or unavailable: the ratings stay in memory for this page.
    return false;
  }
}

interface AssessmentState {
  /** The session these ratings are for ('' before any). */
  sessionId: string;
  record: AssessmentRecord;
  /** Point the store at a session: a new one starts empty, the one this tab
   *  was already rating (or had kept before a reload) keeps its ratings. */
  attend: (sessionId: string) => void;
  rate: (rowId: string, subject: string | undefined, change: RatingChange) => void;
  setSubjects: (subjects: string[]) => void;
  setRatedBy: (name: string) => void;
}

export const useAssessmentStore = create<AssessmentState>((set, get) => {
  const change = (next: AssessmentRecord) => {
    set({ record: next });
    if (!isTry(get().sessionId)) writeKept({ sessionId: get().sessionId, record: next });
  };
  return {
    sessionId: '',
    record: emptyRecord(),
    attend: (sessionId) => {
      if (!sessionId || sessionId === get().sessionId) return;
      set({ sessionId, record: readKept(sessionId) ?? emptyRecord() });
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
  if (state.sessionId === sessionId) useAssessmentStore.setState({ record: emptyRecord() });
  if (readKept(sessionId)) writeKept(null);
}

export function takeAssessment(sessionId: string): AssessmentRecord {
  const state = useAssessmentStore.getState();
  const record = state.sessionId === sessionId ? state.record : (readKept(sessionId) ?? emptyRecord());
  writeKept(null);
  return record;
}

/** The ratings made on this session, to go with it to another page. */
export function ratingsOf(sessionId: string): AssessmentRecord | null {
  const { sessionId: of, record } = useAssessmentStore.getState();
  return of === sessionId ? record : readKept(sessionId);
}

/** Ratings that came with a session from another page, in place of any here.
 *  False when this tab cannot keep them: a reload would lose them, so the
 *  session is not to be taken either, and no earlier ones are left here. */
export function adoptRatings(sessionId: string, record: AssessmentRecord | null): boolean {
  if (!writeKept(record && { sessionId, record })) {
    writeKept(null);
    return false;
  }
  useAssessmentStore.setState({ sessionId, record: record ?? emptyRecord() });
  return true;
}
