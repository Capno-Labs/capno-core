import { describe, expect, it } from 'vitest';
import { timeline } from '../debrief/timeline';
import type { LogEntry } from '../engine/types';
import { FEED_LINES, learnersFeed, sourceNames } from './feed';

const did = (t: number, label: string, by?: string, via = 'touch'): LogEntry => ({
  t,
  kind: 'vital_change',
  label,
  from: { via, ...(by === undefined ? {} : { by }) },
});
const other = (t: number, label: string, kind: LogEntry['kind'] = 'vital_change'): LogEntry => ({ t, kind, label });

describe('the feed of what the learners did', () => {
  it('is the log’s own lines that say who they came from, newest first, at the log’s times', () => {
    const log = [other(0, 'Session started', 'session'), did(3, 'First', 'station-b'), other(4, 'Instructor override'), did(5, 'Second', 'faculty', 'voice'), did(5, 'Third', 'station-a')];
    expect(learnersFeed(log)).toEqual([
      { n: 4, atSec: 5, text: 'Third', from: 'Station 2' },
      { n: 3, atSec: 5, text: 'Second', from: 'Entered by instructor' },
      { n: 1, atSec: 3, text: 'First', from: 'Station 1' },
    ]);
  });

  it('keeps two that read alike as two, and shows no more than it is asked for', () => {
    const log = Array.from({ length: FEED_LINES + 5 }, () => did(7, 'Same again', 'station-a'));
    const lines = learnersFeed(log);
    expect(lines).toHaveLength(FEED_LINES);
    expect(new Set(lines.map((l) => l.n)).size).toBe(FEED_LINES);
    expect(lines[0].n).toBe(log.length - 1);
    expect(learnersFeed(log, 2)).toHaveLength(2);
  });

  it('gives a station the number it first entered something under, past what the feed shows', () => {
    const log = [did(1, 'Old', 'station-a'), did(2, 'New', 'station-b')];
    expect(learnersFeed(log, 1)).toEqual([{ n: 1, atSec: 2, text: 'New', from: 'Station 2' }]);
    expect(sourceNames(log)(log[0])).toBe('Station 1');
  });

  it('says only that it was a station where the host did not say which, and nothing of a record made before the log said', () => {
    expect(learnersFeed([did(1, 'Given')])).toEqual([{ n: 0, atSec: 1, text: 'Given', from: 'Station' }]);
    expect(learnersFeed([other(1, 'Given', 'learner')])).toEqual([]);
  });
});

describe('the written record’s timeline', () => {
  it('keeps what the learners did in a log too long to show every change to the vitals', () => {
    const changes = Array.from({ length: 90 }, (_, i) => other(i, `HR ${i}`));
    const manual = other(90, 'Bradycardia: HR → 48 bpm', 'vital_change');
    expect(timeline([...changes, { ...manual, detail: 'manual, over 15s' }]).map((r) => r.entry.label)).toEqual([manual.label]);
    const rows = timeline([...changes, did(91, 'Given', 'station-a'), other(92, 'An event', 'event')]);
    expect(rows.map((r) => [r.entry.label, r.from])).toEqual([
      ['Given', 'Station 1'],
      ['An event', undefined],
    ]);
  });

  it('shows a short log whole, an old one as it was', () => {
    const log = [other(0, 'HR 90'), other(1, 'Given', 'learner')];
    expect(timeline(log)).toEqual(log.map((entry) => ({ entry })));
  });
});
