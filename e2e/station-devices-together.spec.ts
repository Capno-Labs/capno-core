import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { DEVICES, saveDeviceCases, tubeInPlace, withDevices } from './stationDevicesCase';

/**
 * The learner station's devices with the session that holds their state,
 * where one window alone cannot show it: a question left open while
 * another station changes the device, a run that comes back after a
 * reload, and a case that has no devices at all.
 */

/** The device changes in the run this page keeps, in order. */
const changes = (page: Page) =>
  page.evaluate(() => {
    const kept = sessionStorage.getItem('capno:rules-run:v1') ?? '';
    return [...kept.matchAll(/"type":"device","device":"([a-z_]+)","to":"(on|off)"/g)].map((m) => `${m[1]}:${m[2]}`);
  });

const device = (station: Page | Locator, id: keyof typeof DEVICES) => station.locator(`[data-device="${id}"]`);
/** A removal question takes no answer for a moment after it opens. */
const settle = (page: Page) => page.waitForTimeout(500);
const TAKEN = { timeout: 20_000 };

test.beforeEach(async ({ context }) => saveDeviceCases(context));

test('two stations: a removal question is gone once the other station has changed the tube, and stays gone when the tube is in again', async ({ context, page }) => {
  await page.goto(`/faculty/run/${tubeInPlace.id}`);
  await page.locator('[data-rules="automatic"]').click();
  const [first] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
  await page.bringToFront();
  const [second] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
  for (const station of [first, second]) {
    await station.setViewportSize({ width: 1024, height: 768 });
    await expect(station.getByTestId('station-status')).toHaveText('Waiting to start');
  }
  await page.bringToFront();
  await page.locator('[data-tour="start"]').click();
  for (const station of [first, second]) {
    await station.bringToFront();
    await expect(station.getByTestId('station-status')).toHaveText('Running', TAKEN);
    await expect(device(station, 'fixture_tube')).toHaveAttribute('data-on', 'on');
  }

  // The first station asks, and leaves the question standing.
  await first.bringToFront();
  const mine = device(first, 'fixture_tube');
  await mine.locator('[data-device-off]').click();
  await expect(mine.locator('[data-device-confirm]')).toBeVisible();

  // The second takes the tube out. The first sees it out, and its
  // question is gone: nothing of the first's was sent.
  await second.bringToFront();
  const theirs = device(second, 'fixture_tube');
  await theirs.locator('[data-device-off]').click();
  await settle(second);
  await theirs.locator('[data-device-confirm]').click();
  await expect(theirs).toHaveAttribute('data-on', 'off', TAKEN);
  await expect(mine).toHaveAttribute('data-on', 'off', TAKEN);
  await expect(mine.locator('[data-device-confirm]')).toHaveCount(0);

  // The second places it again. It is in for both, and the first's old
  // question does not come back with it: this tube is not the one asked about.
  await theirs.getByRole('button', { name: DEVICES.fixture_tube.putOn }).click();
  await expect(theirs).toHaveAttribute('data-on', 'on', TAKEN);
  await expect(mine).toHaveAttribute('data-on', 'on', TAKEN);
  await first.bringToFront();
  await expect(mine.locator('[data-device-confirm]')).toHaveCount(0);
  await expect(mine.locator('[data-device-off]')).toBeEnabled();
  await first.waitForTimeout(2600);
  await expect(mine).toHaveAttribute('data-on', 'on');
  await page.bringToFront();
  expect(await changes(page)).toEqual(['fixture_tube:off', 'fixture_tube:on']);

  // Asked afresh and answered on purpose, the first takes it out, once,
  // and the second sees it out.
  await first.bringToFront();
  await mine.locator('[data-device-off]').click();
  await settle(first);
  await mine.locator('[data-device-confirm]').click();
  await expect(mine).toHaveAttribute('data-on', 'off', TAKEN);
  await expect(theirs).toHaveAttribute('data-on', 'off', TAKEN);
  await page.bringToFront();
  expect(await changes(page)).toEqual(['fixture_tube:off', 'fixture_tube:on', 'fixture_tube:off']);
});

