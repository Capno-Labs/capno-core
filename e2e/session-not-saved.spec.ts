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
  await page.getByRole('link', { name: 'Run next student' }).first().click();
  await expect(page.locator('[data-tour="start"]')).toBeVisible();
  expect(await codeOf(page)).toBe(code);
  await runAndEnd(page, 'Note of the second learner');
  const second = idOf(page);
  expect(second).not.toBe(first);
  await expect(page.getByText(NOT_SAVED)).toBeVisible();
  await expect(page.getByText('Note of the second learner').first()).toBeVisible();
  await expect(page.getByText('Note of the first learner')).toHaveCount(0);

  await page.goto('/debrief');
  const row = (id: string) => page.getByRole('listitem').filter({ hasText: id });
  await expect(row(first)).toContainText('Not saved on this device');
  await expect(row(second)).toContainText('Not saved on this device');
  await row(first).getByRole('link', { name: 'Open debrief' }).click();
  await expect(page.getByText('Note of the first learner').first()).toBeVisible();
  await expect(page.getByText('Note of the second learner')).toHaveCount(0);
  await full(page, false);
  await page.getByRole('button', { name: 'Save again' }).click();
  await expect(page.getByText(NOT_SAVED)).toHaveCount(0);
  expect(await saved(page)).toEqual([second, first]);
  await page.goto('/debrief');
  await expect(row(first)).not.toContainText('Not saved');
  await expect(row(second)).not.toContainText('Not saved');
});

/** The case with rules ends at its planned time, minutes away: brought
 *  forward in the case as it is fetched. */
async function endsAtOnce(context: BrowserContext, also = (body: string) => body) {
  const planned = '"ends":[{"outcome":"time","when":{"atScenarioEnd":true}}]';
  await context.route('**/_next/static/chunks/**/*.js', async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    return route.fulfill({ response, body: also(body.replaceAll(planned, '"ends":[{"outcome":"time","when":{"fact":"elapsedSec","gte":2}}]')) });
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

test('a note and a rating made as the case ends by itself are in its record', async ({ context, page }) => {
  // The case with a rating scale, as it is fetched.
  const scale = '"assessment":{"subject":"team","levels":[{"id":"met","label":"Met"},{"id":"not-met","label":"Not met"}],"rows":[{"id":"r1","label":"Row one"}]}';
  await endsAtOnce(context, (body) => body.replaceAll('{"id":"induction-hypotension"', `{${scale},"id":"induction-hypotension"`));
  await page.goto('/faculty/run/induction-hypotension');
  await page.locator('[data-rules="automatic"]').click();
  await page.locator('[data-tour="start"]').click();
  await page.getByLabel('New note').fill('Written as it ended');
  await expect(page.getByRole('button', { name: 'Open debrief →' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-last-note]')).toContainText('Written as it ended');
  await page.getByRole('tab', { name: 'Record', exact: true }).click();
  await page.getByRole('tab', { name: 'Notes', exact: true }).click();
  await expect(page.getByLabel('Faculty notes').getByText('Written as it ended')).toBeVisible();
  await page.getByRole('tab', { name: 'Rating scale', exact: true }).click();
  await page.locator('[data-rating-level="met"]').click();
  await page.getByLabel('Rated by').fill('R. Rater');
  await page.getByLabel('Rated by').press('Enter');
  // One that the device has no room for is not said to be saved.
  await expect(page.locator('[data-archive-warning]')).toHaveCount(0);
  await full(page, true);
  await page.getByLabel('New note').fill('One more');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-archive-warning]')).toContainText('Not saved: this device could not store all of it');
  await page.getByRole('button', { name: 'Open debrief →' }).click();
  await expect(page.getByText('The latest changes to this session are not saved')).toBeVisible();
  await expect(page.getByText('Written as it ended').first()).toBeVisible();
  await expect(page.getByText('1 of 1 rated · rated by R. Rater')).toBeVisible();
});

test('a note half written in a duplicate of the tab as the case ends by itself stays in its box', async ({ context, page }) => {
  // Where the browser has no locks (a page not over HTTPS), both pages go on.
  await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'locks', { value: undefined }));
  await endsAtOnce(context, (body) => body.replaceAll('"gte":2}', '"gte":6}'));
  await page.goto('/faculty/run/induction-hypotension');
  await page.locator('[data-rules="automatic"]').click();
  await page.locator('[data-tour="start"]').click();
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('capno:rules-run:v1') ?? '{}').started)).toBe(true);
  const opened = context.waitForEvent('page');
  await page.evaluate(() => void window.open(location.href));
  const copy = await opened;
  await copy.getByLabel('New note').fill('Half written');
  await expect(page.getByRole('button', { name: 'Open debrief →' })).toBeVisible();
  await expect(copy.getByRole('button', { name: 'Open debrief →' })).toBeVisible();
  await expect.poll(async () => (await saved(page)).length).toBe(2);
  await expect(copy.getByLabel('New note')).toHaveValue('Half written');
  await copy.bringToFront();
  await copy.getByLabel('New note').press('Enter');
  await copy.getByRole('button', { name: 'Open debrief →' }).click();
  await expect(copy.getByText('Half written').first()).toBeVisible();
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

