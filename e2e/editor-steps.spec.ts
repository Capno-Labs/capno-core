import { expect, test } from './fixtures';

/**
 * The Learner station step's cards for the steps learners report and for
 * call-outs (what learners can say), written by an author without the case
 * file. Every step, heading and thing to say typed here is made up for the
 * test.
 */

test('a step and a heading of things to say are written, changed, saved, reopened and removed; the case file follows', async ({ page }) => {
  await page.goto('/editor?id=induction-hypotension');
  await page.getByRole('navigation', { name: 'Editor sections' }).getByRole('button', { name: /Learner station/ }).click();
  await page.getByTestId('copy-shipped-rules').click();
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');

  await page.getByTestId('rules-as-text').locator('summary').click();
  const text = page.getByTestId('rules-text');
  type Written = { steps?: Record<string, string>; topics?: Record<string, string>; statements?: { kind: string; heading: string; topics: string[] }[] };
  const file = async () => JSON.parse(await text.inputValue()) as Written;
  const original = await text.inputValue();

  // ── Steps ────────────────────────────────────────────────────────────────
  // What the library brought is shown and left alone; the form to add one is empty.
  const broughtSteps = page.locator('[data-step][data-mine="false"]');
  const stepsBefore = await broughtSteps.count();
  expect(stepsBefore).toBeGreaterThan(0);
  const addStep = page.getByTestId('add-step');
  const stepWords = addStep.getByLabel('The step, as its button reads');
  await expect(stepWords).toHaveValue('');
  await expect(stepWords).not.toHaveAttribute('placeholder');
  await expect(addStep.getByRole('button', { name: 'Add the step' })).toBeDisabled();

  await stepWords.fill('A made-up step');
  await addStep.getByRole('button', { name: 'Add the step' }).click();
  const step = page.locator('[data-step="a-made-up-step"]');
  await expect(step).toHaveAttribute('data-mine', 'true');
  await expect(page.locator('[data-step]').last()).toHaveAttribute('data-step', 'a-made-up-step');
  await expect(stepWords).toHaveValue('');
  await expect(broughtSteps).toHaveCount(stepsBefore);
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');
  expect((await file()).steps).toEqual({ 'a-made-up-step': 'A made-up step' });

  // Its words are changed in place, and the cursor stays in the field.
  const stepLabel = step.locator('[data-field="label"]');
  await stepLabel.fill('A made-up step, reworded');
  await expect(stepLabel).toBeFocused();
  expect((await file()).steps).toEqual({ 'a-made-up-step': 'A made-up step, reworded' });

  // Emptied, it is kept on the page, says what it needs, and the check says the rules do not run.
  await stepLabel.fill('');
  await expect(step.locator('[data-needs-words]')).toHaveText('The step needs its words before the rules can run.');
  await expect(page.getByTestId('rules-errors')).toBeVisible();
  await expect(broughtSteps).toHaveCount(stepsBefore);
  await stepLabel.fill('A made-up step, reworded');
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');

  // It can be what counts as an action, and then says that something waits for it.
  const action = page.locator('[data-action="verify-iv"]');
  await action.getByRole('combobox', { name: 'Counts when' }).selectOption({ label: '“A made-up step, reworded” is reported' });
  await expect(action.getByTestId('counts')).toContainText('Done when “A made-up step, reworded” is reported');
  await expect(step.locator('[data-waited-for]')).toBeVisible();
  await action.getByRole('button', { name: 'Take back' }).click();
  await expect(step.locator('[data-waited-for]')).toHaveCount(0);

  // ── Call-outs ────────────────────────────────────────────────────────────
  // The library's headings are shown and left alone; the form to add one starts with nothing picked or typed.
  const broughtHeadings = page.locator('[data-heading-kind][data-mine="false"]');
  await expect(broughtHeadings).toHaveCount(3);
  const addHeading = page.getByTestId('add-heading');
  const kind = addHeading.locator('[data-field="kind"]');
  const heading = addHeading.locator('[data-field="heading"]');
  const first = addHeading.locator('[data-field="first"]');
  await expect(kind).toHaveValue('');
  await expect(heading).toHaveValue('');
  await expect(first).toHaveValue('');
  await expect(heading).not.toHaveAttribute('placeholder');
  await expect(first).not.toHaveAttribute('placeholder');
  // Only the kind the library leaves is offered.
  await expect(kind.locator('option')).toHaveCount(2);
  const addIt = addHeading.getByRole('button', { name: 'Add the heading' });
  await expect(addIt).toBeDisabled();
  await heading.fill('A made-up heading');
  await first.fill('a made-up thing');
  await expect(addIt).toBeDisabled();
  await kind.selectOption('plan');
  await addIt.click();

  const mine = page.locator('[data-heading-kind="plan"][data-mine="true"]');
  await expect(mine.locator('[data-field="heading"]')).toHaveValue('A made-up heading');
  await expect(mine.locator('[data-said="a-made-up-thing"] [data-field="words"]')).toHaveValue('a made-up thing');
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');
  await expect(broughtHeadings).toHaveCount(3);
  // Every kind has its heading now.
  await expect(page.getByTestId('add-heading')).toHaveCount(0);
  await expect(page.locator('[data-said-full]')).toBeVisible();
  expect((await file()).statements).toEqual([{ kind: 'plan', heading: 'A made-up heading', topics: ['a-made-up-thing'] }]);
  expect((await file()).topics).toEqual({ 'a-made-up-thing': 'a made-up thing' });

  // The only thing under a heading cannot be taken off by itself.
  await expect(mine.locator('[data-said="a-made-up-thing"]').getByRole('button', { name: /^Remove from/ })).toBeDisabled();
  await expect(mine.locator('[data-said-last]')).toBeVisible();

  // A second thing to say, typed; and one of the library's, offered.
  const newWords = mine.locator('[data-field="new-words"]');
  await expect(newWords).toHaveValue('');
  await newWords.fill('another made-up thing');
  await mine.getByRole('button', { name: 'Add it' }).click();
  await expect(newWords).toHaveValue('');
  await mine.locator('[data-field="offer"]').selectOption('hypotension');
  await expect(mine.locator('[data-said]')).toHaveCount(3);
  await expect(mine.locator('[data-said="hypotension"]')).toHaveAttribute('data-mine', 'false');
  expect((await file()).statements?.[0].topics).toEqual(['a-made-up-thing', 'another-made-up-thing', 'hypotension']);
  expect((await file()).topics).toEqual({ 'a-made-up-thing': 'a made-up thing', 'another-made-up-thing': 'another made-up thing' });
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');

  // Words and heading are changed in place.
  const words = mine.locator('[data-said="another-made-up-thing"] [data-field="words"]');
  await words.fill('another made-up thing, reworded');
  await expect(words).toBeFocused();
  await mine.locator('[data-field="heading"]').fill('A reworded heading');
  await expect(mine.locator('[data-field="heading"]')).toBeFocused();

  // What is typed for a new thing is kept while something else under the heading is removed.
  await newWords.fill('typed and not yet added');
  await mine.locator('[data-said="hypotension"]').getByRole('button', { name: /^Remove from/ }).click();
  await expect(mine.locator('[data-said]')).toHaveCount(2);
  await expect(newWords).toHaveValue('typed and not yet added');
  await newWords.fill('');

  // Saved and opened again, it is all there.
  await page.getByRole('button', { name: 'Save version' }).click();
  await page.reload();
  await page.getByRole('navigation', { name: 'Editor sections' }).getByRole('button', { name: /Learner station/ }).click();
  await expect(page.locator('[data-step="a-made-up-step"] [data-field="label"]')).toHaveValue('A made-up step, reworded');
  const again = page.locator('[data-heading-kind="plan"][data-mine="true"]');
  await expect(again.locator('[data-field="heading"]')).toHaveValue('A reworded heading');
  await expect(again.locator('[data-said="a-made-up-thing"] [data-field="words"]')).toHaveValue('a made-up thing');
  await expect(again.locator('[data-said="another-made-up-thing"] [data-field="words"]')).toHaveValue('another made-up thing, reworded');
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');

  // Removed one at a time, the case file is what it was before any of it.
  await again.locator('[data-said="another-made-up-thing"]').getByRole('button', { name: /^Remove from/ }).click();
  await expect(again.locator('[data-said]')).toHaveCount(1);
  await again.getByRole('button', { name: /^Remove the heading/ }).click();
  await expect(page.locator('[data-heading-kind][data-mine="true"]')).toHaveCount(0);
  await expect(page.getByTestId('add-heading')).toBeVisible();
  await page.locator('[data-step="a-made-up-step"]').getByRole('button', { name: /^Remove the step/ }).click();
  await expect(page.locator('[data-step="a-made-up-step"]')).toHaveCount(0);
  await expect(page.locator('[data-step][data-mine="false"]')).toHaveCount(stepsBefore);
  await page.getByTestId('rules-as-text').locator('summary').click();
  expect(JSON.parse(await page.getByTestId('rules-text').inputValue())).toEqual(JSON.parse(original));
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');
});
