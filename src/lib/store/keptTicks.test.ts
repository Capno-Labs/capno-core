import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let readTicks: typeof import('./keptTicks').readTicks;
let writeTicks: typeof import('./keptTicks').writeTicks;
let onTicks: typeof import('./keptTicks').onTicks;
/** A fresh page in the same tab. */
async function reload() {
  vi.resetModules();
  ({ readTicks, writeTicks, onTicks } = await import('./keptTicks'));
}

const items = new Map<string, string>();
beforeEach(async () => {
  items.clear();
  vi.stubGlobal('sessionStorage', { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v) });
  await reload();
});
afterEach(() => vi.unstubAllGlobals());

describe('what was ticked on the run screen', () => {
  it('is there after a reload, each list on its own', async () => {
    writeTicks('said', 'A', new Set(['1', '2']));
    writeTicks('script', 'A', new Set(['cue-1']));
    await reload();
    expect([...readTicks('said', 'A')]).toEqual(['1', '2']);
    expect([...readTicks('script', 'A')]).toEqual(['cue-1']);
  });

  it('is not there for the next learner', async () => {
    writeTicks('said', 'A', new Set(['1']));
    expect(readTicks('said', 'B').size).toBe(0);
    await reload();
    expect(readTicks('said', 'B').size).toBe(0);
  });

  it('is none where what is kept cannot be read', async () => {
    items.set('capno:ticks:said:v1', '{"sessionId":"A","ids":"1"}');
    expect(readTicks('said', 'A').size).toBe(0);
    await reload();
    items.set('capno:ticks:said:v1', 'not json');
    expect(readTicks('said', 'A').size).toBe(0);
  });

  it('lasts as long as the page where the browser keeps nothing', async () => {
    vi.stubGlobal('sessionStorage', undefined);
    writeTicks('said', 'A', new Set(['1']));
    expect([...readTicks('said', 'A')]).toEqual(['1']);
    await reload();
    expect(readTicks('said', 'A').size).toBe(0);
  });

  it('is the same set until it changes, and says when it does', () => {
    const changed = vi.fn();
    const stop = onTicks(changed);
    expect(readTicks('said', 'A')).toBe(readTicks('said', 'A'));
    writeTicks('said', 'A', new Set(['1']));
    expect(changed).toHaveBeenCalledTimes(1);
    stop();
    writeTicks('said', 'A', new Set());
    expect(changed).toHaveBeenCalledTimes(1);
  });
});
