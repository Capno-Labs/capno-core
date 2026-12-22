import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * A session that ends on a device with no room for its record: said, kept
 * through a reload, saved again once there is room, and no trouble to the
 * next learner. The full device is the browser refusing the archive's writes.
 */
const KEY = 'capno:sessions:v1';
const NOT_SAVED = 'This session is not saved on this device';

// A service worker would fetch the case's file itself.
test.use({ serviceWorkers: 'block' });

test.beforeEach(({ context }) =>
  context.addInitScript((key) => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, value: string) {
      if (k === key && this === localStorage && localStorage.getItem('test-full')) throw new DOMException('full', 'QuotaExceededError');
      setItem.call(this, k, value);
    };
  }, KEY),
);
test.afterEach(({ context }) => context.unrouteAll({ behavior: 'ignoreErrors' }));

const full = (page: Page, on: boolean) =>
  page.evaluate((yes) => (yes ? localStorage.setItem('test-full', '1') : localStorage.removeItem('test-full')), on);
const saved = (page: Page): Promise<string[]> =>
  page.evaluate((key) => (JSON.parse(localStorage.getItem(key) ?? '[]') as { sessionId: string }[]).map((s) => s.sessionId), KEY);
const idOf = (page: Page) => decodeURIComponent(new URL(page.url()).pathname.split('/').pop()!);
const codeOf = async (page: Page) => (await page.locator('[data-session-code]').first().innerText()).trim();

async function runAndEnd(page: Page, note: string) {
  await page.locator('[data-tour="start"]').click();
  await page.getByPlaceholder(/^Note for the debrief/).fill(note);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await expect(page).toHaveURL(/\/debrief\/[^/]+$/);
}

test('a session the device has no room for says so, outlives a reload, and is saved once there is room', async ({ page }) => {
  await page.goto('/faculty/run/quick-start');
  await full(page, true);
  await runAndEnd(page, 'Note of the first learner');
  const id = idOf(page);
  await expect(page.getByText(NOT_SAVED)).toBeVisible();
  await page.reload();
  await expect(page.getByText(NOT_SAVED)).toBeVisible();
  await expect(page.locator('[data-unsaved="new"][data-unsaved-where="tab"]')).toBeVisible();
  await expect(page.getByText('Note of the first learner').first()).toBeVisible();

  await page.getByRole('button', { name: 'Save again' }).click();
  await expect(page.getByText(/^Still not stored on this device/)).toBeVisible();
  await expect(page.getByText(NOT_SAVED)).toBeVisible();

  await full(page, false);
  await page.getByRole('button', { name: 'Save again' }).click();
  await expect(page.getByText(NOT_SAVED)).toHaveCount(0);
  expect(await saved(page)).toEqual([id]);
  await page.reload();
  await expect(page.getByText('Note of the first learner').first()).toBeVisible();
  await expect(page.getByText(NOT_SAVED)).toHaveCount(0);
});

test('the next learner can start while the one before is not saved, and each record is its own', async ({ page }) => {
  await page.goto('/faculty/run/quick-start');
  const code = await codeOf(page);
  await full(page, true);
  await runAndEnd(page, 'Note of the first learner');
  const first = idOf(page);
  await full(page, false);
  await page.getByRole('link', { name: 'Run next student' }).first().click();
  await expect(page.locator('[data-tour="start"]')).toBeVisible();
  expect(await codeOf(page)).toBe(code);
  await runAndEnd(page, 'Note of the second learner');
  const second = idOf(page);
  expect(second).not.toBe(first);
  await expect(page.getByText(NOT_SAVED)).toHaveCount(0);
  await expect(page.getByText('Note of the second learner').first()).toBeVisible();
  await expect(page.getByText('Note of the first learner')).toHaveCount(0);

  await page.goto('/debrief');
  const row = page.getByRole('listitem').filter({ hasText: first });
  await expect(row).toContainText('Not saved on this device');
  await expect(page.getByRole('listitem').filter({ hasText: second })).not.toContainText('Not saved');
  await row.getByRole('link', { name: 'Open debrief' }).click();
  await expect(page.getByText('Note of the first learner').first()).toBeVisible();
  await expect(page.getByText('Note of the second learner')).toHaveCount(0);
  await page.getByRole('button', { name: 'Save again' }).click();
  await expect(page.getByText(NOT_SAVED)).toHaveCount(0);
  expect(await saved(page)).toEqual([second, first]);
});

/** The case with rules ends at its planned time, minutes away: brought
 *  forward in the case as it is fetched. */
async function endsAtOnce(context: BrowserContext) {
  const planned = '"ends":[{"outcome":"time","when":{"atScenarioEnd":true}}]';
  await context.route('**/_next/static/chunks/**/*.js', async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    return route.fulfill({ response, body: body.replaceAll(planned, '"ends":[{"outcome":"time","when":{"fact":"elapsedSec","gte":2}}]') });
  });
}

test('a case that ends by itself says on the run screen that it was not saved', async ({ context, page }) => {
  await endsAtOnce(context);
  await page.goto('/faculty/run/induction-hypotension');
  await full(page, true);
  await page.locator('[data-rules="automatic"]').click();
  await page.locator('[data-tour="start"]').click();
  await expect(page.locator('[data-archive-warning]')).toContainText('Not saved: this device could not store it');
  await page.getByRole('button', { name: 'Open debrief →' }).click();
  await expect(page.getByText(NOT_SAVED)).toBeVisible();
  await full(page, false);
  await page.getByRole('button', { name: 'Save again' }).click();
  await expect(page.getByText(NOT_SAVED)).toHaveCount(0);
  expect(await saved(page)).toHaveLength(1);
});

for (const screen of ['room', 'solo'] as const) {
  test(`with nobody at the controls, the ${screen} screen says so too, and does not say it is saved`, async ({ context, page }) => {
    await endsAtOnce(context);
    await page.goto(`/${screen}/induction-hypotension`);
    await full(page, true);
    await page.getByTestId(`${screen}-start`).click();
    const ended = page.getByTestId(`${screen}-ended`);
    await expect(ended).toContainText('The record is not saved');
    await expect(ended).not.toContainText(/The record is (saved|kept) on this device/);
    await ended.getByRole('button', { name: 'Save again' }).click();
    await expect(ended).toContainText('Still not saved.');
    await full(page, false);
    await ended.getByRole('button', { name: 'Save again' }).click();
    await expect(ended).toContainText(/The record is (saved|kept) on this device/);
    expect(await saved(page)).toHaveLength(1);
  });
}

test('a change that was not saved does not write over what another tab changed since', async ({ context, page }) => {
  const rename = async (tab: Page, name: string) => {
    await tab.getByRole('button', { name: 'edit', exact: true }).first().click();
    await tab.getByPlaceholder(/names/i).fill(name);
    await tab.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(tab.getByText(name).first()).toBeVisible();
  };
  await page.goto('/faculty/run/quick-start');
  await runAndEnd(page, 'A note');
  await full(page, true);
  await rename(page, 'Named Here');
  await expect(page.getByText('The latest changes to this session are not saved')).toBeVisible();
  await full(page, false);

  const other = await context.newPage();
  await other.goto(page.url());
  await rename(other, 'Named There');

  await page.reload();
  await expect(page.getByText('This session was also changed in another tab')).toBeVisible();
  await expect(page.getByText('Named Here').first()).toBeVisible();
  await page.getByRole('button', { name: 'Use the saved copy' }).click();
  await expect(page.getByText('Named There').first()).toBeVisible();
  await expect(page.locator('[data-unsaved]')).toHaveCount(0);
});
