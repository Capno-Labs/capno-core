import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * Try it: the case editor's draft, rehearsed on the run screen. The draft
 * runs as it stands, unsaved changes included; afterwards the draft is as
 * it was, and nothing of the try is kept: no session record, no upload, no
 * entry in Debriefs, no saved version of the case.
 */
const CASE = 'induction-hypotension';
// Made up for the test.
const TITLE = 'A draft that is being tried';

/** What a real session would have written to, as it stands now. */
const kept = (page: Page) =>
  page.evaluate(() => ({
    sessions: localStorage.getItem('capno:sessions:v1'),
    uploads: localStorage.getItem('capno:cloud-outbox:v1'),
    cases: localStorage.getItem('capno:custom-scenarios:v1'),
    unsaved: sessionStorage.getItem('capno:sessions-unsaved:v1'),
    run: sessionStorage.getItem('capno:rules-run:v1'),
  }));

async function editAndTry(page: Page) {
  await page.goto(`/editor?id=${CASE}`);
  await page.getByLabel('Title', { exact: true }).fill(TITLE);
  await page.getByTestId('try-it').click();
  await expect(page).toHaveURL(new RegExp(`/faculty/run/${CASE}\\?try=1$`));
  await expect(page.getByTestId('try-banner')).toHaveText('Trying your draft · nothing is kept');
}

test('a draft with unsaved changes is tried and ended: the draft is intact and nothing is kept', async ({ page }) => {
  await page.goto(`/editor?id=${CASE}`);
  const before = await kept(page);
  await editAndTry(page);
  // It is the draft that runs: the title was never saved.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(TITLE);
  await expect(page.getByTestId('run-setup')).toContainText('A try: nothing is kept');
  await expect(page.getByTestId('solo-link')).toHaveCount(0);
  await expect(page.getByTestId('run-setup')).toContainText('A try is on this device only: a display joins from another tab or window of this browser.');

  await page.locator('[data-tour="start"]').click();
  const fire = page.locator('[data-fire]').first();
  const fired = (await fire.getAttribute('data-fire'))!;
  await fire.click();
  await expect(page.locator(`[data-fire="${fired}"]`)).toHaveCount(0);
  const mark = page.locator('[data-now] [data-mark$=":done"]:visible').first();
  const marked = (await mark.getAttribute('data-mark'))!;
  // A tap in the instant after the list moves is not taken: a person is never this quick.
  await page.waitForTimeout(600);
  await mark.click();
  await expect(page.locator(`[data-now] [data-mark="${marked}"]`)).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('button', { name: '■ End the try' }).click();
  await page.getByRole('button', { name: 'Confirm end → editor' }).click();

  // Back in the editor, on the same case, with the unsaved change.
  await expect(page).toHaveURL(new RegExp(`/editor\\?id=${CASE}$`));
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue(TITLE);
  await expect(page.getByText('Picked up your unsaved changes')).toBeVisible();

  // No session record, no upload, no saved version, nothing put aside, no run kept.
  expect(await kept(page)).toEqual(before);
  expect(await page.evaluate(() => sessionStorage.getItem('capno:try:v1'))).toBeNull();
  await page.goto('/debrief');
  await expect(page.getByText('No debriefs yet.')).toBeVisible();
  await expect(page.locator('a[href^="/debrief/"]')).toHaveCount(0);
});

test('a try with the draft’s rules on: a station on this device only, a reload starts the try again, and nothing is kept', async ({ page }) => {
  await page.goto(`/editor?id=${CASE}`);
  const before = await kept(page);
  await editAndTry(page);
  await page.locator('[data-rules="automatic"]').click();
  await expect(page.getByTestId('try-banner')).toBeVisible();
  await expect(page.getByTestId('station-link')).toContainText('Open it in another window of this browser.');
  await expect(page.getByTestId('open-room')).toHaveCount(0);
  // Both links say that the run is kept to this machine, so the window each
  // opens keeps to it too: the station joins, and its address still says so.
  const [station] = await Promise.all([page.waitForEvent('popup'), page.getByTestId('open-station').click()]);
  await expect(station).toHaveURL(/\/station\?code=[A-Z0-9]{4}&here=1$/);
  await expect(station.getByText('This link has no key in it.')).toHaveCount(0);
  await station.close();
  const [display] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: 'Open display ↗' }).click()]);
  await expect(display).toHaveURL(/\/student\?code=[A-Z0-9]{4}&here=1/);
  await display.close();
  await page.locator('[data-tour="start"]').click();
  await expect(page.locator('[data-run-clock]')).not.toHaveText('0:00');
  expect((await kept(page)).run, 'a try is not kept in the tab').toBeNull();

  // Reloaded, it is the draft again from its start: not the saved case, and not a session.
  await page.reload();
  await expect(page.getByTestId('try-banner')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(TITLE);
  await expect(page.locator('[data-run-clock]')).toHaveText('0:00');

  await page.locator('[data-tour="start"]').click();
  await page.getByRole('button', { name: '■ End the try' }).click();
  await page.getByRole('button', { name: 'Confirm end → editor' }).click();
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue(TITLE);
  expect(await kept(page)).toEqual(before);
});

test('a new case that was never saved can be tried, and comes back as it was', async ({ page }) => {
  await page.goto('/editor');
  await page.getByLabel('Title', { exact: true }).fill(TITLE);
  await page.getByTestId('try-it').click();
  await expect(page.getByTestId('try-banner')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(TITLE);
  await page.locator('[data-tour="start"]').click();
  await page.getByRole('button', { name: '■ End the try' }).click();
  await page.getByRole('button', { name: 'Confirm end → editor' }).click();
  await expect(page).toHaveURL(/\/editor$/);
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue(TITLE);
  expect((await kept(page)).cases, 'it is still not a saved case').toBeNull();
  expect((await kept(page)).sessions).toBeNull();
});

test('the address of a try, opened where there is no draft, opens no session', async ({ page }) => {
  await page.goto(`/faculty/run/${CASE}?try=1`);
  await expect(page.getByTestId('try-gone')).toBeVisible();
  await expect(page.locator('[data-tour="start"]')).toHaveCount(0);
  // To the case it was a try of: the editor has its unsaved changes.
  await page.getByRole('link', { name: 'Back to the editor' }).click();
  await expect(page).toHaveURL(new RegExp(`/editor\\?id=${CASE}$`));
});
