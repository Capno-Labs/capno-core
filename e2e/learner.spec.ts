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

/**
 * A FIXTURE for the opening: the bundled case has none, so this is a copy
 * of the bundled scenario under another name, carrying the rules the app
 * ships for it with a made-up cast member and a made-up opening. The
 * lines say nothing about a patient and are not something to teach from.
 * It is put in the browser the way the case editor saves a case.
 */
const OPENING = ['Fixture opening line one: made up for the browser test.', 'Fixture opening line two: it says nothing about the patient.'];
const OPENING_AS_READ = [OPENING[0], `The fixture nurse: ${OPENING[1]}`];
const opened = (() => {
  const shipped = JSON.parse(readFileSync(join(__dirname, '..', 'src', 'lib', 'rules', 'cases', `${CASE}.json`), 'utf8')) as Record<string, unknown>;
  // A scenario's own rules are a case file less the names it takes from the scenario.
  const rules = Object.fromEntries(Object.entries(shipped).filter(([key]) => !['id', 'version', 'scenario', 'patient'].includes(key)));
  return {
    ...scenario,
    id: 'fixture-opening',
    title: 'Fixture: a case with an opening',
    rules: {
      ...rules,
      cast: { fixture_nurse: 'The fixture nurse' },
      opening: [{ tell: OPENING[0] }, { tell: OPENING[1], speaker: 'fixture_nurse' }],
    },
  };
})();
// src/lib/scenarios/customStore.ts.
const SAVED = JSON.stringify([{ id: opened.id, versions: [{ savedAtIso: '2026-01-01T00:00:00.000Z', scenario: opened }] }]);

test('a solo run: start, give a drug, reload, end', async ({ page }) => {
  await page.goto(`/solo/${CASE}`);
  await expect(page.getByTestId('solo-patient')).toContainText(scenario.patient.name);
  await expect(page.getByTestId('solo-practice')).toBeVisible();
  // The bundled case has no opening: its start card is as it always was.
  await expect(page.getByTestId('solo-opening')).toHaveCount(0);

  await page.getByTestId('solo-start').click();
  await expect(page.getByTestId('solo-running')).toBeVisible();
  const station = page.getByTestId('station');
  await expect(station.getByTestId('station-patient')).toBeVisible();
  await expect(station.getByTestId('opening-open')).toHaveCount(0);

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
  // The bundled case has no opening: nothing is drawn for one, here or there.
  await expect(station.getByTestId('station-status')).toHaveText('Waiting to start');
  await expect(station.getByTestId('station-opening')).toHaveCount(0);
  await expect(page.getByTestId('room-opening')).toHaveCount(0);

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
  // every line, and stands at its end, where the newest line is. The
  // window is the region that reads the lines out, and the list is in it.
  const log = station.getByRole('log', { name: 'What you were told' });
  await expect(log.getByTestId('station-said')).toHaveCount(1);
  const findings = station.locator('[data-finding]');
  const each = await findings.count();
  for (let round = 0; round < 2; round++) for (let i = 0; i < each; i++) await findings.nth(i).click();
  await expect(said.locator('li')).toHaveCount(2 + 2 * each);
  await expect(said.locator('li').first()).toContainText('Allergies:');
  const atItsEnd = () => log.evaluate((box) => box.scrollTop + box.clientHeight >= box.scrollHeight - 1);
  await expect.poll(() => log.evaluate((box) => box.scrollHeight > box.clientHeight)).toBe(true);
  await expect.poll(atItsEnd).toBe(true);
  expect(await fitsAcross(station), 'nothing wider than the window').toBe(true);

  // A learner who has scrolled back to read is left there when a line
  // arrives: a button says one has come, and takes them to it.
  const newLine = station.getByTestId('station-said-newest');
  await expect(newLine).toHaveCount(0);
  await log.evaluate(
    (box) =>
      new Promise<void>((moved) => {
        box.addEventListener('scroll', () => moved(), { once: true });
        box.scrollTop = 0;
      }),
  );
  await findings.first().click();
  await expect(said.locator('li')).toHaveCount(3 + 2 * each);
  await expect(newLine).toBeVisible();
  expect(await log.evaluate((box) => box.scrollTop)).toBeLessThan(2);
  await newLine.click();
  await expect(newLine).toHaveCount(0);
  await expect.poll(atItsEnd).toBe(true);

  // Ended on the room screen, the run is kept for the instructor's debrief.
  await page.bringToFront();
  await page.getByRole('button', { name: '■ End' }).click();
  await page.getByRole('button', { name: 'Confirm: end the case' }).click();
  await expect(page.getByTestId('room-ended')).toBeVisible();

  await page.goto('/debrief');
  await expect(page.locator('a[href^="/debrief/"]').first()).toBeVisible();
});

