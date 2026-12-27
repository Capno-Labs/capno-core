import { describe, expect, it } from 'vitest';
import type { LogEntry } from '@/lib/engine/types';
import { recentActivity } from './activity';

const cuff = (t: number): LogEntry => ({ t, kind: 'vital_change', label: 'NIBP 118/72', detail: 'cuff cycle' });

describe('recentActivity', () => {
  it('is newest first, in words, without the routine cuff readings', () => {
    const log: LogEntry[] = [
      { t: 1, kind: 'event', label: 'First change' },
      cuff(15),
      { t: 20, kind: 'action', label: 'Looks up', detail: 'done' },
      cuff(30),
      { t: 31, kind: 'note', label: 'spoke clearly' },
      cuff(45),
    ];
    expect(recentActivity(log, 4)).toEqual([
      { n: 4, atSec: 31, kind: 'note', text: 'Note · spoke clearly' },
      { n: 2, atSec: 20, kind: 'action', text: 'Looks up · Observed' },
      { n: 0, atSec: 1, kind: 'event', text: 'First change · fired' },
    ]);
    expect(log).toHaveLength(6);
  });

  it('keeps alarms and a cuff that found no pulse', () => {
    const log: LogEntry[] = [
      { t: 5, kind: 'alarm', label: 'HR HIGH 118' },
      { t: 9, kind: 'vital_change', label: 'NIBP — no reading', detail: 'cuff cycle, no pulse' },
    ];
    expect(recentActivity(log, 4).map((line) => line.text)).toEqual(['NIBP — no reading · cuff cycle, no pulse', 'HR HIGH 118']);
  });

  it('gives no more than asked, and a changed mark as its own line', () => {
    const log: LogEntry[] = [
      { t: 1, kind: 'action', label: 'Looks up', detail: 'done' },
      { t: 2, kind: 'action', label: 'Looks up', detail: 'mark cleared (was done)' },
      { t: 3, kind: 'action', label: 'Looks up', detail: 'delayed' },
    ];
    expect(recentActivity(log, 2).map((line) => line.text)).toEqual(['Looks up · Delayed', 'Looks up · mark cleared (was done)']);
    expect(recentActivity([], 4)).toEqual([]);
  });
});
