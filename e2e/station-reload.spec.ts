import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * A learner station reloaded in the middle of a case: it shows again what
 * it was told and what it recorded, sends none of it again, and takes the
 * next press under a number of its own. The next learner, in the same tab
 * and on the same code, finds none of it.
 */
test.use({ serviceWorkers: 'block' });

const CASE = 'induction-hypotension';
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const logged = (page: Page, text: string) => page.locator('[data-run-record]').getByRole('listitem').filter({ hasText: text });
async function openLog(page: Page) {
  await tab(page, 'Record').click();
  await page.locator('[data-run-record]').getByRole('tab', { name: 'Log', exact: true }).click();
}
const TAKEN = { timeout: 20_000 };

test('reloaded mid-case, a station shows what it had, sends nothing twice, and the next learner in that tab finds none of it', async ({ context, page }) => {
  await page.goto(`/faculty/run/${CASE}`);
  const start = page.locator('[data-tour="start"]');
  const code = (await page.locator('[data-session-code]').first().innerText()).trim();
  await page.locator('[data-rules="automatic"]').click();
  const [station] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
  await expect(station.getByTestId('station-status')).toHaveText('Waiting to start');
  await page.bringToFront();
  await start.click();

  // The learner calls for help, reports a step and asks for a finding.
  await station.bringToFront();
  await expect(station.getByTestId('station-status')).toHaveText('Running', TAKEN);
  await station.getByTestId('call-help').click();
  const step = station.locator('[data-step]').first();
  const stepName = (await step.locator('span').first().innerText()).trim();
  await step.click();
  await expect(station.locator('[data-entry="sent"]')).toHaveCount(2, TAKEN);
  await expect(step).toContainText('Recorded at');
  // Something said to the station, if this case says anything by now.
  await station.waitForTimeout(1500);
  const said = await station.getByTestId('station-said').locator('li').allInnerTexts();
  const entries = await station.locator('[data-entry] [data-entry-text]').allInnerTexts();
  expect(entries).toHaveLength(2);

  await station.reload();
  await expect(station.getByTestId('station-status')).toHaveText('Running', TAKEN);
  // What it recorded and what it was told are there again, as they were.
  await expect(station.locator('[data-entry="sent"]')).toHaveCount(2);
  expect(await station.locator('[data-entry] [data-entry-text]').allInnerTexts()).toEqual(entries);
  for (const line of said) await expect(station.getByTestId('station-said')).toContainText(line.split('\n').at(-1)!);
  await expect(station.locator('[data-step]').first()).toContainText('Recorded at');
  await expect(station.locator('[data-step]').first()).not.toContainText('Not recorded');
  await expect(station.getByText(/is not available on this station|This station joined at/)).toHaveCount(0);

  // Nothing went twice: the record has each once, however long it stands.
  await station.waitForTimeout(3000);
  await page.bringToFront();
  await openLog(page);
  await expect(logged(page, 'Called for help')).toHaveCount(1, TAKEN);
  await expect(logged(page, stepName)).toHaveCount(1);

  // A press after the reload is a new one, taken once.
  await station.bringToFront();
  await station.getByTestId('call-help').click();
  await expect(station.locator('[data-entry="sent"]')).toHaveCount(3, TAKEN);
  await page.bringToFront();
  await expect(logged(page, 'Called for help')).toHaveCount(2, TAKEN);
  await page.waitForTimeout(2500);
  await expect(logged(page, 'Called for help')).toHaveCount(2);

  // Reloaded twice in a row: still the same three, sent once.
  await station.bringToFront();
  await station.reload();
  await station.reload();
  await expect(station.getByTestId('station-status')).toHaveText('Running', TAKEN);
  await expect(station.locator('[data-entry="sent"]')).toHaveCount(3);
  await page.bringToFront();
  await page.waitForTimeout(2500);
  await expect(logged(page, 'Called for help')).toHaveCount(2);

  // The next learner: the same case on the same code, and the same tab at
  // the station, opened on the new run's own link.
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await page.waitForURL(/\/debrief\/[^/]+$/);
  await page.getByRole('link', { name: 'Run next student' }).first().click();
  await expect(start).toBeVisible();
  await expect(page.locator('[data-session-code]').first()).toHaveText(code);
  await tab(page, 'Set up').click();
  await page.locator('[data-rules="automatic"]').click();
  const [fresh] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
  await expect(fresh.getByTestId('station-status')).toHaveText('Waiting to start');
  // The page takes the run's key out of its address once it has kept it:
  // the first learner's tab is given the same key, as the link would give it.
  const link = fresh.url();
  const key = `capno:station-key:v1:${code}`;
  const secret = await fresh.evaluate((name) => sessionStorage.getItem(name), key);
  expect(secret).toBeTruthy();
  await fresh.close();
  await station.bringToFront();
  await station.evaluate(([name, value]) => sessionStorage.setItem(name, value), [key, secret!] as const);
  await station.goto(link);
  await expect(station.getByTestId('station-status')).toHaveText('Waiting to start', TAKEN);
  await expect(station.locator('[data-entry]')).toHaveCount(0);
  await expect(station.getByTestId('station-said').locator('li')).toHaveCount(0);
  await page.bringToFront();
  await start.click();
  await station.bringToFront();
  await expect(station.getByTestId('station-status')).toHaveText('Running', TAKEN);
  await expect(station.locator('[data-entry]')).toHaveCount(0);
  for (const one of await station.locator('[data-step]').all()) await expect(one).toContainText('Not recorded');
  await expect(station.getByText(/is not available on this station|This station joined at/)).toHaveCount(0);
  // And a reload there brings back nothing of the learner before.
  await station.getByTestId('call-help').click();
  await expect(station.locator('[data-entry="sent"]')).toHaveCount(1, TAKEN);
  await station.reload();
  await expect(station.getByTestId('station-status')).toHaveText('Running', TAKEN);
  await expect(station.locator('[data-entry]')).toHaveCount(1);
  await expect(station.locator('[data-step]').first()).toContainText('Not recorded');
});