test('a case with an opening: learners read it before the start, and open it again during the run', async ({ context, page }) => {
  await context.addInitScript((saved) => {
    // A new window is a blank page first, and a blank page has no storage.
    try {
      localStorage.setItem('capno:custom-scenarios:v1', saved);
    } catch {
      return;
    }
  }, SAVED);

  // The room screen's start card draws it, under the names the cast gives.
  await page.goto(`/room/${opened.id}`);
  await expect(page.getByTestId('room-opening').locator('li')).toHaveText(OPENING_AS_READ);

  // A station has it before the start: on the screen while it waits.
  const [station] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
  await expect(station.getByTestId('station-status')).toHaveText('Waiting to start');
  const card = station.getByTestId('station-opening');
  await expect(card.locator('li')).toHaveText(OPENING_AS_READ);
  await expect(station.getByTestId('opening-open')).toHaveCount(0);
  expect(await fitsAcross(station), 'nothing wider than the window').toBe(true);

  // Started, the room screen is the monitor and nothing of the opening.
  await page.bringToFront();
  await page.getByTestId('room-start').click();
  await expect(page.getByTestId('room-running')).toBeVisible();
  await expect(page.getByText(OPENING[0])).toHaveCount(0);

  // At the station the card has made way for the work, and Opening opens the same lines again.
  await station.bringToFront();
  await expect(station.getByTestId('station-status')).toHaveText('Running');
  await expect(card).toHaveCount(0);
  await station.getByTestId('opening-open').click();
  const sheet = station.getByTestId('opening-sheet');
  await expect(sheet.locator('li')).toHaveText(OPENING_AS_READ);
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toHaveCount(0);
  // From the keyboard: the sheet opens with Close in focus, Tab does not
  // leave it for the screen behind, and Escape puts the keyboard back on
  // the button that opened it.
  const opener = station.getByTestId('opening-open');
  await opener.press('Enter');
  const close = sheet.getByRole('button', { name: 'Close' });
  await expect(close).toBeFocused();
  await station.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await station.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(opener).toBeFocused();
  // It is not something the case said during the run, and it names no case.
  // The region that reads lines out is there from the start, with nothing in it.
  await expect(station.getByRole('log', { name: 'What you were told' })).toBeEmpty();
  await expect(station.getByTestId('station-said')).toHaveCount(0);
  await expect(station.getByText(opened.title)).toHaveCount(0);
  await expect(station.locator('[data-step]').first()).toBeEnabled();

  await page.bringToFront();
  await page.getByRole('button', { name: '■ End' }).click();
  await page.getByRole('button', { name: 'Confirm: end the case' }).click();
  await expect(page.getByTestId('room-ended')).toBeVisible();

  // A solo run draws it on its start card, and its station opens it again.
  await page.goto(`/solo/${opened.id}`);
  await expect(page.getByTestId('solo-opening').locator('li')).toHaveText(OPENING_AS_READ);
  await page.getByTestId('solo-start').click();
  await expect(page.getByTestId('solo-running')).toBeVisible();
  await expect(page.getByTestId('solo-opening')).toHaveCount(0);
  await page.getByTestId('opening-open').click();
  await expect(page.getByTestId('opening-sheet').locator('li')).toHaveText(OPENING_AS_READ);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('opening-sheet')).toHaveCount(0);
  await expect(page.getByText(opened.title)).toHaveCount(0);
  expect(await fitsAcross(page), 'nothing wider than the window').toBe(true);

  await page.getByRole('button', { name: '■ End' }).click();
  await page.getByRole('button', { name: 'Confirm: end the case' }).click();
  await expect(page.getByTestId('solo-ended')).toBeVisible();
});
