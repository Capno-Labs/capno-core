import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * The lines a case gives its cast, on the faculty run screen. No bundled
 * case has a cast yet, so the test gives the one with rules a nurse who
 * answers three of its questions, in the app's own file as it is fetched.
 */
const CASE = 'induction-hypotension';
const NURSE = 'The test nurse';
/** With this a line is about as long as one may be. */
const LONG = 'It is as it was before the start. '.repeat(11).trim();

// A service worker would fetch the file itself.
test.use({ serviceWorkers: 'block' });

/** What the nurse says instead, in a test of long lines. */
let long = false;

test.beforeEach(async ({ context }) => {
  await context.route('**/_next/static/chunks/**/*.js', async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    if (!body.includes('"id":"induction-hypotension-rules"')) return route.fulfill({ response, body });
    let given = body.replace('"id":"induction-hypotension-rules"', `"id":"induction-hypotension-rules","cast":{"nurse":"${NURSE}"}`);
    for (const say of ['No rash.', 'No bronchospasm.', 'Normal ECG.']) {
      expect(given).toContain(`"tell":"${say}"`);
      given = given.replace(`"tell":"${say}"`, `"tell":"${say}","speaker":"nurse"`);
    }
    if (long) for (const say of ['No rash.', 'Normal ECG.']) given = given.replace(`"tell":"${say}"`, `"tell":"${say} ${LONG}"`);
    return route.fulfill({ response, body: given });
  });
});

// A file still on its way as the test ends is let go.
test.afterEach(({ context }) => {
  long = false;
  return context.unrouteAll({ behavior: 'ignoreErrors' });
});

const sayNow = (page: Page) => page.locator('[data-say-now]');
const said = (page: Page) => page.locator('[data-said]');
/** A press counts once the line has stood there for a moment. */
const SEEN_MS = 500;
async function saySaid(page: Page) {
  await expect(sayNow(page)).toBeVisible();
  await page.waitForTimeout(SEEN_MS);
  await said(page).click();
}
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
/** Asked at the pad in the Learners tab. */
const ask = (page: Page, finding: string) => page.locator(`[data-run-learners] [data-finding="${finding}"]`).click();

async function begin(page: Page) {
  await page.goto(`/faculty/run/${CASE}`);
  await page.locator('[data-rules="automatic"]').click();
  await page.locator('[data-tour="start"]').click();
  await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
}

test('a line that comes due names who says it, is ticked once, and stays ticked from tab to tab and through a reload', async ({ page }) => {
  await begin(page);
  await expect(sayNow(page)).toHaveCount(0);
  await tab(page, 'Learners').click();
  await ask(page, 'rash');
  await expect(sayNow(page)).toContainText(`${NURSE}: No rash.`);
  await ask(page, 'ecg');
  // The one that came first stays: nothing changes under the hand that ticks it.
  await expect(sayNow(page)).toContainText('1 more after this');
  await expect(sayNow(page)).toContainText('No rash.');

  // In view on every tab, over the next event.
  for (const name of ['Run', 'Patient', 'Record', 'Learners']) {
    await tab(page, name).click();
    await expect(said(page)).toBeInViewport({ ratio: 1 });
  }
  const line = (await sayNow(page).boundingBox())!;
  const next = (await page.locator('[data-next-bar]').boundingBox())!;
  expect(line.y + line.height).toBeLessThanOrEqual(next.y);

  // A doubled press ticks one line, not the one that takes its place.
  await page.waitForTimeout(SEEN_MS);
  await said(page).dblclick();
  await expect(sayNow(page)).toContainText('Normal ECG.');
  await tab(page, 'Run').click();
  await tab(page, 'Learners').click();
  await expect(sayNow(page)).toContainText('Normal ECG.');
  await page.reload();
  await expect(sayNow(page)).toContainText('Normal ECG.');
  await expect(sayNow(page)).not.toContainText('more after this');
  await saySaid(page);
  await expect(sayNow(page)).toHaveCount(0);
});

