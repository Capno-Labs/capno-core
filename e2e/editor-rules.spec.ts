import { expect, test } from './fixtures';

/**
 * The case editor's Learner station step, on the bundled scenario the app ships
 * rules for: what an author sees and does there. The cards are the
 * learner-station form on the app's own library; the buttons around them
 * (copy the shipped rules, remove them) are the editor's.
 */

test('the Learner station step: the shipped rules are copied in, changed by picking and by typing, and removed', async ({ page }) => {
  await page.goto('/editor?id=induction-hypotension');
  await page.getByRole('navigation', { name: 'Editor sections' }).getByRole('button', { name: /Learner station/ }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Learner station' })).toBeVisible();

  // Nothing of its own yet: the shipped rules are checked, and nothing is offered to change.
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');
  await expect(page.getByTestId('rules-as-text')).toHaveCount(0);
  await expect(page.locator('[data-item]')).toHaveCount(0);

  await page.getByTestId('copy-shipped-rules').click();
  await expect(page.getByTestId('copy-shipped-rules')).toHaveCount(0);
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');

  // The library: what the case names, what came with it, and the rest.
  const problem = page.locator('[data-item="problems/hypotension-after-induction"]');
  await expect(problem).toHaveAttribute('data-state', 'in');
  await expect(page.locator('[data-item="medications/phenylephrine"]')).toHaveAttribute('data-state', 'with');
  const other = page.locator('[data-item="medications/midazolam"]');
  await expect(other).toHaveAttribute('data-state', 'out');

  // The case file is the same rules, and follows a pick.
  const text = page.getByTestId('rules-text');
  await page.getByTestId('rules-as-text').locator('summary').click();
  await expect(text).toHaveValue(/"problems\/hypotension-after-induction"/);
  await expect(text).not.toHaveValue(/"medications\/midazolam"/);
  await other.getByRole('button', { name: 'Put in' }).click();
  await expect(other).toHaveAttribute('data-state', 'in');
  await expect(text).toHaveValue(/"medications\/midazolam"/);
  await other.getByRole('button', { name: 'Take out' }).click();
  await expect(other).toHaveAttribute('data-state', 'out');
  await expect(text).not.toHaveValue(/"medications\/midazolam"/);

  // What counts as an action: a pick is this case's own word, and is taken back.
  const action = page.locator('[data-action]').first();
  const before = await action.getByTestId('counts').innerText();
  await action.getByRole('combobox', { name: 'Counts when' }).selectOption({ label: 'help is called' });
  await expect(action.getByTestId('counts')).toHaveText(/Done when help is called · this case/);
  await action.getByRole('button', { name: 'Take back' }).click();
  await expect(action.getByTestId('counts')).toHaveText(before);

  // What sets off an event: the page's own rule, and back to the instructor.
  const byHand = await page.locator('[data-event]').filter({ has: page.getByText('Fired by the instructor') }).first().getAttribute('data-event');
  const event = page.locator(`[data-event="${byHand}"]`);
  await event.getByRole('combobox', { name: 'Fires when' }).selectOption({ label: 'help is called' });
  await expect(event.getByTestId('set-off')).toHaveText('Fires once, when help is called');
  await event.getByRole('button', { name: 'Leave to the instructor' }).click();
  await expect(event.getByTestId('set-off')).toHaveText('Fired by the instructor');

  // Typed: not JSON is said and not taken; JSON is, and the lists follow it.
  const sound = await text.inputValue();
  await text.fill(`${sound} oops`);
  await expect(page.getByRole('alert').filter({ hasText: 'Not saved into the case until it is JSON again' })).toBeVisible();
  await expect(problem).toHaveAttribute('data-state', 'in');
  const typed = JSON.parse(sound) as { use: string[] };
  await text.fill(JSON.stringify({ ...typed, use: [...typed.use, 'medications/midazolam'] }, null, 2));
  await expect(page.getByRole('alert').filter({ hasText: 'Not saved into the case' })).toHaveCount(0);
  await expect(other).toHaveAttribute('data-state', 'in');

  // A rule that names something the case does not have is said at once.
  await text.fill(JSON.stringify({ ...typed, use: ['no/such-item'] }, null, 2));
  await expect(page.getByTestId('rules-errors')).toBeVisible();
  await expect(page.getByTestId('rules-errors').locator('[data-rule-problem]')).toHaveText('From the library. The library has no "no/such-item".');
  // It is on no row of the form, so there is none to show.
  await expect(page.getByTestId('rules-errors').getByRole('button', { name: /Show me/ })).toHaveCount(0);
  await expect(page.getByTestId('rules-run')).toHaveCount(0);

  // Removed, the case is back on the shipped rules, checked as they are.
  await page.getByTestId('remove-rules').click();
  await expect(page.getByTestId('copy-shipped-rules')).toBeVisible();
  await expect(page.getByTestId('rules-as-text')).toHaveCount(0);
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');

  // Begun again from the standard tray and the case's own timed events: the
  // case file is the new rules and nothing of what was typed before.
  await page.getByTestId('add-rules').click();
  await page.getByTestId('rules-as-text').locator('summary').click();
  await expect(text).toHaveValue(/"atScenarioEnd": true/);
  await expect(text).not.toHaveValue(/no\/such-item/);
  await expect(page.locator('[data-item="problems/hypotension-after-induction"]')).toHaveAttribute('data-state', 'out');

  // Left as something that is not JSON and then removed: copied in again,
  // the text is the shipped rules and nothing is said to be unsaved.
  await text.fill('{ not json');
  await expect(page.getByRole('alert').filter({ hasText: 'Not saved into the case' })).toBeVisible();
  await page.getByTestId('remove-rules').click();
  await page.getByTestId('copy-shipped-rules').click();
  await page.getByTestId('rules-as-text').locator('summary').click();
  await expect(text).toHaveValue(/"problems\/hypotension-after-induction"/);
  await expect(text).not.toHaveValue(/not json/);
  await expect(page.getByRole('alert').filter({ hasText: 'Not saved into the case' })).toHaveCount(0);
  await expect(problem).toHaveAttribute('data-state', 'in');
});
