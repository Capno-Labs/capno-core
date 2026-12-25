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
  await expect(page.getByTestId('standard-tray-note')).toHaveText(
    'Learners set amounts with − and + on standard shelves, even if you rename a shelf or add a drug. To offer shortcuts, put the item only on a custom shelf. Grading choices stay the same.',
  );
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

test('the standard tray as a learner has it: no amount one tap away for the three that once had one, and each is given by hand', async ({ page }) => {
  // The draft's own rules, begun in the editor with the standard tray, tried on this device.
  await page.goto('/editor?id=laryngospasm-lma');
  await page.getByRole('navigation', { name: 'Editor sections' }).getByRole('button', { name: /Learner station/ }).click();
  await page.getByTestId('add-rules').click();
  await expect(page.getByTestId('standard-tray')).toHaveAttribute('data-state', 'on');
  await page.getByTestId('try-it').click();
  await expect(page.getByTestId('try-banner')).toBeVisible();
  await page.locator('[data-rules="automatic"]').click();
  const [station] = await Promise.all([page.waitForEvent('popup'), page.getByTestId('open-station').click()]);
  await expect(station.getByTestId('station-status')).toHaveText('Waiting to start');
  await page.bringToFront();
  await page.locator('[data-tour="start"]').click();
  await station.bringToFront();
  await expect(station.getByTestId('station-status')).toHaveText('Running');

  const tabs = station.getByRole('tablist', { name: 'Shelves of the tray' }).getByRole('tab');
  await expect(tabs).toHaveText(['Standard', 'Emergency', 'Other', 'Fluids', 'Pumps']);
  const shown = station.locator('[role="tabpanel"]:not([hidden])');
  const dose = station.getByTestId('dose');
  // Nothing on any shelf offers an amount with one tap: every tile, picked, has the stepper and no more.
  // Each of the three is then given by hand: one step up, and Give. The step is the library's own.
  const byHand = [
    { tab: 0, id: 'phenylephrine', given: 'Phenylephrine 50 mcg' },
    { tab: 0, id: 'ephedrine', given: 'Ephedrine 5 mg' },
    { tab: 3, id: 'crystalloid', given: 'Lactated Ringer’s 250 mL' },
  ];
  for (const [i] of (await tabs.all()).entries()) {
    await tabs.nth(i).click();
    const tiles = shown.locator('[data-item]');
    for (let t = 0; t < (await tiles.count()); t += 1) {
      await tiles.nth(t).click();
      await expect(dose, `${await tiles.nth(t).getAttribute('data-item')}: its dose panel`).toBeVisible();
      await expect(dose.locator('[data-preset]'), `${await tiles.nth(t).getAttribute('data-item')}: no amount one tap away`).toHaveCount(0);
    }
  }
  for (const one of byHand) {
    await tabs.nth(one.tab).click();
    await shown.locator(`[data-item="${one.id}"]`).click();
    await expect(dose.locator('[data-preset]')).toHaveCount(0);
    await expect(station.getByTestId('amount')).toHaveText('--');
    await expect(station.getByTestId('give')).toBeDisabled();
    await expect(station.getByTestId('give')).toHaveText('Set an amount');
    await station.getByRole('button', { name: 'Raise dose' }).click();
    await station.getByTestId('give').click();
    // Sent, not held or refused: the controller took it.
    await expect(station.locator('[data-entry="sent"]').first()).toContainText(one.given.replace('’', "'"));
  }
  // The three went in as the learners' entries on the instructor's screen too.
  await page.bringToFront();
  await page.getByRole('tab', { name: 'Learners', exact: true }).click();
  for (const one of byHand) await expect(page.locator('[data-feed-line]', { hasText: one.given.replace('’', "'") })).toHaveCount(1);
});
