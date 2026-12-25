import { expect, test } from './fixtures';

/**
 * The Learner station step's Questions and answers card: what learners can ask at
 * the station and what they are told, written by an author without the
 * case file. The questions and answers typed here are made up for the test.
 */

test('a question is written, given to someone, given another answer, and removed; the case file follows', async ({ page }) => {
  await page.goto('/editor?id=induction-hypotension');
  await page.getByRole('navigation', { name: 'Editor sections' }).getByRole('button', { name: /Learner station/ }).click();
  await page.getByTestId('copy-shipped-rules').click();
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');

  // What the library brought is shown and left alone; the form to add one is empty.
  const brought = page.locator('[data-question][data-mine="false"]');
  const before = await brought.count();
  const add = page.getByTestId('add-question');
  const question = add.getByLabel('The question, as its button reads');
  const answer = add.getByLabel('What learners are told');
  await expect(question).toHaveValue('');
  await expect(answer).toHaveValue('');
  await expect(question).not.toHaveAttribute('placeholder');
  await expect(answer).not.toHaveAttribute('placeholder');
  await expect(add.getByRole('button', { name: 'Add the question' })).toBeDisabled();

  await question.fill('A made-up question');
  await expect(add.getByRole('button', { name: 'Add the question' })).toBeDisabled();
  await answer.fill('A made-up answer.');
  await add.getByRole('button', { name: 'Add the question' }).click();

  // It is the case's own, the rules still run, and the station has one more thing to look up.
  const mine = page.locator('[data-question="a-made-up-question"]');
  await expect(mine).toHaveAttribute('data-mine', 'true');
  await expect(mine.locator('[data-field="label"]')).toHaveValue('A made-up question');
  // It is listed where the station shows it: after what the library brought.
  await expect(page.locator('[data-question]').last()).toHaveAttribute('data-question', 'a-made-up-question');
  await expect(question).toHaveValue('');
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');
  await expect(brought).toHaveCount(before);

  // The case file is the same thing.
  await page.getByTestId('rules-as-text').locator('summary').click();
  const text = page.getByTestId('rules-text');
  const file = async () => JSON.parse(await text.inputValue()) as { findings?: Record<string, unknown>; cast?: Record<string, string> };
  expect((await file()).findings?.['a-made-up-question']).toEqual({ label: 'A made-up question', tell: 'A made-up answer.' });

  // Its words are changed in place, and the cursor stays in the field.
  const told = mine.locator('[data-field="tell"]').first();
  await told.fill('A longer made-up answer.');
  await expect(told).toBeFocused();
  expect((await file()).findings?.['a-made-up-question']).toMatchObject({ tell: 'A longer made-up answer.' });

  // Another answer, told while something is so: picked, then written.
  await mine.getByRole('combobox', { name: 'Add another answer, told while' }).selectOption({ label: 'help is called' });
  const other = mine.locator('[data-other-answer="0"]');
  await expect(other).toContainText('Told instead while help is called');
  // Half written: the field says what it needs, the check says the rules do not run, the
  // condition is still said in words, and what the library brought is still listed.
  await expect(other.locator('[data-needs-words]')).toHaveText('An answer needs its words before the rules can run.');
  await expect(page.getByTestId('rules-errors')).toBeVisible();
  await expect(other).toContainText('Told instead while help is called');
  await expect(brought).toHaveCount(before);
  await other.locator('[data-field="tell"]').fill('A made-up answer once help is called.');
  await expect(other.locator('[data-needs-words]')).toHaveCount(0);
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');
  expect((await file()).findings?.['a-made-up-question']).toMatchObject({
    instead: [{ when: { calledForHelp: true }, tell: 'A made-up answer once help is called.' }],
  });
  await other.getByRole('button', { name: 'Remove this answer' }).click();
  await expect(mine.locator('[data-other-answer]')).toHaveCount(0);

  // Emptied, the question is kept on the page and the check says the rules do not run.
  await told.fill('');
  await expect(told).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByTestId('rules-errors')).toBeVisible();
  await expect(mine).toBeVisible();
  // While it is unfinished another question can still be written, and one with the words of a
  // library question does not take that question's place: it gets an id of its own.
  const libraryRow = brought.first();
  const libraryId = (await libraryRow.getAttribute('data-question'))!;
  const libraryWords = (await libraryRow.locator('p').first().innerText()).trim();
  await question.fill(libraryWords);
  await answer.fill('Another made-up answer.');
  await add.getByRole('button', { name: 'Add the question' }).click();
  await expect(page.locator(`[data-question="${libraryId}"]`)).toHaveAttribute('data-mine', 'false');
  await expect(page.locator(`[data-question="${libraryId}-2"]`)).toHaveAttribute('data-mine', 'true');
  await expect(page.locator('[data-in-place-of]')).toHaveCount(0);
  await expect(brought).toHaveCount(before);
  await page.locator(`[data-question="${libraryId}-2"]`).getByRole('button', { name: /^Remove the question/ }).click();
  await told.fill('A made-up answer.');
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');

  // Typed into the case file under a library question's id, the case's own stands in its place, and says so.
  const typed = await file();
  await text.fill(JSON.stringify({ ...typed, findings: { ...typed.findings, [libraryId]: { label: 'A made-up replacement', tell: 'A made-up answer.' } } }, null, 2));
  await expect(page.locator(`[data-question="${libraryId}"]`)).toHaveAttribute('data-mine', 'true');
  await expect(page.locator(`[data-question="${libraryId}"] [data-in-place-of]`)).toContainText(`in place of the library’s question “${libraryWords}”`);
  await page.locator(`[data-question="${libraryId}"]`).getByRole('button', { name: /^Remove the question/ }).click();
  await expect(page.locator(`[data-question="${libraryId}"]`)).toHaveAttribute('data-mine', 'false');
  await expect(page.locator('[data-in-place-of]')).toHaveCount(0);

  // Removed, the case is as it was.
  await mine.getByRole('button', { name: 'Remove the question: A made-up question' }).click();
  await expect(mine).toHaveCount(0);
  expect((await file()).findings?.['a-made-up-question']).toBeUndefined();
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');
});

