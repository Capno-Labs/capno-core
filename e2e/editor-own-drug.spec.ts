import { expect, test } from './fixtures';

/**
 * The Learner station step's card for a drug or fluid of the author's own:
 * one is added without the case file, asked for a source and kept without
 * one with a reminder, and a learner then has it on the tray.
 *
 * Everything typed here is made up for the test: "Fixture drug" is not a
 * drug, and its numbers and its source are arbitrary.
 */
test('a drug of the author’s own: added with no source and reminded, sourced, on a shelf of its own and set by hand by a learner', async ({ page }) => {
  await page.goto('/editor?id=laryngospasm-lma');
  const rail = page.getByRole('navigation', { name: 'Editor sections' });
  await rail.getByRole('button', { name: /Learner station/ }).click();
  await page.getByTestId('add-rules').click();
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');

  // The card starts empty and suggests nothing.
  await expect(page.getByTestId('no-own-drugs')).toBeVisible();
  const add = page.getByTestId('add-own-drug');
  const button = add.getByRole('button', { name: 'Add to this case' });
  for (const field of ['label', 'perMl', 'step', 'source']) {
    await expect(add.locator(`[data-field="${field}"]`)).toHaveValue('');
    await expect(add.locator(`[data-field="${field}"]`)).not.toHaveAttribute('placeholder');
  }
  await expect(add.locator('[data-field="unit"]')).toHaveValue('');
  await expect(button).toBeDisabled();

  // Filled in but for a source: what is missing is said as it goes, and a missing source is not one of them.
  await add.locator('[data-field="label"]').fill('Fixture drug');
  await expect(add.getByTestId('add-own-drug-missing')).toHaveText('Still needed: its unit, how much one mL holds, what one press changes.');
  await add.locator('[data-field="unit"]').selectOption('mg');
  await add.locator('[data-field="perMl"]').fill('3');
  await add.locator('[data-field="step"]').fill('1');
  // Numbers typed for one unit or one way of holding it are not carried to another: they are emptied, and it says so.
  await add.locator('[data-field="unit"]').selectOption('mcg');
  await expect(add.locator('[data-field="perMl"]')).toHaveValue('');
  await expect(add.locator('[data-field="step"]')).toHaveValue('');
  await expect(add.getByTestId('add-own-drug-cleared')).toBeVisible();
  await expect(button).toBeDisabled();
  await add.locator('[data-field="step"]').fill('5');
  await expect(add.getByTestId('add-own-drug-cleared')).toHaveCount(0);
  await add.locator('[data-field="kind"]').selectOption('counted');
  await expect(add.locator('[data-field="step"]')).toHaveValue('');
  await expect(add.locator('[data-field="unit"]')).toHaveValue('mcg');
  await add.locator('[data-field="kind"]').selectOption('syringe');
  await add.locator('[data-field="unit"]').selectOption('mg');
  await add.locator('[data-field="perMl"]').fill('3');
  await add.locator('[data-field="step"]').fill('1');
  // The library's shelves are not offered: with no shelf it says where it will be, and a new shelf of the case's own is made by name.
  await expect(add.locator('[data-field="shelf"] option')).toHaveText(['No shelf', 'A new shelf…']);
  await expect(add.getByTestId('add-own-drug-no-shelf')).toContainText('on the tray’s last tab, “Other”');
  await add.locator('[data-field="shelf"]').selectOption({ label: 'A new shelf…' });
  await expect(button).toBeDisabled();
  await add.locator('[data-field="shelf-name"]').fill('Fixture shelf');
  await expect(add.getByTestId('add-own-drug-missing')).toHaveCount(0);
  await expect(add.getByTestId('add-own-drug-unsourced')).toBeVisible();
  await button.click();

  // It is the case's own, the rules still run, and it says it has no source: here and on the checklist.
  const mine = page.locator('[data-own-drug="fixture-drug"]');
  await expect(mine).toHaveAttribute('data-sourced', 'false');
  await expect(mine.locator('[data-unsourced]')).toContainText('No source yet. You can save without one');
  await expect(add.locator('[data-field="label"]')).toHaveValue('');
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');
  const onPage = page.getByRole('region', { name: 'Things to check on this page' }).getByRole('listitem').filter({ hasText: 'has no source yet' });
  await expect(onPage).toHaveCount(1);
  await expect(onPage).toContainText('Fixture drug');

  // The case file is the same thing: no amount one tap away, its own class, no note, on a shelf of its own.
  await page.getByTestId('rules-as-text').locator('summary').click();
  const text = page.getByTestId('rules-text');
  type File = { medications?: Record<string, unknown>; shelves?: { id: string; label: string; items: string[] }[]; use?: string[] };
  const file = async () => JSON.parse(await text.inputValue()) as File;
  expect((await file()).medications).toEqual({
    'fixture-drug': { label: 'Fixture drug', class: 'fixture-drug', unit: 'mg', syringe: { perMl: 3, presets: [], step: 1, color: '#ffffff' } },
  });
  expect((await file()).shelves).toEqual([{ id: 'fixture-shelf', label: 'Fixture shelf', items: ['fixture-drug'] }]);
  // The shelf is then one to pick for the next.
  await expect(add.locator('[data-field="shelf"] option')).toHaveText(['No shelf', 'Fixture shelf', 'A new shelf…']);

  // While the case file's text is unfinished this card waits like the rest, and what is typed there is kept.
  const whole = await text.inputValue();
  await text.fill(`${whole}\n{`);
  await expect(page.getByTestId('rules-wait')).toBeVisible();
  await expect(mine.locator('[data-field="source"]')).toBeDisabled();
  await expect(mine.getByRole('button', { name: 'Remove from this case: Fixture drug' })).toBeDisabled();
  await expect(add.locator('[data-field="label"]')).toBeDisabled();
  await expect(text).toHaveValue(`${whole}\n{`);
  await text.fill(whole);
  await expect(page.getByTestId('rules-wait')).toHaveCount(0);

  // From Review & publish, Show me goes to its source. It is worth a look and not something to fix.
  await rail.getByRole('button', { name: /Review/ }).click();
  const listed = page.locator('[data-readiness] li').filter({ hasText: 'has no source yet' });
  await expect(listed).toHaveCount(1);
  await listed.getByRole('button', { name: 'Show me' }).click();
  await expect(rail.getByRole('button', { name: /Learner station/ })).toHaveAttribute('aria-current', 'step');
  const source = mine.locator('[data-field="source"]');
  await expect(source).toBeFocused();

  // Written, the reminder goes from both, the cursor stays, and the file has it as the drug's note.
  await source.fill('made-up/source, page 0');
  await expect(source).toBeFocused();
  await expect(mine).toHaveAttribute('data-sourced', 'true');
  await expect(mine.locator('[data-unsourced]')).toHaveCount(0);
  await expect(onPage).toHaveCount(0);
  expect((await file()).medications?.['fixture-drug']).toMatchObject({ note: 'made-up/source, page 0', syringe: { presets: [] } });

  // A second one, in a bag on no shelf, is added and taken out again: the first is untouched.
  await add.locator('[data-field="label"]').fill('Fixture bag');
  await add.locator('[data-field="kind"]').selectOption('bag');
  await expect(add.locator('[data-field="perMl"]')).toHaveCount(0);
  await add.locator('[data-field="unit"]').selectOption('mL');
  await add.locator('[data-field="step"]').fill('7');
  await button.click();
  const bag = page.locator('[data-own-drug="fixture-bag"]');
  await expect(bag).toHaveAttribute('data-sourced', 'false');
  expect(Object.keys((await file()).medications ?? {})).toEqual(['fixture-drug', 'fixture-bag']);
  await bag.getByRole('button', { name: 'Remove from this case: Fixture bag' }).click();
  await expect(bag).toHaveCount(0);
  expect(Object.keys((await file()).medications ?? {})).toEqual(['fixture-drug']);
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');

  // The standard tray taken off and put back with it in the case: the rules run each time, and the tray is whole again.
  const tray = page.getByTestId('standard-tray');
  const use = (await file()).use;
  await tray.getByRole('button', { name: 'Take the standard tray off' }).click();
  await expect(tray).toHaveAttribute('data-state', 'off');
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');
  await tray.getByRole('button', { name: 'Put the standard tray on' }).click();
  await expect(tray).toHaveAttribute('data-state', 'on');
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');
  expect((await file()).use).toEqual(use);
  expect((await file()).shelves).toEqual([{ id: 'fixture-shelf', label: 'Fixture shelf', items: ['fixture-drug'] }]);

  // Tried on this device: a learner finds it on its own shelf after the standard ones, sets its amount by hand, and gives it.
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
  await expect(tabs).toHaveText(['Standard', 'Emergency', 'Other', 'Fluids', 'Pumps', 'Fixture shelf']);
  await tabs.nth(5).click();
  await station.locator('[role="tabpanel"]:not([hidden]) [data-item="fixture-drug"]').click();
  await expect(station.getByTestId('dose').locator('[data-preset]')).toHaveCount(0);
  await expect(station.getByTestId('give')).toBeDisabled();
  await station.getByRole('button', { name: 'Raise dose' }).click();
  await station.getByTestId('give').click();
  await expect(station.locator('[data-entry="sent"]').first()).toContainText('Fixture drug 1 mg');
  // Nothing of the source is on the learner's screen.
  await expect(station.locator('body')).not.toContainText('made-up/source');
});
