import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Scenario } from '@/lib/engine/types';
import { courseWords, plannedLines, readTarget, SHORTCUTS, valueWords, vitalOf } from './liveVitals';

describe('a target typed', () => {
  it('is taken when it is in range, and refused with the reason when not', () => {
    expect(readTarget(vitalOf('hr'), ['48'])).toEqual({ values: [48] });
    expect(readTarget(vitalOf('temp'), ['36.54'])).toEqual({ values: [36.5] });
    for (const typed of ['', ' ', 'x', '-1', '221', 'Infinity']) {
      expect(readTarget(vitalOf('hr'), [typed]), typed).toEqual({ problem: 'HR is a number from 0 to 220.' });
    }
  });

  it('of a pressure is two numbers that go together', () => {
    expect(readTarget(vitalOf('bp'), ['72', '40'])).toEqual({ values: [72, 40] });
    expect(readTarget(vitalOf('bp'), ['72', '60'])).toEqual({ problem: 'With a systolic of 72 the diastolic is 52 at most.' });
    expect(readTarget(vitalOf('bp'), ['72'])).toEqual({ problem: 'DBP is a number from 0 to 160.' });
  });
});

it('says where a vital sign is going', () => {
  const bp = vitalOf('bp');
  expect(valueWords(bp, [101.6, 61.6])).toBe('102/62');
  expect(courseWords(bp, { values: [102, 62], target: [86, 52], leftSec: 44.2, manual: false })).toBe('→ 86/52 · 45 s');
  expect(courseWords(bp, { values: [86, 52], target: [86, 52], leftSec: 0, manual: true })).toBe('Holding');
  expect(courseWords(bp, { values: [86, 52], target: [86, 52], leftSec: 0, manual: false })).toBe('');
});

it('says of a change to come what is not shown of it', () => {
  const planned = [{ atSec: 310, label: 'Ongoing loss', vitals: { sbp: 76, dbp: 44, hr: 126 } }];
  expect(plannedLines(planned, () => false)).toEqual(['5:10 · Ongoing loss: HR → 126 · BP → 76/44']);
  expect(plannedLines(planned, () => false, 'hr')).toEqual(['5:10 · Ongoing loss: HR stays manual, 126 skipped · BP → 76/44']);
  expect(plannedLines(planned, (id) => id === 'bp')).toEqual(['5:10 · Ongoing loss: HR → 126 · BP stays manual, 76/44 skipped']);
});

it('starts from targets that the bundled cases have', () => {
  const dir = join(__dirname, '..', '..', 'scenarios');
  const effects = readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .flatMap((name) => (JSON.parse(readFileSync(join(dir, name), 'utf8')) as Scenario).events.flatMap((e) => e.effects));
  for (const { label, vital, target } of SHORTCUTS) {
    const { keys } = vitalOf(vital);
    expect(effects.some(({ vitals }) => keys.every((key, i) => vitals?.[key] === target[i])), label).toBe(true);
    expect(readTarget(vitalOf(vital), target.map(String)), label).toEqual({ values: [...target] });
  }
});
