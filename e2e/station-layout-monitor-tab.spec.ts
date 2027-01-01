import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { saveDeviceCases, withDevices } from './stationDevicesCase';

/**
 * A solo run's monitor in a tab of its own: one display, one host, and a
 * monitor that is never lost.
 */

async function run(page: Page) {
  await page.goto(`/solo/${withDevices.id}`);
  await page.getByTestId('solo-start').click();
  await expect(page.getByTestId('station-status')).toHaveText('Running');
  await expect(page.locator('[data-monitor]')).toHaveCount(1);
}

const running = (page: Page) => page.getByTestId('solo-running');

test.beforeEach(async ({ context }) => saveDeviceCases(context));

test('the monitor goes to its own tab once that tab shows it, opens once, and comes back when asked', async ({ context, page }) => {
  await run(page);
  const [tab] = await Promise.all([context.waitForEvent('page'), page.getByTestId('monitor-tab').click()]);
  // The other tab is a display of this run on this machine: a monitor,
  // and no station, no title and no way to change anything.
  await expect(tab.locator('[data-monitor]')).toHaveCount(1);
  expect(new URL(tab.url()).pathname).toBe('/student');
  expect(new URL(tab.url()).searchParams.get('here')).toBe('1');
  expect(tab.url()).not.toContain('#');
  await expect(tab.getByTestId('station')).toHaveCount(0);
  await expect(tab.getByText(withDevices.title)).toHaveCount(0);

  // Only then does this page let its own go: never two, never none.
  await expect(running(page)).toHaveAttribute('data-monitor-place', 'away');
  await expect(page.locator('[data-monitor]')).toHaveCount(0);
  // The run is still this page's: its station, its clock, Pause and End.
  await page.bringToFront();
  await expect(page.getByTestId('station-status')).toHaveText('Running');
  await expect(page.getByTestId('station-clock')).toBeVisible();
  await expect(page.getByRole('button', { name: '■ End' })).toBeVisible();
  await page.getByTestId('solo-pause').click();
  await expect(page.getByTestId('station-status')).toHaveText('Paused');
  await expect(tab.getByText('paused')).toBeVisible();
  await page.getByTestId('solo-pause').click();
  await expect(page.getByTestId('station-status')).toHaveText('Running');
  // What was entered while it was away is the run's.
  await page.locator('[data-device="fixture_mask"] [data-device-on]').click();
  await expect(page.locator('[data-device="fixture_mask"]')).toHaveAttribute('data-on', 'on', { timeout: 15_000 });
  expect(context.pages()).toHaveLength(2);

  // Asked back, the monitor is here again and the other tab is gone.
  await page.getByTestId('monitor-here').click();
  await expect(page.locator('[data-monitor]')).toHaveCount(1);
  await expect(running(page)).toHaveAttribute('data-monitor-place', 'here');
  await expect.poll(() => tab.isClosed()).toBe(true);
  await expect(page.locator('[data-device="fixture_mask"]')).toHaveAttribute('data-on', 'on');
  await expect(page.getByTestId('station-status')).toHaveText('Running');

  // Opened again it is one tab again, not a second.
  const [again] = await Promise.all([context.waitForEvent('page'), page.getByTestId('monitor-tab').click()]);
  await expect(again.locator('[data-monitor]')).toHaveCount(1);
  await expect(running(page)).toHaveAttribute('data-monitor-place', 'away');
  expect(context.pages()).toHaveLength(2);
});

test('a monitor tab that is closed gives the monitor back', async ({ context, page }) => {
  await run(page);
  const [tab] = await Promise.all([context.waitForEvent('page'), page.getByTestId('monitor-tab').click()]);
  await expect(running(page)).toHaveAttribute('data-monitor-place', 'away');
  await tab.close();
  await expect(page.locator('[data-monitor]')).toHaveCount(1);
  await expect(page.getByTestId('monitor-notice')).toContainText('closed');
  await expect(page.getByTestId('station-status')).toHaveText('Running');
  await page.getByTestId('monitor-notice').getByRole('button', { name: 'OK' }).click();
  await expect(page.getByTestId('monitor-notice')).toHaveCount(0);

});

test('a monitor tab the learner uses for something else is theirs: never closed, never opened into again', async ({ context, page }) => {
  await run(page);
  const [mine] = await Promise.all([context.waitForEvent('page'), page.getByTestId('monitor-tab').click()]);
  await expect(running(page)).toHaveAttribute('data-monitor-place', 'away');
  // The learner sends that tab somewhere else and starts typing there.
  await mine.goto('/student');
  const typed = mine.getByRole('textbox').first();
  await typed.fill('AB');
  // The monitor comes back to the station, and the tab is left alone.
  await expect(page.locator('[data-monitor]')).toHaveCount(1);
  await expect(page.getByTestId('monitor-notice')).toContainText('something else');
  expect(mine.isClosed()).toBe(false);
  await expect(typed).toHaveValue('AB');

  // Sent out again, the monitor goes to a new tab, not that one.
  await page.bringToFront();
  const [display] = await Promise.all([context.waitForEvent('page'), page.getByTestId('monitor-tab').click()]);
  await expect(display.locator('[data-monitor]')).toHaveCount(1);
  await expect(running(page)).toHaveAttribute('data-monitor-place', 'away');
  expect(context.pages()).toHaveLength(3);
  expect(new URL(mine.url()).search).toBe('');
  await expect(typed).toHaveValue('AB');

  // Asked back: the display closes, the learner's tab does not.
  await page.getByTestId('monitor-here').click();
  await expect.poll(() => display.isClosed()).toBe(true);
  expect(mine.isClosed()).toBe(false);

  // A display the learner turns to another use while the monitor is away,
  // then the host page is reloaded, and then the run is ended: still theirs.
  const [second] = await Promise.all([context.waitForEvent('page'), page.getByTestId('monitor-tab').click()]);
  await expect(running(page)).toHaveAttribute('data-monitor-place', 'away');
  await second.goto('/student');
  await second.getByRole('textbox').first().fill('CD');
  await page.bringToFront();
  await page.reload();
  await expect(page.getByTestId('solo-running')).toBeVisible();
  await expect(page.locator('[data-monitor]')).toHaveCount(1);
  expect(second.isClosed()).toBe(false);
  const [last] = await Promise.all([context.waitForEvent('page'), page.getByTestId('monitor-tab').click()]);
  await expect(running(page)).toHaveAttribute('data-monitor-place', 'away');
  await page.bringToFront();
  await page.getByRole('button', { name: '■ End' }).click();
  await page.getByRole('button', { name: 'Confirm: end the case' }).click();
  await expect(page.getByTestId('solo-ended')).toBeVisible();
  // The run's own display closes with it; the two the learner took do not.
  await expect.poll(() => last.isClosed()).toBe(true);
  expect(mine.isClosed()).toBe(false);
  expect(second.isClosed()).toBe(false);
  await expect(typed).toHaveValue('AB');
  await expect(second.getByRole('textbox').first()).toHaveValue('CD');
});

