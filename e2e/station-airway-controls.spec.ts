import type { Locator, Page } from '@playwright/test';
import { expect, fitsAcross, test } from './fixtures';
import { DEVICES, saveDeviceCases, tubeInPlace, WINDOWS, withDevices } from './stationDevicesCase';

/**
 * What goes on the patient and comes off again, on the learner station of
 * a solo run: where the controls stand, what a press does, and that a
 * device is changed once for each change a learner means.
 */

/** The device changes in the run this page keeps, in order. */
const changes = (page: Page) =>
  page.evaluate(() => {
    const kept = sessionStorage.getItem('capno:rules-run:v1') ?? '';
    return [...kept.matchAll(/"type":"device","device":"([a-z_]+)","to":"(on|off)"/g)].map((m) => `${m[1]}:${m[2]}`);
  });

async function run(page: Page, id: string): Promise<Locator> {
  await page.goto(`/solo/${id}`);
  await page.getByTestId('solo-start').click();
  const station = page.getByTestId('station');
  await expect(station.getByTestId('station-status')).toHaveText('Running');
  return station;
}

const device = (station: Locator, id: keyof typeof DEVICES) => station.locator(`[data-device="${id}"]`);

/** A removal question takes no answer for a moment after it opens, so a
 *  double tap cannot answer it (`SETTLE_MS` in `Devices.tsx`). An answer
 *  meant as one waits that out. */
const settle = (page: Page) => page.waitForTimeout(500);

test.beforeEach(async ({ context }) => saveDeviceCases(context));

test('devices stand with the flows, each reading its state, and a press changes one once', async ({ page }) => {
  const station = await run(page, withDevices.id);
  // With the flows, in the machine's panel, under the name "Airway".
  const machine = station.getByRole('region', { name: 'Machine' });
  const airway = machine.getByRole('group', { name: 'Airway' });
  await expect(machine.getByRole('group', { name: 'Flowmeters' })).toBeVisible();
  await expect(airway.locator('[data-device]')).toHaveCount(3);
  for (const [id, words] of Object.entries(DEVICES)) {
    const row = device(station, id as keyof typeof DEVICES);
    await expect(row).toHaveAttribute('data-on', 'off');
    await expect(row.locator('[data-device-state]')).toHaveText(words.off);
    await expect(row.getByRole('button', { name: words.putOn })).toBeEnabled();
  }

  // One tap asks for it. Until the controller answers, the device reads
  // what it still is beside what was asked, and takes no other press: a
  // second tap, as fast as a finger can, does nothing.
  const tube = device(station, 'fixture_tube');
  const place = tube.getByRole('button', { name: DEVICES.fixture_tube.putOn });
  await place.click();
  await expect(tube).toHaveAttribute('data-asked', /^on:/);
  await expect(tube.locator('[data-device-state]')).toContainText('Out');
  await expect(tube.getByRole('button')).toBeDisabled();
  await tube.getByRole('button').click({ force: true });
  // Then it is in place, once, and what is offered is to take it out.
  await expect(tube).toHaveAttribute('data-on', 'on', { timeout: 15_000 });
  await expect(tube).not.toHaveAttribute('data-asked', /./);
  await expect(tube.locator('[data-device-state]')).toHaveText('In place');
  expect(await changes(page)).toEqual(['fixture_tube:on']);
  await expect(place).toHaveCount(0);

  // Taking it out is a target of its own, and asks once more. "Keep"
  // leaves it in, and nothing was sent.
  const remove = tube.getByRole('button', { name: `${DEVICES.fixture_tube.takeOff}…` });
  await remove.click();
  const question = tube.getByRole('group', { name: `${DEVICES.fixture_tube.takeOff}?` });
  await expect(question).toBeVisible();
  await settle(page);
  await question.getByRole('button', { name: 'Keep' }).click();
  await expect(question).toHaveCount(0);
  await expect(tube).toHaveAttribute('data-on', 'on');
  expect(await changes(page)).toEqual(['fixture_tube:on']);

  // Confirmed, it comes out; placed again, it is in. Three changes, in order.
  await remove.click();
  await settle(page);
  await question.getByRole('button', { name: DEVICES.fixture_tube.takeOff }).click();
  await expect(tube).toHaveAttribute('data-on', 'off', { timeout: 15_000 });
  await place.click();
  await expect(tube).toHaveAttribute('data-on', 'on', { timeout: 15_000 });
  expect(await changes(page)).toEqual(['fixture_tube:on', 'fixture_tube:off', 'fixture_tube:on']);

  // The others were never touched.
  await expect(device(station, 'fixture_mask')).toHaveAttribute('data-on', 'off');
  await expect(device(station, 'fixture_airway')).toHaveAttribute('data-on', 'off');
});

