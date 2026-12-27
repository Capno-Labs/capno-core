import { expect, showControls, test, tileNumber } from './fixtures';

const SAFETY = 'Simulation only — not for clinical use';

test('the home page shows the safety line and copyright, and the case library opens', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText(SAFETY).first()).toBeVisible();
  await expect(page.locator('footer').getByText(/© \d{4} Capno Labs LLC/)).toBeVisible();
  // No account portal is configured, so no way back to a program's home.
  await expect(page.getByTestId('program-home')).toHaveCount(0);

  await page.goto('/scenarios');
  await expect(page.locator('a[href="/faculty/run/anaphylaxis"]').first()).toBeVisible();
});

test('a student display follows the faculty controller, and the run ends in a record', async ({ context, page }) => {
  // The controller, before the start: it shows the code a display joins by.
  await page.goto('/faculty/run/quick-start');
  await expect(page.locator('[data-tour="start"]')).toBeVisible();
  const code = (await page.locator('[data-session-code]').first().innerText()).trim();
  expect(code).toMatch(/^[A-Z0-9]{4}$/);

  // A display in the same browser: with nothing configured the two talk
  // over BroadcastChannel, which spans one browser profile.
  const display = await context.newPage();
  await display.goto('/student');
  await display.getByLabel('Session code').fill(code);
  await display.getByRole('button', { name: /join/i }).click();

  await page.bringToFront();
  await page.locator('[data-tour="start"]').click();

  // Faculty move the heart rate; the display's monitor follows. The tile
  // counts drawn beats, so it reads within a few beats of the target.
  await showControls(page);
  await page.getByRole('radio', { name: 'Instant' }).click();
  const typed = page.getByLabel('HR typed target');
  await typed.fill('124');
  await typed.press('Enter');

  await display.bringToFront();
  await expect.poll(() => tileNumber(display, 'HR'), { timeout: 30_000 }).toBeGreaterThan(118);
  expect(await tileNumber(display, 'HR')).toBeLessThan(130);

  // Ending the session opens its record, and the debrief walkthrough.
  await page.bringToFront();
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await expect(page).toHaveURL(/\/debrief\/[^/]+$/);
  await page.getByRole('button', { name: 'Start debrief' }).click();
  await expect(page.locator('[data-debrief-deck]')).toBeVisible();
});
