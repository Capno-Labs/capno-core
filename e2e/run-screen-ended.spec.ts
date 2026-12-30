import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * The run screen of a case that its own rules have ended. The instructor is
 * still on it, and nothing on it can be fired or marked any more: a button
 * that does nothing is not offered.
 */
const CASE = 'induction-hypotension';
const PLANNED_END = '"ends":[{"outcome":"time","when":{"atScenarioEnd":true}}]';
/** Its end brought forward, and a script put on its first phase, as it is fetched
 *  (another case has a phase of the same id, with other events). */
async function endsSoon(context: BrowserContext) {
  await context.route('**/_next/static/chunks/**/*.js', async (route) => {
    const response = await route.fetch();
    const body = (await response.text())
      .replaceAll(PLANNED_END, '"ends":[{"outcome":"time","when":{"fact":"elapsedSec","gte":3}}]')
      .replaceAll(
        '"phases":[{"id":"preinduction","label":"Pre-induction"',
        '"phases":[{"script":[{"id":"go","kind":"sim","text":"Once they are ready","eventId":"propofol-induction"}],"id":"preinduction","label":"Pre-induction"',
      );
    return route.fulfill({ response, body });
  });
}
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const marks = (page: Page) => page.locator('[data-mark]');

test('once the case has ended nothing is offered that can no longer be done', async ({ context, page }) => {
  await endsSoon(context);
  await page.goto(`/faculty/run/${CASE}`);
  await page.locator('[data-rules="automatic"]').click();
  await page.locator('[data-tour="start"]').click();
  const now = page.locator('[data-now]');
  // While it runs there is something to fire: the one event this case's
  // rules leave to the instructor, under the bar's Fire. (Now lists none to
  // come: the others are the case's own, `next-by-case.spec.ts`.)
  await expect(page.locator('[data-next-bar] [data-fire]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open debrief →' })).toBeVisible();

  await expect(now).toContainText('The case has ended. Marks can be changed in the debrief.');
  // The bar's Fire, there while the case ran, is gone with the case.
  await expect(page.locator('[data-next-bar] [data-fire]')).toHaveCount(0);
  await expect(now.locator('[data-now-awaited]')).toHaveCount(0);
  await expect(now.locator('[data-soon], [data-script-fire]')).toHaveCount(0);
  // Nobody marked anything: it does not say that ten were.
  await expect(now.locator('[data-now-marked] > button')).toContainText('Expected actions 10');
  // A tap in the instant after the list moves is not taken: a person is never this quick.
  await page.waitForTimeout(500);
  await now.locator('[data-now-marked] > button').click();
  await expect(now.getByText('Missed').first()).toBeVisible();
  await expect(marks(page)).toHaveCount(0);
  await expect(now.getByRole('button', { name: /^Change mark/ })).toHaveCount(0);

  await tab(page, 'Script').click();
  await expect(page.locator('[data-script-event="propofol-induction"]')).toContainText('ired');
  await expect(page.locator('[data-script-fire]')).toHaveCount(0);

  await tab(page, 'All events').click();
  const list = page.locator('[data-flow-list]');
  await expect(list.locator('[data-flow-card]').first()).toBeVisible();
  await page.getByRole('button', { name: 'Show all' }).click();
  await expect(list.locator('[data-flow-state="next"]')).toHaveCount(0);
  await expect(page.getByText('make next')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Fire again|Add event|the next event$/ })).toHaveCount(0);
  await expect(marks(page)).toHaveCount(0);

  await expect(page.getByRole('button', { name: 'Open debrief →' })).toBeVisible();
});