test('who answers: one of the scenario’s cast is named in the case as they are picked', async ({ page }) => {
  await page.goto('/editor?id=induction-hypotension');
  const rail = page.getByRole('navigation', { name: 'Editor sections' });
  // The scenario is given one person in its cast, made up for the test.
  await rail.getByRole('button', { name: /Progression/ }).click();
  await page.locator('[data-add-cast]').click();
  await page.getByLabel('Cast 1: role').fill('A made-up helper');

  await rail.getByRole('button', { name: /Learner station/ }).click();
  await page.getByTestId('add-rules').click();
  await page.getByTestId('rules-as-text').locator('summary').click();
  const text = page.getByTestId('rules-text');
  const file = async () => JSON.parse(await text.inputValue()) as { findings?: Record<string, { speaker?: string }>; cast?: Record<string, string> };

  const add = page.getByTestId('add-question');
  await add.getByLabel('The question, as its button reads').fill('A made-up question');
  await add.getByLabel('What learners are told').fill('A made-up answer.');
  await add.getByRole('button', { name: 'Add the question' }).click();
  const mine = page.locator('[data-question="a-made-up-question"]');
  const who = mine.getByLabel('Who answers');
  await expect(who).toHaveValue('');

  // The case names nobody yet: the scenario's person is offered, said to be from there.
  expect(await who.locator('option').allInnerTexts()).toEqual(['Nobody named', 'A made-up helper (from the scenario’s cast)']);
  expect((await file()).cast).toBeUndefined();
  await who.selectOption({ label: 'A made-up helper (from the scenario’s cast)' });

  // Picked, they are written into the case's cast, the answer is theirs, and the rules run.
  expect(await file()).toMatchObject({
    cast: { 'a-made-up-helper': 'A made-up helper' },
    findings: { 'a-made-up-question': { speaker: 'a-made-up-helper' } },
  });
  await expect(who).toHaveValue('a-made-up-helper');
  expect(await who.locator('option').allInnerTexts()).toEqual(['Nobody named', 'A made-up helper']);
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');

  await who.selectOption({ label: 'Nobody named' });
  expect((await file()).findings?.['a-made-up-question'].speaker).toBeUndefined();
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');
});
