import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Scenario } from '../engine/types';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';

/**
 * A try: the case editor's draft on the run screen (`tryRun.ts`). It leaves
 * no record: no session in the archive, no upload queued, nothing put
 * aside as unsaved, no run kept in the tab, no ratings; and it is told to
 * this machine only. Each is held here against a run that is not a try.
 */

const net = vi.hoisted(() => ({ channels: [] as string[], lines: [] as { here: boolean }[] }));

// A device that could reach others: the cloud is configured, so a run that
// is not a try would open a channel to it and queue its record for upload.
vi.mock('../sync/supabase', () => ({
  supabaseConfigured: () => true,
  getSupabase: () => null,
  createSupabaseChannel: (code: string) => {
    net.channels.push(code);
    return null;
  },
}));

vi.mock('../station/line', async (original) => ({
  ...(await original<typeof import('../station/line')>()),
  hostEnd: (_code: string, _secret: string, here = false) => {
    net.lines.push({ here });
    return { send: () => {}, onMessage: () => () => {}, close: () => {} };
  },
}));

const items = () => {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => void values.set(k, v),
    removeItem: (k: string) => void values.delete(k),
  };
};
const local = items();
const tab = items();
vi.stubGlobal('window', { localStorage: local, sessionStorage: tab, addEventListener: () => {}, removeEventListener: () => {} });
vi.stubGlobal('sessionStorage', tab);

import { useAuthStore } from '../cloud/authStore';
import { caseFor, stationCaseFor } from '../rules/builtin';
import { amendEnded } from './afterEnd';
import { useAssessmentStore } from './assessmentStore';
import { keepRunForReload, useControllerStore } from './controllerStore';
import { readTicks, writeTicks } from './keptTicks';
import { resumable } from './resumeRun';
import { listSessions } from './sessionArchive';
import { useToastStore } from './toastStore';

const store = () => useControllerStore.getState();
const queue = () => JSON.parse(local.getItem('capno:cloud-outbox:v1') ?? '[]') as unknown[];
const KEPT = 'capno:rules-run:v1';

/** A case with rules of its own, and ratings to make: the scale is made up for the test. */
const RULES = BUILT_IN_SCENARIOS.find((s) => caseFor(s) !== null) as Scenario;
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

const rate = () => {
  useAssessmentStore.getState().attend(store().sessionId);
  useAssessmentStore.getState().setSubjects(['Learner A']);
  useAssessmentStore.getState().rate('calls-for-help', 'Learner A', { levelId: 'met' });
};

/** Start, do something worth a record, and end. */
const runThrough = () => {
  store().start();
  vi.advanceTimersByTime(3000);
  store().addNote('Something worth keeping');
  store().markAction(store().engine!.scenario.expectedActions[0].id, 'done');
  vi.advanceTimersByTime(1000);
  let ended: string | undefined;
  store().endSession((id) => (ended = id));
  return ended;
};

beforeEach(() => {
  vi.useFakeTimers();
  local.values.clear();
  tab.values.clear();
  net.channels.length = 0;
  net.lines.length = 0;
  useAuthStore.setState({ status: 'signed_in', user: { id: 'ana', email: 'ana@example.org' }, profile: { displayName: '', role: 'faculty' } });
});

afterEach(() => {
  store().teardown();
  vi.useRealTimers();
});

describe('a run that is not a try, on the same device', () => {
  it('is kept, queued for upload and told to the cloud: what a try is held against', () => {
    store().loadScenario(rated);
    expect(store().tryRun).toBe(false);
    expect(net.channels).toHaveLength(1);
    runThrough();
    expect(listSessions()).toHaveLength(1);
    expect(queue()).toHaveLength(1);
  });
});

