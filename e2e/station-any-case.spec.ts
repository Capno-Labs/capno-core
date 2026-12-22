import type { Page } from '@playwright/test';
import { expect, fitsAcross, test } from './fixtures';

/**
 * A learner station on a case with no rules: chosen before the start, off
 * unless chosen. What learners enter is in the log once, and nothing on
 * the monitor or in the checklist comes of it: the instructor does that.
 */
const CASE = 'laryngospasm-lma';
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const menu = (page: Page) => page.locator('summary[aria-label="More session controls"]');
/** The log, on the Record tab. */
async function openLog(page: Page) {
  await tab(page, 'Record').click();
  await page.locator('[data-run-record]').getByRole('tab', { name: 'Log', exact: true }).click();
}
const logged = (page: Page, text: RegExp) => page.locator('[data-run-record]').getByRole('listitem').filter({ hasText: text });

test('left off, the run is as it always was', async ({ page }) => {
  await page.goto(`/faculty/run/${CASE}`);
  const choice = page.getByTestId('station-choice');
  await expect(choice.locator('[data-station="off"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('station-link')).toHaveCount(0);
  await expect(page.getByTestId('rules-choice')).toHaveCount(0);
  await expect(tab(page, 'Learners')).toHaveCount(0);
  await page.locator('[data-tour="start"]').click();
  await menu(page).click();
  await expect(page.getByRole('menuitem', { name: /Reset/ })).toBeVisible();
  await page.keyboard.press('Escape');
  // It cannot join later: there is nothing to press, and it says so.
  await tab(page, 'Set up').click();
  await expect(choice).toContainText('Off for this run');
  await expect(choice.getByRole('button')).toHaveCount(0);
});

test('chosen before the start, it records what learners give once, and marks and changes nothing', async ({ context, page }) => {
  await page.goto(`/faculty/run/${CASE}`);
  const code = await page.locator('[data-session-code]').textContent();
  const choice = page.getByTestId('station-choice');
  await choice.locator('[data-station="on"]').click();
  await expect(choice.locator('[data-station="on"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-session-code]')).toHaveText(code!);
  await expect(choice).toContainText('Not available on this run: Reset');
  // No rules, so nothing about them; and nobody to run it in the room.
  await expect(page.getByTestId('rules-panel')).toHaveCount(0);
  await expect(page.getByTestId('open-room')).toHaveCount(0);

  const [station] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
  await station.setViewportSize({ width: 1024, height: 768 });
  await expect(station.getByTestId('station-status')).toHaveText('Waiting to start');
  await expect(station.getByRole('tab')).toHaveText(['Standard', 'Emergency', 'Other', 'Fluids', 'Pumps']);
  // No empty machine or steps beside the tray.
  await expect(station.getByRole('region', { name: 'Machine' })).toHaveCount(0);
  await expect(station.getByRole('region', { name: 'Steps and checks' })).toHaveCount(0);
  expect(await fitsAcross(station)).toBe(true);

  await page.bringToFront();
  await page.locator('[data-tour="start"]').click();
  await station.bringToFront();
  await expect(station.getByTestId('station-status')).toHaveText('Running');
  await station.locator('[data-item="propofol"]').click();
  await station.getByRole('button', { name: 'Raise dose' }).click();
  await station.getByTestId('give').click();
  await station.getByTestId('call-help').click();
  await expect(station.locator('[data-entry]')).toHaveCount(2);

  await page.bringToFront();
  await openLog(page);
  await expect(logged(page, /Propofol/)).toHaveCount(1, { timeout: 10_000 });
  await expect(logged(page, /Called for help/)).toHaveCount(1);
  // Nothing was marked, and no vital was moved, by any of it.
  await expect(logged(page, /marked|completed|observed/i)).toHaveCount(0);

  // What the instructor enters for the learners goes the same way.
  await tab(page, 'Learners').click();
  const pad = page.locator('[data-run-learners]').getByTestId('station');
  await expect(pad.getByTestId('pad-note')).toContainText('It marks nothing');
  await expect(pad.getByTestId('pad-note')).not.toContainText('rules');
  // The tray is there to be used: a whole shelf, not one squeezed to nothing.
  await pad.getByRole('tab', { name: 'Emergency' }).click();
  const tile = pad.locator('[data-item="atropine"]');
  await tile.scrollIntoViewIfNeeded();
  await expect(tile).toBeInViewport({ ratio: 1 });
  expect(await pad.getByRole('tabpanel').evaluate((shelf) => shelf.clientHeight)).toBeGreaterThan(200);
  await pad.getByTestId('call-help').click();
  await openLog(page);
  await expect(logged(page, /Called for help/)).toHaveCount(2, { timeout: 10_000 });

  // The instructor runs the case as on any run by hand.
  await page.keyboard.press('n');
  await expect(logged(page, /propofol/i).first()).toBeVisible();
  // No Reset on such a run.
  await menu(page).click();
  await expect(page.getByRole('menuitem', { name: /Reset/ })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Reloaded, it comes back, and the station with it.
  await page.reload();
  await expect(page.getByTestId('resumed')).toBeAttached();
  await expect(page.locator('[data-session-code]')).toHaveText(code!);
  await station.bringToFront();
  await expect(station.getByTestId('station-status')).toHaveText('Running');

  // The written record has what the learners entered, as the learners'.
  await page.bringToFront();
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await page.waitForURL(/\/debrief\//);
  const entered = page.locator('tr', { has: page.getByRole('cell', { name: 'Learners', exact: true }) });
  await expect(entered.filter({ hasText: 'Propofol' })).toHaveCount(1);
  await expect(entered.filter({ hasText: 'Called for help' })).toHaveCount(2);
  await expect(page.getByText('Instructor override')).toHaveCount(0);
});

test('a run with a station and no rules is not taken by the room screen or a solo run', async ({ page }) => {
  await page.goto(`/faculty/run/${CASE}`);
  await page.locator('[data-station="on"]').click();
  await page.locator('[data-tour="start"]').click();
  await page.waitForTimeout(500);
  for (const place of ['room', 'solo']) {
    await page.goto(`/${place}/${CASE}`);
    await expect(page.getByRole('heading', { name: 'This case cannot run by itself.' })).toBeVisible();
  }
  // And it is still the controller's to come back to.
  await page.goto(`/faculty/run/${CASE}`);
  await expect(page.getByTestId('resumed')).toBeAttached();
});
