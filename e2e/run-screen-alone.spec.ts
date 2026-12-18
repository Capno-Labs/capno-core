import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, fitsAcross, test } from './fixtures';

/**
 * The run screen with no shell around it.
 *
 * The app always draws the screen inside its shell, which gives it its
 * width and height. The screen does not need the shell: a host with none
 * draws `RunCockpit` and gets the whole window. No page of the app is such
 * a host, so this test makes the case itself. React draws the screen to a
 * string in Node with nothing around it (`drawRunScreen.ts`), and a browser
 * shows that string with the app's own stylesheet. Nothing in it runs: it
 * is the screen's boxes, which is what a frame is.
 */

/** The places a host can fill (`RunCockpitProps`), by the name each marker says. */
const PLACES = ['eyebrow', 'beforeControls', 'barEnd', 'underBar', 'panel', 'extra'];
const ZONES = ['monitor', 'vitals', 'flow', 'dock'];
const BARE = '/drawn-run-screen';

// The bare page is answered here, by the test. A service worker would ask
// the server for it instead, and the server has no such page.
test.use({ serviceWorkers: 'block' });

/** The screen as `drawRunScreen.ts` draws it. */
function drawn(file: string): string {
  execFileSync('npx', ['tsx', join(__dirname, 'drawRunScreen.ts'), file], { cwd: join(__dirname, '..'), stdio: 'pipe' });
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

  // Each of the host's pieces is on the screen once, where its place is.
  await expect(page.locator('[data-place]')).toHaveCount(PLACES.length);
  for (const place of PLACES) {
    await expect(page.locator(`[data-place="${place}"]`), place).toHaveCount(1);
    await expect(page.locator(`[data-place="${place}"]`), place).toBeVisible();
  }
  const bar = page.locator('[data-run-screen] > :first-child');
  for (const place of ['eyebrow', 'beforeControls', 'barEnd']) {
    await expect(bar.locator(`[data-place="${place}"]`), place).toHaveCount(1);
  }
  // Under the bar and above the zones, as a box of the screen's own column.
  await expect(page.locator('[data-run-screen] > [data-place="underBar"]')).toHaveCount(1);
  const vitals = page.locator('[data-run-zone="vitals"]');
  await expect(vitals.getByRole('region', { name: 'Fixture panel' }).locator('[data-place="panel"]')).toHaveCount(1);
  await expect(vitals.locator('[data-place="extra"]')).toHaveCount(1);
  // The host's panel is over the vitals, its extra under them.
  const order = await vitals.evaluate((rail) => {
    const top = (selector: string) => rail.querySelector(selector)!.getBoundingClientRect().top;
    const slider = rail.querySelector('input[type="range"]')!.getBoundingClientRect().top;
    return { panel: top('[data-place="panel"]'), slider, extra: top('[data-place="extra"]') };
  });
  expect(order.panel).toBeLessThan(order.slider);
  expect(order.slider).toBeLessThan(order.extra);

  // The screen's own parts are all there, once, with the one monitor.
  for (const zone of ZONES) {
    await expect(page.locator(`[data-run-zone="${zone}"]`), zone).toHaveCount(1);
    await expect(page.locator(`[data-run-zone="${zone}"]`), zone).toBeVisible();
  }
  await expect(page.locator('[data-run-clock]')).toHaveCount(1);
  await expect(page.locator('[data-monitor]')).toHaveCount(1);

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
  // column is a common one. The screen is still the window, side to side
  // and top to bottom: it takes both itself, where in the shell it is
  // handed them.
  const screen = drawn(testInfo.outputPath('run-screen.html'));
  await showAlone(page, `<main style="display: flex; flex-direction: column; min-height: 100vh">${screen}</main>`);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('[data-run-screen]')).toBeVisible();
  const at = await measure(page);
  expect(at.screen).toEqual({ left: 0, top: 0, width: 1440, height: 900 });
  expect(at.page, 'the page does not scroll').toBeLessThanOrEqual(900);
  expect(await fitsAcross(page)).toBe(true);
});
