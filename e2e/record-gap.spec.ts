import { expect, test } from './fixtures';

/** A run that came back after a reload without its last part: its debrief says so, and takes nothing for left undone. */
test('a record that lacks part of the run says so, and the instructor can set each action', async ({ page }) => {
  await page.goto('/faculty/run/induction-hypotension');
  await page.locator('[data-tour="start"]').click();
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await expect(page).toHaveURL(/\/debrief\/[^/]+$/);
  const counts = page.locator('[data-action-counts]');
  await expect(counts).toContainText('not done');
  await expect(page.locator('[data-record-gap]')).toHaveCount(0);

  await page.evaluate(() => {
    const list = JSON.parse(localStorage.getItem('capno:sessions:v1')!);
    list[0].snapshot.log.push({
      t: 0,
      kind: 'note',
      label: 'The browser had no room to keep the last of what was done before the page was reloaded. It is not in this record.',
    });
    localStorage.setItem('capno:sessions:v1', JSON.stringify(list));
  });
  await page.reload();
  await expect(page.locator('[data-record-gap]')).toContainText('This record is incomplete');
  await expect(counts).toContainText('not recorded');
  await expect(counts).not.toContainText('not done');
  await expect(page.getByText('Not completed:')).toHaveCount(0);

  const first = page.getByLabel(/^Amend status for /).first();
  await expect(first).toHaveValue('unknown');
  await first.selectOption('missed');
  await expect(first).toHaveValue('missed');
  await expect(counts).toContainText('1 not done');
  await page.reload();
  await expect(first).toHaveValue('missed');
});
