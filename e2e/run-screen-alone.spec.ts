import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, fitsAcross, fitsDown, inReach, test, wheelOverTheVitals, zoneBox } from './fixtures';

/**
 * The run screen with no shell around it.
 *
 * The app always draws the screen inside its shell, which gives it its
 * width and height. The screen does not need the shell: a host with none
 * draws `RunCockpit` and gets the whole window, as the page's `<main>`. No
 * page of the app is such a host, so this test makes the case itself.
 * React draws the screen to a string in Node with nothing around it
 * (`drawRunScreen.ts`), and a browser shows that string with the app's own
 * stylesheet. Nothing in it runs: it is the screen's boxes, which is what
 * a frame is.
 */

/** The places a host can fill (`RunCockpitProps`), by the name each marker says. */
const PLACES = ['eyebrow', 'beforeControls', 'barEnd', 'underBar', 'overVitals', 'underVitals'];
const ZONES = ['monitor', 'vitals', 'flow', 'dock'];
const BARE = '/drawn-run-screen';

// The bare page is answered here, by the test. A service worker would ask
// the server for it instead, and the server has no such page.
test.use({ serviceWorkers: 'block' });

/**
 * The screen as `drawRunScreen.ts` draws it. With `tall` the monitor
 * shows the machine readings and the two pieces in the vitals rail are
 * panels with a height of their own.
 */
function drawn(file: string, tall = false): string {
  execFileSync('npx', ['tsx', join(__dirname, 'drawRunScreen.ts'), file, ...(tall ? ['tall'] : [])], {
    cwd: join(__dirname, '..'),
    stdio: 'pipe',
  });
  return readFileSync(file, 'utf8');
}

/** Opens `screen` as the whole of a page that has the app's stylesheet and nothing else of the app. */
async function showAlone(page: Page, screen: string) {
  // Any page of the build names the stylesheet, and says how the document
  // is set up (its language, its font, how wide a phone should take it to be).
  await page.goto('/student');
  const from = await page.evaluate(() => ({
    html: [...document.documentElement.attributes].map((a) => `${a.name}="${a.value}"`).join(' '),
    sheets: [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].map((link) => link.href),
    viewport: document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? 'width=device-width',
  }));
  expect(from.sheets.length).toBeGreaterThan(0);
  const body = [
    `<!doctype html><html ${from.html}><head><meta charset="utf-8">`,
    `<meta name="viewport" content="${from.viewport}">`,
    ...from.sheets.map((href) => `<link rel="stylesheet" href="${href}">`),
    `</head><body>${screen}</body></html>`,
  ].join('');
  await page.route(`**${BARE}`, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body }));
  await page.goto(BARE);
}

/**
 * True when the first of `first` comes before the first of `second` on the
 * page and does not hold it: the order a reader, a screen reader and the
 * Tab key all meet them in.
 */