test('Undo takes a press back before it is sent, and the device is as it was', async ({ page }) => {
  const station = await run(page, withDevices.id);
  const mask = device(station, 'fixture_mask');
  await mask.getByRole('button', { name: DEVICES.fixture_mask.putOn }).click();
  await expect(mask).toHaveAttribute('data-asked', 'on:held');
  await station.getByTestId('undo').click();
  await expect(mask).not.toHaveAttribute('data-asked', /./);
  await expect(mask).toHaveAttribute('data-on', 'off');
  await expect(mask.getByRole('button', { name: DEVICES.fixture_mask.putOn })).toBeEnabled();
  // Longer than the press would have waited: nothing went.
  await page.waitForTimeout(2500);
  await expect(mask).toHaveAttribute('data-on', 'off');
  expect(await changes(page)).toEqual([]);
});

test('a case can begin with a device on, and a held case takes no press', async ({ page }) => {
  const station = await run(page, tubeInPlace.id);
  const tube = device(station, 'fixture_tube');
  await expect(tube).toHaveAttribute('data-on', 'on');
  await expect(tube.locator('[data-device-state]')).toHaveText('In place');
  await expect(tube.getByRole('button', { name: DEVICES.fixture_tube.putOn })).toHaveCount(0);
  expect(await changes(page)).toEqual([]);

  // A question left open when the case is paused is gone, and does not
  // come back with the case.
  await tube.getByRole('button', { name: `${DEVICES.fixture_tube.takeOff}…` }).click();
  await expect(tube.locator('[data-device-confirm]')).toBeVisible();
  await page.getByTestId('solo-pause').click();
  await expect(station.getByTestId('station-status')).toHaveText('Paused');
  await expect(tube.locator('[data-device-confirm]')).toHaveCount(0);
  for (const button of await station.locator('[data-device] button').all()) await expect(button).toBeDisabled();
  await page.getByTestId('solo-pause').click();
  await expect(station.getByTestId('station-status')).toHaveText('Running');
  await expect(tube.locator('[data-device-confirm]')).toHaveCount(0);
  await expect(tube).toHaveAttribute('data-on', 'on');
  expect(await changes(page)).toEqual([]);
});

