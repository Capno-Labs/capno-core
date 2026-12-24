import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * A tab that is duplicated has a copy of the run it hosts. One page runs it,
 * the other says so, and somebody can move it there.
 */
const KEY = 'capno:rules-run:v1';
const calls = (page: Page) => page.evaluate((key) => (sessionStorage.getItem(key)?.match(/call_help/g) ?? []).length, KEY);
const records = (page: Page) =>
  page.evaluate(() => (JSON.parse(localStorage.getItem('capno:sessions:v1') ?? '[]') as unknown[]).map((s) => JSON.stringify(s)));
const elsewhere = (page: Page) => page.getByTestId('run-elsewhere');
/** As the browser duplicates a tab: with a copy of what it keeps. */
async function duplicate(context: BrowserContext, page: Page): Promise<Page> {
  const [copy] = await Promise.all([context.waitForEvent('page'), page.evaluate(() => void window.open(location.href))]);
  return copy;
}

/** A run under way with a learner station in a window of its own. */
async function begin(context: BrowserContext, page: Page): Promise<Page> {
  await page.goto('/faculty/run/induction-hypotension');
  await page.locator('[data-rules="automatic"]').click();
  const [station] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').first().click()]);
  await expect(station.getByTestId('station-patient')).toBeVisible();
  await page.bringToFront();
  await page.locator('[data-tour="start"]').click();
  await expect(station.getByTestId('station-status')).toHaveText('Running');
  await page.getByLabel('New note').fill('Before the move');
  await page.keyboard.press('Enter');
  return station;
}

async function end(page: Page) {
  await page.bringToFront();
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await expect(page.getByRole('button', { name: 'Start debrief' })).toBeVisible();
}

test('a duplicated run screen runs nothing, and the run can be moved there and back', async ({ context, page }) => {
  const station = await begin(context, page);
  const copy = await duplicate(context, page);
  await expect(elsewhere(copy)).toContainText('open on another page');
  await station.bringToFront();
  await station.getByTestId('call-help').click();
  await expect.poll(() => calls(page)).toBe(1);
  expect(await calls(copy)).toBe(0);

  await copy.bringToFront();
  await copy.getByRole('button', { name: 'Move it here' }).click();
  await expect(copy.getByRole('button', { name: '■ End session' })).toBeVisible();
  await expect(copy.getByText('Before the move').first()).toBeVisible();
  await expect(elsewhere(page)).toContainText('moved to another page');
  expect(await calls(copy)).toBe(1);

  // Reloaded, each stays what it is: the first has nothing old to bring back.
  await copy.reload();
  await expect(copy.getByRole('button', { name: '■ End session' })).toBeVisible();

  await page.bringToFront();
  await page.getByRole('button', { name: 'Move it back here' }).click();
  await expect(page.getByRole('button', { name: '■ End session' })).toBeVisible();
  await expect(elsewhere(copy)).toBeVisible();
  await end(page);
  const kept = await records(page);
  expect(kept).toHaveLength(1);
  expect(kept[0]).toContain('Before the move');
  expect(kept[0]).toContain('call_help');

  // The copy learns that it is over, also after a reload, and starts no second record.
  await copy.bringToFront();
  await copy.getByRole('button', { name: 'Move it back here' }).click();
  await expect(elsewhere(copy)).toContainText('This session has ended');
  await copy.getByRole('button', { name: 'Start another session here' }).click();
  await expect(copy.locator('[data-tour="start"]')).toBeVisible();
  expect(await records(page)).toHaveLength(1);
});

test('a copy does not take up an old run by itself when the page that ran it has gone', async ({ context, page }) => {
  await begin(context, page);
  const copy = await duplicate(context, page);
  await expect(elsewhere(copy)).toBeVisible();
  await end(page);
  await copy.bringToFront();
  await copy.reload();
  await expect(elsewhere(copy)).toContainText('This session has ended');
  expect(await records(page)).toHaveLength(1);
});

test('the page that ran it closed, the copy says where it stands and goes on only when told to', async ({ context, page }) => {
  await begin(context, page);
  const copy = await duplicate(context, page);
  await expect(elsewhere(copy)).toBeVisible();
  await page.close({ runBeforeUnload: false });
  await copy.getByRole('button', { name: 'Move it here' }).click();
  await expect(elsewhere(copy)).toContainText('No page is running this session now');
  await copy.getByRole('button', { name: /^Go on from/ }).click();
  await expect(copy.getByRole('button', { name: '■ End session' })).toBeVisible();
});

test('a page that cannot answer keeps the run', async ({ context, page }) => {
  await begin(context, page);
  const copy = await duplicate(context, page);
  await expect(elsewhere(copy)).toBeVisible();
  // As a page that hangs: it hears nothing said on the run's line.
  await copy.evaluate(() => {
    BroadcastChannel.prototype.postMessage = () => {};
  });
  await copy.getByRole('button', { name: 'Move it here' }).click();
  await expect(elsewhere(copy).getByRole('alert')).toContainText('did not answer');
  await expect(page.getByRole('button', { name: '■ End session' })).toBeVisible();
});

test('a duplicated room screen runs nothing and names no case', async ({ context, page }) => {
  await page.goto('/room/induction-hypotension');
  await page.getByRole('button', { name: /start/i }).first().click();
  await expect.poll(() => page.evaluate((key) => JSON.parse(sessionStorage.getItem(key) ?? '{}').started, KEY)).toBe(true);
  const copy = await duplicate(context, page);
  await expect(elsewhere(copy)).toContainText('open on another page');
  await expect(copy.getByText(/hypotension/i)).toHaveCount(0);
  await copy.getByRole('button', { name: 'Move it here' }).click();
  await expect(elsewhere(copy)).toHaveCount(0);
  await expect(elsewhere(page)).toContainText('moved to another page');
});

test('a duplicated tab opens another case at once, and the first run goes on', async ({ context, page }) => {
  await begin(context, page);
  const copy = await duplicate(context, page);
  await expect(elsewhere(copy)).toBeVisible();
  await copy.goto('/faculty/run/anaphylaxis');
  await expect(copy.locator('[data-tour="start"]')).toBeVisible();
  await expect(copy.getByTestId('unfinished-run')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '■ End session' })).toBeVisible();
  expect(await records(page)).toHaveLength(0);
});

test('the ratings made so far go with the run, into its record', async ({ context, page }) => {
  const scale = '"assessment":{"subject":"team","levels":[{"id":"met","label":"Met"},{"id":"not-met","label":"Not met"}],"rows":[{"id":"r1","label":"Row one"}]}';
  await context.route('**/_next/static/chunks/**/*.js', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replaceAll('{"id":"induction-hypotension"', `{${scale},"id":"induction-hypotension"`) });
  });
  await begin(context, page);
  const copy = await duplicate(context, page);
  await expect(elsewhere(copy)).toBeVisible();
  // Rated after the copy was made, so it can only have come with the move.
  await page.bringToFront();
  await page.getByRole('tab', { name: 'Record', exact: true }).click();
  await page.getByRole('tab', { name: 'Rating scale', exact: true }).click();
  await page.locator('[data-rating-level="met"]').click();
  await copy.bringToFront();
  await copy.getByRole('button', { name: 'Move it here' }).click();
  await end(copy);
  const [record] = await records(copy);
  expect(JSON.parse(record).assessment.ratings).toMatchObject([{ rowId: 'r1', levelId: 'met' }]);
  await context.unrouteAll({ behavior: 'ignoreErrors' });
});
