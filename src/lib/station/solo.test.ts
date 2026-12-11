import { describe, expect, it } from 'vitest';
import { soloCoaching, soloUrl } from './solo';

describe('a solo run’s link', () => {
  it('names the case, and nothing else when the run coaches as a run does by default', () => {
    expect(soloUrl('https://example.test', 'induction-hypotension')).toBe('https://example.test/solo/induction-hypotension');
    expect(soloUrl('https://example.test', 'induction-hypotension', 'practice')).toBe(
      'https://example.test/solo/induction-hypotension',
    );
  });

  it('says how much the run coaches when that is not the default', () => {
    expect(soloUrl('https://example.test', 'a-case', 'guided')).toBe('https://example.test/solo/a-case?coaching=guided');
    expect(soloUrl('https://example.test', 'a-case', 'exam')).toBe('https://example.test/solo/a-case?coaching=exam');
  });

  it('keeps a case id that is not plain letters inside the path', () => {
    expect(new URL(soloUrl('https://example.test', 'a case/2')).pathname).toBe('/solo/a%20case%2F2');
  });

  it('is read back to the level it asked for', () => {
    for (const mode of ['guided', 'practice', 'exam'] as const) {
      expect(soloCoaching(new URL(soloUrl('https://example.test', 'a-case', mode)).search) ?? 'practice').toBe(mode);
    }
  });

  it('asks for nothing when it does not say, or says something that is not a level', () => {
    for (const search of ['', '?', '?coaching=', '?coaching=hard', '?coaching=Guided', '?mode=exam']) {
      expect(soloCoaching(search), search).toBeUndefined();
    }
  });
});
