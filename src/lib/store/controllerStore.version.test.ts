import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';

/** A record names the version of its case in the institution's library: the
 *  one that ran, whatever has been saved there since, or none. */

vi.mock('../sync/supabase', () => ({
  supabaseConfigured: () => true,
  getSupabase: () => null,
  createSupabaseChannel: () => null,
}));

const items = () => {
  const values = new Map<string, string>();
  return {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => void values.set(k, v),
    removeItem: (k: string) => void values.delete(k),
    clear: () => values.clear(),
  };
};
const [localStorage, sessionStorage] = [items(), items()];
vi.stubGlobal('window', { localStorage, sessionStorage, addEventListener: () => {}, removeEventListener: () => {} });
vi.stubGlobal('sessionStorage', sessionStorage);

import { useAuthStore } from '../cloud/authStore';
import { enqueue, markPushed } from '../cloud/outbox';
import { getCustomScenario, getVersionHistory, saveCustomScenario } from '../scenarios/customStore';
import { useControllerStore } from './controllerStore';
import { listSessions } from './sessionArchive';

const ID = 'sample';
const controller = () => useControllerStore.getState();
const save = (version: number, pushed = true) => {
  vi.advanceTimersByTime(10);
  expect(saveCustomScenario({ ...BUILT_IN_SCENARIOS[0], id: ID, title: `Revision ${version}` }).ok).toBe(true);
  if (pushed) markPushed('scenario', ID, { cloudVersionId: version, pushedSavedAtIso: getVersionHistory(ID)[0].savedAtIso });
};
const load = () => controller().loadScenario(getCustomScenario(ID)!);
const end = () => {
  controller().start();
  vi.advanceTimersByTime(3000);
  controller().endAndArchive();
  const [record] = listSessions();
  return { ran: record.scenario.title, version: record.scenarioVersionId };
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  useAuthStore.setState({ status: 'signed_in', user: { id: 'ana', email: 'ana@example.org' }, profile: { displayName: '', role: 'faculty' } });
});
afterEach(() => {
  controller().teardown();
  vi.useRealTimers();
});

it('is the version that was loaded', () => {
  save(1);
  load();
  expect(end()).toEqual({ ran: 'Revision 1', version: 1 });
});

it('is not one saved during the run', () => {
  save(1);
  load();
  save(2);
  expect(end()).toEqual({ ran: 'Revision 1', version: undefined });
});

it('is not that one after a Reset either, which runs the same case again', () => {
  save(1);
  load();
  save(2);
  controller().reset();
  expect(end()).toEqual({ ran: 'Revision 1', version: undefined });
  load();
  expect(end()).toEqual({ ran: 'Revision 2', version: 2 });
});

it('is the version loaded when its upload lands during the run, and none while one waits', () => {
  save(1, false);
  load();
  markPushed('scenario', ID, { cloudVersionId: 7, pushedSavedAtIso: getVersionHistory(ID)[0].savedAtIso });
  expect(end().version).toBe(7);
  load();
  enqueue('scenario', ID);
  expect(end().version).toBeUndefined();
});

it('is the version of the case, with an event added to the run or without', () => {
  save(1);
  load();
  const { id: _id, autoAtSec: _at, actionIds: _actions, ...event } = BUILT_IN_SCENARIOS[0].events[0];
  expect(controller().addAdhocEvent({ ...event, label: 'Added' })).not.toBeNull();
  expect(end().version).toBe(1);
});

it('is none for a case that is not in the library', () => {
  controller().loadScenario(BUILT_IN_SCENARIOS[0]);
  expect(end().version).toBeUndefined();
});
