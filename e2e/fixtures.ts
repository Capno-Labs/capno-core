import { test as base, expect, type Page } from '@playwright/test';

/**
 * What every browser test starts from: a browser that has seen the tour
 * and put the getting-started checklist away (they cover the controls),
 * and a watch on every page for the two things no test should pass with:
 * an uncaught error, and anything the Content-Security-Policy blocked.
 */

// src/lib/demoTour.ts and src/lib/onboarding.ts.
const SEEN = [
  ['capno:demo:v1', JSON.stringify({ seenAtIso: '2026-01-01T00:00:00.000Z' })],
  ['capno:onboarding:v1', JSON.stringify({ dismissedAtIso: '2026-01-01T00:00:00.000Z' })],
] as const;

export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ context }, use) => {
      const problems: string[] = [];
      const watch = (page: Page) => {
        page.on('pageerror', (error) => problems.push(`${page.url()}: ${error.message}`));
        page.on('console', (message) => {
          if (message.type() === 'error' && /content security policy/i.test(message.text())) {
            problems.push(`${page.url()}: ${message.text()}`);
          }
        });
      };
      context.on('page', watch);
      await context.addInitScript((seen) => {
        // A new window is a blank page first, and a blank page has no storage.
        try {
          for (const [key, value] of seen) localStorage.setItem(key, value);
        } catch {
          return;
        }
      }, SEEN);
      await use(problems);
      expect(problems, 'uncaught errors and blocked loads').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/** True when nothing on the page is wider than the window. */
export async function fitsAcross(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
}

/** The number a monitor tile shows, by the vital's label (`HR`, `SpO₂`). */
export async function tileNumber(page: Page, label: string): Promise<number> {
  // The tile's label line holds its alarm limits; the reading is the one
  // large figure, marked `data-tile-value` (src/components/monitor/VitalTile.tsx).
  const tile = page.getByRole('button', { name: `${label} alarm setup` }).first();
  const text = await tile.locator('[data-tile-value]').first().innerText();
  return /^\d+$/.test(text.trim()) ? Number(text) : Number.NaN;
}
