import type { Locator, Page } from '@playwright/test';
import { expect, fitsAcross, fitsDown, test } from './fixtures';
import { BENCHES, DEVICES, fullTray, LONG_NAME, saveDeviceCases, tubeInPlace, withDevices } from './stationDevicesCase';

/**
 * A solo run's learner station as a workstation: three panels that keep
 * their places. What a learner does in one never moves another, a dose is
 * set in the tray's own panel, and nothing is sent by going from one
 * control to another.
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

/** Where every control outside the tray is: the bar, the machine, the
 *  devices, the actions and the foot. */
const others = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="station-bar"] button, [aria-label="Machine"] button, [aria-label="Machine"] [role="slider"], [data-device], [data-step], [data-testid="undo"], [data-monitor]')]
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => {
        const box = el.getBoundingClientRect();
        return [Math.round(box.left), Math.round(box.top), Math.round(box.width), Math.round(box.height)].join(',');
      }),
  );
/** The same for the tray: its tiles and whatever of its dose panel is drawn. */
const trayThings = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[aria-label="Drugs and fluids"], [aria-label="Drugs and fluids"] [data-item], [data-testid="dose"] strong, [data-testid="amount"], [data-testid="give"]')].map((el) => {
      const box = el.getBoundingClientRect();
      return [Math.round(box.left), Math.round(box.top), Math.round(box.width), Math.round(box.height)].join(',');
    }),
  );
/** Whether all of a thing is in sight: in the window, inside everything
 *  around it that clips or scrolls, and not under something else. */
const inSight = (page: Page, selector: string) =>
  page.evaluate((find) => {
    const thing = document.querySelector(find);
    if (!thing) return false;
    const box = thing.getBoundingClientRect();
    let top = Math.max(box.top, 0);
    let bottom = Math.min(box.bottom, innerHeight);
    for (let around = thing.parentElement; around; around = around.parentElement) {
      if (getComputedStyle(around).overflowY === 'visible') continue;
      const edge = around.getBoundingClientRect();
      top = Math.max(top, edge.top);
      bottom = Math.min(bottom, edge.bottom);
    }
    const onTop = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return box.height > 0 && bottom - top >= box.height - 1 && onTop !== null && (thing.contains(onTop) || onTop.contains(thing));
  }, selector);
const settle = (page: Page) => page.waitForTimeout(500);

test.beforeEach(async ({ context }) => saveDeviceCases(context));

