import { describe, expect, it } from 'vitest';
import { attemptTag, forDisplays, resultKey, seenAfter } from './resultNotice';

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

describe('the results as the controller sends them', () => {
  const released = (releaseId: string, atSec: number, label: string) => ({ releaseId, atSec, label, items: [] });

  it('prefixes each release id with the attempt’s tag, and leaves the snapshot it was given alone', () => {
    const snapshot = { results: [released('r1', 0, 'Panel A')] };
    const sent = forDisplays(snapshot, 'abcd1234');
    expect(sent.results?.map((r) => r.releaseId)).toEqual(['abcd1234.r1']);
    expect(snapshot.results[0].releaseId).toBe('r1');
    const none = { results: [] };
    expect(forDisplays(none, 'abcd1234')).toBe(none);
  });

  it('makes a new word each time', () => {
    const tags = new Set(Array.from({ length: 50 }, attemptTag));
    expect([...tags].every((t) => /^[0-9a-f]{8}$/.test(t))).toBe(true);
    expect(tags.size).toBe(50);
  });

  it('lets a display that missed the empty list announce the next attempt’s result, same name, same second', () => {
    const first = forDisplays({ results: [released('r1', 0, 'Panel A')] }, attemptTag()).results!;
    const read = seenAfter(new Set(), first, true);
    const next = forDisplays({ results: [released('r1', 0, 'Panel A')] }, attemptTag()).results!;
    const kept = seenAfter(read, next, false);
    expect(unseen(kept, next)).toEqual(['Panel A']);
    // The same attempt sent again (a reconnect) stays quiet.
    expect(unseen(kept, first)).toEqual([]);
  });
});
