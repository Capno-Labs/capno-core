import type { Page } from '@playwright/test';
import { expect, fitsAcross, fitsDown, test } from './fixtures';
import { saveDeviceCases, WINDOWS, withDevices } from './stationDevicesCase';

/**
 * A solo run's screen: the monitor across the top, the learner station
 * under it, and what has to stay in reach while the controls scroll.
 */

/** Where a thing is, and whether all of it is in the window. */
const place = (page: Page, selector: string) =>
  page.evaluate((find) => {
    const box = document.querySelector(find)!.getBoundingClientRect();
    return {
      top: Math.round(box.top),
      bottom: Math.round(box.bottom),
      left: Math.round(box.left),
      right: Math.round(box.right),
      inWindow: box.top >= -1 && box.left >= -1 && box.bottom <= window.innerHeight + 1 && box.right <= window.innerWidth + 1 && box.height > 0,
    };
  }, selector);

test.beforeEach(async ({ context }) => saveDeviceCases(context));

for (const window of WINDOWS) {
  test(`in ${window.name}: the monitor is above the station, and the page does not scroll`, async ({ page }) => {
    await page.setViewportSize({ width: window.width, height: window.height });
    await page.goto(`/solo/${withDevices.id}`);
    await page.getByTestId('solo-start').click();
    await expect(page.getByTestId('station-status')).toHaveText('Running');
    await expect(page.getByTestId('station')).toHaveAttribute('data-layout', 'stacked');
    // One monitor, settled at its size.
    await expect(page.locator('[data-monitor]')).toHaveCount(1);
    await expect.poll(async () => (await place(page, '[data-testid="solo-monitor"]')).bottom).toBeLessThanOrEqual(Math.round(window.height * 0.6));

    const monitor = await place(page, '[data-testid="solo-monitor"]');
    const station = await place(page, '[data-testid="station"]');
    expect(monitor.top, 'the monitor is at the top').toBe(0);
    expect(station.top, 'the station is under it').toBeGreaterThanOrEqual(monitor.bottom);
    expect(monitor.right - monitor.left, 'the monitor is as wide as the window').toBe(window.width);
    expect(station.right - station.left, 'so is the station').toBe(window.width);
    // The picture reaches both edges: it is not a narrow copy in the middle.
    const picture = await place(page, '[data-monitor]');
    expect(picture.right - picture.left).toBeGreaterThanOrEqual(window.width - 2);

    // The page itself does not scroll, in either direction.
    expect(await fitsDown(page), 'no taller than the window').toBe(true);
    expect(await fitsAcross(page), 'no wider than the window').toBe(true);

    // What stays in reach whatever the controls do: the monitor's clock,
    // Pause and End, the station's status, Call for help and Undo.
    const kept = ['[data-monitor]', '[data-testid="solo-pause"]', '[data-testid="station-status"]', '[data-testid="station-clock"]', '[data-testid="call-help"]', '[data-testid="undo"]'];
    for (const thing of kept) expect((await place(page, thing)).inWindow, `${thing} is in the window`).toBe(true);
    await expect(page.getByRole('button', { name: '■ End' })).toBeInViewport({ ratio: 1 });

    // Scroll whatever scrolls to its end: those have not moved.
    const before = await Promise.all(kept.map((thing) => place(page, thing)));
    const scrollAll = (to: 'end' | 'start') =>
      page.getByTestId('station-controls').evaluate((box, where) => {
        for (const el of [box, ...box.querySelectorAll<HTMLElement>('*')]) el.scrollTop = where === 'end' ? el.scrollHeight : 0;
      }, to);
    await scrollAll('end');
    expect(await Promise.all(kept.map((thing) => place(page, thing)))).toEqual(before);
    await scrollAll('start');

    // The machine comes first, with the flows and the devices in it.
    const machine = await place(page, '[aria-label="Machine"]');
    const tray = await place(page, '[aria-label="Drugs and fluids"]');
    const acts = await place(page, '[aria-label="Actions and checks"]');
    const flows = await place(page, '[aria-label="Flowmeters"]');
    const devices = await place(page, '[data-testid="station-devices"]');
    expect(devices.left >= machine.left && devices.right <= machine.right, 'the devices are in the machine panel').toBe(true);
    if (window.width >= 1024) {
      expect(machine.right, 'machine, then tray, then actions, side by side').toBeLessThanOrEqual(tray.left);
      expect(tray.right).toBeLessThanOrEqual(acts.left);
      // Each panel is as tall as the row, and all of it is in the window.
      expect(Math.abs(machine.top - tray.top) + Math.abs(tray.top - acts.top)).toBeLessThanOrEqual(1);
      expect(Math.abs(machine.bottom - tray.bottom) + Math.abs(tray.bottom - acts.bottom)).toBeLessThanOrEqual(1);
      for (const panel of [machine, tray, acts]) expect(panel.inWindow).toBe(true);
      // The row itself does not scroll: nothing in one panel can move another.
      expect(await page.getByTestId('station-controls').evaluate((box) => box.scrollHeight <= box.clientHeight && getComputedStyle(box).overflowY === 'hidden')).toBe(true);
      // Beside the flows. At the start, with nothing scrolled: both flows
      // with their numbers and their − and +, and every device with its
      // state and its button, are in the window, whole.
      expect(flows.right, 'the devices are beside the flows').toBeLessThanOrEqual(devices.left + 1);
      const inSight = await page.evaluate(() => {
        const whole = (el: Element) => {
          const box = el.getBoundingClientRect();
          let top = Math.max(box.top, 0);
          let bottom = Math.min(box.bottom, innerHeight);
          for (let around = el.parentElement; around; around = around.parentElement) {
            if (getComputedStyle(around).overflowY === 'visible') continue;
            const edge = around.getBoundingClientRect();
            top = Math.max(top, edge.top);
            bottom = Math.min(bottom, edge.bottom);
          }
          return box.height > 0 && bottom - top >= box.height - 1;
        };
        const machine = document.querySelector('[aria-label="Machine"]')!;
        const things = [...machine.querySelectorAll('[role="slider"], [data-testid^="value-"], [aria-label="Flowmeters"] button, [data-device], [data-device] button, [data-device-state]')];
        return { count: things.length, cut: things.filter((thing) => !whole(thing)).map((thing) => thing.outerHTML.slice(0, 80)) };
      });
      expect(inSight.cut, 'flows and devices cut off at the start').toEqual([]);
      expect(inSight.count).toBeGreaterThanOrEqual(2 * 4 + 3 * 3);
    } else {
      expect(machine.bottom, 'the machine before the tray on a phone').toBeLessThanOrEqual(tray.top);
      expect(tray.bottom).toBeLessThanOrEqual(acts.top);
      expect(flows.bottom, 'the devices are right under the flows').toBeLessThanOrEqual(devices.top + 1);
    }
    // No word on a step is cut off by its button.
    const cut = await page.locator('[data-step]').evaluateAll((buttons) => buttons.filter((b) => b.scrollWidth > b.clientWidth + 1).length);
    expect(cut, 'steps whose words are cut off').toBe(0);
  });
}

