import { describe, expect, it } from 'vitest';
import { resultKey, seenAfter } from './resultNotice';

const result = (releaseId: string, atSec: number, label: string) => ({ releaseId, atSec, label });
const unseen = (seen: ReadonlySet<string>, results: ReturnType<typeof result>[]) =>
  results.filter((r) => !seen.has(resultKey(r))).map((r) => r.label);

describe('the results a student display has shown', () => {
  it('takes every result on the Extras screen as seen while it shows it, and no other', () => {
    const sent = [result('r1', 40, 'Panel A')];
    const elsewhere = seenAfter(new Set(), sent, false);
    expect(unseen(elsewhere, sent)).toEqual(['Panel A']);
    const shown = seenAfter(elsewhere, sent, true);
    expect(unseen(shown, sent)).toEqual([]);
  });

  it('keeps a result it has shown quiet as more come in', () => {
    let seen = seenAfter(new Set(), [result('r1', 40, 'Panel A')], true);
    const more = [result('r1', 40, 'Panel A'), result('r2', 95, 'Panel B')];
    seen = seenAfter(seen, more, false);
    expect(unseen(seen, more)).toEqual(['Panel B']);
  });

  it('hands back the same set when nothing changes', () => {
    const sent = [result('r1', 40, 'Panel A')];
    const seen = seenAfter(new Set(), sent, true);
    expect(seenAfter(seen, sent, true)).toBe(seen);
    expect(seenAfter(seen, sent, false)).toBe(seen);
    const none = new Set<string>();
    expect(seenAfter(none, [], true)).toBe(none);
  });

  it('forgets what it has seen when the list is emptied (a new attempt, or every result withdrawn)', () => {
    const seen = seenAfter(new Set(), [result('r1', 40, 'Panel A')], true);
    expect(seenAfter(seen, [], false).size).toBe(0);
  });

  it('announces a new attempt’s first result even when it missed the empty list between them', () => {
    // The last attempt's first result, shown. The display then hears
    // nothing until the next attempt's first result, numbered r1 again.
    const seen = seenAfter(new Set(), [result('r1', 40, 'Panel A')], true);
    const next = [result('r1', 12, 'Panel B')];
    expect(unseen(seenAfter(seen, next, false), next)).toEqual(['Panel B']);
    // Even the same panel, sent at another moment.
    const again = [result('r1', 55, 'Panel A')];
    expect(unseen(seenAfter(seen, again, false), again)).toEqual(['Panel A']);
  });

  it('keeps a withdrawn result’s neighbours as they were', () => {
    let seen = seenAfter(new Set(), [result('r1', 40, 'Panel A'), result('r2', 50, 'Panel B')], true);
    const left = [result('r2', 50, 'Panel B')];
    seen = seenAfter(seen, left, false);
    expect(unseen(seen, left)).toEqual([]);
  });
});