for (const screen of ['room', 'solo'] as const) {
  test(`the ${screen} screen still says of an earlier record that it is not saved, on the next case's cards and after a reload`, async ({
    context,
    page,
  }) => {
    await endsAtOnce(context);
    await page.goto(`/${screen}/induction-hypotension`);
    await full(page, true);
    await page.getByTestId(`${screen}-start`).click();
    await expect(page.getByTestId(`${screen}-ended`)).toContainText('The record is not saved');
    await page.getByTestId(`${screen}-again`).click();
    const earlier = page.getByTestId('earlier-not-saved');
    await expect(earlier).toContainText('The record of a case run before is not saved');
    await page.reload();
    await expect(earlier).toBeVisible();
    // The next one is saved, and takes the earlier one with it.
    await full(page, false);
    await page.getByTestId(`${screen}-start`).click();
    await expect(page.getByTestId(`${screen}-ended`)).toContainText(/The record is (saved|kept) on this device/);
    await expect(earlier).toHaveCount(0);
    expect(await saved(page)).toHaveLength(2);
  });
}

test.describe('two tabs', () => {
  const LATEST = 'The latest changes to this session are not saved';
  const CHANGED = 'This session was also changed in another tab';
  const rename = async (tab: Page, name: string) => {
    await tab.getByRole('button', { name: 'edit', exact: true }).first().click();
    await tab.getByPlaceholder(/names/i).fill(name);
    await tab.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(tab.getByText(name).first()).toBeVisible();
  };
  /** A session saved, then renamed here with no room for the change, then
   *  renamed in another tab with room for it. */
  const renamedInBoth = async (context: BrowserContext, page: Page) => {
    await page.goto('/faculty/run/quick-start');
    await runAndEnd(page, 'A note');
    await full(page, true);
    await rename(page, 'Named Here');
    await expect(page.getByText(LATEST)).toBeVisible();
    await full(page, false);
    const other = await context.newPage();
    await other.goto(page.url());
    await rename(other, 'Named There');
  };

  test('a change that was not saved does not write over what another tab changed since', async ({ context, page }) => {
    await renamedInBoth(context, page);
    await expect(page.getByText(CHANGED), 'said as it happens').toBeVisible();
    await page.reload();
    await expect(page.getByText(CHANGED)).toBeVisible();
    await expect(page.getByText('Named Here').first()).toBeVisible();
    await page.getByRole('button', { name: 'Use the saved copy' }).click();
    await expect(page.getByText('Named There').first()).toBeVisible();
    await expect(page.locator('[data-unsaved]')).toHaveCount(0);
  });

  test('Save again, pressed on a page drawn before the other tab changed it, gives the choice', async ({ context, page }) => {
    // It is not told of the other tab's change.
    await page.addInitScript(() => window.addEventListener('storage', (e) => e.stopImmediatePropagation(), true));
    await renamedInBoth(context, page);
    await expect(page.getByText(LATEST)).toBeVisible();
    await page.getByRole('button', { name: 'Save again' }).click();
    await expect(page.getByText(CHANGED)).toBeVisible();
    await expect(page.getByText(/^Still not stored on this device/)).toHaveCount(0);
    await page.getByRole('button', { name: 'Save this copy' }).click();
    await expect(page.locator('[data-unsaved]')).toHaveCount(0);
    await page.reload();
    await expect(page.getByText('Named Here').first()).toBeVisible();
  });

  test('Use the saved copy does not let go of the only one, when the saved one has been deleted since', async ({ context, page }) => {
    await renamedInBoth(context, page);
    await page.reload();
    await expect(page.getByText(CHANGED)).toBeVisible();
    await page.evaluate((key) => localStorage.setItem(key, '[]'), KEY);
    await page.getByRole('button', { name: 'Use the saved copy' }).click();
    await expect(page.getByText('The saved copy of this session is gone')).toBeVisible();
    await expect(page.getByText('Named Here').first()).toBeVisible();
    await page.getByRole('button', { name: 'Save this copy' }).click();
    await expect(page.locator('[data-unsaved]')).toHaveCount(0);
    expect(await saved(page)).toEqual([idOf(page)]);
  });
});
