import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';

/**
 * Two events of a case may have the same name. What the run screen says of
 * one of them (what just happened, what learners should do, the seconds a
 * rating is timed by) must never be the other's.
 */
const scenario = JSON.parse(readFileSync(join(__dirname, '..', 'src/scenarios/laryngospasm-lma.json'), 'utf8'));
scenario.id = 'repeated-labels';
scenario.title = 'Two events with one name';
for (const [index, word] of ['first', 'second'].entries()) {
  const action = scenario.expectedActions[index];
  action.label = `Record the ${word} check`;
  action.critical = true;
  const event = scenario.events[index];
  event.label = 'Repeat check';
  event.description = `The ${word} prompt`;
  event.actionIds = [action.id];
}
const [first, second] = scenario.events;
scenario.assessment = {
  subject: 'team',
  levels: [
    { id: 'met', label: 'Met' },
    { id: 'not-met', label: 'Not met' },
  ],
  rows: [first, second].map((event: { id: string }, i: number) => ({
    id: `row-${i}`,
    label: `Answers check ${i + 1}`,
    timing: { fromEventId: event.id, within: { met: 30 } },
  })),
};

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const latest = (page: Page) => page.locator('[data-now-latest]');
const fireNext = async (page: Page, id: string) => {
  await page.locator(`[data-next-bar] [data-fire="${id}"]`).click();
  await expect(latest(page)).toHaveAttribute('data-now-latest', id);
  // Presses meant apart are spaced past the double-press guard.
  await page.waitForTimeout(620);
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(
    (records) => localStorage.setItem('capno:custom-scenarios:v1', JSON.stringify(records)),
    [{ id: scenario.id, versions: [{ savedAtIso: '2026-01-01T00:00:00.000Z', scenario }] }],
  );
  await page.goto(`/faculty/run/${scenario.id}`);
  await page.locator('[data-tour="start"]').click();
});

test('Now follows the event fired again when two events have the same label', async ({ page }) => {
  await fireNext(page, first.id);
  await fireNext(page, second.id);
  await tab(page, 'All events').click();
  await page.getByRole('button', { name: 'Show all', exact: true }).click();
  const card = page.locator(`[data-flow-card="${first.id}"]`);
  const again = card.getByRole('button', { name: /Fire again/ });
  if (!(await again.count())) await card.getByRole('button').first().click();
  await page.waitForTimeout(1050);
  await again.click();

  await tab(page, 'Record').click();
  await tab(page, 'Log').click();
  const entries = page.getByRole('list', { name: 'Log' }).getByRole('listitem').filter({ hasText: 'Repeat check' });
  await expect(entries).toHaveCount(3);
  await expect(entries.first()).toContainText('The first prompt');
  await expect(entries.nth(1)).toContainText('The second prompt');
  await tab(page, 'Run').click();
  await tab(page, 'Now').click();
  await expect.soft(latest(page)).toHaveAttribute('data-now-latest', first.id);
  await expect.soft(latest(page).locator('h2')).toHaveAttribute('title', first.description);
  await expect(page.locator('[data-now-group="now"]')).toContainText('Record the first check');
});

test('a rating is timed from its own event, not from another with the same label', async ({ page }) => {
  await fireNext(page, first.id);
  await page.locator('[data-rate]').click();
  const row = (i: number) => page.locator(`[data-rating-row="row-${i}"]`);
  await expect(row(0).locator('[data-rating-clock]')).toContainText('since');
  await expect(row(0).locator('[data-rating-stamp]')).toBeVisible();
  // The second has not fired: nothing to count from, nothing to stamp.
  await expect(row(1).locator('[data-rating-clock]')).toContainText('clock starts with');
  await expect(row(1).locator('[data-rating-stamp]')).toHaveCount(0);

  // Long enough apart that the two clocks cannot be taken for one another.
  await expect(row(0).locator('[data-rating-clock]')).toContainText(/0:(0[5-9]|1\d) since/, { timeout: 15_000 });
  await page.locator(`[data-next-bar] [data-fire="${second.id}"]`).click();
  await expect(row(1).locator('[data-rating-clock]')).toContainText(/0:0[0-3] since/);
  await row(1).locator('[data-rating-stamp]').click();
  await expect(row(1).locator('[data-rating-clock]')).toContainText(/stamped 0:0[0-4] after/);
});

test('Enter on one of two events with the same label fires that one and no other', async ({ page }) => {
  // The first is next, in the bar; make a later one next so that both stand in the list.
  await tab(page, 'All events').click();
  await page.locator(`[data-flow-card="${scenario.events[3].id}"]`).getByRole('button', { name: /^Make .* the next event$/ }).click();
  await tab(page, 'Now').click();
  const soon = (id: string) => page.locator(`[data-soon="${id}"]`);
  await expect(soon(second.id)).toBeVisible();
  // Reached by key, then Enter held down.
  await page.keyboard.press('ArrowDown');
  await soon(first.id).focus();
  expect(await soon(first.id).evaluate((el) => el.matches(':focus-visible'))).toBe(true);
  await page.keyboard.down('Enter');
  await expect(latest(page)).toHaveAttribute('data-now-latest', first.id);
  await expect(soon(first.id)).toHaveCount(0);
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await page.waitForTimeout(700);
  await expect(latest(page)).toHaveAttribute('data-now-latest', first.id);
  await expect(soon(second.id)).toBeVisible();
});
