import { expect, test } from './fixtures';

/**
 * The Learner station step's cards for when the case moves on and when it
 * ends, on the bundled case: the library brings three moves, the case
 * writes one of its own with a note, and one ending. Every pick and word
 * here is made up for the test, not teaching content.
 */

test('a move and an ending are written, changed and removed without the case file, which follows', async ({ page }) => {
  await page.goto('/editor?id=induction-hypotension');
  await page.getByRole('navigation', { name: 'Editor sections' }).getByRole('button', { name: /Learner station/ }).click();
  await page.getByTestId('copy-shipped-rules').click();
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');

  await page.getByTestId('rules-as-text').locator('summary').click();
  const text = page.getByTestId('rules-text');
  type Written = { phases?: { from: string; to: string; when: unknown; note?: string }[]; ends?: { outcome: string; when: unknown }[] };
  const file = async () => JSON.parse(await text.inputValue()) as Written;
  const original = await file();
  expect(original.phases).toHaveLength(1);

  // ── Moves ────────────────────────────────────────────────────────────────
  // The library's are shown and left alone; the case's own is read out, note and all.
  await expect(page.locator('[data-move-brought]')).toHaveCount(3);
  await expect(page.locator('[data-move-brought]').first()).toContainText('From Pre-induction to Induction');
  const first = page.locator('[data-move="0"]');
  await expect(first.locator('[data-field="from"]')).toHaveValue('post_induction');
  await expect(first.locator('[data-field="to"]')).toHaveValue('resolution');
  await expect(first.locator('[data-row]')).toHaveCount(4);
  await expect(first.locator('[data-move-note]')).toContainText('Note written with it');

  // The form to add one starts with nothing picked.
  const addMove = page.getByTestId('add-move');
  const from = addMove.locator('[data-field="from"]');
  const to = addMove.locator('[data-field="to"]');
  const when = addMove.locator('[data-field="when"]');
  const addIt = addMove.getByRole('button', { name: 'Add the move' });
  await expect(from).toHaveValue('');
  await expect(to).toHaveValue('');
  await expect(when).toHaveValue('');
  await expect(addIt).toBeDisabled();

  // A move goes to another phase, and waits for all three picks.
  await from.selectOption({ label: 'Maintenance' });
  await to.selectOption({ label: 'Maintenance' });
  await when.selectOption({ label: '“Surgical incision” has happened' });
  await expect(addMove.locator('[data-new-move-same]')).toBeVisible();
  await expect(addIt).toBeDisabled();
  await to.selectOption({ label: 'Resolution' });
  await addIt.click();

  const second = page.locator('[data-move="1"]');
  await expect(second.locator('[data-row]')).toHaveText(/“Surgical incision” has happened/);
  await expect(from).toHaveValue('');
  await expect(when).toHaveValue('');
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');
  await expect.poll(async () => (await file()).phases).toEqual([...original.phases!, { from: 'maintenance', to: 'resolution', when: { happened: 'surgical-incision' } }]);

  // A second row waits for how it is joined; then both are written.
  const addRow = second.getByRole('combobox', { name: 'Add to “When” of move 2' });
  await expect(addRow).toBeDisabled();
  await second.getByRole('combobox', { name: 'How a second row of “When” of move 2 is joined to the first' }).selectOption('any');
  await addRow.selectOption({ label: 'help is called' });
  await expect(second.locator('[data-row]')).toHaveCount(2);
  await expect.poll(async () => (await file()).phases![1].when).toEqual({ any: [{ happened: 'surgical-incision' }, { calledForHelp: true }] });

  // A time from the start is a row too.
  await second.getByLabel('Seconds since the start, for “When” of move 2').fill('45');
  await second.getByRole('button', { name: 'Add this time to “When” of move 2' }).click();
  await expect(second.locator('[data-row]').last()).toHaveText(/45 seconds have run since the start/);

  // Where it goes is changed in place; the note of the other move is untouched.
  await second.locator('[data-field="to"]').selectOption({ label: 'Post-induction' });
  await expect.poll(async () => (await file()).phases![1].to).toBe('post_induction');
  await expect.poll(async () => (await file()).phases![0]).toEqual(original.phases![0]);

  // Set to the phase it is from, nothing is written and the form says why.
  await second.locator('[data-field="to"]').selectOption({ label: 'Maintenance' });
  await expect(second.locator('[data-move-same]')).toHaveText('A move goes to another phase. Nothing was changed.');
  await expect(second.locator('[data-field="to"]')).toHaveValue('post_induction');

  // A move has to say when: its last row is not taken away.
  for (const words of ['45 seconds have run since the start', 'help is called']) {
    await second.getByRole('button', { name: `Remove from “When” of move 2: ${words}` }).click();
  }
  await second.getByRole('button', { name: /^Remove from “When” of move 2/ }).click();
  await expect(second.locator('[data-part-refused]')).toHaveText('A move has to say when. Remove the move instead; nothing was changed.');
  await expect.poll(async () => (await file()).phases![1].when).toEqual({ happened: 'surgical-incision' });

  // Removed, the case writes what it wrote before.
  await second.getByRole('button', { name: /^Remove move 2/ }).click();
  await expect(page.locator('[data-move]')).toHaveCount(1);
  await expect.poll(async () => (await file()).phases).toEqual(original.phases);

  // ── Endings ──────────────────────────────────────────────────────────────
  const ending = page.locator('[data-end="0"]');
  const word = ending.locator('[data-field="outcome"]');
  await expect(word).toHaveValue('time');
  await expect(ending.locator('[data-row]')).toHaveCount(1);

  // Emptied, it stays on the page, says what it needs, and the check says the rules do not run.
  await word.fill('');
  await expect(ending.locator('[data-needs-words]')).toHaveText('The ending needs its word before the rules can run.');
  await expect(page.getByTestId('rules-errors')).toBeVisible();
  await expect(ending.locator('[data-when-waits]')).toBeVisible();
  await word.fill('time ');
  await expect(word).toBeFocused();
  // Spaces after the word go when the field is left.
  await word.blur();
  await expect(word).toHaveValue('time');
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');

  // The form to add one starts empty and suggests no word.
  const addEnd = page.getByTestId('add-end');
  const newWord = addEnd.locator('[data-field="outcome"]');
  await expect(newWord).toHaveValue('');
  await expect(newWord).not.toHaveAttribute('placeholder');
  const addEnding = addEnd.getByRole('button', { name: 'Add the ending' });
  await expect(addEnding).toBeDisabled();
  await newWord.fill('a-made-up-ending');
  await expect(addEnding).toBeDisabled();
  await addEnd.locator('[data-field="when"]').selectOption({ label: '“Hemodynamics stabilize” has happened' });
  await addEnding.click();
  await expect(page.locator('[data-end="1"] [data-field="outcome"]')).toHaveValue('a-made-up-ending');
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');
  await expect.poll(async () => (await file()).ends).toEqual([...original.ends!, { outcome: 'a-made-up-ending', when: { happened: 'vitals-stabilize' } }]);

  await page.locator('[data-end="1"]').getByRole('button', { name: /^Remove ending 2/ }).click();
  await expect.poll(async () => (await file()).ends).toEqual(original.ends);

  // ── What counts ──────────────────────────────────────────────────────────
  // An event having happened is offered for an action's parts too.
  const action = page.locator('[data-action="verify-iv"]');
  await action.locator('[data-counts-fold] > summary').click();
  await expect(action.getByRole('combobox', { name: /^Add to “Looked for from when”/ }).locator('option', { hasText: '“Surgical incision” has happened' })).toHaveCount(1);
});

