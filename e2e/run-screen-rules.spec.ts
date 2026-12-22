import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, openGroup, showControls, test } from './fixtures';

/**
 * The faculty run screen on a run with a case's rules on, with a learner
 * station and a student display beside it. The case is the one bundled
 * case that comes with rules; what is pressed at the station is the case's
 * own steps and findings.
 */
const CASE = 'induction-hypotension';
const scenario = JSON.parse(readFileSync(join(__dirname, '..', 'src', 'scenarios', `${CASE}.json`), 'utf8')) as {
  baselineVitals: { hr: number };
  expectedActions: { id: string; label: string }[];
};
const labelOf = (id: string) => scenario.expectedActions.find((a) => a.id === id)!.label;

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
/** A marked action's row, folded to one line. */
const marked = (page: Page, label: string) => page.getByRole('button', { name: `Change mark — ${label}` });
/** One of the four marks on an action's open row. */
const markButton = (page: Page, label: string, word: 'Observed' | 'Missed') => page.getByRole('button', { name: `${label}: ${word}` });
const overruled = (label: string) => `The rules leave “${label}” to you for the rest of this run. Mark it yourself, here or at the debrief.`;

/** The bar's menu of session controls (copy, Auto events, skip, Reset). */
const sessionMenu = (page: Page) => page.locator('summary[aria-label="More session controls"]');

