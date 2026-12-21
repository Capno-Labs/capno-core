import { expect, test } from './fixtures';

/**
 * A student display that misses the moment a new attempt empties its
 * results (its delivery interrupted across a Reset or "Run next student"),
 * and hears again only once the new attempt has sent its first result:
 * that result has the old one's number, name and second, and may carry
 * the same values. It is still announced as new. Within one attempt, a
 * display that loses and regains delivery announces nothing again.
 *
 * Each attempt sends its result before its start, so both at 0:00. The gap is
 * made on the display's own channel: messages are dropped as
 * they arrive. Everything shown comes from the faculty screen.
 */
type TestWindow = Window & { skipUpdates?: boolean; receivedValue?: string; droppedEmpty?: boolean; dropped?: boolean };

for (const value of ['changed', 'the same'] as const) {
  for (const path of ['Reset', 'Run next student'] as const) {
    test(`${path}: a display that missed the empty list announces the next result (same name, same second, ${value} value)`, async ({
      page,
      context,
    }) => {
      const nextValue = value === 'changed' ? '22' : '11';
      await page.goto('/faculty/run/quick-start');
      const start = page.locator('[data-tour="start"]');
      await expect(start).toBeVisible();
      const code = (await page.locator('[data-session-code]').first().innerText()).trim();

      const display = await context.newPage();
      await display.addInitScript(() => {
        const w = window as TestWindow;
        window.BroadcastChannel = class extends BroadcastChannel {
          constructor(name: string) {
            super(name);
            this.addEventListener('message', (event) => {
              const msg = event.data;
              const results = msg?.snapshot?.results ?? [];
              if (w.skipUpdates) {
                w.dropped = true;
                if (msg?.type === 'snapshot' && results.length === 0) w.droppedEmpty = true;
                event.stopImmediatePropagation();
              } else if (msg?.type === 'snapshot') {
                w.receivedValue = results[0]?.items?.[0]?.value;
              }
            });
          }
        };
      });
      await display.goto('/student');
      await display.getByLabel('Session code').fill(code);
      await display.getByRole('button', { name: /join/i }).click();
      const extras = display.getByRole('tab', { name: /Extras/ });
      const vitals = display.getByRole('tab', { name: 'Vitals', exact: true });
      const notice = display.getByTitle('Show the Extras screen');
      const badge = extras.getByLabel('1 new');
      const state = <K extends keyof TestWindow>(key: K) => display.evaluate((k) => (window as TestWindow)[k], key);
      const setState = (values: Partial<TestWindow>) =>
        display.evaluate((v) => Object.assign(window as TestWindow, v), values as Record<string, unknown>);

      const send = async (value: string) => {
        await page.bringToFront();
        await page.getByRole('tab', { name: 'Patient', exact: true }).click();
        await page.getByRole('button', { name: 'Type a result…' }).click();
        await page.getByLabel('Result name').fill('Panel A');
        await page.getByLabel('Row 1 measure').fill('Demo');
        await page.getByLabel('Row 1 value').fill(value);
        await page.getByRole('button', { name: 'Send result', exact: true }).click();
        await expect(page.getByRole('list', { name: 'Sent results' })).toContainText('Panel A');
        await display.bringToFront();
      };
      // Both attempts send before the start, so both at 0:00 whatever the
      // machine's speed (a start and a pause can straddle a second).
      const begin = async () => {
        await page.bringToFront();
        await expect(start).toBeVisible();
        await expect(page.locator('[data-run-clock]')).toHaveText('0:00');
      };

      await begin();
      await expect(vitals).toHaveAttribute('aria-selected', 'true');
      await send('11');
      await expect(notice).toContainText('Panel A');
      await expect(badge).toBeVisible();
      await extras.click();
      await expect(display.getByText('11', { exact: true }).first()).toBeVisible();
      await vitals.click();
      await expect(notice).toHaveCount(0);

      // Within the attempt, a gap in delivery announces nothing again.
      await setState({ skipUpdates: true, dropped: false });
      await expect.poll(() => state('dropped')).toBe(true);
      await setState({ skipUpdates: false, receivedValue: undefined });
      await expect.poll(() => state('receivedValue')).toBe('11');
      await expect(notice).toHaveCount(0);
      await expect(badge).toHaveCount(0);

      // The attempt goes on; the display stops hearing; the next attempt
      // begins on the same code.
      await page.bringToFront();
      await start.click();
      await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
      await setState({ skipUpdates: true, droppedEmpty: false, receivedValue: undefined });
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
      await expect.poll(() => state('droppedEmpty')).toBe(true);
      await begin();
      await send(nextValue);

      // It hears again only now, with the new attempt's first result on.
      await setState({ skipUpdates: false });
      await expect.poll(() => state('receivedValue')).toBe(nextValue);
      await expect(vitals).toHaveAttribute('aria-selected', 'true');
      await expect(notice).toContainText('Panel A');
      await expect(badge).toBeVisible();
      await extras.click();
      await expect(display.getByText(nextValue, { exact: true }).first()).toBeVisible();
      if (nextValue !== '11') await expect(display.getByText('11', { exact: true })).toHaveCount(0);
      await vitals.click();
      await expect(notice).toHaveCount(0);
    });
  }
}