test('what is typed for one move stays with that move when the one above it is removed', async ({ page }) => {
  await page.goto('/editor?id=induction-hypotension');
  await page.getByRole('navigation', { name: 'Editor sections' }).getByRole('button', { name: /Learner station/ }).click();
  await page.getByTestId('copy-shipped-rules').click();
  await page.getByTestId('rules-as-text').locator('summary').click();
  const phases = async () => (JSON.parse(await page.getByTestId('rules-text').inputValue()) as { phases?: { when: unknown }[] }).phases;

  const addMove = page.getByTestId('add-move');
  await addMove.locator('[data-field="from"]').selectOption({ label: 'Maintenance' });
  await addMove.locator('[data-field="to"]').selectOption({ label: 'Resolution' });
  await addMove.locator('[data-field="when"]').selectOption({ label: '“Surgical incision” has happened' });
  await addMove.getByRole('button', { name: 'Add the move' }).click();
  await expect(page.locator('[data-move]')).toHaveCount(2);

  // Seconds are typed for each and added to neither; the second also has its join picked.
  await page.locator('[data-move="0"] [data-field="seconds"]').fill('45');
  await page.locator('[data-move="1"] [data-field="seconds"]').fill('75');
  await page.locator('[data-move="1"] [data-field="join"]').selectOption('any');

  await page.locator('[data-move="0"]').getByRole('button', { name: /^Remove move 1/ }).click();
  await expect(page.locator('[data-move]')).toHaveCount(1);
  const left = page.locator('[data-move="0"]');
  await expect(left.locator('[data-field="seconds"]')).toHaveValue('75');
  await expect(left.locator('[data-field="join"]')).toHaveValue('any');
  await left.getByRole('button', { name: 'Add this time to “When” of move 1' }).click();
  await expect.poll(phases).toEqual([{ from: 'maintenance', to: 'resolution', when: { any: [{ happened: 'surgical-incision' }, { fact: 'elapsedSec', gte: 75 }] } }]);
});

test('seconds typed for a move are not carried to another move written in its place in the case file', async ({ page }) => {
  await page.goto('/editor?id=induction-hypotension');
  await page.getByRole('navigation', { name: 'Editor sections' }).getByRole('button', { name: /Learner station/ }).click();
  await page.getByTestId('copy-shipped-rules').click();
  await page.getByTestId('rules-as-text').locator('summary').click();
  const text = page.getByTestId('rules-text');
  const move = page.locator('[data-move="0"]');
  const ending = page.locator('[data-end="0"]');

  // Typed and not added, for the case's one move and its one ending.
  await move.locator('[data-field="seconds"]').fill('37');
  await ending.locator('[data-field="seconds"]').fill('37');
  // An edit the card itself makes keeps what is being typed.
  await move.locator('[data-field="to"]').selectOption({ label: 'Maintenance' });
  await expect(move.locator('[data-field="seconds"]')).toHaveValue('37');

  // Another move and another ending are written in their places, in the case file: as many as before.
  const file = JSON.parse(await text.inputValue()) as Record<string, unknown>;
  file.phases = [{ from: 'induction', to: 'maintenance', when: { calledForHelp: true } }];
  file.ends = [{ outcome: 'a-made-up-ending', when: { calledForHelp: true } }];
  await text.fill(JSON.stringify(file, null, 2));

  await expect(move.locator('[data-field="from"]')).toHaveValue('induction');
  await expect(move.locator('[data-field="seconds"]')).toHaveValue('');
  await expect(ending.locator('[data-field="outcome"]')).toHaveValue('a-made-up-ending');
  await expect(ending.locator('[data-field="seconds"]')).toHaveValue('');
});