test('on a run with rules, a mark is cleared, the patient goes back to its start values, and what is off is not offered', async ({ context, page }) => {
  await page.goto(`/faculty/run/${CASE}`);
  await expect(page.locator('[data-tour="start"]')).toBeVisible();
  // Run by hand, the Controls offer learners the alarm setup (in the
  // Alarm limits group) and the return.
  await openGroup(page, 'alarms');
  const learnerAlarms = page.getByLabel(/Learners can do the same on their display/);
  await expect(learnerAlarms).toHaveCount(1);
  await expect(page.locator('[data-return-to-start]')).toHaveCount(1);
  await tab(page, 'Set up').click();
  const beforeStart = page.locator('[data-run-setup]');
  await expect(beforeStart).toContainText('Learners can silence alarms, set limits and switch alarms off on their display.');

  // The case's rules on, a learner station and a student display open.
  await page.locator('[data-rules="automatic"]').click();
  // With the rules on, how much they do is chosen at the top of the Set up tab.
  await expect(page.locator('[data-level="automatic"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('rules-choice')).toContainText('Skipping ahead and learners’ alarm setup are not offered.');
  await expect(beforeStart).toContainText('Only you can change alarm limits.');
  await expect(beforeStart).not.toContainText('Learners can silence alarms');
  const [station] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
  await expect(station.getByTestId('station-status')).toHaveText('Waiting to start');
  const code = (await page.locator('[data-session-code]').first().innerText()).trim();
  const display = await context.newPage();
  await display.goto('/student');
  await display.getByLabel('Session code').fill(code);
  await display.getByRole('button', { name: /join/i }).click();
  await expect(display.locator('[data-monitor]')).toBeVisible();

  await page.bringToFront();
  await page.locator('[data-tour="start"]').click();
  // From the start the Run tab is open; the rules' level is one tap away, in Set up.
  await expect(page.getByTestId('rules-panel')).toBeHidden();
  await page.getByRole('tab', { name: 'Set up', exact: true }).click();
  await expect(page.getByTestId('rules-panel')).toBeVisible();
  // The learner station's link stays there after the start.
  await expect(page.getByTestId('station-link')).toBeVisible();
  await tab(page, 'Run').click();

  // What stays off on such a run is not drawn: no skipping ahead even with
  // Auto events on, and no alarm setup for learners.
  await sessionMenu(page).click();
  await page.getByRole('menuitem', { name: 'Auto events: off' }).click();
  await sessionMenu(page).click();
  await expect(page.getByRole('menuitem', { name: 'Auto events: on' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: '+1 min' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: '+5 min' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: /Reset/ })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Auto events: on' }).click();
  await sessionMenu(page).click();
  await expect(page.getByRole('menuitem', { name: 'Auto events: off' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(learnerAlarms).toHaveCount(0);

  await tab(page, 'All events').click();
  // Every action's row on the screen: not only the critical ones, every group open.
  const critical = page.getByRole('button', { name: '● Critical only' });
  if ((await critical.getAttribute('aria-pressed')) === 'true') await critical.click();
  await expect(critical).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Show all', exact: true }).click();
  const verifyIv = labelOf('verify-iv');
  const preoxygenate = labelOf('preoxygenate');
  await expect(markButton(page, verifyIv, 'Observed')).toBeVisible();

  // A step reported at the station, and something asked: the rules mark the step's row.
  await station.bringToFront();
  await station.locator('[data-finding="history"]').click();
  const said = station.getByTestId('station-said');
  await expect(said.locator('li')).toHaveCount(1);
  const reported = station.locator('[data-step="verify_iv"]');
  await reported.click();
  await expect(reported).toContainText('Recorded at');
  await page.bringToFront();
  await expect(marked(page, verifyIv)).toContainText('Observed');

  // The rules' mark, cleared: tap the row, then the status it has.
  await marked(page, verifyIv).click();
  await expect(markButton(page, verifyIv, 'Observed')).toHaveAttribute('aria-pressed', 'true');
  await markButton(page, verifyIv, 'Observed').click();
  await expect(markButton(page, verifyIv, 'Observed')).toHaveAttribute('aria-pressed', 'false');
  await expect(marked(page, verifyIv)).toHaveCount(0);
  // A line says the action is now the instructor's, and the log has the clearing.
  await expect(page.getByText(overruled(verifyIv))).toBeVisible();
  await tab(page, 'Record').click();
  const log = page.locator('[data-run-record]');
  await expect(log.getByText('mark cleared (was done)')).toBeVisible();
  await tab(page, 'Run').click();
  // Nothing of it reaches the learners: the step still reads as recorded.
  await expect(reported).toContainText('Recorded at');

  // The instructor's own mark, cleared: the rules carry on, and mark the
  // row when the learners do the thing.
  await markButton(page, preoxygenate, 'Missed').click();
  await expect(marked(page, preoxygenate)).toContainText('Missed');
  await marked(page, preoxygenate).click();
  await markButton(page, preoxygenate, 'Missed').click();
  await expect(markButton(page, preoxygenate, 'Missed')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText(overruled(preoxygenate))).toHaveCount(0);
  await tab(page, 'Record').click();
  await expect(log.getByText('mark cleared (was missed)')).toBeVisible();
  await tab(page, 'Run').click();
  await station.bringToFront();
  await station.locator('[data-step="preox"]').click();
  await expect(station.locator('[data-step="preox"]')).toContainText('Recorded at');
  await page.bringToFront();
  await expect(marked(page, preoxygenate)).toContainText('Observed');
  // The row the rules were overruled on is still the instructor's to mark.
  await expect(marked(page, verifyIv)).toHaveCount(0);

  // A number moved, and the patient taken back to its start values. The
  // question says what else that does on a run with rules.
  await showControls(page);
  await page.getByRole('radio', { name: 'Instant' }).click();
  const typed = page.getByLabel('HR typed target');
  await typed.fill(String(scenario.baselineVitals.hr + 40));
  await typed.press('Enter');
  await expect(typed).toHaveValue(String(scenario.baselineVitals.hr + 40));
  const back = page.locator('[data-return-to-start]');
  await back.getByRole('button', { name: 'Return to start values' }).click();
  await expect(back).toContainText('Changes still on their way from an event that you or the rules fired are dropped');
  await expect(back).toContainText('and so do the later changes of one that has fired.');
  await expect(back).toContainText('what the learners have given and set stay.');
  await expect(back).toContainText(
    'The rules go on reading the numbers and answering what the learners do; an event they fire only once does not come again by itself.',
  );
  await back.getByRole('button', { name: 'Return', exact: true }).click();
  await expect(typed).toHaveValue(String(scenario.baselineVitals.hr));
  await tab(page, 'Record').click();
  await expect(log.getByText('Returned to start values')).toBeVisible();
  // The learners are told nothing by it, and the clock was not put back.
  await expect(said.locator('li')).toHaveCount(1);
  await expect(page.locator('[data-run-clock]')).not.toHaveText('0:00');
  await expect(display.locator('[data-monitor]')).toBeVisible();

  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await expect(page).toHaveURL(/\/debrief\/[^/]+$/);
});
