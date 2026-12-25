import { expect, test } from './fixtures';

/**
 * The case editor's checklist ("On this page", and the whole of it on
 * Review & publish): what it says of a new case's starting text and of
 * rules that do not run, and where "Show me" lands for each.
 */

test('a new case: the text it starts with is on the checklist until it is written over', async ({ page }) => {
  await page.goto('/editor');
  const onPage = page.getByRole('region', { name: 'Things to check on this page' });
  const starting = onPage.getByRole('listitem').filter({ hasText: 'This is still the text a new case starts with' });
  await expect(starting).toHaveCount(3);
  await expect(starting.first()).toContainText('Title');
  await expect(starting.first()).toContainText('Worth a look');

  await starting.first().getByRole('button', { name: 'Show me' }).click();
  const title = page.getByLabel('Title', { exact: true });
  await expect(title).toBeFocused();
  await title.fill('A case of my own');
  await expect(starting).toHaveCount(2);
  await expect(onPage.getByRole('listitem').filter({ hasText: 'Title' })).toHaveCount(0);

  // Review & publish has the whole list: the example action is on it too.
  await page.getByRole('navigation', { name: 'Editor sections' }).getByRole('button', { name: /Review/ }).click();
  await expect(page.locator('[data-readiness] li').filter({ hasText: 'This is still the text a new case starts with' })).toHaveCount(3);
  await expect(page.locator('[data-readiness]')).not.toContainText('JSON');
});

test('rules that do not run: each problem is on the checklist where the Learner station step shows it, and Show me goes to its row', async ({ page }) => {
  await page.goto('/editor?id=induction-hypotension');
  const rail = page.getByRole('navigation', { name: 'Editor sections' });
  await rail.getByRole('button', { name: /Learner station/ }).click();
  await page.getByTestId('add-rules').click();
  await page.getByTestId('rules-as-text').locator('summary').click();
  // Made up for the test: a criterion that names a step the case does not have.
  await page.getByTestId('rules-text').fill(JSON.stringify({ actions: { 'verify-iv': { done: { step: 'made_up_step' } } } }));

  const problem = page.getByRole('region', { name: 'Things to check on this page' }).getByRole('listitem').filter({ hasText: 'What counts as' });
  await expect(problem).toHaveCount(1);
  await expect(problem).toContainText('The rules do not run until this is put right.');
  await expect(problem).toContainText('is not one of the case\'s steps');
  await expect(problem).not.toContainText('actions.verify-iv');

  // The Learner station step's own card says the same, in the same words, and its
  // Show me goes to the row: a page that has the form and no checklist has this.
  const card = page.getByTestId('rules-errors');
  await expect(card).toContainText('These rules do not run yet.');
  await expect(card.locator('[data-rule-problem]')).toHaveCount(1);
  await expect(card).toContainText('What counts as');
  await expect(card).toContainText("is not one of the case's steps");
  // The checker's own words are kept, closed, for whoever writes the file by hand.
  await expect(card.getByTestId('rules-errors-raw')).not.toHaveAttribute('open', '');
  await expect(card.locator('[data-rule-problem]')).not.toContainText('actions.verify-iv');
  await card.getByTestId('rules-errors-raw').locator('summary').click();
  await expect(card.getByTestId('rules-errors-raw')).toContainText('actions.verify-iv');
  await expect(page.getByTestId('rules-as-text').locator('summary')).toHaveText('Advanced: the case file');
  await card.getByRole('button', { name: /^Show me: What counts as/ }).click();
  await expect(page.locator('[data-action="verify-iv"]').getByRole('combobox', { name: 'Counts when' })).toBeFocused();

  // From Review & publish, Show me opens the Learner station step at that action's row.
  await rail.getByRole('button', { name: /Review/ }).click();
  await page.locator('[data-readiness] li').filter({ hasText: 'What counts as' }).getByRole('button', { name: 'Show me' }).click();
  await expect(rail.getByRole('button', { name: /Learner station/ })).toHaveAttribute('aria-current', 'step');
  await expect(page.locator('[data-action="verify-iv"]').getByRole('combobox', { name: 'Counts when' })).toBeFocused();

  // Put right by a pick on that row, the problem is gone from the list.
  await page.locator('[data-action="verify-iv"]').getByRole('combobox', { name: 'Counts when' }).selectOption({ label: 'help is called' });
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');
  await expect(page.locator('[data-readiness] li').filter({ hasText: 'What counts as' })).toHaveCount(0);
});
