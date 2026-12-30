import { expect, test } from './fixtures';

/**
 * "Also tell the learner station" on a line of the script, in the editor's
 * Progression step, on the bundled case with its shipped rules copied in.
 * The line and the pick here are made up for the test, not teaching content.
 */

test('a line that is said is told at the station from a pick, keeps its pick while it is not said, and goes with its line', async ({ page }) => {
  await page.goto('/editor?id=induction-hypotension');
  const rail = page.getByRole('navigation', { name: 'Editor sections' });
  const progression = () => rail.getByRole('button', { name: /Progression/ }).click();
  const station = () => rail.getByRole('button', { name: /Learner station/ }).click();

  // A case with no rules of its own has nowhere to write it: nothing is offered.
  await progression();
  const script = page.locator('[data-script-editor]').first();
  await script.locator('[data-add-cue="say"]').click();
  const line = script.locator('ol > li').last();
  await line.getByLabel(/: words$/).fill('A made-up line for the test.');
  await line.getByLabel(/: speaking as$/).fill('Made-up Speaker');
  await expect(page.locator('[data-tell-station]')).toHaveCount(0);
  await expect(script.locator('[data-script-hint]')).toContainText('learners never do');

  await station();
  await page.getByTestId('copy-shipped-rules').click();
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');
  await page.getByTestId('rules-as-text').locator('summary').click();
  type Rule = { id?: string; line?: string; when?: unknown; tell?: string };
  const events = async () => (JSON.parse(await page.getByTestId('rules-text').inputValue()) as { events?: Rule[] }).events ?? [];
  const original = await events();

  // Offered with nothing picked; a line that is done, not said, is offered nothing.
  await progression();
  // With rules of its own a line can reach learners, and the script no longer says it never does.
  await expect(script.locator('[data-script-hint]')).toContainText('Learners see a line when you choose “Also tell the learner station”');
  const off = line.locator('[data-tell-station="off"]');
  const pick = off.getByRole('combobox');
  await expect(pick).toHaveValue('');
  await script.locator('[data-add-cue="do"]').click();
  await expect(script.locator('ol > li').last().locator('[data-tell-station]')).toHaveCount(0);
  await script.locator('ol > li').last().getByRole('button', { name: /^Remove/ }).click();

  // Picked, it is told when that holds, and says whose words are shown.
  await pick.selectOption({ label: 'help is called' });
  const on = line.locator('[data-tell-station="on"]');
  await expect(on).toContainText('Shown as said by Made-up Speaker, with these words.');
  await expect(on.locator('[data-row]')).toHaveText(/help is called/);

  // The rules hold that the line is told and when, and none of its words; they still run.
  await station();
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');
  const written = await events();
  expect(written).toHaveLength(original.length + 1);
  const rule = written.at(-1)!;
  expect(rule.line).toMatch(/^line/);
  expect(rule).toEqual({ line: rule.line, when: { calledForHelp: true } });
  expect(await page.getByTestId('rules-text').inputValue()).not.toContain('A made-up line for the test.');

  // Emptied, the line says nothing is told; typed again, it is as it was.
  await progression();
  const words = line.getByLabel(/: words$/);
  await words.fill('');
  await expect(on.locator('[data-tell-note="empty"]')).toBeVisible();
  await words.fill('Said another way.');
  await expect(on.locator('[data-tell-note]')).toHaveCount(0);

  // A line told to the station has to say when: its last row is not taken away.
  await on.getByRole('button', { name: /^Remove from “Told when”/ }).click();
  await expect(on.locator('[data-part-refused]')).toContainText('has to say when');
  await expect(on.locator('[data-row]')).toHaveCount(1);

  // Made something done, it is told to nobody and says so; what was picked is kept, and comes back with the line.
  await line.getByLabel(/: kind$/).selectOption('do');
  await expect(line.locator('[data-tell-station="held"]')).toBeVisible();
  await station();
  expect(await events()).toEqual(written);
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');
  await progression();
  await line.getByLabel(/: kind$/).selectOption('say');
  await expect(on.locator('[data-row]')).toHaveText(/help is called/);

  // Stopped, the rules are what they were, and the line is offered again with nothing picked.
  await line.getByRole('button', { name: /stop telling the learner station$/ }).click();
  await expect(line.locator('[data-tell-station="off"]').getByRole('combobox')).toHaveValue('');
  await station();
  await expect.poll(events).toEqual(original);

  // Removed with its rule, a told line leaves the rules what they were.
  await progression();
  await line.locator('[data-tell-station="off"]').getByRole('combobox').selectOption({ label: 'help is called' });
  await line.getByRole('button', { name: /^Remove: line/ }).click();
  await station();
  await expect.poll(events).toEqual(original);
  await expect(page.getByTestId('rules-run')).toContainText('These rules run.');
});
