import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * The lines a case gives its cast, on the faculty run screen. No bundled
 * case has a cast yet, so the test gives the one with rules a nurse who
 * answers three of its questions, in the app's own file as it is fetched.
 */
const CASE = 'induction-hypotension';
const NURSE = 'The test nurse';

// A service worker would fetch the file itself.
test.use({ serviceWorkers: 'block' });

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
    return route.fulfill({ response, body: given });
  });
});

// A file still on its way as the test ends is let go.
test.afterEach(({ context }) => context.unrouteAll({ behavior: 'ignoreErrors' }));

const sayNow = (page: Page) => page.locator('[data-say-now]');
const said = (page: Page) => page.locator('[data-said]');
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
  await said(page).dblclick();
  await expect(sayNow(page)).toContainText('Normal ECG.');
  await tab(page, 'Run').click();
  await tab(page, 'Learners').click();
  await expect(sayNow(page)).toContainText('Normal ECG.');
  await page.waitForTimeout(500);
  await page.reload();
  await expect(sayNow(page)).toContainText('Normal ECG.');
  await expect(sayNow(page)).not.toContainText('more after this');
  await said(page).click();
  await expect(sayNow(page)).toHaveCount(0);
});

test('a line that comes due moves nothing that could be pressed', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  await begin(page);
  await tab(page, 'Learners').click();
  await ask(page, 'rash');
  await expect(sayNow(page)).toBeVisible();
  await said(page).click();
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
  await expect(display.getByText(NURSE)).toHaveCount(0);
  await expect(display.getByText('No rash.')).toHaveCount(0);
  await expect(display.locator('[data-say-now]')).toHaveCount(0);
  await said(page).click();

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
