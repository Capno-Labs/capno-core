import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/** The calls for help in the run this page keeps. */
const calls = (page: Page) =>
  page.evaluate(() => (JSON.stringify(sessionStorage.getItem('capno:rules-run:v1')).match(/call_help/g) ?? []).length);

/**
 * Press it, and wait until it can no longer be undone and is in the run.
 * Two solo runs are open at once here, each drawing its own monitor, and on
 * the CI runner WebKit draws a monitor several times slower than a laptop
 * does (`playwright.config.ts`): with two, a page's own clock runs at a
 * fraction of its pace, and the two seconds a press can be undone in take
 * far longer. So on CI the wait is three times as long, as its tests are.
 */
async function callForHelp(page: Page, expected: number) {
  await page.bringToFront();
  await page.getByRole('button', { name: 'Call for help' }).click();
  await expect.poll(() => calls(page), { timeout: process.env.CI ? 45_000 : 15_000 }).toBe(expected);
}

for (const pressed of ['the first page', 'the copy'] as const) {
  test(`a solo run whose tab is duplicated: what is pressed on ${pressed} is in its run only`, async ({ context, page }) => {
    await page.goto('/solo/induction-hypotension');
    await page.getByTestId('solo-start').click();
    await expect(page.getByTestId('station-status')).toHaveText('Running');
    await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('capno:rules-run:v1') ?? '{}').started)).toBe(true);
    // As Duplicate does: a page opened by this one begins with a copy of its storage.
    const [copy] = await Promise.all([context.waitForEvent('page'), page.evaluate(() => void window.open(location.href))]);
    await expect(copy.getByTestId('station-status')).toHaveText('Running');

    const [here, other] = pressed === 'the copy' ? [copy, page] : [page, copy];
    await callForHelp(here, 1);
    // The other goes on: its own press is its first.
    expect(await calls(other)).toBe(0);
    await callForHelp(other, 1);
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