test('two stations ask for the same device at once: it is placed once, and both read it in place', async ({ context, page }) => {
  await page.goto(`/faculty/run/${withDevices.id}`);
  await page.locator('[data-rules="automatic"]').click();
  const [first] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
  await page.bringToFront();
  const [second] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
  await page.bringToFront();
  await page.locator('[data-tour="start"]').click();
  for (const station of [first, second]) {
    await station.bringToFront();
    await station.setViewportSize({ width: 1024, height: 768 });
    await expect(station.getByTestId('station-status')).toHaveText('Running', TAKEN);
  }
  // Each presses before the other's press has been taken.
  await first.bringToFront();
  await device(first, 'fixture_tube').getByRole('button', { name: DEVICES.fixture_tube.putOn }).click();
  await second.bringToFront();
  await device(second, 'fixture_tube').getByRole('button', { name: DEVICES.fixture_tube.putOn }).click();
  for (const station of [first, second]) {
    await expect(device(station, 'fixture_tube')).toHaveAttribute('data-on', 'on', TAKEN);
    await expect(device(station, 'fixture_tube')).not.toHaveAttribute('data-asked', /./, TAKEN);
    await expect(device(station, 'fixture_mask')).toHaveAttribute('data-on', 'off');
  }
  // Each press is in the run as it was asked; the record has the tube
  // placed once, and it was never taken out.
  await page.bringToFront();
  const asked = await changes(page);
  expect(asked.length).toBeGreaterThanOrEqual(1);
  expect(asked.every((one) => one === 'fixture_tube:on')).toBe(true);
  await page.getByRole('tab', { name: 'Record', exact: true }).click();
  await page.locator('[data-run-record]').getByRole('tab', { name: 'Log', exact: true }).click();
  const placed = page.locator('[data-run-record]').getByRole('listitem').filter({ hasText: `${DEVICES.fixture_tube.label}: ${DEVICES.fixture_tube.on}` });
  await expect(placed).toHaveCount(1, TAKEN);
  await page.waitForTimeout(2600);
  await expect(placed).toHaveCount(1);
});

test('a solo run reloaded: every device is as it was left, an open question is gone, and the record has each change once', async ({ page }) => {
  await page.goto(`/solo/${withDevices.id}`);
  await page.getByTestId('solo-start').click();
  const station = page.getByTestId('station');
  await expect(station.getByTestId('station-status')).toHaveText('Running');
  const tube = device(station, 'fixture_tube');
  const mask = device(station, 'fixture_mask');
  await mask.getByRole('button', { name: DEVICES.fixture_mask.putOn }).click();
  await expect(mask).toHaveAttribute('data-on', 'on', TAKEN);
  await tube.getByRole('button', { name: DEVICES.fixture_tube.putOn }).click();
  await expect(tube).toHaveAttribute('data-on', 'on', TAKEN);
  await mask.locator('[data-device-off]').click();
  await settle(page);
  await mask.locator('[data-device-confirm]').click();
  await expect(mask).toHaveAttribute('data-on', 'off', TAKEN);
  const before = ['fixture_mask:on', 'fixture_tube:on', 'fixture_mask:off'];
  expect(await changes(page)).toEqual(before);
  // A question is left open, and the page is loaded again.
  await tube.locator('[data-device-off]').click();
  await expect(tube.locator('[data-device-confirm]')).toBeVisible();

  for (let time = 0; time < 2; time++) {
    await page.reload();
    await expect(page.getByTestId('solo-running')).toBeVisible();
    await expect(tube).toHaveAttribute('data-on', 'on', TAKEN);
    await expect(mask).toHaveAttribute('data-on', 'off');
    await expect(device(station, 'fixture_airway')).toHaveAttribute('data-on', 'off');
    await expect(station.locator('[data-device-confirm]')).toHaveCount(0);
    await expect(station.locator('[data-asked]')).toHaveCount(0);
    expect(await changes(page)).toEqual(before);
  }

  // And it goes on from there: the tube comes out once.
  if ((await station.getByTestId('station-status').textContent()) !== 'Running') await page.getByTestId('solo-pause').click();
  await expect(station.getByTestId('station-status')).toHaveText('Running');
  await tube.locator('[data-device-off]').click();
  await settle(page);
  await tube.locator('[data-device-confirm]').click();
  await expect(tube).toHaveAttribute('data-on', 'off', TAKEN);
  expect(await changes(page)).toEqual([...before, 'fixture_tube:off']);
});

test('a case with no devices: no airway group, and the station is otherwise whole', async ({ page }) => {
  await page.goto('/solo/induction-hypotension');
  await page.getByTestId('solo-start').click();
  const station = page.getByTestId('station');
  await expect(station.getByTestId('station-status')).toHaveText('Running');
  await expect(station.getByTestId('station-devices')).toHaveCount(0);
  await expect(station.locator('[data-device]')).toHaveCount(0);
  await expect(station.locator('[data-item]').first()).toBeVisible();
  await station.getByTestId('call-help').click();
  await expect(station.locator('[data-entry]')).toHaveCount(1);
  expect(await changes(page)).toEqual([]);
  const kept = await page.evaluate(() => sessionStorage.getItem('capno:rules-run:v1') ?? '');
  expect(kept).not.toContain('"type":"device"');
});
