import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * The run screen's Learners tab: the instructor enters what the learners
 * did, on a run with a case's rules on. What is entered counts as the
 * learners' own (the rules mark it), and nothing of it reaches the
 * learners' own station except what the case says back.
 */
const CASE = 'induction-hypotension';
const scenario = JSON.parse(readFileSync(join(__dirname, '..', 'src', 'scenarios', `${CASE}.json`), 'utf8')) as {
  expectedActions: { id: string; label: string }[];
};
const labelOf = (id: string) => scenario.expectedActions.find((a) => a.id === id)!.label;
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const marked = (page: Page, label: string) => page.getByRole('button', { name: `Change mark — ${label}` });

test('what the instructor enters under Learners is marked as the learners’ own, and stays off their station', async ({ context, page }) => {
  await page.goto(`/faculty/run/${CASE}`);
  await expect(page.locator('[data-tour="start"]')).toBeVisible();
  // Run by hand there is no Learners tab: nothing would judge what is entered.
  await expect(tab(page, 'Learners')).toHaveCount(0);

  await page.locator('[data-rules="automatic"]').click();
  await expect(tab(page, 'Learners')).toBeVisible();
  const [station] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
  await expect(station.getByTestId('station-status')).toHaveText('Waiting to start');

  await page.bringToFront();
  await page.locator('[data-tour="start"]').click();
  await tab(page, 'All events').click();
  // Every action's row on the screen: not only the critical ones, every group open.
  const critical = page.getByRole('button', { name: '● Critical only' });
  if ((await critical.getAttribute('aria-pressed')) === 'true') await critical.click();
  await page.getByRole('button', { name: 'Show all', exact: true }).click();
  await tab(page, 'Learners').click();
  const pad = page.locator('[data-run-learners]').getByTestId('station');
  await expect(pad).toHaveAttribute('aria-label', 'Enter for the learners');
  await expect(pad.getByTestId('pad-note')).toBeVisible();
  await expect(pad.getByTestId('station-status')).toHaveText('Running');

  // A step the learners report, entered here: the rules mark it, as they
  // would a press at the station.
  const verifyIv = labelOf('verify-iv');
  await pad.locator('[data-step="verify_iv"]').click();
  await expect(pad.locator('[data-step="verify_iv"]')).toContainText('Recorded at');
  await tab(page, 'Run').click();
  await expect(marked(page, verifyIv)).toBeVisible();
  await expect(marked(page, verifyIv)).toContainText('Observed');
  await tab(page, 'Learners').click();

  // A drug given, entered here: on the pad's record, with its Undo window.
  await pad.locator('[data-item="propofol"]').click();
  await pad.getByRole('button', { name: 'Raise dose' }).click();
  await pad.getByTestId('give').click();
  await expect(pad.locator('[data-entry]').first()).toContainText(/propofol/i);
  await expect(pad.locator('[data-entry="sent"]').first()).toContainText(/propofol/i);

  // The learners' station has recorded none of it.
  await station.bringToFront();
  await expect(station.getByTestId('station-status')).toHaveText('Running');
  await expect(station.locator('[data-entry]')).toHaveCount(0);
  await expect(station.locator('[data-step="verify_iv"]')).toContainText('Not recorded');
});