test('a line that comes due moves nothing that could be pressed', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  await begin(page);
  await tab(page, 'Learners').click();
  await ask(page, 'rash');
  await expect(sayNow(page)).toBeVisible();
  await saySaid(page);
  await expect(sayNow(page)).toHaveCount(0);
  const places = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[role="tab"], [data-run-learners] button, [data-fire]')]
        .filter((el) => (el as HTMLElement).offsetParent !== null)
        .map((el) => [el.textContent, Math.round(el.getBoundingClientRect().top)].join('@')),
    );
  // Pressed by script: a real press may scroll the pad first.
  const before = await places();
  await page.evaluate(() => (document.querySelector('[data-run-learners] [data-finding="rash"]') as HTMLElement).click());
  await expect(sayNow(page)).toBeVisible();
  const after = await places();
  const moved = before.filter((place) => !after.includes(place));
  // Undo is the pad's own strip, for the press itself.
  expect(moved.filter((place) => !/^(Look for a rash|Undo)/.test(place))).toEqual([]);
  expect(before.length).toBeGreaterThan(20);
});

test('the next learner starts with none, and a display shows no line', async ({ context, page }) => {
  await begin(page);
  const code = (await page.locator('[data-session-code]').first().innerText()).trim();
  const display = await context.newPage();
  await display.goto('/student');
  await display.getByLabel('Session code').fill(code);
  await display.getByRole('button', { name: /join/i }).click();
  await expect(display.locator('[data-monitor]')).toBeVisible();
  await page.bringToFront();
  await tab(page, 'Learners').click();
  await ask(page, 'rash');
  await expect(sayNow(page)).toContainText('No rash.');
  // A display is told twice a second: by now it has what it is sent.
  await page.waitForTimeout(1500);
  await saySaid(page);
  await expect(display.getByText(NURSE)).toHaveCount(0);
  await expect(display.getByText('No rash.')).toHaveCount(0);
  await expect(display.locator('[data-say-now]')).toHaveCount(0);

  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: /Confirm end/ }).click();
  await expect(page).toHaveURL(/debrief/);
  await begin(page);
  await expect(sayNow(page)).toHaveCount(0);
  await tab(page, 'Learners').click();
  await ask(page, 'rash');
  // The same line, of a new run: due again.
  await expect(sayNow(page)).toContainText('No rash.');
});

for (const [name, size] of [
  ['fitted', { width: 1080, height: 810 }],
  ['on a page that scrolls', { width: 810, height: 1080 }],
] as const) {
  test(`a doubled press on the last line presses nothing under it, ${name}`, async ({ page }) => {
    await page.setViewportSize(size);
    await begin(page);
    await tab(page, 'Learners').click();
    await ask(page, 'rash');
    await expect(sayNow(page)).toBeVisible();
    await tab(page, 'Run').click();
    await page.waitForTimeout(SEEN_MS);
    const at = (await said(page).boundingBox())!;
    const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
    const latest = page.locator('[data-now-latest]');
    const before = await latest.getAttribute('data-now-latest');
    await page.evaluate(() => {
      const w = window as unknown as { pressed: string[] };
      w.pressed = [];
      document.addEventListener('click', (e) => w.pressed.push((e.target as Element).closest('button')?.outerHTML.includes('data-said') ? 'said' : 'other'), true);
    });
    await page.mouse.click(x, y);
    await page.waitForTimeout(130);
    await page.mouse.click(x, y);
    expect(await page.evaluate(() => (window as unknown as { pressed: string[] }).pressed)).toEqual(['said', 'said']);
    await expect(sayNow(page)).toHaveCount(0);
    await page.waitForTimeout(700);
    expect(await latest.getAttribute('data-now-latest')).toBe(before);
  });
}

