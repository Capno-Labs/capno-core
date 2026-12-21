import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FITTED_WINDOW, fittingScale, LEAST_SCALE } from './fitScale';

describe('the monitor preview, fitted to its column', () => {
  it('is drawn at its own size where it fits', () => {
    expect(fittingScale(800, 600)).toBe(1);
    expect(fittingScale(600, 600)).toBe(1);
  });

  it('is scaled down to the room it has', () => {
    expect(fittingScale(450, 600)).toBeCloseTo(0.75);
  });

  it('stops shrinking where its numbers would be too small to read, and its column scrolls', () => {
    expect(LEAST_SCALE).toBe(0.6);
    expect(fittingScale(100, 600)).toBe(LEAST_SCALE);
  });

  it('is drawn at its own size when there is nothing yet to measure', () => {
    expect(fittingScale(0, 600)).toBe(1);
    expect(fittingScale(500, 0)).toBe(1);
    expect(fittingScale(Number.NaN, 600)).toBe(1);
  });

  it('fits the same windows as the stylesheet does', () => {
    // The screen's `fit` variants and this script's query must name the
    // same windows: one lays the columns out, the other scales the preview.
    const config = readFileSync(join(__dirname, '../../../tailwind.config.ts'), 'utf8');
    const queries = [...config.matchAll(/'(screen and \(min-width: \d+px\)[^']*)'/g)].map((m) => m[1]);
    expect(queries).toHaveLength(2);
    for (const query of queries) {
      expect(query).toContain('(min-height: 640px)');
      expect(Number(/min-width: (\d+)px/.exec(query)![1])).toBeGreaterThanOrEqual(1024);
    }
    expect(FITTED_WINDOW).toBe('screen and (min-width: 1024px) and (min-height: 640px)');
  });
});
