import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';

const values = new Map<string, string>();
const tab = {
  getItem: (k: string) => values.get(k) ?? null,
  setItem: (k: string, v: string) => void values.set(k, v),
  removeItem: (k: string) => void values.delete(k),
};
vi.stubGlobal('sessionStorage', tab);

import { clearTry, editorOf, readTry, tryHref, writeTry } from './tryRun';

const KEY = 'capno:try:v1';
const scenario = BUILT_IN_SCENARIOS[0];

beforeEach(() => {
  values.clear();
  vi.stubGlobal('sessionStorage', tab);
});

describe('the draft a tab is handed to try', () => {
  it('comes back as it was written, with the way back to the editor', () => {
    expect(writeTry(scenario, '/editor?id=some-case#rules')).toBe(true);
    expect(readTry()).toEqual({ scenario, back: '/editor?id=some-case#rules' });
    expect([...values.keys()], 'one key, and it is the tab’s').toEqual([KEY]);
  });

  it('is gone once cleared', () => {
    writeTry(scenario, '/editor');
    clearTry();
    expect(readTry()).toBeNull();
    expect(values.size).toBe(0);
  });

  it.each([
    ['nothing', undefined],
    ['text that is not JSON', '{'],
    ['something that is not an object', '7'],
    ['an object with no case', '{"back":"/editor"}'],
    ['a case that does not pass the schema', JSON.stringify({ scenario: { ...scenario, phases: 'none' }, back: '/editor' })],
  ])('reads %s as no try', (_, raw) => {
    if (raw !== undefined) values.set(KEY, raw);
    expect(readTry()).toBeNull();
  });

  it.each([
    'https://example.org/editor',
    '//example.org/editor',
    '/editorial',
    '/debrief',
    'javascript:alert(1)',
    '',
  ])('follows no way back but the editor’s: %s', (back) => {
    values.set(KEY, JSON.stringify({ scenario, back }));
    expect(readTry()?.back).toBe('/editor');
    writeTry(scenario, back);
    expect(readTry()?.back).toBe('/editor');
  });

  it('says false when the tab cannot hold it', () => {
    vi.stubGlobal('sessionStorage', {
      ...tab,
      setItem: () => {
        throw new Error('full');
      },
    });
    expect(writeTry(scenario, '/editor')).toBe(false);
  });

  it('goes back to the editor on the case where this device has it, and to a new case otherwise', () => {
    expect(editorOf(scenario.id)).toBe(`/editor?id=${scenario.id}`);
    expect(editorOf('not-a-case-here')).toBe('/editor');
    expect(editorOf(undefined)).toBe('/editor');
  });

  it('names the run screen’s address for a try', () => {
    expect(tryHref('my case')).toBe('/faculty/run/my%20case?try=1');
  });
});
