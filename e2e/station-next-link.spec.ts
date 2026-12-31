import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * One tablet, one learner after another. The next learner's station link
 * has the same code as the last one's (the display's code is handed on)
 * and another key after the `#`. Opened in the tab the last learner's
 * station is still in, a browser does not load the page again: only the
 * part after the `#` has changed. The station must take the new link all
 * the same, and show nothing of the learner before.
 *
 * The link here is the one the run screen copies: nothing is put into the
 * tab's storage by the test.
 */
test.use({ serviceWorkers: 'block' });

const CASE = 'induction-hypotension';
const TAKEN = { timeout: 20_000 };
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const logged = (page: Page, text: string) => page.locator('[data-run-record]').getByRole('listitem').filter({ hasText: text });
async function openLog(page: Page) {
  await tab(page, 'Record').click();
  await page.locator('[data-run-record]').getByRole('tab', { name: 'Log', exact: true }).click();
}
const entries = (station: Page) => station.locator('[data-entry]');
const said = (station: Page) => station.getByTestId('station-said').locator('li');

/** The link "Copy station link" puts on the clipboard, read as it is copied. */
async function copiedLink(page: Page): Promise<string> {
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => void ((window as unknown as { copied?: string }).copied = text) },
    });
  });
  await page.getByTestId('copy-station-link').first().click();
  const link = await page.evaluate(() => (window as unknown as { copied?: string }).copied ?? '');
  expect(link).toMatch(/\/station\?code=[A-Z0-9]+.*#/);
  return link;
}

/** A run with its rules on, one learner at a station, a display joined; then ended, and the next student set up. */
async function firstLearnerThenNext(context: BrowserContext, page: Page) {
  await page.goto(`/faculty/run/${CASE}`);
  const start = page.locator('[data-tour="start"]');
  const code = (await page.locator('[data-session-code]').first().innerText()).trim();
  await page.locator('[data-rules="automatic"]').click();
  const display = await context.newPage();
  await display.goto('/student');
  await display.getByLabel('Session code').fill(code);
  await display.getByRole('button', { name: /join/i }).click();
  await expect(display.locator('[data-monitor]')).toBeVisible();

  // The first learner's station, opened by the link itself.
  await page.bringToFront();
  const firstLink = await copiedLink(page);
  const station = await context.newPage();
  await station.goto(firstLink);
  await expect(station.getByTestId('station-status')).toHaveText('Waiting to start', TAKEN);
  expect(new URL(station.url()).hash).toBe('');
  await page.bringToFront();
  await start.click();
  await station.bringToFront();
  await expect(station.getByTestId('station-status')).toHaveText('Running', TAKEN);
  await station.getByTestId('call-help').click();
  await station.locator('[data-step]').first().click();
  await expect(station.locator('[data-entry="sent"]')).toHaveCount(2, TAKEN);
  await station.getByTestId('call-help').click();
  await expect(station.locator('[data-entry="sent"]')).toHaveCount(3, TAKEN);

  await page.bringToFront();
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await page.waitForURL(/\/debrief\/[^/]+$/);
  const firstRecord = page.url();
  await expect(station.getByTestId('station-status')).toHaveText('Case ended', TAKEN);
  await page.getByRole('link', { name: 'Run next student' }).first().click();
  await expect(start).toBeVisible();
  await expect(page.locator('[data-session-code]').first()).toHaveText(code);
  await tab(page, 'Set up').click();
  await page.locator('[data-rules="automatic"]').click();
  const nextLink = await copiedLink(page);
  // The same code, another key.
  expect(new URL(nextLink).search).toBe(new URL(firstLink).search);
  expect(new URL(nextLink).hash).not.toBe(new URL(firstLink).hash);
  return { start, code, display, station, firstRecord, nextLink };
}