const comesBefore = (page: Page, first: string, second: string) =>
  page.evaluate(
    ([a, b]) => {
      const at = document.querySelector(a)!.compareDocumentPosition(document.querySelector(b)!);
      return (at & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 && (at & Node.DOCUMENT_POSITION_CONTAINED_BY) === 0;
    },
    [first, second],
  );

/** Where the screen and its top bar are in the window, and how tall the page and the window are. */
const measure = (page: Page) =>
  page.evaluate(() => {
    const screen = document.querySelector('[data-run-screen]')!.getBoundingClientRect();
    // The bar is the screen's first box: the one that holds the clock.
    const bar = document.querySelector('[data-run-screen] > :first-child')!;
    return {
      screen: { left: screen.left, top: screen.top, width: screen.width, height: screen.height },
      barTop: bar.getBoundingClientRect().top,
      barHoldsClock: bar.querySelector('[data-run-clock]') !== null,
      page: document.documentElement.scrollHeight,
      window: { width: window.innerWidth, height: window.innerHeight },
    };
  });

test('with no shell around it, the run screen frames itself and draws each of a host’s pieces once', async ({ page }, testInfo) => {
  await showAlone(page, drawn(testInfo.outputPath('run-screen.html')));

  // A wide window with room: the screen is the window, top to bottom, and
  // the page does not scroll. With the shell this height is the shell's to
  // give; here nothing gives it, and the screen takes it.
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('[data-run-screen]')).toHaveCount(1);
  await expect(page.locator('[data-run-screen]')).toBeVisible();
  let at = await measure(page);
  expect(at.window).toEqual({ width: 1440, height: 900 });
  expect(at.screen).toEqual({ left: 0, top: 0, width: 1440, height: 900 });
  expect(at.page, 'the page does not scroll').toBeLessThanOrEqual(900);
  expect(at.barHoldsClock).toBe(true);
  expect(at.barTop).toBe(0);
  expect(await fitsAcross(page)).toBe(true);

  // Alone, the screen is the page's main part. Its bar's `<header>` is
  // inside it, so the bar is not taken for the page's banner.
  await expect(page.getByRole('main')).toHaveCount(1);
  await expect(page.locator('main[data-run-screen]')).toHaveCount(1);
  await expect(page.getByRole('banner')).toHaveCount(0);

  // Each of the host's pieces is on the screen once, where its place is.
  await expect(page.locator('[data-place]')).toHaveCount(PLACES.length);
  for (const place of PLACES) {
    await expect(page.locator(`[data-place="${place}"]`), place).toHaveCount(1);
    await expect(page.locator(`[data-place="${place}"]`), place).toBeVisible();
  }
  const BAR = '[data-run-screen] > :first-child';
  const bar = page.locator(BAR);
  for (const place of ['eyebrow', 'beforeControls', 'barEnd']) {
    await expect(bar.locator(`[data-place="${place}"]`), place).toHaveCount(1);
  }
  // In the bar: the line over the title, the piece before the session
  // controls (the session's code is the first thing in them), and the
  // piece after the phases.
  expect(await comesBefore(page, '[data-place="eyebrow"]', 'h1'), 'eyebrow, then the title').toBe(true);
  expect(
    await comesBefore(page, '[data-place="beforeControls"]', `${BAR} [data-session-code]`),
    'beforeControls, then the session controls',
  ).toBe(true);
  expect(
    await comesBefore(page, `${BAR} nav[aria-label="Phase of care"]`, '[data-place="barEnd"]'),
    'the phases, then barEnd',
  ).toBe(true);
  // Under the bar and above the zones, as a box of the screen's own column.
  await expect(page.locator('[data-run-screen] > [data-place="underBar"]')).toHaveCount(1);
  expect(await comesBefore(page, BAR, '[data-place="underBar"]'), 'the bar, then underBar').toBe(true);
  expect(await comesBefore(page, '[data-place="underBar"]', '[data-run-zone]'), 'underBar, then the zones').toBe(true);
  // The two in the vitals rail are drawn bare: boxes of the rail itself,
  // with no box and no name of the screen's around them.
  const vitals = page.locator('[data-run-zone="vitals"]');
  await expect(page.locator('[data-run-zone="vitals"] > [data-place="overVitals"]')).toHaveCount(1);
  await expect(page.locator('[data-run-zone="vitals"] > [data-place="underVitals"]')).toHaveCount(1);
  // One is over the vitals, the other under them.
  const order = await vitals.evaluate((rail) => {
    const top = (selector: string) => rail.querySelector(selector)!.getBoundingClientRect().top;
    const slider = rail.querySelector('input[type="range"]')!.getBoundingClientRect().top;
    return { over: top('[data-place="overVitals"]'), slider, under: top('[data-place="underVitals"]') };
  });
  expect(order.over).toBeLessThan(order.slider);
  expect(order.slider).toBeLessThan(order.under);

  // The screen's own parts are all there, once, with the one monitor.
  for (const zone of ZONES) {
    await expect(page.locator(`[data-run-zone="${zone}"]`), zone).toHaveCount(1);
    await expect(page.locator(`[data-run-zone="${zone}"]`), zone).toBeVisible();
  }
  await expect(page.locator('[data-run-clock]')).toHaveCount(1);
  await expect(page.locator('[data-monitor]')).toHaveCount(1);

  // In this window they are three zones side by side: the Flow, the
  // monitor with the dock under it, and the vitals. Both rails are the
  // height of the grid.
  const [flow, monitor, dock, vitalsRail] = await Promise.all(
    (['flow', 'monitor', 'dock', 'vitals'] as const).map((zone) => zoneBox(page, zone)),
  );
  expect(flow.left + flow.width, 'the Flow, then the monitor').toBeLessThanOrEqual(monitor.left);
  expect(monitor.left + monitor.width, 'the monitor, then the vitals').toBeLessThanOrEqual(vitalsRail.left);
  expect(dock.top, 'the dock under the monitor').toBeGreaterThanOrEqual(monitor.top + monitor.height);
  expect(dock.left, 'the dock in the monitor’s column').toBe(monitor.left);
  expect(vitalsRail.height, 'both rails are the height of the grid').toBe(flow.height);

  // One column (a tablet held upright): the monitor, the Flow, the
  // vitals, the dock, in that order down the page.
  await page.setViewportSize({ width: 820, height: 1180 });
  const tops = await Promise.all(
    (['monitor', 'flow', 'vitals', 'dock'] as const).map(async (zone) => (await zoneBox(page, zone)).top),
  );
  expect(tops, 'the monitor, the Flow, the vitals, the dock').toEqual([...tops].sort((a, b) => a - b));
  expect(new Set(tops).size, 'each under the one before').toBe(4);

  // A window without the room: the page scrolls, and the bar stays at the
  // top of the window. Inside the shell it sits under the shell's own bar,
  // whose height the shell says; with no shell that height is none.
  await page.setViewportSize({ width: 1024, height: 700 });
  at = await measure(page);
  expect(at.page, 'the page scrolls').toBeGreaterThan(700 + 400);
  await page.evaluate(() => window.scrollTo(0, 400));
  await expect.poll(async () => (await measure(page)).barTop).toBe(0);
  expect(await fitsAcross(page)).toBe(true);
});