for (const window of BENCHES) {
  test(`in ${window.name}: a dose is set with everything else where it was, and a removal question covers none of it`, async ({ page }) => {
    await page.setViewportSize({ width: window.width, height: window.height });
    const station = await run(page, tubeInPlace.id);
    const narrow = window.width < 1366;
    const start = await others(page);
    expect(await fitsDown(page)).toBe(true);

    // Pick a drug. Nothing outside the tray has moved.
    await station.locator('[data-item="phenylephrine"]').click();
    const dose = station.getByTestId('dose');
    await expect(dose.locator('strong')).toHaveText('Phenylephrine');
    expect(await others(page), 'picking a drug moved something else').toEqual(start);
    // The name, its strength, the amount and Give are in sight together,
    // and Give waits for an amount.
    await expect(dose).toContainText('100 mcg/mL');
    await expect(station.getByTestId('amount')).toHaveText('--');
    await expect(station.getByTestId('give')).toBeDisabled();
    await expect(station.getByTestId('give')).toHaveText('Set an amount');
    for (const part of ['[data-testid="dose"] strong', '[data-testid="amount"]', '[data-testid="give"]', '[data-testid="syringe"]']) {
      expect(await inSight(page, part), `${part} is in sight`).toBe(true);
    }
    // Narrow, the dose has the tray's panel and there is a way back; wide,
    // it stands beside the tiles and needs none.
    await expect(station.getByTestId('dose-back')).toBeVisible({ visible: narrow });
    await expect(station.locator('[data-item="propofol"]')).toBeVisible({ visible: !narrow });

    // Set an amount: the volume it is drawn up as is with it, and Give says how much.
    await station.getByRole('button', { name: 'Raise dose' }).click();
    await station.getByRole('button', { name: 'Raise dose' }).click();
    const amount = await station.getByTestId('amount').innerText();
    expect(amount).not.toBe('--');
    await expect(station.getByTestId('give')).toHaveText(`Give ${amount}`);
    await expect(station.getByTestId('give')).toBeEnabled();
    expect(await inSight(page, '[data-testid="drawn"]')).toBe(true);
    expect(await others(page), 'setting an amount moved something else').toEqual(start);

    // Ask to take the tube out with the dose open: the drug's name, its
    // amount and Give are still in sight, where they were, and only the
    // tube's own row has changed.
    const tray = await trayThings(page);
    const tube = station.locator('[data-device="fixture_tube"]');
    const row = await tube.boundingBox();
    await tube.locator('[data-device-off]').click();
    await expect(tube.locator('[data-device-confirm]')).toBeVisible();
    expect(await tube.boundingBox()).toEqual(row);
    expect(await trayThings(page), 'the removal question moved the tray').toEqual(tray);
    for (const part of ['[data-testid="dose"] strong', '[data-testid="amount"]', '[data-testid="give"]']) expect(await inSight(page, part), `${part} is in sight`).toBe(true);
    await expect(station.getByTestId('amount')).toHaveText(amount);
    await settle(page);
    await tube.locator('[data-device-keep]').click();
    await expect(tube.locator('[data-device-confirm]')).toHaveCount(0);
    expect(await others(page), 'answering the question moved something else').toEqual(start);

    // Nothing has been sent by any of that.
    await expect(station.locator('[data-entry]')).toHaveCount(0);
    expect(await changes(page)).toEqual([]);

    // Back on the tray (narrow), the tiles are where they were and the amount is put away.
    if (narrow) {
      await station.getByTestId('dose-back').click();
      await expect(station.locator('[data-item="phenylephrine"]')).toBeFocused();
      await expect(station.getByTestId('dose-back')).toBeHidden();
      await station.locator('[data-item="phenylephrine"]').click();
      await expect(station.getByTestId('amount')).toHaveText('--');
      await page.keyboard.press('Escape');
      await expect(station.getByTestId('dose-back')).toBeHidden();
    }
    await expect(station.locator('[data-entry]')).toHaveCount(0);
    expect(await others(page)).toEqual(start);
  });

  test(`in ${window.name}: four entries, a long name and a line from the case move nothing`, async ({ page }) => {
    await page.setViewportSize({ width: window.width, height: window.height });
    const station = await run(page, withDevices.id);
    const start = await others(page);
    const foot = await station.getByTestId('station-foot').boundingBox();
    const give = async (item: string) => {
      await station.locator(`[data-item="${item}"]`).scrollIntoViewIfNeeded();
      await station.locator(`[data-item="${item}"]`).click();
      await station.getByRole('button', { name: 'Raise dose' }).click();
      await station.getByTestId('give').click();
      if (await station.getByTestId('dose-back').isVisible()) await station.getByTestId('dose-back').click();
    };
    await give('propofol');
    await give('fentanyl');
    await give('fixture_long');
    // A check answers with a line from the case; a step is recorded.
    await station.locator('[data-acts="checks"]').click();
    await station.locator('[data-finding]').first().click();
    await expect(station.getByTestId('station-said-newest-line')).not.toBeEmpty({ timeout: 15_000 });
    await station.locator('[data-acts="actions"]').click();
    await station.locator('[data-step]').first().click();
    await expect(station.locator('[data-step]').first()).toHaveAttribute('data-act-state', 'sent', { timeout: 15_000 });
    await expect(station.locator('[data-step]').first().locator('[data-act-note]')).toContainText('Recorded');
    await expect(station.locator('[data-entry]')).toHaveCount(5);

    // Everything is where it was, the foot is as tall as it was, and the
    // page still does not scroll.
    expect(await others(page), 'entries and a line moved something').toEqual(start);
    expect(await station.getByTestId('station-foot').boundingBox()).toEqual(foot);
    expect(await fitsDown(page)).toBe(true);
    expect(await fitsAcross(page)).toBe(true);

    // The long name is on the record whole, one tap away, with how it stands.
    await station.locator('[data-foot="record"]').click();
    const history = station.getByTestId('station-history');
    await expect(history).toBeVisible();
    await expect(history).toContainText(`${LONG_NAME} 10 mL`);
    await expect(history.locator('[data-entry="sent"]').first()).toContainText('Recorded');
    expect(await history.evaluate((list) => [...list.querySelectorAll('[data-entry-text]')].every((text) => text.scrollWidth <= text.clientWidth + 1))).toBe(true);
    expect(await others(page), 'the list moved something').toEqual(start);
    await page.keyboard.press('Escape');
    await expect(history).toBeHidden();
    // So is everything the station was told.
    await station.locator('[data-foot="said"]').click();
    await expect(station.getByTestId('station-said')).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(station.getByTestId('station-said')).toBeHidden();

    // Undo takes back the newest entry while it can, and nothing moves.
    await station.locator('[data-step]').nth(1).click();
    await expect(station.locator('[data-entry]').first()).toHaveAttribute('data-entry', 'held');
    await expect(station.locator('[data-entry]').first()).toContainText('Undo takes it back');
    await station.getByTestId('undo').click();
    await expect(station.locator('[data-entry]')).toHaveCount(5);
    expect(await others(page)).toEqual(start);
  });
}

