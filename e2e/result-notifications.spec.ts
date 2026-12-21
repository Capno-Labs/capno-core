import { expect, test } from './fixtures';

/**
 * A student display stays joined by code from one attempt to the next (a
 * Reset, or End session and "Run next student"). A result it showed in the
 * last attempt must not keep it from announcing the next attempt's first
 * result: each attempt numbers its results from the start again
 * (`src/lib/sync/resultNotice.ts`). The display is sent nothing more for
 * it. Found by an independent review of the Reset step, 2026-12-21; its
 * test, kept here with its checks made firm and two more cases (a second
 * result, a withdrawal).
 */
for (const path of ['Reset', 'Run next student'] as const) {
  test(`a display announces the first result after ${path}, even when the first result was opened last time`, async ({ page, context }) => {
    await page.goto('/faculty/run/quick-start');
    const start = page.locator('[data-tour="start"]');
    await expect(start).toBeVisible();
    const code = (await page.locator('[data-session-code]').first().innerText()).trim();
    const display = await context.newPage();
    await display.goto('/student');
    await display.getByLabel('Session code').fill(code);
    await display.getByRole('button', { name: /join/i }).click();
    const extras = display.getByRole('tab', { name: /Extras/ });
    const vitals = display.getByRole('tab', { name: 'Vitals', exact: true });
    const notice = display.getByTitle('Show the Extras screen');
    const badge = extras.getByLabel('1 new');
    const send = async (label: string, value: string) => {
      await page.bringToFront();
      await page.getByRole('tab', { name: 'Patient', exact: true }).click();
      await page.getByRole('button', { name: 'Type a result…' }).click();
      await page.getByLabel('Result name').fill(label);
      await page.getByLabel('Row 1 measure').fill('Demo');
      await page.getByLabel('Row 1 value').fill(value);
      await page.getByRole('button', { name: 'Send result', exact: true }).click();
      await expect(page.getByRole('list', { name: 'Sent results' })).toContainText(label);
      await display.bringToFront();
    };

    // The first attempt: Panel A sent, announced, read.
    await page.bringToFront();
    await start.click();
    await expect(vitals).toHaveAttribute('aria-selected', 'true');
    await send('Panel A', '11');
    await expect(notice).toContainText('Panel A');
    await expect(badge).toBeVisible();
    await extras.click();
    await expect(display.getByText('Panel A', { exact: true })).toBeVisible();
    await vitals.click();
    await expect(notice).toHaveCount(0);

    // The next attempt, on the same code.
    await page.bringToFront();
    if (path === 'Reset') {
      await page.locator('summary[aria-label="More session controls"]').click();
      await page.getByRole('menuitem', { name: '↺ Reset' }).click();
      await page.getByRole('menuitem', { name: 'Discard attempt and restart' }).click();
    } else {
      await page.getByRole('button', { name: '■ End session' }).click();
      await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
      await expect(page).toHaveURL(/\/debrief\/[^/]+$/);
      await page.getByRole('link', { name: 'Run next student' }).first().click();
    }
    await expect(start).toBeVisible();
    await expect(page.locator('[data-session-code]').first()).toHaveText(code);
    await display.bringToFront();
    await extras.click();
    await expect(display.getByText('No results yet', { exact: true })).toBeVisible();
    await vitals.click();

    // Its first result, numbered as A was, is announced as new.
    await page.bringToFront();
    await start.click();
    await send('Panel B', '22');
    await expect(vitals).toHaveAttribute('aria-selected', 'true');
    await expect(notice).toContainText('Panel B');
    await expect(badge).toBeVisible();
    await extras.click();
    await expect(display.getByText('Panel B', { exact: true })).toBeVisible();
    await expect(display.getByText('Panel A', { exact: true })).toHaveCount(0);
    await vitals.click();
    await expect(notice).toHaveCount(0);

    // A second result: only it is new; B, read, stays quiet.
    await send('Panel C', '33');
    await expect(notice).toContainText('Panel C');
    await expect(badge).toBeVisible();
    // Withdrawn before it is read: nothing is announced any more.
    await page.bringToFront();
    await page.getByRole('button', { name: /^Withdraw: Panel C at / }).click();
    await display.bringToFront();
    await expect(notice).toHaveCount(0);
    await expect(extras.getByLabel(/new/)).toHaveCount(0);
  });
}