test('the next learner’s link, opened in the tab the last learner’s station is still in, joins the new run with nothing of the last one', async ({ context, page }) => {
  const { start, display, station, firstRecord, nextLink } = await firstLearnerThenNext(context, page);

  // The link, in the tab that still shows the first learner's ended case.
  await station.bringToFront();
  await expect(entries(station)).toHaveCount(3);
  const loadedAt = await station.evaluate(() => performance.timeOrigin);
  await station.goto(nextLink);
  // The browser kept the document: this is the path a full load never takes.
  expect(await station.evaluate(() => performance.timeOrigin)).toBe(loadedAt);

  // Before the new learner can do anything: the new run, and nothing of the last.
  await expect(station.getByTestId('station-status')).toHaveText('Waiting to start', TAKEN);
  await expect(entries(station)).toHaveCount(0);
  await expect(said(station)).toHaveCount(0);
  await expect(station.getByText('Case ended')).toHaveCount(0);
  // The key is out of the address, as on a first opening.
  await expect.poll(() => new URL(station.url()).hash).toBe('');
  for (const button of await station.locator('[data-step]').all()) await expect(button).toBeDisabled();

  await page.bringToFront();
  await start.click();
  await station.bringToFront();
  await expect(station.getByTestId('station-status')).toHaveText('Running', TAKEN);
  await expect(entries(station)).toHaveCount(0);
  for (const step of await station.locator('[data-step]').all()) await expect(step).toContainText('Not recorded');
  await expect(station.getByText(/is not available on this station|This station joined at|Not confirmed/)).toHaveCount(0);

  // The new learner's one press is the new run's only entry: nothing the
  // last learner sent, or had waiting, has come into it.
  await station.getByTestId('call-help').click();
  await expect(station.locator('[data-entry="sent"]')).toHaveCount(1, TAKEN);
  await page.bringToFront();
  await openLog(page);
  await expect(logged(page, 'Called for help')).toHaveCount(1, TAKEN);
  await page.waitForTimeout(2500);
  await expect(logged(page, 'Called for help')).toHaveCount(1);
  await expect(page.locator('[data-run-record]').getByRole('listitem').filter({ hasText: /Learners|Station/ }).filter({ hasNotText: 'Called for help' })).toHaveCount(0);

  // A reload keeps the new learner's entry, once, and brings back nothing older.
  await station.bringToFront();
  await station.reload();
  await expect(station.getByTestId('station-status')).toHaveText('Running', TAKEN);
  await expect(station.locator('[data-entry="sent"]')).toHaveCount(1);
  await expect(entries(station)).toHaveCount(1);
  await page.bringToFront();
  await page.waitForTimeout(2500);
  await expect(logged(page, 'Called for help')).toHaveCount(1);

  // The display went on by itself and shows the new run.
  await expect(display.locator('[data-monitor]')).toBeVisible();
  await expect(display.getByText('Session ended', { exact: true })).toHaveCount(0);

  // Two records, each its own.
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await page.waitForURL(/\/debrief\/[^/]+$/);
  expect(page.url()).not.toBe(firstRecord);
  const entered = (of: Page) => of.locator('tr', { has: of.getByRole('cell', { name: 'Learners', exact: true }) });
  await expect(entered(page).filter({ hasText: 'Called for help' })).toHaveCount(1);
  const earlier = await context.newPage();
  await earlier.goto(firstRecord);
  await expect(entered(earlier).filter({ hasText: 'Called for help' })).toHaveCount(2);
});

test('the same link in a new tab joins as it always has, and the tab left on the last run stays out of the new one', async ({ context, page }) => {
  const { start, station: old, nextLink } = await firstLearnerThenNext(context, page);
  const fresh = await context.newPage();
  await fresh.goto(nextLink);
  await expect(fresh.getByTestId('station-status')).toHaveText('Waiting to start', TAKEN);
  expect(new URL(fresh.url()).hash).toBe('');
  await expect(entries(fresh)).toHaveCount(0);
  await page.bringToFront();
  await start.click();
  await fresh.bringToFront();
  await expect(fresh.getByTestId('station-status')).toHaveText('Running', TAKEN);
  await fresh.getByTestId('call-help').click();
  await expect(fresh.locator('[data-entry="sent"]')).toHaveCount(1, TAKEN);

  // The tab nobody touched is still the last run's: ended, and it can press nothing.
  await old.bringToFront();
  await expect(old.getByTestId('station-status')).toHaveText('Case ended');
  await expect(old.getByTestId('call-help')).toBeDisabled();
  await expect(entries(old)).toHaveCount(3);
  await page.bringToFront();
  await openLog(page);
  await expect(logged(page, 'Called for help')).toHaveCount(1, TAKEN);
});
