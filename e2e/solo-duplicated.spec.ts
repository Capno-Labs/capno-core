import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/** The calls for help in the run this page keeps. */
const calls = (page: Page) =>
  page.evaluate(() => (JSON.stringify(sessionStorage.getItem('capno:rules-run:v1')).match(/call_help/g) ?? []).length);

/**
 * Two solo runs are open at once here, each drawing its own monitor. On the
 * CI runner WebKit draws with no graphics card (`playwright.config.ts`), and
 * with two monitors a page's own clock runs at a fraction of its pace: about
 * a fifth with the monitor small, less with it large. What is held here is
 * whose run a press is in, not how the page is laid out or how fast it
 * draws, so the window is one where the monitor is drawn small, a little
 * under the height at which a solo run draws it large, the two tests run
 * one after the other, and in WebKit on CI the two seconds a press can be
 * undone in are given three times the usual wait.
 * The pace of one run with the large monitor has its own test below, on
 * the usual wait everywhere.
 */
const SMALL_MONITOR = { width: 1080, height: 760 };
const WAIT = 15_000;

/** Press it, and wait until it can no longer be undone and is in the run. */
async function callForHelp(page: Page, expected: number, timeout = WAIT) {
  await page.bringToFront();
  await page.getByRole('button', { name: 'Call for help' }).click();
  await expect.poll(() => calls(page), { timeout }).toBe(expected);
}

test.describe('two at once, the monitor small', () => {
  test.use({ viewport: SMALL_MONITOR });
  // One pair of pages at a time: side by side, the two tests here had four
  // solo runs drawing at once on the runner.
  test.describe.configure({ mode: 'default' });

  for (const pressed of ['the first page', 'the copy'] as const) {
    test(`a solo run whose tab is duplicated: what is pressed on ${pressed} is in its run only`, async ({ context, page, browserName }) => {
      const both = process.env.CI && browserName === 'webkit' ? 3 * WAIT : WAIT;
      await page.goto('/solo/induction-hypotension');
      await page.getByTestId('solo-start').click();
      await expect(page.getByTestId('station-status')).toHaveText('Running');
      await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('capno:rules-run:v1') ?? '{}').started)).toBe(true);
      // As Duplicate does: a page opened by this one begins with a copy of its storage.
      const [copy] = await Promise.all([context.waitForEvent('page'), page.evaluate(() => void window.open(location.href))]);
      await expect(copy.getByTestId('station-status')).toHaveText('Running');

      const [here, other] = pressed === 'the copy' ? [copy, page] : [page, copy];
      await callForHelp(here, 1, both);
      // The other goes on: its own press is its first.
      expect(await calls(other)).toBe(0);
      await callForHelp(other, 1, both);
      expect(await calls(here)).toBe(1);

      // And each comes back after a reload with its own.
      for (const where of [here, other]) {
        await where.bringToFront();
        await where.reload();
        await expect(where.getByTestId('solo-running')).toBeVisible();
        expect(await calls(where)).toBe(1);
      }
    });
  }
});

// The pace the two above do not hold: one solo run with its monitor drawn
// large, as a tablet on its side draws it, still takes a press into its run
// in the time a press is given.
test('one solo run with the monitor drawn large: a press is in the run in good time', async ({ page }) => {
  await page.setViewportSize({ width: 1080, height: 810 });
  await page.goto('/solo/induction-hypotension');
  await page.getByTestId('solo-start').click();
  await expect(page.getByTestId('station-status')).toHaveText('Running');
  // The window is one the solo run draws its monitor large in.
  expect(await page.evaluate(() => matchMedia('(min-width: 1024px) and (min-height: 800px)').matches)).toBe(true);
  await expect(page.getByTestId('solo-monitor')).toBeVisible();
  await callForHelp(page, 1);
});