test('every action, check, device, control and shelf is reachable, and going between them sends nothing', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  const station = await run(page, fullTray.id);
  // The standard tray's five shelves are all on the screen as tabs, each
  // whole and a finger tall, none cut and none scrolled to. They take one
  // line wherever the five fit on one (a tablet's own letters do) and go
  // on to a second only where the machine draws its letters wider: how
  // wide a word is drawn is the machine's, and no shelf is ever out of
  // sight for it.
  const strip = station.getByRole('tablist', { name: 'Shelves of the tray' });
  const tabs = strip.getByRole('tab');
  await expect(tabs).toHaveText(['Standard', 'Emergency', 'Other', 'Fluids', 'Pumps']);
  const row = await strip.evaluate((list) => {
    const box = list.getBoundingClientRect();
    const all = [...list.querySelectorAll('[role="tab"]')];
    const each = all.map((tab) => tab.getBoundingClientRect());
    const inside = (tab: DOMRect, edge: { left: number; right: number; top: number; bottom: number }) =>
      tab.left >= edge.left - 1 && tab.right <= edge.right + 1 && tab.top >= edge.top - 1 && tab.bottom <= edge.bottom + 1;
    // Every box above the strip that cuts what runs over its edge.
    const cutters: DOMRect[] = [];
    for (let up = list.parentElement; up; up = up.parentElement) {
      const flow = getComputedStyle(up);
      if (flow.overflowX !== 'visible' || flow.overflowY !== 'visible') cutters.push(up.getBoundingClientRect());
    }
    const gap = parseFloat(getComputedStyle(list).columnGap) || 0;
    const pad = parseFloat(getComputedStyle(list).paddingLeft) + parseFloat(getComputedStyle(list).paddingRight);
    const wide = each.reduce((sum, tab) => sum + tab.width, 0) + gap * (each.length - 1) + pad;
    return {
      lines: new Set(each.map((tab) => Math.round(tab.top))).size,
      fitsOnOne: wide <= list.clientWidth,
      whole: each.every((tab) => inside(tab, box)),
      inWindow: each.every((tab) => inside(tab, { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight })),
      uncut: each.every((tab) => cutters.every((cut) => inside(tab, cut))),
      // A finger at a tab's middle lands on that tab and nothing over it.
      onTop: all.every((tab, i) => {
        const at = document.elementFromPoint(each[i].left + each[i].width / 2, each[i].top + each[i].height / 2);
        return at !== null && tab.contains(at);
      }),
      tall: each.every((tab) => tab.height >= 44 && tab.width >= 44),
      scrolls: list.scrollWidth > list.clientWidth + 1 || list.scrollHeight > list.clientHeight + 1,
    };
  });
  expect(row.lines, 'five shelves on one line, or two').toBeLessThanOrEqual(2);
  if (row.fitsOnOne) expect(row.lines, 'one line where the five fit on one').toBe(1);
  // This machine's letters are a tablet's, and there the five fit.
  if (process.platform === 'darwin') expect(row.lines, 'one line in a tablet\'s letters').toBe(1);
  expect(row).toMatchObject({ whole: true, inWindow: true, uncut: true, onTop: true, tall: true, scrolls: false });
  const start = await others(page);

  // Every shelf, and on each its last thing: its tile can be brought into
  // view and opened, Give is in sight and waits for an amount, and the way
  // back leaves the shelf as it was scrolled.
  const shown = station.locator('[role="tabpanel"]:not([hidden])');
  for (const name of ['Standard', 'Emergency', 'Other', 'Fluids', 'Pumps']) {
    await tabs.filter({ hasText: name }).click();
    const tiles = shown.locator('[data-item]');
    const count = await tiles.count();
    if (count === 0) {
      // A shelf of pumps: dials, drawn on the shelf.
      await expect(shown.locator('[data-control]').first()).toBeVisible();
      continue;
    }
    const last = tiles.nth(count - 1);
    await last.scrollIntoViewIfNeeded();
    const scrolled = await shown.evaluate((shelf) => shelf.scrollTop);
    const label = (await last.locator('[data-label-name]').innerText()).trim();
    await last.click();
    await expect(station.getByTestId('dose').locator('strong')).toHaveText(label);
    await expect(station.getByTestId('give')).toBeDisabled();
    expect(await inSight(page, '[data-testid="give"]'), `${name}: Give is in sight`).toBe(true);
    expect(await inSight(page, '[data-testid="amount"]'), `${name}: the amount is in sight`).toBe(true);
    expect(await others(page), `${name}: something else moved`).toEqual(start);
    await station.getByTestId('dose-back').click();
    await expect(shown).toBeVisible();
    expect(await shown.evaluate((shelf) => shelf.scrollTop), `${name}: the shelf is where it was`).toBe(scrolled);
    await expect(last).toBeFocused();
  }

  // The step and each device (this case puts nothing on the machine).
  await expect(station.locator('[data-step="fixture_step"]')).toBeEnabled();
  for (const id of Object.keys(DEVICES)) await expect(station.locator(`[data-device="${id}"] button`)).toBeEnabled();

  // Call for help is on the bar, and Pause and End are apart from it.
  const help = await station.getByTestId('call-help').boundingBox();
  const runGroup = await station.getByTestId('station-actions').boundingBox();
  expect(help!.x + help!.width).toBeLessThanOrEqual(runGroup!.x);
  await expect(station.getByTestId('station-actions').getByTestId('call-help')).toHaveCount(0);

  await expect(station.locator('[data-entry]')).toHaveCount(0);
  expect(await changes(page)).toEqual([]);
});

