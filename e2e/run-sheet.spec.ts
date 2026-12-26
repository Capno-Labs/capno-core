import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, inReach, test } from './fixtures';

/**
 * The run sheet under the Now view: off until asked for, the whole case to
 * read, and nothing on it that fires, marks or sends. Reading ahead in it is not
 * lost when an event fires. The case is the bundled laryngospasm, with a
 * line of script and a made-up result put on it here.
 */
const bundled = JSON.parse(
  readFileSync(join(__dirname, '..', 'src', 'scenarios', 'laryngospasm-lma.json'), 'utf8'),
) as {
  id: string;
  phases: { id: string; label: string }[];
  events: { id: string; label: string }[];
  expectedActions: { id: string; label: string }[];
};
const [FIRST, SECOND, THIRD] = bundled.events;
const LAST = bundled.events[bundled.events.length - 1];
const LINE = 'Tell me when they are asleep.';
const RESULT = 'Made-up lab panel';
const scenario = {
  ...bundled,
  results: [{ id: 'made-up', label: RESULT, items: [{ name: 'Test value', value: '1' }] }],
  // The last one sends a result and changes nothing else.
  events: bundled.events.map((event) =>
    event.id === LAST.id ? { ...event, effects: [], releasesResults: ['made-up'] } : event,
  ),
  phases: bundled.phases.map((phase, i) =>
    i === 0
      ? {
          ...phase,
          script: [
            { id: 'asleep', kind: 'say', text: LINE, as: 'Surgeon' },
            { id: 'sleep', kind: 'sim', text: '', eventId: FIRST.id },
          ],
        }
      : phase,
  ),
};

const sheet = (page: Page) => page.locator('[data-run-sheet]');
const row = (page: Page, id: string) => page.locator(`[data-sheet-row="${id}"]`);
const fire = (page: Page) => page.locator('[data-next-bar] [data-fire]');
const live = (page: Page) => page.locator('[data-sheet-live]');

async function start(page: Page) {
  await page.addInitScript(
    (records) => localStorage.setItem('capno:custom-scenarios:v1', JSON.stringify(records)),
    [{ id: scenario.id, versions: [{ savedAtIso: '2026-01-01T00:00:00.000Z', scenario }] }],
  );
  await page.goto(`/faculty/run/${scenario.id}`);
  await page.locator('[data-tour="start"]').click();
  await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
}

test('the run sheet is off until asked for, and shows every phase and event beside Now', async ({ page }) => {
  await start(page);
  await expect(page.locator('[data-now-list]')).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);
  await page.locator('[data-sheet-toggle]').click();

  for (const phase of bundled.phases) await expect(page.locator(`[data-sheet-phase="${phase.id}"]`)).toContainText(phase.label);
  await expect(page.locator('[data-sheet-row]:not([data-sheet-state="rest"])')).toHaveCount(bundled.events.length);
  await expect(row(page, FIRST.id)).toHaveAttribute('data-sheet-state', 'next');
  await expect(row(page, FIRST.id)).toContainText(LINE);
  await expect(row(page, FIRST.id)).toContainText('Changes');
  await expect(row(page, FIRST.id)).toContainText('Watch for');
  // Now, its marks and the guarded Fire are all still there.
  await expect(page.locator('[data-now-list] [data-mark]').first()).toBeVisible();
  expect(await inReach(fire(page)), 'Fire is in reach').toBe(true);

  await page.locator('[data-sheet-toggle]').click();
  await expect(sheet(page)).toHaveCount(0);
});

test('reading ahead fires and marks nothing, is not moved by what fires, and Back to live returns', async ({ page }) => {
  await start(page);
  await page.locator('[data-sheet-toggle]').click();
  await expect(sheet(page).locator('[data-fire], [data-mark]')).toHaveCount(0);

  await row(page, LAST.id).getByRole('button').click();
  await expect(row(page, LAST.id)).toContainText(`Sends to the displays: ${RESULT}`);
  await expect(row(page, LAST.id)).not.toContainText('a note in the log');
  await page.getByRole('tab', { name: 'Record', exact: true }).click();
  await page.getByRole('tab', { name: 'Log', exact: true }).click();
  const log = page.getByRole('list', { name: 'Log' });
  await expect(log.getByRole('listitem').first()).toBeVisible();
  await expect(log).not.toContainText(RESULT);
  await expect(log).not.toContainText(LAST.label);
  await page.getByRole('tab', { name: 'Run', exact: true }).click();
  await expect(page.locator('[data-now-latest]')).toHaveAttribute('data-now-latest', '');
  await expect(row(page, FIRST.id)).toHaveAttribute('data-sheet-state', 'next');

  const top = async () => Math.round((await row(page, LAST.id).boundingBox())!.y);
  const before = await top();
  await fire(page).click();
  await expect(row(page, FIRST.id)).toHaveAttribute('data-sheet-state', 'last');
  await expect(row(page, SECOND.id)).toHaveAttribute('data-sheet-state', 'next');
  expect(Math.abs((await top()) - before), 'the row being read stays put').toBeLessThanOrEqual(2);

  await live(page).click();
  await expect(live(page)).toHaveCount(0);
  await expect(row(page, LAST.id)).not.toContainText('Changes');
  await expect(row(page, SECOND.id)).toContainText('Changes');
  expect(await inReach(row(page, FIRST.id).getByRole('button')), 'what fired last is in view').toBe(true);

  // Left to itself it follows.
  await page.waitForTimeout(500);
  await fire(page).click();
  await expect(row(page, THIRD.id)).toHaveAttribute('data-sheet-state', 'next');
  expect(await inReach(row(page, SECOND.id).getByRole('button')), 'it follows what fires').toBe(true);
});

for (const [width, height] of [[1024, 640], [1024, 768], [1180, 820], [1440, 900]]) {
  test(`in a fitted window ${width} by ${height}, Now, the sheet and Back to live share the panel`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await start(page);
    await page.locator('[data-sheet-toggle]').click();
    await fire(page).click();
    await expect(row(page, FIRST.id)).toHaveAttribute('data-sheet-state', 'last');
    const tall = async (what: string) => (await page.locator(what).boundingBox())!.height;
    // Room for a mark (44 px) and what it is for; and for a row and the start of what is in it.
    expect(await tall('[data-now-list]'), 'Now').toBeGreaterThanOrEqual(80);
    expect(await tall('[data-sheet-list]'), 'the sheet').toBeGreaterThanOrEqual(100);
    expect(await inReach(row(page, FIRST.id).getByRole('button')), 'what fired last').toBe(true);
    expect(await inReach(fire(page)), 'Fire').toBe(true);

    await page.locator('[data-sheet-list]').hover();
    await page.locator('[data-sheet-list]').evaluate((el) => {
      el.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
      el.scrollTop = el.scrollHeight;
    });
    expect(await inReach(live(page)), 'Back to live').toBe(true);
    expect(await inReach(fire(page)), 'Fire while reading ahead').toBe(true);
    await live(page).click();
    await expect.poll(() => inReach(row(page, FIRST.id).getByRole('button')), { message: 'back to what fired last' }).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight), 'the page does not scroll').toBeLessThanOrEqual(1);
  });
}
