import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchivedSession } from '../engine/types';
import { clearKeptRun, writeKeptRun, type KeptRun } from './keptRun';
import { heldInTab, ROOM_FOR_A_RUN, setAside } from './unsavedSessions';

/** The room a run sets aside in the tab is for the run's copy, and nothing else goes without for it. */
describe('the room set aside for a run', () => {
  const items = new Map<string, string>();
  let limit = Infinity;
  const used = () => [...items].reduce((n, [k, v]) => n + k.length + v.length, 0);

  beforeEach(() => {
    items.clear();
    limit = Infinity;
    const tab = {
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => {
        const had = items.has(k) ? k.length + items.get(k)!.length : 0;
        if (used() - had + k.length + v.length > limit) throw new DOMException('full', 'QuotaExceededError');
        items.set(k, v);
      },
      removeItem: (k: string) => void items.delete(k),
    };
    vi.stubGlobal('sessionStorage', tab);
    vi.stubGlobal('window', { sessionStorage: tab });
  });

  it('goes with the run', () => {
    expect(writeKeptRun({ sessionId: 'A', inputLog: [] as unknown } as KeptRun)).toBe(true);
    expect(used()).toBeGreaterThan(50_000);
    clearKeptRun();
    expect(items.size).toBe(0);
  });

  it('is given up for a finished session the device could not store, and the run’s copy stays', () => {
    writeKeptRun({ sessionId: 'A', inputLog: [] as unknown } as KeptRun);
    // A session is taken into the tab only with room to spare for a run: short of that by less than is set aside.
    limit = used() + ROOM_FOR_A_RUN - 50_000;
    const session = { sessionId: 'B', endedAtIso: '2026-01-01T00:00:00.000Z', notes: 'x'.repeat(20_000) } as unknown as ArchivedSession;
    setAside([{ session } as Parameters<typeof setAside>[0][number]]);
    expect(heldInTab('B')).toBe(true);
    expect([...items.values()].some((v) => v.includes('"sessionId":"A"'))).toBe(true);
  });
});