/** Whether a tap in the middle of a thing would land on it. */
const tappable = (page: Page, selector: string) =>
  page.evaluate((find) => {
    const thing = document.querySelector(find);
    if (!thing) return false;
    const box = thing.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return hit !== null && (thing.contains(hit) || hit.contains(thing));
  }, selector);

for (const height of [540, 568, 600, 640]) {
  test(`1024 by ${height}: the last device and the machine settings are reached inside the machine panel, and nothing else moves`, async ({ page }) => {
    await page.setViewportSize({ width: 1024, height });
    const station = await run(page, tubeInPlace.id);
    await expect(station.getByTestId('station-controls')).toHaveAttribute('data-bench', '');
    expect(await fitsDown(page)).toBe(true);
    const tray = await trayThings(page);
    const off = '[data-device="fixture_tube"] [data-device-off]';
    // At 640 and above both are in reach as the page opens.
    if (height >= 640) {
      expect(await tappable(page, off)).toBe(true);
      expect(await tappable(page, '[data-testid="machine-settings"]')).toBe(true);
    }
    // At any height: brought into view inside the panel, and used.
    await station.locator(off).scrollIntoViewIfNeeded();
    expect(await tappable(page, off), 'the removal button takes a tap').toBe(true);
    await station.locator(off).click();
    await expect(station.locator('[data-device-keep]')).toBeVisible();
    await settle(page);
    expect(await tappable(page, '[data-device-keep]')).toBe(true);
    await station.locator('[data-device-keep]').click();
    await expect(station.locator('[data-device-confirm]')).toHaveCount(0);
    await station.getByTestId('machine-settings').scrollIntoViewIfNeeded();
    expect(await tappable(page, '[data-testid="machine-settings"]'), 'Machine settings takes a tap').toBe(true);
    await station.getByTestId('machine-settings').click();
    await expect(station.getByTestId('machine-settings-panel').locator('[data-control="volatile"]')).toBeVisible();
    expect(await tappable(page, '[data-testid="machine-settings-back"]'), 'the way back takes a tap').toBe(true);
    await station.getByTestId('machine-settings-back').click();
    await expect(station.getByTestId('machine-settings-panel')).toHaveCount(0);
    // Every flow button too.
    for (const button of await station.getByRole('group', { name: 'Flowmeters' }).getByRole('button').all()) {
      await button.scrollIntoViewIfNeeded();
      await expect(button).toBeInViewport({ ratio: 1 });
    }
    // The tray has not moved, the page has not grown, and nothing was sent.
    expect(await trayThings(page)).toEqual(tray);
    expect(await fitsDown(page)).toBe(true);
    await expect(station.locator('[data-entry]')).toHaveCount(0);
    expect(await changes(page)).toEqual([]);
  });
}

