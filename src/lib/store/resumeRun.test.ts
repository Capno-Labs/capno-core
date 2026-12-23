import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchivedSession } from '../engine/types';
import { hostedCaseFor } from '../rules/builtin';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import { keepRunForReload, useControllerStore } from './controllerStore';
import { leftBehind, resumable } from './resumeRun';

const saved = vi.hoisted(() => [] as ArchivedSession[]);
vi.mock('./sessionArchive', () => ({
  archiveSession: (archive: ArchivedSession) => {
    saved.push(archive);
    return { ok: true };
  },
}));

const current = () => useControllerStore.getState();
const scenarioOf = (id: string) => BUILT_IN_SCENARIOS.find((s) => s.id === id)!;
const CASE = scenarioOf('induction-hypotension');
const OTHER = scenarioOf('laryngospasm-lma');

beforeEach(() => {
  vi.useFakeTimers();
  const items = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  });
  saved.length = 0;
});
afterEach(() => {
  current().teardown();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const load = () => current().loadScenario(CASE, 'BCDF', { ...hostedCaseFor(CASE)!, level: 'automatic' });
const leave = () => {
  keepRunForReload();
  current().teardown();
};

describe('a run left unfinished in this tab', () => {
  const leaveStarted = () => {
    load();
    current().start();
    current().addNote('About the last learner');
    vi.advanceTimersByTime(3100);
    current().pause();
    leave();
  };

  it('is asked about before the next learner’s session, and before another scenario’s', () => {
    leaveStarted();
    expect(leftBehind(CASE, true)).toMatchObject({ scenario: { id: CASE.id }, started: true });
    expect(leftBehind(CASE, true)!.atSec).toBeGreaterThan(2);
    expect(leftBehind(OTHER, false)).toMatchObject({ scenario: { id: CASE.id }, started: true });
    expect(leftBehind(OTHER, true)).toMatchObject({ scenario: { id: CASE.id }, started: true });
  });

  it('comes back unasked when its own scenario is opened again', () => {
    leaveStarted();
    expect(leftBehind(CASE, false)).toBeNull();
  });

  it('ended there, is a record of its own, and the next session has none of it', () => {
    leaveStarted();
    const left = leftBehind(CASE, true)!;
    current().loadScenario(left.scenario, undefined, left.back);
    current().endAndArchive();
    current().loadScenario(CASE, 'ABCD');
    expect(saved).toHaveLength(1);
    expect(saved[0].sessionCode).toBe('BCDF');
    expect(JSON.stringify(saved[0].snapshot)).toContain('About the last learner');
    expect(current()).toMatchObject({ sessionCode: 'ABCD', resumed: false, snapshot: { status: 'idle' } });
    expect(current().sessionId).not.toBe(saved[0].sessionId);
    expect(JSON.stringify(current().snapshot)).not.toContain('About the last learner');
    expect(leftBehind(CASE, true)).toBeNull();
  });

  it('is asked about when it was only prepared, and not when nothing was done to it', () => {
    load();
    leave();
    expect(leftBehind(CASE, true)).toBeNull();
    // Coming back leaves a note in it, which nobody prepared.
    load();
    leave();
    const leftOf = () => resumable(CASE)!;
    current().loadScenario(CASE, undefined, leftOf());
    leave();
    expect(leftBehind(CASE, true)).toBeNull();
    current().loadScenario(CASE, undefined, leftOf());
    current().addNote('Ask about the airway');
    leave();
    expect(leftBehind(CASE, true)).toMatchObject({ started: false, atSec: 0 });
    expect(leftBehind(OTHER, false)).toMatchObject({ started: false });
  });

  it('is nothing in a tab that hosted none', () => {
    expect(leftBehind(CASE, true)).toBeNull();
    expect(leftBehind(OTHER, false)).toBeNull();
  });
});
