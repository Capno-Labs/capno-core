import { expect, test } from './fixtures';

/** The case editor's "Only when I choose it": gone with a timer, not offered to a phase, and kept in a saved version. */
const CASE = 'laryngospasm-lma';
const DRAFTS = 'capno:editor-drafts:v1';

test('the switch: gone with a timer, kept from a phase, and saved in a version', async ({ page }) => {
  const card = (id: string) => page.locator(`#event-${id}`);
  const choose = (id: string) => card(id).getByRole('checkbox', { name: 'Only when I choose it' });
  const open = async (id: string) => {
    await card(id).locator('button[aria-expanded]').first().click();
    await expect(card(id).getByLabel('What happens')).toBeVisible();
  };
  const progression = () =>
    page.getByRole('navigation', { name: 'Editor sections' }).getByRole('button', { name: /Progression/ }).click();
  // The list on a later phase: a case starts in its first one, which has none.
  const entry = page.getByRole('combobox', { name: 'When this phase starts' }).first();
  const offered = (id: string) => entry.locator(`option[value="${id}"]`);

  await page.goto(`/editor?id=${CASE}`);
  await progression();
  await open('nppe-complication');
  await expect(choose('nppe-complication')).toBeChecked();
  await expect(card('nppe-complication')).toContainText('Only when faculty chooses it');
  await expect(offered('nppe-complication')).toBeDisabled();

  await card('nppe-complication').getByText('Automatically, at a set time', { exact: true }).click();
  await expect(choose('nppe-complication')).toHaveCount(0);
  await card('nppe-complication').getByText('When faculty fires it', { exact: true }).click();
  await expect(choose('nppe-complication')).not.toBeChecked();
  await expect(offered('nppe-complication')).toBeEnabled();

  // Saved the other way round from the case as it ships: its marked event
  // off, another on. The shipped case opened again would show neither.
  await open('complete-laryngospasm');
  await expect(choose('complete-laryngospasm')).not.toBeChecked();
  await choose('complete-laryngospasm').check();
  await page.getByRole('button', { name: 'Save version' }).click();
  await expect(page.getByText('Version saved', { exact: true })).toBeVisible();
  // Nor is it an unsaved draft that comes back: there is none.
  expect(await page.evaluate(([key, id]) => id in JSON.parse(localStorage.getItem(key) ?? '{}'), [DRAFTS, CASE])).toBe(false);

  await page.reload();
  await progression();
  await open('nppe-complication');
  await expect(choose('nppe-complication')).not.toBeChecked();
  await expect(offered('nppe-complication')).toBeEnabled();
  await open('complete-laryngospasm');
  await expect(choose('complete-laryngospasm')).toBeChecked();
  await expect(offered('complete-laryngospasm')).toBeDisabled();
});