test('1024 by 640, the browser opens no tab for the monitor: everything is still reached, and the notice goes', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  const station = await run(page, tubeInPlace.id);
  const start = await others(page);
  await page.evaluate(() => {
    window.open = () => null;
  });
  await page.getByTestId('monitor-tab').click();
  await expect(page.getByTestId('monitor-notice')).toContainText('did not open');
  await expect(page.locator('[data-monitor]')).toHaveCount(1);
  expect(await fitsDown(page)).toBe(true);
  // With the notice standing the panel is shorter: its last controls are
  // reached by scrolling inside it.
  for (const thing of ['[data-device="fixture_tube"] [data-device-off]', '[data-testid="machine-settings"]']) {
    await station.locator(thing).scrollIntoViewIfNeeded();
    expect(await tappable(page, thing), `${thing} takes a tap`).toBe(true);
  }
  await station.getByTestId('machine-settings').click();
  await station.getByTestId('machine-settings-back').click();
  // Dismissed, the station is exactly as it was before the tab was asked for.
  await page.getByTestId('monitor-notice').getByRole('button', { name: 'OK' }).click();
  await expect(page.getByTestId('monitor-notice')).toHaveCount(0);
  await expect.poll(() => others(page)).toEqual(start);
  await expect(station.locator('[data-entry]')).toHaveCount(0);
});

