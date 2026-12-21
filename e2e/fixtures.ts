import { test as base, expect, type Locator, type Page } from '@playwright/test';

/**
 * What every browser test starts from: a browser that has seen the tour
 * and put the getting-started checklist away (they cover the controls),
 * and a watch on every page for the two things no test should pass with:
 * an uncaught error, and anything the Content-Security-Policy blocked.
 */

// src/lib/demoTour.ts and src/lib/onboarding.ts.
const SEEN = [
  ['capno:demo:v1', JSON.stringify({ seenAtIso: '2026-01-01T00:00:00.000Z' })],
  ['capno:onboarding:v1', JSON.stringify({ dismissedAtIso: '2026-01-01T00:00:00.000Z' })],
] as const;

export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ context }, use) => {
      const problems: string[] = [];
      const watch = (page: Page) => {
        page.on('pageerror', (error) => problems.push(`${page.url()}: ${error.message}`));
        page.on('console', (message) => {
          if (message.type() === 'error' && /content security policy/i.test(message.text())) {
            problems.push(`${page.url()}: ${message.text()}`);
          }
        });
      };
      context.on('page', watch);
      await context.addInitScript((seen) => {
        // A new window is a blank page first, and a blank page has no storage.
        try {
          for (const [key, value] of seen) localStorage.setItem(key, value);
        } catch {
          return;
        }
      }, SEEN);
      await use(problems);
      expect(problems, 'uncaught errors and blocked loads').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/** True when nothing on the page is wider than the window. */
export async function fitsAcross(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
}

/** True when the page is no taller than the window: none of it can be scrolled away. */
export async function fitsDown(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight);
}

/** A zone of the faculty run screen (`data-run-zone`). */
export type RunZone = 'monitor' | 'flow' | 'controls';

/** Where a zone of the run screen is in the window. */
export const zoneBox = (page: Page, zone: RunZone) =>
  page.locator(`[data-run-zone="${zone}"]`).evaluate((el) => {
    const box = el.getBoundingClientRect();
    return { left: box.left, top: box.top, width: box.width, height: box.height };
  });

/**
 * True when the whole of `target` can be seen and pressed: it is in the
 * window, and at its top, its middle and its foot nothing covers it and
 * no box that scrolls has cut it off.
 */
export const inReach = (target: Locator) =>
  target.evaluate((el) => {
    const box = el.getBoundingClientRect();
    if (box.height === 0 || box.top < 0 || box.bottom > window.innerHeight) return false;
    const across = box.left + box.width / 2;
    return [box.top + 1, box.top + box.height / 2, box.bottom - 1].every((down) => {
      const hit = document.elementFromPoint(across, down);
      return hit !== null && el.contains(hit);
    });
  });

/**
 * The part of a zone's box that can be seen: what is in the window and
 * that no box around it which scrolls has cut off.
 */
const seenOf = (page: Page, zone: RunZone) =>
  page.locator(`[data-run-zone="${zone}"]`).evaluate((el) => {
    let { top, bottom } = el.getBoundingClientRect();
    for (let around = el.parentElement; around; around = around.parentElement) {
      const style = getComputedStyle(around);
      if (style.display === 'contents' || style.overflowY === 'visible') continue;
      const box = around.getBoundingClientRect();
      top = Math.max(top, box.top);
      bottom = Math.min(bottom, box.bottom);
    }
    top = Math.max(top, 0);
    bottom = Math.min(bottom, window.innerHeight);
    return { top, right: el.getBoundingClientRect().right, height: Math.max(0, bottom - top) };
  });

/**
 * Waits until nothing on the way up from the run screen's controls has
 * scrolled for a few frames. A wheel's scroll is animated, and so is a
 * scroll the page asks for smoothly.
 */
export const scrollAtRest = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((settled) => {
        const scrolled = () => {
          let sum = 0;
          for (let box = document.querySelector('[data-run-zone="controls"]'); box; box = box.parentElement) sum += box.scrollTop;
          return sum;
        };
        let was = scrolled();
        let still = 0;
        let frames = 0;
        const frame = () => {
          const now = scrolled();
          still = now === was ? still + 1 : 0;
          was = now;
          if (still >= 3 || ++frames > 60) settled();
          else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
  );

/**
 * Turns a mouse wheel over the run screen's controls, a little at a time,
 * until `there` says to stop (or eighty turns have come to nothing). It is
 * a wheel turned for real: what scrolls is the browser's choice, as it is
 * for a person. The controls have to be showing (`showControls`).
 *
 * Playwright's WebKit takes no wheel while it stands in for a tablet, so
 * a test that calls this runs with `isMobile: false`.
 */
export async function wheelOverTheControls(page: Page, there: () => Promise<boolean>) {
  for (let turn = 0; turn < 80 && !(await there()); turn++) {
    const on = await seenOf(page, 'controls');
    // Near the right edge, clear of the sliders, and not far from the top of what can be seen.
    await page.mouse.move(on.right - 4, on.top + Math.min(on.height / 2, 24));
    await page.mouse.wheel(0, 80);
    await scrollAtRest(page);
  }
}

/** Puts every box of the run screen that has been scrolled back at its start. */
export const scrollBack = (page: Page) =>
  page.evaluate(() => {
    for (const box of document.querySelectorAll('[data-run-screen], [data-run-screen] *')) {
      if (box.scrollTop > 0) box.scrollTop = 0;
    }
  });

/** The number a monitor tile shows, by the vital's label (`HR`, `SpO₂`). */
export async function tileNumber(page: Page, label: string): Promise<number> {
  // The tile's label line holds its alarm limits; the reading is the one
  // large figure, marked `data-tile-value` (src/components/monitor/VitalTile.tsx).
  const tile = page.getByRole('button', { name: `${label} alarm setup` }).first();
  const text = await tile.locator('[data-tile-value]').first().innerText();
  return /^\d+$/.test(text.trim()) ? Number(text) : Number.NaN;
}

/**
 * Shows the run screen's Controls: their tab, where they are a tab (up to
 * 1440 px wide); from there they are a column of their own, always shown.
 */
export async function showControls(page: Page) {
  const tab = page.getByRole('tab', { name: 'Controls', exact: true });
  const controls = page.locator('[data-run-zone="controls"]');
  await expect(page.locator('[data-run-clock]')).toBeVisible();
  // A tap in the first moments of a page that is still loading can be
  // lost on a busy machine; it is tapped again until the Controls show.
  await expect(async () => {
    if (await tab.count()) await tab.click();
    await expect(controls).toBeVisible({ timeout: 1000 });
  }).toPass();
}

/**
 * Opens one of the vitals card's folded groups (`rhythm`, `ecg`, `capno`,
 * `machine`, `alarms`, `twitch`, `leads`) where it is closed, showing the
 * Controls first.
 */
export async function openGroup(page: Page, group: string) {
  await showControls(page);
  const toggle = page.locator(`[data-run-zone="controls"] [data-group="${group}"] > button`);
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}
