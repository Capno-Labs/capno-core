import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * One learner after another on the same case, with a learner station and a
 * display open: the second starts on a clean record, on the code the
 * display already has, and what the first one's station still sends reaches
 * nobody. Each record, opened again later, holds its own learner only.
 */
test.use({ serviceWorkers: 'block' });
test.afterEach(({ context }) => context.unrouteAll({ behavior: 'ignoreErrors' }));

const CASES = [
  { kind: 'its rules on', id: 'induction-hypotension', choose: '[data-rules="automatic"]' },
  { kind: 'a station and no rules', id: 'laryngospasm-lma', choose: '[data-station="on"]' },
];
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });

/** No bundled case has a rating scale: this one gets it as it is fetched. */
async function withScale(context: BrowserContext, id: string) {
  const scale =
    '"assessment":{"subject":"learner","levels":[{"id":"met","label":"Met"},{"id":"not-met","label":"Not met"}],"rows":[{"id":"r1","label":"Row one"},{"id":"r2","label":"Row two"}]}';
  await context.route(/_next\/static\/chunks\/.*\.js/, async (route) => {
    const response = await route.fetch();
    return route.fulfill({ response, body: (await response.text()).replaceAll(`{"id":"${id}"`, `{${scale},"id":"${id}"`) });
  });
}

const openRecord = async (page: Page, part: 'Notes' | 'Rating scale' | 'Log') => {
  await tab(page, 'Record').click();
  await page.locator('[data-run-record]').getByRole('tab', { name: part, exact: true }).click();
};
const names = (page: Page) => page.locator('[data-rating-panel]').getByPlaceholder('Names, separated by commas');

/** What the instructor and the learner do in one run. */
async function work(page: Page, station: Page, who: string, level: string) {
  await station.bringToFront();
  await expect(station.getByTestId('station-status')).toHaveText('Running');
  await station.getByTestId('call-help').click();
  await expect(station.locator('[data-entry]')).toHaveCount(1);
  await page.bringToFront();
  await page.getByLabel('New note').fill(`Note on ${who}`);
  await page.keyboard.press('Enter');
  await openRecord(page, 'Rating scale');
  await names(page).fill(who);
  await names(page).press('Enter');
  await page.locator(`[data-rating-row="r1"] [data-rating-level="${level}"]`).click();
  await openRecord(page, 'Log');
  await expect(page.locator('[data-run-record]').getByRole('listitem').filter({ hasText: 'Called for help' })).toHaveCount(1, { timeout: 10_000 });
}

async function end(page: Page): Promise<string> {
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await page.waitForURL(/\/debrief\/[^/]+$/);
  return page.url();
}

/** Who it was is asked for at the debrief, and nobody is there before. */
async function nameThem(page: Page, who: string) {
  const learners = page.getByText('Learners:').locator('..');
  await expect(learners).toContainText('Learners: —');
  await learners.getByRole('button', { name: 'edit' }).click();
  await page.getByPlaceholder('Comma-separated learner names').fill(who);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(learners).toContainText(who);
}

/** The record is `who`'s, with one entry at the station, and nothing in it is the other's. */
async function holdsOnly(page: Page, who: string, other: string, level: string) {
  await expect(page.getByText(`Note on ${who}`).first()).toBeVisible();
  await expect(page.getByText('Learners:').locator('..')).toContainText(who);
  await expect(page.getByText(`${who}: 1 of 2 rated`)).toBeVisible();
  await expect(page.locator('[data-rating-row="r1"]').first()).toContainText(level);
  const entered = page.locator('tr', { has: page.getByRole('cell', { name: 'Learners', exact: true }) });
  await expect(entered.filter({ hasText: 'Called for help' })).toHaveCount(1);
  await expect(page.getByText(other)).toHaveCount(0);
}

for (const { kind, id, choose } of CASES) {
  test(`the next learner starts on a clean record: a case with ${kind}`, async ({ context, page }) => {
    await withScale(context, id);
    await page.goto(`/faculty/run/${id}`);
    const start = page.locator('[data-tour="start"]');
    const code = (await page.locator('[data-session-code]').first().innerText()).trim();
    const display = await context.newPage();
    await display.goto('/student');
    await display.getByLabel('Session code').fill(code);
    await display.getByRole('button', { name: /join/i }).click();
    await expect(display.locator('[data-monitor]')).toBeVisible();

    const openStation = async () => {
      await page.bringToFront();
      await tab(page, 'Set up').click();
      await page.locator(choose).click();
      const [station] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
      await expect(station.getByTestId('station-status')).toHaveText('Waiting to start');
      await page.bringToFront();
      return station;
    };

    const first = await openStation();
    await start.click();
    await work(page, first, 'Alex Able', 'met');
    const alex = await end(page);
    await nameThem(page, 'Alex Able');
    await holdsOnly(page, 'Alex Able', 'Blair Baker', 'Met');
    await expect(first.getByTestId('station-status')).toHaveText('Case ended');

    await expect(display.getByText('Session ended', { exact: true })).toBeVisible();

    // One press from the debrief, in view without looking for it.
    const next = page.getByRole('link', { name: 'Run next student' }).first();
    await expect(next).toBeInViewport({ ratio: 1 });
    await next.click();
    await expect(start).toBeVisible();
    await expect(page.locator('[data-session-code]').first()).toHaveText(code);
    // Nothing of the first one's is there, before the start or after it.
    const clean = async () => {
      await openRecord(page, 'Rating scale');
      await expect(names(page)).toHaveValue('');
      await expect(page.locator('[data-rating-row] [aria-pressed="true"]')).toHaveCount(0);
      await expect(page.getByText(/Alex Able/)).toHaveCount(0);
    };
    await clean();
    const second = await openStation();
    await expect(second.locator('[data-entry]')).toHaveCount(0);
    await start.click();
    await clean();
    // The display goes on with the new run by itself; the first one's
    // station does not: it is no longer anybody's.
    await display.bringToFront();
    await expect(display.getByText('Session ended', { exact: true })).toHaveCount(0);
    await expect(display.locator('[data-monitor]')).toBeVisible();
    await expect(display.getByText(/Alex Able|Note on/)).toHaveCount(0);
    await first.bringToFront();
    await expect(first.getByTestId('station-status')).not.toHaveText('Running');
    await expect(first.getByTestId('call-help')).toBeDisabled();
    await first.reload();
    await expect(first.getByTestId('call-help')).toHaveCount(0);

    await work(page, second, 'Blair Baker', 'not-met');
    const blair = await end(page);
    expect(blair).not.toBe(alex);
    await nameThem(page, 'Blair Baker');
    await holdsOnly(page, 'Blair Baker', 'Alex Able', 'Not met');

    // Opened again from a page that knows nothing of the runs.
    const later = await context.newPage();
    await later.goto(alex);
    await holdsOnly(later, 'Alex Able', 'Blair Baker', 'Met');
    await later.goto(blair);
    await holdsOnly(later, 'Blair Baker', 'Alex Able', 'Not met');
  });
}