test('machine settings one tap away on a short tablet, and under the flows where there is room', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  const station = await run(page, withDevices.id);
  const machine = station.getByRole('region', { name: 'Machine' });
  const start = await others(page);
  // Short: the other controls are behind one button, in the panel's own place.
  await expect(machine.locator('[data-control="volatile"]')).toHaveCount(0);
  await station.getByTestId('machine-settings').click();
  const settings = station.getByTestId('machine-settings-panel');
  await expect(settings.locator('[data-control="volatile"]')).toBeVisible();
  await expect(station.getByTestId('machine-settings-back')).toBeFocused();
  // The flows and the devices are under it, out of reach, where they were.
  await expect(station.locator('[data-device="fixture_mask"] button')).toBeHidden();
  await settings.getByRole('button', { name: /^Raise / }).first().click();
  await expect(station.locator('[data-entry]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await expect(station.getByTestId('machine-settings')).toBeFocused();
  expect(await others(page)).toEqual(start);
  // Tall (the monitor in its own tab leaves the room): they are under the flows.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(machine.locator('[data-control="volatile"]')).toBeVisible();
  await expect(station.getByTestId('machine-settings')).toHaveCount(0);
});

test('a dose being set is kept when the tablet is turned and when the monitor leaves and comes back', async ({ context, page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  const station = await run(page, withDevices.id);
  await station.locator('[data-item="fentanyl"]').click();
  await station.getByRole('button', { name: 'Raise dose' }).click();
  await station.getByRole('button', { name: 'Raise dose' }).click();
  const amount = await station.getByTestId('amount').innerText();
  const kept = async (where: string) => {
    await expect(station.getByTestId('dose').locator('strong'), where).toHaveText('Fentanyl');
    await expect(station.getByTestId('amount'), where).toHaveText(amount);
    await expect(station.getByTestId('give'), where).toHaveText(`Give ${amount}`);
    await expect(station.getByTestId('give'), where).toBeVisible();
  };
  // Turned upright, on to a phone's width, on its side, and back.
  for (const [width, height] of [[768, 1024], [390, 844], [844, 390], [1366, 768], [1024, 768]]) {
    await page.setViewportSize({ width, height });
    await kept(`${width} by ${height}`);
    expect(await fitsAcross(page)).toBe(true);
  }
  // The monitor to its own tab, and back.
  const [tab] = await Promise.all([context.waitForEvent('page'), page.getByTestId('monitor-tab').click()]);
  await expect(tab.locator('[data-monitor]')).toHaveCount(1);
  await expect(page.getByTestId('solo-running')).toHaveAttribute('data-monitor-place', 'away');
  await page.bringToFront();
  await kept('with the monitor away');
  await page.getByTestId('monitor-here').click();
  await expect(page.locator('[data-monitor]')).toHaveCount(1);
  await kept('with the monitor back');
  // None of it gave anything.
  await expect(station.locator('[data-entry]')).toHaveCount(0);
  await station.getByTestId('give').click();
  await expect(station.locator('[data-entry]').first()).toContainText(/fentanyl/i);
  await expect(station.locator('[data-entry]')).toHaveCount(1);
});

test('actions and checks: by name, saying nothing until pressed, and every one there', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  const station = await run(page, withDevices.id);
  const acts = station.getByRole('region', { name: 'Actions and checks' });
  await expect(acts.locator('[data-acts="actions"]')).toHaveAttribute('aria-pressed', 'true');
  const steps = await acts.locator('[data-step]').allInnerTexts();
  expect(steps.length).toBeGreaterThan(0);
  expect(steps, 'in the order of their names').toEqual([...steps].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
  await expect(acts).not.toContainText('Not recorded');
  await expect(acts.locator('[data-act-note]')).toHaveCount(0);
  // The checks are on the page, one tap away.
  await expect(acts.locator('[data-finding]').first()).toBeHidden();
  await acts.locator('[data-acts="checks"]').click();
  await expect(acts.locator('[data-finding]').first()).toBeVisible();
  await expect(acts.locator('[data-step]').first()).toBeHidden();
  await expect(station.locator('[data-entry]')).toHaveCount(0);
  // Each can be brought into view inside its own panel.
  for (const check of await acts.locator('[data-finding]').all()) {
    await check.scrollIntoViewIfNeeded();
    await expect(check).toBeInViewport({ ratio: 1 });
  }
  await acts.locator('[data-acts="actions"]').click();
  for (const step of await acts.locator('[data-step]').all()) {
    await step.scrollIntoViewIfNeeded();
    await expect(step).toBeInViewport({ ratio: 1 });
  }
});