test('a window too short for both (a phone on its side): the page scrolls, and nothing is lost', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto(`/solo/${withDevices.id}`);
  await page.getByTestId('solo-start').click();
  await expect(page.getByTestId('station-status')).toHaveText('Running');
  expect(await fitsAcross(page)).toBe(true);
  expect(await fitsDown(page)).toBe(false);
  // Every device can be reached by scrolling the page.
  const tube = page.locator('[data-device="fixture_tube"] button');
  await tube.scrollIntoViewIfNeeded();
  await expect(tube).toBeInViewport({ ratio: 1 });
  await page.getByTestId('undo').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('undo')).toBeInViewport({ ratio: 1 });
});

test('turning a tablet: the same run, laid out again, with what was entered', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(`/solo/${withDevices.id}`);
  await page.getByTestId('solo-start').click();
  await expect(page.getByTestId('station-status')).toHaveText('Running');
  await page.locator('[data-device="fixture_mask"] [data-device-on]').click();
  await expect(page.locator('[data-device="fixture_mask"]')).toHaveAttribute('data-on', 'on', { timeout: 15_000 });
  await page.setViewportSize({ width: 768, height: 1024 });
  await expect(page.locator('[data-monitor]')).toHaveCount(1);
  await expect(page.locator('[data-device="fixture_mask"]')).toHaveAttribute('data-on', 'on');
  expect(await fitsAcross(page)).toBe(true);
  expect(await fitsDown(page)).toBe(true);
  // Upright: the machine beside the tray, the steps under both.
  const machine = await place(page, '[aria-label="Machine"]');
  const tray = await place(page, '[aria-label="Drugs and fluids"]');
  expect(machine.right).toBeLessThanOrEqual(tray.left);
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(page.locator('[data-device="fixture_mask"]')).toHaveAttribute('data-on', 'on');
  expect(await fitsDown(page)).toBe(true);
});
