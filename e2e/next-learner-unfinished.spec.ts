import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * A tab keeps a run with its rules on, so that a reload brings it back. The
 * next learner's session is not that run, and that run is not lost for it.
 */
interface Saved {
  sessionId: string;
  sessionCode?: string;
  snapshot: { notes: { text: string }[] };
}
const saved = (page: Page): Promise<Saved[]> => page.evaluate(() => JSON.parse(localStorage.getItem('capno:sessions:v1') ?? '[]'));
const NOTE = 'About the learner before';

/** One finished run, and after it one left in the middle; then the first one's report. */
async function leaveOneUnfinished(page: Page) {
  await page.goto('/faculty/run/induction-hypotension');
  await page.locator('[data-rules="automatic"]').click();
  await page.locator('[data-tour="start"]').click();
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await expect(page.getByRole('button', { name: 'Start debrief' })).toBeVisible();
  const [first] = await saved(page);
  await page.goto('/faculty/run/induction-hypotension');
  await page.locator('[data-rules="automatic"]').click();
  await page.locator('[data-tour="start"]').click();
  await page.getByLabel('New note').fill(NOTE);
  await page.keyboard.press('Enter');
  await expect(page.getByText(NOTE).first()).toBeVisible();
  await page.goto(`/debrief/${first.sessionId}`);
  await page.getByRole('link', { name: 'Run next student' }).click();
  await expect(page.getByTestId('unfinished-run')).toBeVisible();
  return first;
}

test('the next learner starts clean, and the unfinished session is in Debriefs', async ({ page }) => {
  const first = await leaveOneUnfinished(page);
  expect(await saved(page)).toHaveLength(1);
  // Reloaded unanswered, it asks again.
  await page.reload();
  await expect(page.getByTestId('unfinished-run')).toBeVisible();
  await page.getByRole('button', { name: 'Save it and start a new session' }).click();
  await expect(page.locator('[data-tour="start"]')).toBeVisible();
  await expect(page.getByTestId('resumed')).toHaveCount(0);
  await expect(page.getByText(NOTE)).toHaveCount(0);
  expect(new URL(page.url()).search).toBe('');
  await expect(page.getByText(first.sessionCode ?? first.sessionId).first()).toBeVisible();
  const all = await saved(page);
  expect(all).toHaveLength(2);
  expect(all.filter((s) => s.snapshot.notes.some((n) => n.text === NOTE))).toHaveLength(1);
  // Reloaded, it is the new session that comes back or starts, not the old.
  await page.reload();
  await expect(page.locator('[data-tour="start"]')).toBeVisible();
  await expect(page.getByText(NOTE)).toHaveCount(0);
});

test('or the instructor goes back to the unfinished one', async ({ page }) => {
  await leaveOneUnfinished(page);
  await page.getByRole('button', { name: 'Go back to it' }).click();
  await expect(page.getByText(NOTE).first()).toBeVisible();
  await expect(page.getByTestId('resumed')).toBeVisible();
  expect(await saved(page)).toHaveLength(1);
});

test('opening another scenario asks too, and goes back to the first', async ({ page }) => {
  await leaveOneUnfinished(page);
  await page.goto('/faculty/run/laryngospasm-lma');
  await expect(page.getByTestId('unfinished-run')).toContainText('is not finished');
  await page.getByRole('button', { name: 'Go back to it' }).click();
  await expect(page).toHaveURL(/induction-hypotension$/);
  await expect(page.getByText(NOTE).first()).toBeVisible();
});

/** How far the run this tab keeps has got. */
const keptSteps = (page: Page) => page.evaluate(() => (JSON.parse(sessionStorage.getItem('capno:rules-run:v1') ?? '{}') as { steps?: number }).steps ?? 0);

for (const answer of ['Save it and start a new session', 'Go back to it']) {
  test(`leaving the page after "${answer}" stops the session's clock, and it is there on coming back`, async ({ page }) => {
    await leaveOneUnfinished(page);
    await page.getByRole('button', { name: answer }).click();
    // The new one is the instructor's to start; the other goes on by itself.
    if (answer.startsWith('Save')) {
      await page.locator('[data-rules="automatic"]').click();
      await page.locator('[data-tour="start"]').click();
    } else await expect(page.getByTestId('resumed')).toBeVisible();
    const from = await keptSteps(page);
    await expect.poll(() => keptSteps(page)).toBeGreaterThan(from);
    const before = await saved(page);
    // Within the app, so that nothing but the page itself puts an end to it.
    await page.evaluate(() => ((window as { sameTab?: boolean }).sameTab = true));
    await page.getByRole('link', { name: 'Debriefs' }).first().click();
    await page.getByRole('button', { name: 'Leave session' }).click();
    await expect(page).toHaveURL(/\/debrief$/);
    const left = await keptSteps(page);
    await page.waitForTimeout(3000);
    expect(await keptSteps(page)).toBe(left);
    expect(await page.evaluate(() => (window as { sameTab?: boolean }).sameTab)).toBe(true);
    expect(await saved(page)).toEqual(before);
    await page.goBack();
    await expect(page.getByTestId('resumed')).toBeVisible();
  });
}

test('left unanswered, the question is asked again on coming back', async ({ page }) => {
  await leaveOneUnfinished(page);
  await page.getByRole('link', { name: 'Debriefs' }).first().click();
  await expect(page).toHaveURL(/\/debrief$/);
  expect(await saved(page)).toHaveLength(1);
  await page.goto('/faculty/run/laryngospasm-lma');
  await page.getByRole('button', { name: 'Go back to it' }).click();
  await expect(page.getByText(NOTE).first()).toBeVisible();
});
