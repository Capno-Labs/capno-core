import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * Whose each event is, on the instructor's screens, on a run with a case's
 * rules on: the event list and the run sheet each say it
 * beside the event, and each lets it be fired only the way that allows.
 * An event a rule of the case fires is not fired by a tap on its name; it
 * has "Fire now" inside its open card and its open row. At Manual every
 * event is the instructor's again. A case run by hand shows none of this.
 * The case is the one bundled case that comes with rules.
 */
const CASE = 'induction-hypotension';
const THEIRS = 'worsening-hypotension';
const CASES = 'propofol-induction';
const OTHER = 'start-sevoflurane';

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const card = (page: Page, id: string) => page.locator(`[data-flow-card="${id}"]`);
const row = (page: Page, id: string) => page.locator(`[data-sheet-row="${id}"]`);
const level = async (page: Page, to: 'automatic' | 'suggest' | 'manual') => {
  await tab(page, 'Set up').click();
  await page.locator(`[data-level="${to}"]`).click();
  await expect(page.locator(`[data-level="${to}"]`)).toHaveAttribute('aria-pressed', 'true');
  await tab(page, 'Run').click();
};

async function begin(page: Page) {
  await page.goto(`/faculty/run/${CASE}`);
  await tab(page, 'Set up').click();
  await page.locator('[data-rules="automatic"]').click();
  await expect(page.locator('[data-level="automatic"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-tour="start"]').click();
  await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
}

test('the event list says whose each event is, and fires the case’s only from "Fire now" inside its card', async ({ page }) => {
  await begin(page);
  await tab(page, 'All events').click();
  await expect(card(page, THEIRS).locator('[data-hand]')).toHaveAttribute('data-hand', 'you');
  await expect(card(page, CASES).locator('[data-hand]')).toHaveAttribute('data-hand', 'case');
  await expect(card(page, CASES).locator('[data-hand]')).toHaveText('By the case');

  // A tap on its name opens it and fires nothing.
  const held = card(page, CASES).locator('[data-flow-held="now"]');
  await held.click();
  await page.waitForTimeout(800);
  await expect(card(page, CASES)).toHaveAttribute('data-flow-state', 'upcoming');
  await expect(card(page, CASES).locator('[aria-label^="Make "]')).toHaveCount(0);
  // "Fire now" is inside, and fires it once.
  expect((await card(page, CASES).locator(`[data-fire-now="${CASES}"]`).boundingBox())!.height, 'room for a finger').toBeGreaterThanOrEqual(44);
  await card(page, CASES).locator(`[data-fire-now="${CASES}"]`).click();
  await expect(card(page, CASES)).not.toHaveAttribute('data-flow-state', 'upcoming');

  // Suggest: the case offers, and the word says so.
  await level(page, 'suggest');
  await tab(page, 'All events').click();
  await expect(card(page, OTHER).locator('[data-hand]')).toHaveText('The case suggests it');

  // Manual: every event that has not fired is the instructor's, by a tap on its name.
  await level(page, 'manual');
  await tab(page, 'All events').click();
  await expect(card(page, OTHER).locator('[data-hand]')).toHaveText('You fire');
  await expect(page.locator('[data-flow-held]')).toHaveCount(0);
  await expect(page.locator('[data-fire-now]')).toHaveCount(0);
  await expect(page.getByText(/Not done:/)).toHaveCount(0);
});

test('the run sheet says whose each row is, and has "Fire now" in the open row of an event the case fires', async ({ page }) => {
  await begin(page);
  await tab(page, 'Now').click();
  await page.locator('[data-sheet-toggle]').click();
  await expect(page.locator('[data-run-sheet]')).toBeVisible();
  await expect(row(page, CASES).locator('[data-hand]')).toHaveText('By the case');
  await expect(row(page, THEIRS).locator('[data-hand]')).toHaveText('You fire');
  // Folded, the row has no control; opened, it has "Fire now".
  const fireNow = row(page, CASES).locator(`[data-fire-now="${CASES}"]`);
  if ((await fireNow.count()) === 0) await row(page, CASES).getByRole('button').first().click();
  await expect(fireNow).toBeVisible();
  await expect(row(page, THEIRS).locator('[data-fire-now]')).toHaveCount(0);
  await page.waitForTimeout(600);
  await fireNow.click();
  await expect(row(page, CASES)).toHaveAttribute('data-sheet-state', /^(last|fired)$/);
  await expect(fireNow).toHaveCount(0);
});

test('at 1024 by 640 the sheet’s words for whose a row is, and "Fire now", fit in the window', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await begin(page);
  await tab(page, 'Now').click();
  await page.locator('[data-sheet-toggle]').click();
  await expect(page.locator('[data-run-sheet]')).toBeVisible();
  const within = async (what: ReturnType<typeof row>) => {
    await what.scrollIntoViewIfNeeded();
    const box = (await what.boundingBox())!;
    return box.x >= 0 && box.x + box.width <= 1024 && box.y >= 0 && box.y + box.height <= 640;
  };
  const hand = row(page, CASES).locator('[data-hand]');
  await expect(hand).toHaveText('By the case');
  expect(await within(hand), 'whose it is').toBe(true);
  const fireNow = row(page, CASES).locator(`[data-fire-now="${CASES}"]`);
  if ((await fireNow.count()) === 0) await row(page, CASES).getByRole('button').first().click();
  await expect(fireNow).toBeVisible();
  expect(await within(fireNow), '"Fire now"').toBe(true);
  expect((await fireNow.boundingBox())!.height, 'room for a finger').toBeGreaterThanOrEqual(44);
  // Nothing has pushed the page wider than the window.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('a case run by hand shows no such word anywhere, and fires as it always has', async ({ page }) => {
  await page.goto(`/faculty/run/${CASE}`);
  await page.locator('[data-tour="start"]').click();
  await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
  await tab(page, 'All events').click();
  await expect(page.locator('[data-hand]')).toHaveCount(0);
  await expect(page.locator('[data-flow-held]')).toHaveCount(0);
  await expect(page.locator('[data-fire-now]')).toHaveCount(0);
  await tab(page, 'Now').click();
  await page.locator('[data-sheet-toggle]').click();
  await expect(page.locator('[data-run-sheet]')).toBeVisible();
  await expect(page.locator('[data-hand]')).toHaveCount(0);
});
