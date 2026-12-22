import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Scenario } from '../engine/types';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import type { SyncChannel } from '../sync/types';

/**
 * Reset on a hand-run case discards the attempt and restarts the case (the
 * maintainer's decision, 2026-12-21): a new session on the same code, with
 * nothing of the attempt in it and none of it kept, and the instructor's
 * settings carried over. Ending the session is how an attempt is kept.
 */

const kept = vi.hoisted(() => ({ archives: [] as unknown[] }));

vi.mock('../sync/broadcast', () => ({
  createBroadcastChannel: (): SyncChannel => ({
    kind: 'broadcast',
    send: () => {},
    onMessage: () => () => {},
    onStatus: () => () => {},
    getHealth: () => [{ kind: 'broadcast', state: 'connected' }],
    close: () => {},
  }),
}));

vi.mock('./sessionArchive', () => ({
  archiveSession: (archive: unknown) => {
    kept.archives.push(archive);
    return { ok: true };
  },
}));

import { useAssessmentStore } from './assessmentStore';
import { useControllerStore } from './controllerStore';

const store = () => useControllerStore.getState();
const rated: Scenario = {
  ...(BUILT_IN_SCENARIOS.find((s) => s.id === 'laryngospasm-lma') as Scenario),
  assessment: {
    subject: 'learner',
    levels: [
      { id: 'met', label: 'Met' },
      { id: 'not-met', label: 'Not met' },
    ],
    rows: [{ id: 'calls-for-help', label: 'Calls for help early' }],
  },
};

beforeEach(() => {
  vi.useFakeTimers();
  kept.archives.length = 0;
});

afterEach(() => {
  store().teardown();
  vi.useRealTimers();
});

describe('Reset on a hand-run case', () => {
  it('starts a new session on the same code, with nothing of the attempt in it', () => {
    store().loadScenario(rated);
    const { sessionId, sessionCode } = store();
    store().start();
    vi.advanceTimersByTime(5000);
    store().addNote('Called for help early');
    const action = rated.expectedActions[0];
    store().markAction(action.id, 'done');
    useAssessmentStore.getState().attend(sessionId);
    useAssessmentStore.getState().setSubjects(['Learner A']);
    useAssessmentStore.getState().rate('calls-for-help', 'Learner A', { levelId: 'met' });
    expect(useAssessmentStore.getState().record.ratings).toHaveLength(1);

    store().reset();

    const now = store();
    expect(now.sessionId, 'a new session: its own record id').not.toBe(sessionId);
    expect(now.sessionCode, 'the displays carry on, on the same code').toBe(sessionCode);
    const snapshot = now.snapshot!;
    expect(snapshot.status).toBe('idle');
    expect(snapshot.elapsedSec).toBe(0);
    expect(snapshot.notes).toEqual([]);
    expect(snapshot.actions.every((a) => a.status === 'pending')).toBe(true);
    expect(snapshot.firedEventIds).toEqual([]);
    // The ratings of the discarded attempt are gone, and none follow the new one.
    expect(useAssessmentStore.getState().record).toEqual({ subjects: [], ratings: [] });
    useAssessmentStore.getState().attend(now.sessionId);
    expect(useAssessmentStore.getState().record.ratings).toEqual([]);
    // Nothing of it was kept as a record.
    expect(kept.archives).toEqual([]);
  });

  it('carries the instructor’s settings over', () => {
    store().loadScenario(rated);
    store().setAutoEvents(true);
    store().setPreBrief(true);
    store().setLearnerAlarmSetup(false);
    store().start();
    store().reset();
    const engine = store().engine!;
    expect(engine.getAutoEventsEnabled()).toBe(true);
    expect(engine.getPreBriefEnabled()).toBe(true);
    expect(engine.getLearnerAlarmSetup()).toBe(false);
  });

  it('keeps an attempt that was ended as it was', () => {
    store().loadScenario(rated);
    store().start();
    store().addNote('A kept note');
    const id = store().endAndArchive();
    expect(id).not.toBeNull();
    expect(kept.archives).toHaveLength(1);
    expect(store().endAndArchive(), 'ended again, it is the same record').toBe(id);
    expect(kept.archives).toHaveLength(1);
    store().reset();
    expect(kept.archives, 'nothing changes the record kept').toHaveLength(1);
  });
});
