import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, fitsAcross, fitsDown, inReach, test, wheelOverTheControls, zoneBox } from './fixtures';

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
 * a frame is. Nothing can be pressed either, so of the panel's tabs only
 * the one open at first (Run) is seen, and the Controls only where they
 * are a column of their own (1440 px wide or more).
 */

/** The places a host can fill (`RunCockpitProps`), by the name each marker says. */
const PLACES = ['eyebrow', 'beforeControls', 'barEnd', 'underBar', 'patient', 'overVitals', 'underVitals'];
/** The places in a tab that is not open at first, in a page where no tab can be pressed. */
const BEHIND_A_TAB = ['patient'];
const ZONES = ['monitor', 'flow', 'controls'];
const BARE = '/drawn-run-screen';

// The bare page is answered here, by the test. A service worker would ask
// the server for it instead, and the server has no such page.
test.use({ serviceWorkers: 'block' });

/**
 * The screen as `drawRunScreen.ts` draws it. With `tall` the monitor
 * shows the machine readings and the host's pieces with the Controls and
 * in the Patient tab are panels with a height of their own.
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
    if (!BEHIND_A_TAB.includes(place)) await expect(page.locator(`[data-place="${place}"]`), place).toBeVisible();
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
  // The two with the Controls are drawn bare: boxes of the Controls
  // themselves, with no box and no name of the screen's around them.
  const vitals = page.locator('[data-run-zone="controls"]');
  await expect(page.locator('[data-run-zone="controls"] > [data-place="overVitals"]')).toHaveCount(1);
  await expect(page.locator('[data-run-zone="controls"] > [data-place="underVitals"]')).toHaveCount(1);
  // The host's piece of the Patient tab is the tab's first box, bare, over the chart.
  await expect(page.locator('[data-run-patient] > [data-place="patient"]:first-child')).toHaveCount(1);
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

  // In this window they are three columns side by side: the monitor, the
  // panel open at its Run tab, and the Controls, each starting under the bar.
  const [monitor, flow, controls] = await Promise.all(
    (['monitor', 'flow', 'controls'] as const).map((zone) => zoneBox(page, zone)),
  );
  expect(monitor.left + monitor.width, 'the monitor, then the panel').toBeLessThanOrEqual(flow.left);
  expect(flow.left + flow.width, 'the panel, then the Controls').toBeLessThanOrEqual(controls.left);
  // The box for a note is under the monitor, in its column.
  const note = (await page.locator('[data-note-box]').boundingBox())!;
  expect(note.y, 'the note box under the monitor').toBeGreaterThan(monitor.top);
  // (The column is a pixel wider than the monitor's box on each side, for its ring.)
  expect(Math.abs(note.x - monitor.left), 'in the monitor’s column').toBeLessThanOrEqual(1);

  // Two columns (a laptop): the monitor beside the panel. The Controls are
  // a tab there, and are not shown until it is pressed.
  await page.setViewportSize({ width: 1280, height: 800 });
  const [monitor2, flow2] = await Promise.all((['monitor', 'flow'] as const).map((zone) => zoneBox(page, zone)));
  expect(monitor2.left + monitor2.width, 'the monitor, then the panel').toBeLessThanOrEqual(flow2.left);
  await expect(page.locator('[data-run-zone="controls"]')).toBeHidden();

  // One column (a tablet held upright): the monitor, then the panel.
  await page.setViewportSize({ width: 820, height: 1180 });
  const [monitor1, flow1] = await Promise.all((['monitor', 'flow'] as const).map((zone) => zoneBox(page, zone)));
  expect(flow1.top, 'the panel under the monitor').toBeGreaterThan(monitor1.top + monitor1.height);

  // A window without the room (under 640 px tall): the page scrolls, and
  // the bar stays at the top of the window. Inside the shell it sits under
  // the shell's own bar, whose height the shell says; with no shell that
  // height is none.
  await page.setViewportSize({ width: 1024, height: 600 });
  at = await measure(page);
  expect(at.page, 'the page scrolls').toBeGreaterThan(600 + 400);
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

test.describe('in a wide window that fits', () => {
  // The wheel is turned for real, and Playwright's WebKit takes no wheel
  // while it stands in for a tablet: here it is a window of that engine.
  test.use({ isMobile: false });

  for (const size of [
    { width: 1440, height: 700 },
    { width: 1440, height: 900 },
  ]) {
    test(`a host’s panels over and under the vitals are reached at ${size.width} by ${size.height}`, async ({ page }, testInfo) => {
      // The host has a panel in each of its two places with the Controls,
      // and the Controls are taller than the window leaves them. The page
      // does not scroll: the Controls are a column of their own, which
      // scrolls by itself.
      await showAlone(page, drawn(testInfo.outputPath('run-screen.html'), true));
      await page.setViewportSize(size);
      await expect(page.locator('[data-run-screen]')).toBeVisible();
      expect(await fitsDown(page), 'the page is no taller than the window').toBe(true);
      expect(await fitsAcross(page)).toBe(true);
      const flow = await zoneBox(page, 'flow');
      const monitor = await zoneBox(page, 'monitor');

      // Each panel is a box of the Controls themselves, and is the height the host gave it.
      const over = page.locator('[data-run-zone="controls"] > [data-place="overVitals"]');
      const under = page.locator('[data-run-zone="controls"] > [data-place="underVitals"]');
      for (const piece of [over, under]) {
        await expect(piece).toHaveCount(1);
        expect((await piece.boundingBox())!.height).toBe(192);
      }

      // A wheel over the Controls brings the whole of the first panel into
      // the window, then the last slider, then the whole of the second
      // panel, which is their end. Nothing covers any of them: the pointer
      // can be put on each.
      const lastSlider = page.locator('[data-run-zone="controls"] input[type="range"]').last();
      for (const piece of [over, lastSlider, under]) {
        await wheelOverTheControls(page, () => inReach(piece));
        await expect.poll(() => inReach(piece), 'the wheel brings it into the window, whole').toBe(true);
        await piece.hover();
      }

      // Nothing else moved to show them.
      expect(await zoneBox(page, 'flow'), 'the Flow has not moved').toEqual(flow);
      expect(await zoneBox(page, 'monitor'), 'the monitor has not moved').toEqual(monitor);
      expect(await fitsDown(page), 'the page is still no taller than the window').toBe(true);
    });
  }
});