test('a press as the line appears does not tick it', async ({ page }) => {
  await begin(page);
  await tab(page, 'Learners').click();
  const ticked = await page.evaluate(
    () =>
      new Promise<boolean>((done) => {
        const seen = new MutationObserver(() => {
          const button = document.querySelector<HTMLElement>('[data-said]');
          if (!button) return;
          seen.disconnect();
          button.click();
          setTimeout(() => done(document.querySelector('[data-said]') === null), 600);
        });
        seen.observe(document.body, { childList: true, subtree: true });
        document.querySelector<HTMLElement>('[data-run-learners] [data-finding="rash"]')!.click();
      }),
  );
  expect(ticked).toBe(false);
  await saySaid(page);
  await expect(sayNow(page)).toHaveCount(0);
});

test('the same words due more than once are said once', async ({ page }) => {
  await begin(page);
  await tab(page, 'Learners').click();
  await ask(page, 'rash');
  await expect(sayNow(page)).toBeVisible();
  await ask(page, 'ecg');
  await ask(page, 'rash');
  await expect(page.locator('[data-run-learners]').getByText('No rash.')).toHaveCount(2);
  await expect(sayNow(page)).toContainText('1 more after this');
  await saySaid(page);
  await expect(sayNow(page)).toContainText('Normal ECG.');
  await expect(sayNow(page)).not.toContainText('more after this');
  await saySaid(page);
  await expect(sayNow(page)).toHaveCount(0);
});

test('a long line opens at its start, and what was said stays said as the screen is turned', async ({ page }) => {
  long = true;
  await page.setViewportSize({ width: 1080, height: 810 });
  await begin(page);
  await tab(page, 'Learners').click();
  await ask(page, 'ecg');
  await expect(sayNow(page)).toContainText('Normal ECG.');
  await ask(page, 'rash');
  await ask(page, 'breath_sounds');
  await expect(sayNow(page)).toContainText('2 more after this');
  const text = sayNow(page).locator('p').nth(1);
  expect(await text.evaluate((p) => ((p.scrollTop = 999), p.scrollTop))).toBeGreaterThan(0);
  await saySaid(page);
  await expect(sayNow(page)).toContainText('No rash.');
  expect(await text.evaluate((p) => p.scrollTop)).toBe(0);
  await saySaid(page);
  await saySaid(page);
  await expect(sayNow(page)).toHaveCount(0);

  // Turned, the screen draws the foot anew in another place.
  await page.evaluate(() => {
    const w = window as unknown as { back: boolean };
    w.back = false;
    new MutationObserver(() => (w.back ||= document.querySelector('[data-say-now]') !== null)).observe(document.body, { childList: true, subtree: true });
  });
  await page.setViewportSize({ width: 810, height: 1080 });
  await expect(page.locator('[data-next-bar]')).toBeVisible();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as unknown as { back: boolean }).back)).toBe(false);
});

test('a tick keeps the run with it, so a page that dies does not put it on another line', async ({ page }) => {
  await begin(page);
  await tab(page, 'Learners').click();
  await ask(page, 'rash');
  await expect(sayNow(page)).toBeVisible();
  await page.waitForTimeout(SEEN_MS);
  const kept = await page.evaluate(() => {
    const keys: string[] = [];
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      keys.push(key);
      setItem.call(this, key, value);
    };
    document.querySelector<HTMLElement>('[data-said]')!.click();
    Storage.prototype.setItem = setItem;
    return keys;
  });
  expect(kept).toEqual(['capno:rules-run:v1', 'capno:ticks:said:v1']);
});

test('the line is read out by itself, the first one too', async ({ page }) => {
  await begin(page);
  const aloud = page.locator('[data-say-now-aloud]');
  await expect(aloud).toHaveAttribute('role', 'status');
  await expect(aloud).toBeEmpty();
  await tab(page, 'Learners').click();
  await ask(page, 'rash');
  await expect(aloud).toHaveText(`Say now. ${NURSE}: No rash.`);
  await ask(page, 'ecg');
  await expect(sayNow(page)).toContainText('1 more after this');
  await expect(aloud).toHaveText(`Say now. ${NURSE}: No rash.`);
  await saySaid(page);
  await expect(aloud).toHaveText(`Say now. ${NURSE}: Normal ECG.`);
  await saySaid(page);
  await expect(aloud).toBeEmpty();
});
