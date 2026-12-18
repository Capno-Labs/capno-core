import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, fitsAcross, test } from './fixtures';

/**
 * The screens a learner uses: a solo run, and a learner station beside a
 * room screen. Both run the one bundled case that comes with rules, so
 * the case answers by itself.
 */
const CASE = 'induction-hypotension';
const scenario = JSON.parse(readFileSync(join(__dirname, '..', 'src', 'scenarios', `${CASE}.json`), 'utf8')) as {
  title: string;
  patient: { name: string; allergies: string[]; pmh: string[] };
};

test('a solo run: start, give a drug, reload, end', async ({ page }) => {
  await page.goto(`/solo/${CASE}`);
  await expect(page.getByTestId('solo-patient')).toContainText(scenario.patient.name);
  await expect(page.getByTestId('solo-practice')).toBeVisible();

  await page.getByTestId('solo-start').click();
  await expect(page.getByTestId('solo-running')).toBeVisible();
  const station = page.getByTestId('station');
  await expect(station.getByTestId('station-patient')).toBeVisible();

  // A learner's screen never names the case.
  await expect(page.getByText(scenario.title)).toHaveCount(0);
  expect(await fitsAcross(page), 'nothing wider than the window').toBe(true);

  // Draw a dose up and give it: it is on the record at the foot.
  await station.locator('[data-item="propofol"]').click();
  await station.getByRole('button', { name: 'Raise dose' }).click();
  await expect(station.getByTestId('amount')).not.toHaveText('--');
  await station.getByTestId('give').click();
  await expect(station.locator('[data-entry]').first()).toContainText(/propofol/i);

  // The clock moves, and a reload brings the same run back.
  await expect(station.getByTestId('station-clock')).not.toHaveText('0:00');
  await page.reload();
  await expect(page.getByTestId('solo-running')).toBeVisible();
  await expect(page.getByTestId('station-clock')).not.toHaveText('0:00');

  await page.getByRole('button', { name: '■ End' }).click();
  await page.getByRole('button', { name: 'Confirm: end the case' }).click();
  await expect(page.getByTestId('solo-ended')).toBeVisible();
});

test('a learner station works a case run from the room screen', async ({ context, page }) => {
  await page.goto(`/room/${CASE}`);
  await expect(page.getByTestId('room-station')).toBeVisible();

  // The station opens in a window of its own, joined by the key in its link.
  const [station] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
  await expect(station.getByTestId('station-patient')).toBeVisible();
  // The key is taken out of the address bar as the page opens.
  expect(new URL(station.url()).hash).toBe('');

  await page.bringToFront();
  await page.getByTestId('room-start').click();
  await expect(page.getByTestId('room-running')).toBeVisible();
  await expect(page.getByText(scenario.title)).toHaveCount(0);

  // A step reported at the station is recorded there with its time.
  await station.bringToFront();
  await expect(station.getByText(scenario.title)).toHaveCount(0);
  const step = station.locator('[data-step]').first();
  await expect(step).toBeEnabled();
  await step.click();
  await expect(step).toContainText('Recorded at');

  // What the station is told stays, in the order it was said: a second
  // answer comes under the first and does not replace it. The answers are
  // the case's own, in the scenario's own words.
  const said = station.getByTestId('station-said');
  await station.locator('[data-finding="allergies"]').click();
  await station.locator('[data-finding="history"]').click();
  await expect(said.locator('li')).toHaveCount(2);
  await expect(said.locator('li')).toContainText([
    `Allergies: ${scenario.patient.allergies.join('; ')}.`,
    `History: ${scenario.patient.pmh.join('; ')}.`,
  ]);
  // Asked again and again, the list grows longer than its window, keeps
  // every line, and stands at its end, where the newest line is.
  const findings = station.locator('[data-finding]');
  const each = await findings.count();
  for (let round = 0; round < 2; round++) for (let i = 0; i < each; i++) await findings.nth(i).click();
  await expect(said.locator('li')).toHaveCount(2 + 2 * each);
  await expect(said.locator('li').first()).toContainText('Allergies:');
  await expect
    .poll(() => said.evaluate((list) => list.scrollHeight > list.clientHeight && list.scrollTop + list.clientHeight >= list.scrollHeight - 1))
    .toBe(true);
  expect(await fitsAcross(station), 'nothing wider than the window').toBe(true);

  // Ended on the room screen, the run is kept for the instructor's debrief.
  await page.bringToFront();
  await page.getByRole('button', { name: '■ End' }).click();
  await page.getByRole('button', { name: 'Confirm: end the case' }).click();
  await expect(page.getByTestId('room-ended')).toBeVisible();

  await page.goto('/debrief');
  await expect(page.locator('a[href^="/debrief/"]').first()).toBeVisible();
});