test('a station whose browser keeps nothing says from when it shows, and does not call what went before unrecorded', async ({ context, page }) => {
  await page.goto(`/faculty/run/${CASE}`);
  await page.locator('[data-rules="automatic"]').click();
  const [station] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
  await expect(station.getByTestId('station-status')).toHaveText('Waiting to start');
  await page.bringToFront();
  await page.locator('[data-tour="start"]').click();
  await station.bringToFront();
  await expect(station.getByTestId('station-status')).toHaveText('Running', TAKEN);
  const step = station.locator('[data-step]').first();
  const stepName = (await step.locator('span').first().innerText()).trim();
  await step.click();
  await expect(station.locator('[data-entry="sent"]')).toHaveCount(1, TAKEN);
  // Long enough in that a page coming to it has missed something.
  await station.waitForTimeout(11_000);
  // The tab's kept history is spoiled, as a browser that lost it would leave it.
  await station.evaluate(() => {
    const key = sessionStorage.getItem('capno:station-history-at:v1');
    if (!key) throw new Error('nothing was kept');
    sessionStorage.setItem(key, '{"v":1,"entries":');
  });
  await station.reload();
  await expect(station.getByTestId('station-status')).toHaveText('Running', TAKEN);
  await expect(station.getByTestId('station-said')).toContainText('is not available on this station');
  await expect(station.getByTestId('station-said')).toContainText('Ask your instructor before you repeat a step');
  // It claims nothing it cannot know: not that it was received, not that it was not.
  await expect(station.getByTestId('station-said')).not.toContainText(/in the session.s record|do not enter/);
  await expect(station.locator('[data-step]').first()).toContainText('Not recorded here since');
  // The record is whole all the same: the step is in it once.
  await page.bringToFront();
  await openLog(page);
  await expect(logged(page, stepName)).toHaveCount(1, TAKEN);
});
