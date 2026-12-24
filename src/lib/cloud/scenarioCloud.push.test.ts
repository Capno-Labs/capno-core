import { beforeEach, expect, it, vi } from 'vitest';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';

/** What is uploaded is written down as it was sent, whatever is saved here
 *  while the upload is on its way. */

const cloud = vi.hoisted(() => ({ during: () => {} }));
vi.mock('../sync/supabase', () => ({
  supabaseConfigured: () => true,
  createSupabaseChannel: () => null,
  getSupabase: () => ({
    from: (table: string) =>
      table === 'scenario_versions'
        ? { insert: () => ({ select: () => ({ single: async () => (cloud.during(), { data: { id: 5 }, error: null }) }) }) }
        : {
            upsert: async () => ({ error: null }),
            select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { status: 'draft' } }) }) }),
            update: () => ({ eq: () => ({ select: async () => ({ data: [{ status: 'published' }], error: null }) }) }),
          },
  }),
}));

const values = new Map<string, string>();
vi.stubGlobal('window', {
  localStorage: {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => void values.set(k, v),
    removeItem: (k: string) => void values.delete(k),
  },
});

import { getVersionHistory, saveCustomScenario } from '../scenarios/customStore';
import { scenarioPrint } from '../store/keptRun';
import { useAuthStore } from './authStore';
import { pinnedVersionId } from './outbox';
import { approveScenario } from './scenarioCloud';

const save = (title: string) => expect(saveCustomScenario({ ...BUILT_IN_SCENARIOS[0], id: 'sample', title }).ok).toBe(true);

beforeEach(() => {
  values.clear();
  useAuthStore.setState({ status: 'signed_in', user: { id: 'ana', email: 'ana@example.org' }, profile: { displayName: '', role: 'faculty' } });
});

it.each([0, 5])('a save %i ms later, while one is uploaded, is not taken for it', async (later) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    save('Sent');
    cloud.during = () => {
      vi.setSystemTime(Date.now() + later);
      save('Saved meanwhile');
    };
    expect(await approveScenario('sample')).toMatchObject({ ok: true, versionId: 5 });
    const [meanwhile, sent] = getVersionHistory('sample').map(({ savedAtIso, scenario }) => ({ savedAtIso, print: scenarioPrint(scenario) }));
    expect(pinnedVersionId('sample', sent)).toBe(5);
    expect(pinnedVersionId('sample', meanwhile)).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
