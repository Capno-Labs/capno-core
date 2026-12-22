import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readTicks, writeTicks } from './keptTicks';

const items = new Map<string, string>();
beforeEach(() => {
  items.clear();
  vi.stubGlobal('sessionStorage', { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v) });
});
afterEach(() => vi.unstubAllGlobals());

describe('what was ticked on the run screen', () => {
  it('is there after a reload, each list on its own', () => {
    writeTicks('said', 'A', new Set(['1', '2']));
    writeTicks('script', 'A', new Set(['cue-1']));
    expect([...readTicks('said', 'A')]).toEqual(['1', '2']);
    expect([...readTicks('script', 'A')]).toEqual(['cue-1']);
  });

  it('is not there for the next learner', () => {
    writeTicks('said', 'A', new Set(['1']));
    expect(readTicks('said', 'B').size).toBe(0);
  });

  it('is none where what is kept cannot be read, or nothing is kept', () => {
    items.set('capno:ticks:said:v1', '{"sessionId":"A","ids":"1"}');
    expect(readTicks('said', 'A').size).toBe(0);
    items.set('capno:ticks:said:v1', 'not json');
    expect(readTicks('said', 'A').size).toBe(0);
    vi.stubGlobal('sessionStorage', undefined);
    expect(() => writeTicks('said', 'A', new Set(['1']))).not.toThrow();
    expect(readTicks('said', 'A').size).toBe(0);
  });
});