test('the run screen keeps its own frame inside a box of the host’s', async ({ page }, testInfo) => {
  // A host may draw the screen inside a box of its own, and a page-high
  // column is a common one. With no padding on the box and nothing in it
  // above the screen, the screen is still the window, side to side and
  // top to bottom: it takes both itself, where in the shell it is handed
  // them. (The box is not a `<main>`: alone, the screen is the page's.)
  const screen = drawn(testInfo.outputPath('run-screen.html'));
  await showAlone(page, `<div style="display: flex; flex-direction: column; min-height: 100vh">${screen}</div>`);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('[data-run-screen]')).toBeVisible();
  const at = await measure(page);
  expect(at.screen).toEqual({ left: 0, top: 0, width: 1440, height: 900 });
  expect(at.page, 'the page does not scroll').toBeLessThanOrEqual(900);
  expect(await fitsAcross(page)).toBe(true);
  await expect(page.getByRole('main')).toHaveCount(1);
});

test.describe('in a two-column window that fits', () => {
  // The wheel is turned for real, and Playwright's WebKit takes no wheel
  // while it stands in for a tablet: here it is a window of that engine.
  test.use({ isMobile: false });

  for (const size of [
    { width: 1366, height: 950 },
    { width: 1024, height: 900 },
  ]) {
    test(`a host’s panels over and under the vitals are reached at ${size.width} by ${size.height}`, async ({ page }, testInfo) => {
      // The host has a panel in each of its two places in the vitals'
      // rail, and a monitor with the machine readings on it leaves the
      // rail less of the column than one panel is tall in a window this
      // size. The page does not scroll: the monitor and the rail scroll
      // as one column, and the rail is as tall as what it holds.
      await showAlone(page, drawn(testInfo.outputPath('run-screen.html'), true));
      await page.setViewportSize(size);
      await expect(page.locator('[data-run-screen]')).toBeVisible();
      expect(await fitsDown(page), 'the page is no taller than the window').toBe(true);
      expect(await fitsAcross(page)).toBe(true);
      const flow = await zoneBox(page, 'flow');
      const dock = await zoneBox(page, 'dock');

      // Each panel is a box of the rail itself, and is the height the host gave it.
      const over = page.locator('[data-run-zone="vitals"] > [data-place="overVitals"]');
      const under = page.locator('[data-run-zone="vitals"] > [data-place="underVitals"]');
      for (const piece of [over, under]) {
        await expect(piece).toHaveCount(1);
        expect((await piece.boundingBox())!.height).toBe(192);
      }

      // A wheel over the rail brings the whole of the first panel into
      // the window, then the last slider, then the whole of the second
      // panel, which is the end of the rail. Nothing covers any of them:
      // the pointer can be put on each.
      const lastSlider = page.locator('[data-run-zone="vitals"] input[type="range"]').last();
      for (const piece of [over, lastSlider, under]) {
        await wheelOverTheVitals(page, () => inReach(piece));
        await expect.poll(() => inReach(piece), 'the wheel brings it into the window, whole').toBe(true);
        await piece.hover();
      }

      // Nothing else moved to show them.
      expect(await zoneBox(page, 'flow'), 'the Flow has not moved').toEqual(flow);
      expect(await zoneBox(page, 'dock'), 'the dock has not moved').toEqual(dock);
      expect(await fitsDown(page), 'the page is still no taller than the window').toBe(true);
    });
  }
});
