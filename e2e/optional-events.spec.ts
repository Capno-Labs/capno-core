import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * Optional events on the run screen: Fire and N pass them over, Now and All
 * events have them in reach with a tag, and each press fires one, once. The
 * case is the bundled laryngospasm, whose late complication is optional.
 */
interface Event { id: string; label: string; autoAtSec?: number; optional?: boolean }
interface Case { id: string; events: Event[]; expectedActions: { id: string; label: string }[] }
const bundled = JSON.parse(readFileSync(join(__dirname, '..', 'src', 'scenarios', 'laryngospasm-lma.json'), 'utf8')) as Case;
const NPPE = bundled.events.find((e) => e.id === 'nppe-complication')!;
const LAST = bundled.events.at(-1)!;
const usual = bundled.events.filter((e) => e !== NPPE);

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const bar = (page: Page) => page.locator('[data-next-bar]');
const fire = (page: Page) => bar(page).locator('[data-fire]');
const choice = (page: Page, id = NPPE.id) => page.locator(`[data-choice="${id}"]`);
const card = (page: Page, id = NPPE.id) => page.locator(`[data-flow-card="${id}"]`);
/** A tap in the instant after the lists move is not taken: a person is never this quick. */
const aMoment = (page: Page) => page.waitForTimeout(500);

async function open(page: Page, events?: Event[], start = true) {
  const id = events ? 'optional-case' : bundled.id;
  if (events) {
    const scenario = { ...bundled, id, events };
    await page.addInitScript((records) => {
      try {
        localStorage.setItem('capno:custom-scenarios:v1', JSON.stringify(records));
      } catch {
        return;
      }
    }, [{ id, versions: [{ savedAtIso: '2026-01-01T00:00:00.000Z', scenario }] }]);
  }
  await page.goto(`/faculty/run/${id}`);
  await expect(page.locator('[data-tour="start"]')).toBeVisible();
  if (start) await begin(page);
}
async function begin(page: Page) {
  await page.locator('[data-tour="start"]').click();
  await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
}
/** Fire what is offered, by the button and by N in turn, until `until` is. */
async function follow(page: Page, until?: string) {
  for (const [i, event] of usual.entries()) {
    await expect(bar(page)).toHaveAttribute('data-next-bar', event.id);
    if (event.id === until) return;
    await aMoment(page);
    if (i % 2) await page.keyboard.press('n');
    else await fire(page).click();
  }
  await expect(fire(page)).toHaveCount(0);
}
async function timesFired(page: Page, label: string) {
  await tab(page, 'Record').click();
  await tab(page, 'Log').click();
  const count = await page.getByRole('list', { name: 'Log' }).getByRole('listitem').filter({ hasText: label }).count();
  await tab(page, 'Run').click();
  return count;
}

test('straight to the recovery: the complication is in reach all along, never offered, and can still be chosen after it', async ({ page }) => {
  await open(page);
  await expect(choice(page)).toContainText('Optional');
  await expect(page.locator(`[data-soon="${NPPE.id}"]`)).toHaveCount(0);
  await follow(page);
  await expect(bar(page)).toContainText('The last event has fired. 1 other has not.');
  await aMoment(page);
  await page.keyboard.press('n');
  expect(await timesFired(page, NPPE.label)).toBe(0);

  await page.locator('[data-review-events]').click();
  await expect(card(page)).toBeInViewport();
  await expect(card(page).locator('[data-optional]')).toBeVisible();
  await tab(page, 'Now').click();
  await aMoment(page);
  await choice(page).dblclick();
  await expect(bar(page)).toContainText('Every event has fired');
  await expect(choice(page)).toHaveCount(0);
  expect(await timesFired(page, NPPE.label)).toBe(1);
});

test('chosen before the recovery it fires once, by Now or by Make next, and the recovery is next after it', async ({ page }) => {
  await open(page);
  await follow(page, LAST.id);
  await tab(page, 'All events').click();
  await page.getByRole('button', { name: `Make ${NPPE.label} the next event` }).click();
  await expect(bar(page)).toHaveAttribute('data-next-bar', NPPE.id);
  await expect(card(page)).toHaveAttribute('data-flow-state', 'next');
  await page.getByRole('button', { name: '⤫ unpin' }).click();
  await expect(bar(page)).toHaveAttribute('data-next-bar', LAST.id);
  await page.getByRole('button', { name: `Make ${NPPE.label} the next event` }).click();
  await tab(page, 'Now').click();
  await expect(choice(page)).toHaveCount(0);
  await aMoment(page);
  await page.keyboard.press('n');
  await expect(bar(page)).toHaveAttribute('data-next-bar', LAST.id);
  expect(await timesFired(page, NPPE.label)).toBe(1);

  // A Reset puts it back where it was, with the first event next.
  await page.locator('summary[aria-label="More session controls"]').click();
  await page.getByRole('menuitem', { name: '↺ Reset' }).click();
  await page.getByRole('menuitem', { name: 'Discard attempt and restart' }).click();
  await begin(page);
  await expect(bar(page)).toHaveAttribute('data-next-bar', usual[0].id);
  await expect(choice(page)).toBeVisible();
});

test('a case of optional events only offers the choice from the start, and never says its last event has fired', async ({ page }) => {
  await open(page, [bundled.events[0], NPPE, LAST].map((e) => ({ ...e, optional: true })));
  await expect(bar(page)).toContainText('Nothing is next by itself in this case');
  await expect(fire(page)).toHaveCount(0);
  await expect(page.locator('[data-choice]')).toHaveCount(3);
  await choice(page, LAST.id).click();
  await expect(choice(page, LAST.id)).toHaveCount(0);
  await expect(bar(page)).toContainText('Nothing is next by itself in this case');
  await expect(bar(page)).not.toContainText('last event');
  await aMoment(page);
  await bar(page).getByRole('button', { name: 'Choose an event' }).click();
  await expect(tab(page, 'All events')).toHaveAttribute('aria-selected', 'true');
  expect(await timesFired(page, NPPE.label)).toBe(0);
});

test('an event marked optional that has a time of its own is named before Start, and offered in its order', async ({ page }) => {
  await open(page, [bundled.events[0], { ...NPPE, autoAtSec: 600 }, LAST], false);
  await tab(page, 'Set up').click();
  await expect(page.locator(`[data-not-optional="${NPPE.id}"]`)).toContainText('it has a time of its own');
  await begin(page);
  await fire(page).click();
  await expect(bar(page)).toHaveAttribute('data-next-bar', NPPE.id);
  await expect(page.locator('[data-choice]')).toHaveCount(0);
});