test('a second tap on the same spot, however fast, cannot take a device off', async ({ page }) => {
  const station = await run(page, tubeInPlace.id);
  const tube = device(station, 'fixture_tube');
  const remove = tube.locator('[data-device-off]');
  const spot = await remove.boundingBox();
  const row = await tube.boundingBox();
  const at = { x: spot!.x + spot!.width / 2, y: spot!.y + spot!.height / 2 };
  // Two taps, then four more, all on the spot the button stood on.
  await page.mouse.click(at.x, at.y, { clickCount: 2, delay: 20 });
  await expect(tube.locator('[data-device-confirm]')).toBeVisible();
  // The question stands in the row's own place: the row is where it was,
  // as tall as it was, "Keep" is under the finger, and the answer that
  // takes the tube out is somewhere else.
  expect(await tube.boundingBox()).toEqual(row);
  const keep = await tube.locator('[data-device-keep]').boundingBox();
  const confirm = await tube.locator('[data-device-confirm]').boundingBox();
  expect(at.x > keep!.x && at.x < keep!.x + keep!.width && at.y > keep!.y && at.y < keep!.y + keep!.height, 'Keep is where Remove was').toBe(true);
  expect(confirm!.x + confirm!.width, 'the answer that removes is to its left').toBeLessThanOrEqual(keep!.x);
  for (let tap = 0; tap < 4; tap++) await page.mouse.click(at.x, at.y, { delay: 10 });
  // And a tap straight on the removing answer, before the question has
  // stood for a moment, is not taken either.
  await settle(page);
  if ((await tube.locator('[data-device-keep]').count()) > 0) await tube.locator('[data-device-keep]').click();
  // Both taps are made inside the page, the second the instant the answer
  // is drawn: driven from outside, a slow machine can take longer between
  // two taps than the moment the question waits, and the second would then
  // be an answer given in good time, which is taken, as it should be.
  await tube.evaluate(
    (row) =>
      new Promise<void>((done) => {
        const seen = new MutationObserver(() => {
          const answer = row.querySelector<HTMLButtonElement>('[data-device-confirm]');
          if (!answer) return;
          seen.disconnect();
          answer.click();
          done();
        });
        seen.observe(row, { childList: true, subtree: true });
        row.querySelector<HTMLButtonElement>('[data-device-off]')!.click();
      }),
  );
  await expect(tube.locator('[data-device-confirm]')).toBeVisible();
  await page.waitForTimeout(2600);
  await expect(tube).toHaveAttribute('data-on', 'on');
  await expect(tube).not.toHaveAttribute('data-asked', /./);
  expect(await changes(page)).toEqual([]);
  await expect(station.locator('[data-entry]')).toHaveCount(0);
  // Answered on purpose, it comes out.
  await settle(page);
  await tube.locator('[data-device-confirm]').click();
  await expect(tube).toHaveAttribute('data-on', 'off', { timeout: 15_000 });
  expect(await changes(page)).toEqual(['fixture_tube:off']);
});

test('from the keyboard: the question opens on Keep, Escape keeps, and the focus comes back', async ({ page }) => {
  const station = await run(page, tubeInPlace.id);
  const tube = device(station, 'fixture_tube');
  const remove = tube.getByRole('button', { name: `${DEVICES.fixture_tube.takeOff}…` });
  await remove.focus();
  await page.keyboard.press('Enter');
  await expect(tube.locator('[data-device-keep]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(tube.locator('[data-device-confirm]')).toHaveCount(0);
  await expect(remove).toBeFocused();
  await expect(tube).toHaveAttribute('data-on', 'on');
  // Enter again, then Enter on Keep: still in, focus back again.
  await page.keyboard.press('Enter');
  await expect(tube.locator('[data-device-keep]')).toBeFocused();
  await settle(page);
  await page.keyboard.press('Enter');
  await expect(remove).toBeFocused();
  expect(await changes(page)).toEqual([]);
  // The state is announced when it changes.
  await expect(tube.locator('[data-device-state]')).toHaveAttribute('aria-live', 'polite');
});

for (const window of WINDOWS) {
  test(`in ${window.name}, every device control is a finger's size and nothing is cut off`, async ({ page }) => {
    await page.setViewportSize({ width: window.width, height: window.height });
    const station = await run(page, tubeInPlace.id);
    const sizes = () =>
      station.locator('[data-device] button').evaluateAll((buttons) =>
        buttons.map((b) => {
          const box = b.getBoundingClientRect();
          const row = b.closest('[data-device]')!.getBoundingClientRect();
          return { tall: box.height >= 44, wide: box.width >= 44, inside: box.left >= row.left - 1 && box.right <= row.right + 1 };
        }),
      );
    const whole = { tall: true, wide: true, inside: true };
    expect(await sizes()).toEqual([whole, whole, whole]);
    // With the question open there are two targets, apart from each other.
    await device(station, 'fixture_tube').locator('[data-device-off]').click();
    expect(await sizes()).toEqual([whole, whole, whole, whole]);
    const apart = await device(station, 'fixture_tube')
      .locator('button')
      .evaluateAll(([a, b]) => {
        const [x, y] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
        return x.right + 6 <= y.left || y.right + 6 <= x.left || x.bottom + 6 <= y.top || y.bottom + 6 <= x.top;
      });
    expect(apart, 'Remove and Keep are apart').toBe(true);
    expect(await fitsAcross(page), 'nothing wider than the window').toBe(true);
  });
}