describe('a try of a case run by hand', () => {
  it('ends with no session record, no upload, nothing put aside and no ratings', () => {
    store().loadScenario(rated, undefined, undefined, undefined, true);
    expect(store().tryRun).toBe(true);
    rate();
    expect(useAssessmentStore.getState().record.ratings).toHaveLength(1);
    const before = new Map(local.values);

    const ended = runThrough();

    expect(ended, 'End still answers, so the screen can go back to the editor').toBe(store().sessionId);
    expect(store().snapshot!.status).toBe('ended');
    expect(store().snapshot!.actions.filter((a) => a.status === 'done'), 'it ran as a session does').toHaveLength(1);
    expect(listSessions(), 'no session record').toEqual([]);
    expect(local.getItem('capno:sessions:v1')).toBeNull();
    expect(queue(), 'no upload').toEqual([]);
    expect(tab.getItem('capno:sessions-unsaved:v1'), 'nothing put aside as unsaved').toBeNull();
    expect(store().archivedEndIso).toBeNull();
    expect(store().archiveWarning).toBeNull();
    expect(useAssessmentStore.getState().record, 'its ratings are dropped').toEqual({ subjects: [], ratings: [] });
    expect(tab.getItem('capno:assessment:v1')).toBeNull();
    expect(new Map(local.values), 'the device’s storage is as it was').toEqual(before);
  });

  it('is told to this machine only', () => {
    store().loadScenario(rated, undefined, undefined, undefined, true);
    expect(net.channels, 'no channel to the cloud').toEqual([]);
    expect(store().displaysHere).toBe(true);
    expect(store().stationsHere).toBe(true);
  });

  it('stays a try through Reset', () => {
    store().loadScenario(rated, undefined, undefined, undefined, true);
    store().start();
    vi.advanceTimersByTime(2000);
    store().reset();
    expect(store().tryRun).toBe(true);
    expect(net.channels).toEqual([]);
    runThrough();
    expect(listSessions()).toEqual([]);
    expect(queue()).toEqual([]);
  });

  it('stays a try when a learner station is turned on before the start, and its station is on this machine', () => {
    store().loadScenario(rated, undefined, undefined, undefined, true);
    expect(store().changeSession(rated, { ...stationCaseFor(rated)!, level: 'manual' })).toEqual([]);
    expect(store().tryRun).toBe(true);
    expect(store().stationSecret).not.toBeNull();
    expect(net.lines).toEqual([{ here: true }]);
    expect(net.channels).toEqual([]);
    runThrough();
    expect(listSessions()).toEqual([]);
    expect(queue()).toEqual([]);
    expect(tab.getItem(KEPT)).toBeNull();
  });

  it('left unfinished, leaves its ratings behind too', () => {
    store().loadScenario(rated, undefined, undefined, undefined, true);
    rate();
    store().start();
    store().teardown();
    expect(tab.getItem('capno:assessment:v1')).toBeNull();
    expect(store().tryRun).toBe(false);
  });

  it('a note written after it ended is not taken, and the instructor is told why', () => {
    store().loadScenario(rated, undefined, undefined, undefined, true);
    runThrough();
    useToastStore.setState({ toasts: [] });
    expect(amendEnded({ kind: 'add-note', note: { t: 5, text: 'Too late' } })).toBeNull();
    expect(useToastStore.getState().toasts.map((t) => t.message)).toEqual([
      'Not kept: this was a try of your draft, and nothing of a try is saved.',
    ]);
    expect(listSessions()).toEqual([]);
  });

  it('keeps its ratings and its ticked lines out of the tab', () => {
    store().loadScenario(rated, undefined, undefined, undefined, true);
    rate();
    writeTicks('said', store().sessionId, new Set(['line-1']));
    writeTicks('script', store().sessionId, new Set(['cue-1']));
    expect(useAssessmentStore.getState().record.ratings, 'they are on the screen').toHaveLength(1);
    expect(readTicks('said', store().sessionId)).toEqual(new Set(['line-1']));
    expect([...tab.values.keys()], 'and nowhere in the tab').toEqual([]);
  });

  it('the next run on the page is not a try', () => {
    store().loadScenario(rated, undefined, undefined, undefined, true);
    runThrough();
    store().loadScenario(rated);
    expect(store().tryRun).toBe(false);
    runThrough();
    expect(listSessions()).toHaveLength(1);
  });
});

describe('a try of a case with its rules on', () => {
  const rules = () => ({ ...caseFor(RULES)!, level: 'suggest' as const });

  it('is not kept in the tab, opens no line to another device, and ends with no record', () => {
    store().loadScenario(RULES, undefined, rules(), undefined, true);
    expect(store().tryRun).toBe(true);
    expect(net.lines).toEqual([{ here: true }]);
    expect(net.channels).toEqual([]);
    store().start();
    vi.advanceTimersByTime(5000);
    store().addNote('A note');
    keepRunForReload();
    expect(tab.getItem(KEPT), 'no run kept for a reload').toBeNull();
    expect(store().notKeptSinceSec).toBeNull();

    store().endAndArchive();
    expect(store().snapshot!.status).toBe('ended');
    expect(listSessions()).toEqual([]);
    expect(queue()).toEqual([]);
    expect(tab.getItem(KEPT)).toBeNull();
    expect(tab.getItem('capno:sessions-unsaved:v1')).toBeNull();
  });

  it('leaves a run this tab had kept exactly as it was: the run, its ratings and its ticked lines', () => {
    // A real session, begun and left: the tab keeps it to come back to.
    const scale = { ...RULES, assessment: rated.assessment };
    const real = () => ({ ...caseFor(scale)!, level: 'suggest' as const });
    store().loadScenario(scale, undefined, real());
    const realId = store().sessionId;
    rate();
    writeTicks('said', realId, new Set(['line-1']));
    store().start();
    vi.advanceTimersByTime(4000);
    store().addNote('Of the real session');
    keepRunForReload();
    store().teardown();
    const kept = new Map(tab.values);
    expect([...kept.keys()]).toEqual(expect.arrayContaining(['capno:assessment:v1', KEPT, 'capno:ticks:said:v1']));

    store().loadScenario(scale, undefined, real(), undefined, true);
    rate();
    writeTicks('said', store().sessionId, new Set(['line-9']));
    store().start();
    vi.advanceTimersByTime(4000);
    store().addNote('Of the try');
    keepRunForReload();
    store().endAndArchive();
    store().teardown();

    expect(new Map(tab.values), 'everything the tab had is byte for byte what it was').toEqual(kept);
    expect(resumable(scale), 'and the run can still be brought back').not.toBeNull();
    useAssessmentStore.getState().attend(realId);
    expect(useAssessmentStore.getState().record.ratings, 'with its ratings').toHaveLength(1);
    expect(listSessions()).toEqual([]);
  });

  it('stays a try when its rules are turned off before the start', () => {
    store().loadScenario(RULES, undefined, rules(), undefined, true);
    expect(store().changeSession(RULES, undefined)).toEqual([]);
    expect(store().tryRun).toBe(true);
    expect(store().rules).toBeNull();
    expect(net.channels).toEqual([]);
    runThrough();
    expect(listSessions()).toEqual([]);
    expect(queue()).toEqual([]);
  });
});
