import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * The Learner station step's "More" under an expected action, on the bundled
 * case: an action a library item marks, with a time limit, that the case
 * says nothing of. A pick must keep that limit, through a saved version
 * and "Take back"; the rest is rows, their join, a time from the start
 * and prompts.
 *
 * What is typed here is made up for the test, not teaching content.
 */

const openStep = async (page: Page) => {
  await page.goto('/editor?id=induction-hypotension');
  await page.getByRole('navigation', { name: 'Editor sections' }).getByRole('button', { name: /Learner station/ }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Learner station' })).toBeVisible();
};

/** What the case file says of the action, read from the step's own text of it. */
const written = async (page: Page) => {
  const fold = page.getByTestId('rules-as-text');
  if ((await fold.getAttribute('open')) === null) await fold.locator('summary').click();
  const file = JSON.parse(await page.getByTestId('rules-text').inputValue()) as { actions?: Record<string, Record<string, unknown>> };
  return file.actions?.['verify-iv'];
};

test('more of what counts: a pick keeps the library’s time limit, through a saved version and “Take back”', async ({ page }) => {
  await openStep(page);
  await page.getByTestId('copy-shipped-rules').click();

  const action = page.locator('[data-action="verify-iv"]');
  const before = await action.getByTestId('counts').innerText();
  expect(before).toContain('from the library');
  await expect.poll(() => written(page)).toBeUndefined();

  // The library's word for it, time limit and all, is shown as the library's.
  await action.locator('[data-counts-fold] > summary').click();
  const limit = action.locator('[data-part="deadline"]');
  await expect(action.locator('[data-counts-library]')).toBeVisible();
  await expect(limit.locator('[data-row]')).toHaveCount(1);
  await expect(limit.locator('[data-row]')).toContainText('induced');

  // One pick makes it this case's own, and the time limit comes with it.
  await action.getByRole('combobox', { name: 'Counts when' }).selectOption({ label: 'help is called' });
  await expect(action.getByTestId('counts')).toHaveText(/Done when help is called · this case/);
  // The row says the rest is still written, since it still decides the mark.
  await expect(action.locator('[data-counts-also]')).toBeVisible();
  await expect(action.locator('[data-counts-library]')).toHaveCount(0);
  await expect(limit.locator('[data-row]')).toContainText('induced');
  await expect.poll(() => written(page)).toEqual({ done: { calledForHelp: true }, deadline: 'induced' });

  // Saved as a version and opened again, it is as it was left.
  await page.getByRole('button', { name: 'Save version' }).click();
  await expect(page.getByText('Version saved')).toBeVisible();
  await openStep(page);
  await expect(action.getByTestId('counts')).toHaveText(/Done when help is called · this case/);
  await expect.poll(() => written(page)).toEqual({ done: { calledForHelp: true }, deadline: 'induced' });
  await action.locator('[data-counts-fold] > summary').click();
  await expect(limit.locator('[data-row]')).toContainText('induced');

  // A time from the start is a second row, and the two are joined as picked.
  // Nothing is assumed of the join: the second row waits until "and" or "or" is picked.
  await limit.locator('[data-field="seconds"]').fill('30');
  await expect(limit.getByRole('button', { name: 'Add this time' })).toBeDisabled();
  await expect(limit.getByRole('combobox', { name: /^Add to “No longer possible once”/ })).toBeDisabled();
  await limit.locator('[data-field="join"]').selectOption('any');
  await limit.getByRole('button', { name: 'Add this time' }).click();
  await expect(limit.locator('[data-row]')).toHaveCount(2);
  await expect(limit.locator('[data-row]').nth(1)).toContainText('30 seconds have run since the start');
  await expect.poll(async () => (await written(page))?.deadline).toEqual({ any: ['induced', { fact: 'elapsedSec', gte: 30 }] });
  await limit.getByRole('combobox', { name: /^How the rows of “No longer possible once”/ }).selectOption('all');
  await expect.poll(async () => (await written(page))?.deadline).toEqual({ all: ['induced', { fact: 'elapsedSec', gte: 30 }] });
  await limit.getByRole('button', { name: /^Remove from “No longer possible once”.*30 seconds/ }).click();
  await expect.poll(async () => (await written(page))?.deadline).toBe('induced');
  // Back at one row, the earlier pick is not remembered: a new time waits to be asked again.
  await expect(limit.locator('[data-field="join"]')).toHaveValue('');
  await limit.locator('[data-field="seconds"]').fill('45');
  await expect(limit.getByRole('button', { name: 'Add this time' })).toBeDisabled();
  await limit.locator('[data-field="seconds"]').fill('');

  // What makes it wrong is picked from the same list, and removed again.
  const wrong = action.locator('[data-part="incorrect"]');
  await expect(wrong.locator('[data-part-empty]')).toBeVisible();
  await wrong.getByRole('combobox', { name: /^Add to “Wrong if”/ }).selectOption({ label: 'help is called' });
  await expect(wrong.locator('[data-row]')).toHaveCount(1);
  await expect.poll(async () => (await written(page))?.incorrect).toEqual({ calledForHelp: true });
  await wrong.getByRole('button', { name: /^Remove from “Wrong if”/ }).click();
  await expect(wrong.locator('[data-part-empty]')).toBeVisible();

  // “Done when” cannot be emptied while the rest is written: said, and nothing changes.
  const done = action.locator('[data-part="done"]');
  await done.getByRole('button', { name: /^Remove from “Done when”/ }).click();
  await expect(done.locator('[data-part-refused]')).toBeVisible();
  await expect.poll(() => written(page)).toEqual({ done: { calledForHelp: true }, deadline: 'induced' });

  // A prompt starts with nothing picked, says what it still needs, and is added, changed and removed.
  const prompts = action.locator('[data-prompts]');
  await expect(prompts.locator('[data-prompts-empty]')).toBeVisible();
  await prompts.getByRole('button', { name: 'Add prompt' }).click();
  await expect(prompts.locator('[data-prompt-missing]')).toBeVisible();
  await expect.poll(async () => (await written(page))?.hints).toBeUndefined();
  await prompts.locator('[data-field="tier"]').selectOption('1');
  await prompts.locator('[data-field="afterSec"]').fill('20');
  await prompts.locator('[data-field="say"]').fill('Made-up prompt');
  await prompts.getByRole('button', { name: 'Add prompt' }).click();
  await expect(prompts.locator('[data-prompt="0"]')).toContainText('After 20 s, level 1: “Made-up prompt”');
  await prompts.getByRole('button', { name: /^Change prompt 1 of/ }).click();
  await prompts.locator('[data-field="say"]').fill('Made-up prompt, changed');
  await prompts.getByRole('button', { name: 'Save prompt 1' }).click();
  await expect.poll(async () => (await written(page))?.hints).toEqual([{ tier: 1, afterSec: 20, say: 'Made-up prompt, changed' }]);

  // Another prompt removed while one is being changed: what is typed stays, and follows its prompt up.
  await prompts.locator('[data-field="tier"]').selectOption('3');
  await prompts.locator('[data-field="afterSec"]').fill('40');
  await prompts.locator('[data-field="say"]').fill('Made-up second');
  await prompts.getByRole('button', { name: 'Add prompt' }).click();
  await expect(prompts.locator('[data-prompt="1"]')).toContainText('Made-up second');
  await prompts.getByRole('button', { name: /^Change prompt 2 of/ }).click();
  await prompts.locator('[data-field="say"]').fill('Made-up second, changed');
  await prompts.getByRole('button', { name: /^Remove prompt 1 of/ }).click();
  await expect(prompts.locator('[data-field="say"]')).toHaveValue('Made-up second, changed');
  await expect(prompts.locator('[data-prompt-stale]')).toHaveCount(0);
  await prompts.getByRole('button', { name: 'Save prompt 1' }).click();
  await expect.poll(async () => (await written(page))?.hints).toEqual([{ tier: 3, afterSec: 40, say: 'Made-up second, changed' }]);

  // A prompt taken up, then removed from under the edit: Save is off and says why.
  await prompts.getByRole('button', { name: /^Change prompt 1 of/ }).click();
  const file = JSON.parse(await page.getByTestId('rules-text').inputValue()) as { actions: Record<string, { hints?: unknown }> };
  delete file.actions['verify-iv'].hints;
  await page.getByTestId('rules-text').fill(JSON.stringify(file, null, 2));
  await expect(prompts.locator('[data-prompt-stale]')).toBeVisible();
  await expect(prompts.getByRole('button', { name: 'Save prompt 1' })).toBeDisabled();
  await prompts.getByRole('button', { name: 'Cancel' }).click();
  await expect(prompts.locator('[data-prompts-empty]')).toBeVisible();

  // “Take back” returns the library's word, time limit and all.
  await action.getByRole('button', { name: 'Take back' }).click();
  await expect(action.getByTestId('counts')).toHaveText(before);
  await expect(action.locator('[data-counts-library]')).toBeVisible();
  await expect(limit.locator('[data-row]')).toHaveCount(1);
  await expect(limit.locator('[data-row]')).toContainText('induced');
  await expect.poll(() => written(page)).toBeUndefined();
});
