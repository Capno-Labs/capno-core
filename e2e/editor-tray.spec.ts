import { expect, test } from './fixtures';

/**
 * The Learner station step's Standard tray card: a case's rules start with
 * the app's standard tray on the station, and the tray is put on or taken
 * off as a whole. The tray is the app's own, the same for every case.
 */
const TRAY = ['shelves/standard', 'shelves/emergency', 'shelves/other', 'shelves/fluids', 'shelves/pumps'];

test('new rules start with the standard tray; it is taken off and put back as a whole, and a shelf can still go by itself', async ({ page }) => {
  await page.goto('/editor?id=laryngospasm-lma');
  await page.getByRole('navigation', { name: 'Editor sections' }).getByRole('button', { name: /Learner station/ }).click();
  // No rules yet: nothing to put a tray on.
  await expect(page.getByTestId('standard-tray')).toHaveCount(0);
  await expect(page.getByTestId('add-rules')).toHaveText('Start with the standard tray and the case’s own timed events');
  await page.getByTestId('add-rules').click();

  const card = page.getByTestId('standard-tray');
  await expect(card).toHaveAttribute('data-state', 'on');
  await expect(card).toContainText('This case’s station has the standard tray.');
  await expect(card).toContainText('Its shelves: Standard, Emergency, Other, Fluids, Pumps.');
  await expect(page.getByTestId('standard-tray-note')).toContainText('phenylephrine, ephedrine and the crystalloid bag');
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');
  for (const shelf of TRAY) await expect(page.locator(`[data-item="${shelf}"]`)).toHaveAttribute('data-state', 'in');

  // The case file names the five shelves, in the tray's order.
  await page.getByTestId('rules-as-text').locator('summary').click();
  const text = page.getByTestId('rules-text');
  const use = async () => (JSON.parse(await text.inputValue()) as { use: string[] }).use;
  expect(await use()).toEqual(TRAY);

  // One shelf taken out by itself: the card says the tray is part on, and names what is missing.
  await page.locator('[data-item="shelves/pumps"]').getByRole('button', { name: 'Take out' }).click();
  await expect(card).toHaveAttribute('data-state', 'part');
  await expect(card).toContainText('Not on it:');
  await card.getByRole('button', { name: 'Put the rest on' }).click();
  await expect(card).toHaveAttribute('data-state', 'on');
  expect(await use()).toEqual(TRAY);

  // Off as a whole, and the rules still run: the case is then run with nothing on its tray.
  await card.getByRole('button', { name: 'Take the standard tray off' }).click();
  await expect(card).toHaveAttribute('data-state', 'off');
  await expect(card).toContainText('This case’s station does not have the standard tray.');
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');
  expect(await use()).toEqual([]);
  for (const shelf of TRAY) await expect(page.locator(`[data-item="${shelf}"]`)).toHaveAttribute('data-state', 'out');
  await expect(card.getByRole('button', { name: 'Take the standard tray off' })).toHaveCount(0);

  await card.getByRole('button', { name: 'Put the standard tray on' }).click();
  await expect(card).toHaveAttribute('data-state', 'on');
  expect(await use()).toEqual(TRAY);
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');
});

test('the shipped rules of the bundled case, copied in, are as they were: the tray is offered and not put on for them', async ({ page }) => {
  await page.goto('/editor?id=induction-hypotension');
  await page.getByRole('navigation', { name: 'Editor sections' }).getByRole('button', { name: /Learner station/ }).click();
  await page.getByTestId('copy-shipped-rules').click();
  const card = page.getByTestId('standard-tray');
  await expect(card).toHaveAttribute('data-state', 'off');
  // The card says why: copied rules keep the tray they were written with.
  await expect(page.getByText('Rules copied or written elsewhere keep the tray they were written with')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Put the standard tray on' })).toBeVisible();
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');
});