test('a browser that opens no tab leaves the monitor where it is, and says so', async ({ page }) => {
  await run(page);
  await page.evaluate(() => {
    window.open = () => null;
  });
  await page.getByTestId('monitor-tab').click();
  await expect(page.getByTestId('monitor-notice')).toContainText('did not open');
  await expect(page.locator('[data-monitor]')).toHaveCount(1);
  await expect(running(page)).toHaveAttribute('data-monitor-place', 'here');
  await expect(page.getByTestId('monitor-tab')).toBeEnabled();
});

test('ending the run closes its monitor tab, and the next run starts with the monitor here', async ({ context, page }) => {
  await run(page);
  const [tab] = await Promise.all([context.waitForEvent('page'), page.getByTestId('monitor-tab').click()]);
  await expect(running(page)).toHaveAttribute('data-monitor-place', 'away');
  await page.bringToFront();
  await page.getByRole('button', { name: '■ End' }).click();
  await page.getByRole('button', { name: 'Confirm: end the case' }).click();
  await expect(page.getByTestId('solo-ended')).toBeVisible();
  await expect.poll(() => tab.isClosed()).toBe(true);
  await page.getByTestId('solo-again').click();
  await page.getByTestId('solo-start').click();
  await expect(page.getByTestId('station-status')).toHaveText('Running');
  await expect(page.locator('[data-monitor]')).toHaveCount(1);
  await expect(running(page)).toHaveAttribute('data-monitor-place', 'here');
  expect(context.pages()).toHaveLength(1);
});

test('the monitor tab is told on this machine only, and shows what a display shows and no more', async ({ browser, context, page }) => {
  await run(page);
  const [tab] = await Promise.all([context.waitForEvent('page'), page.getByTestId('monitor-tab').click()]);
  await expect(tab.locator('[data-monitor]')).toHaveCount(1);
  const link = new URL(tab.url());
  expect(link.searchParams.get('here')).toBe('1');
  const code = link.searchParams.get('code')!;
  expect(code).toMatch(/^\w{3,12}$/);
  // Nothing of the case but its monitor: no title, no step, no mark, no score.
  await expect(tab.getByText(withDevices.title)).toHaveCount(0);
  await expect(tab.getByText(/score|rubric|marks?\b/i)).toHaveCount(0);
  await expect(tab.locator('[data-step], [data-device], [data-item]')).toHaveCount(0);

  // Another browser, which is as near as a test with no network comes to
  // another device, is told nothing by the same code, with the word or
  // without it. (What keeps a configured network out of it is the store's:
  // `createSyncChannels(code, { here: true })`, tested in `src/lib/sync`.)
  const elsewhere = await browser.newContext();
  for (const link of [`/student?code=${code}`, `/student?code=${code}&here=1`]) {
    const other = await elsewhere.newPage();
    await other.goto(link);
    await other.waitForTimeout(4000);
    await expect(other.locator('[data-monitor]')).toHaveCount(0);
    await other.close();
  }
  await elsewhere.close();
  await expect(tab.locator('[data-monitor]')).toHaveCount(1);
});

test('reloading the solo page: its monitor tab is closed, the run comes back with the monitor here, and can be sent out again', async ({ context, page }) => {
  await run(page);
  const [tab] = await Promise.all([context.waitForEvent('page'), page.getByTestId('monitor-tab').click()]);
  await expect(running(page)).toHaveAttribute('data-monitor-place', 'away');
  const code = new URL(tab.url()).searchParams.get('code');
  await page.bringToFront();
  await page.reload();
  await expect(page.getByTestId('solo-running')).toBeVisible();
  await expect.poll(() => tab.isClosed()).toBe(true);
  await expect(page.locator('[data-monitor]')).toHaveCount(1);
  await expect(running(page)).toHaveAttribute('data-monitor-place', 'here');
  // The run that came back is the same one: the same code, no second display.
  const [again] = await Promise.all([context.waitForEvent('page'), page.getByTestId('monitor-tab').click()]);
  await expect(again.locator('[data-monitor]')).toHaveCount(1);
  expect(new URL(again.url()).searchParams.get('code')).toBe(code);
  expect(context.pages()).toHaveLength(2);
});
