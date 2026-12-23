import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';

/** The list of debriefs left open while another tab changes one: a backup
 *  has what is saved, and a deletion is of what was asked about. */
test.use({ serviceWorkers: 'block' });

const KEY = 'capno:sessions:v1';
interface Saved {
  sessionId: string;
  endedAtIso: string;
  learnerNames?: string[];
  score: { earned: number };
  snapshot: { actions: { status: string }[]; notes: { text: string }[] };
}
const saved = (page: Page): Promise<Saved[]> => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]'), KEY);
const more = (page: Page) => page.getByLabel(/^More actions for session /);
const exportAll = (page: Page) => page.getByRole('button', { name: 'Export all', exact: true });
const confirm = (page: Page) => page.getByRole('button', { name: 'Delete debrief', exact: true });

async function file(page: Page, press: Locator): Promise<{ sessions: Saved[] }> {
  const download = page.waitForEvent('download');
  await press.click();
  let text = '';
  for await (const part of await (await download).createReadStream()) text += part;
  return JSON.parse(text);
}

/** A debrief in one tab and the list in another. With `deaf`, the list is
 *  not told of what the first saves. */
async function reportAndList(page: Page, deaf: boolean) {
  await page.goto('/faculty/run/induction-hypotension');
  await page.locator('[data-tour="start"]').click();
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await expect(page).toHaveURL(/\/debrief\/[^/]+$/);
  const list = await page.context().newPage();
  if (deaf) await list.addInitScript(() => window.addEventListener('storage', (e) => e.stopImmediatePropagation(), true));
  await list.goto('/debrief');
  await expect(more(list)).toBeVisible();
  return list;
}
async function change(page: Page) {
  await page.bringToFront();
  await page.getByLabel(/^Amend status for /).first().selectOption('done');
  await page.getByRole('button', { name: '+ Add note' }).click();
  await page.getByPlaceholder('Add a debrief note').fill('From the report');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('listitem').filter({ hasText: 'From the report' })).toBeVisible();
}
async function askToDelete(list: Page) {
  await list.bringToFront();
  await more(list).click();
  await list.getByRole('menuitem', { name: 'Delete debrief' }).click();
  await expect(confirm(list)).toBeVisible();
}

for (const deaf of [false, true]) {
  const how = deaf ? ', when the list was not told' : '';

  test(`a backup from the list has a mark and a note made meanwhile in another tab${how}`, async ({ page }) => {
    const list = await reportAndList(page, deaf);
    await change(page);
    const now = await saved(page);
    expect(now[0].snapshot.actions[0].status).toBe('done');
    await list.bringToFront();
    expect((await file(list, exportAll(list))).sessions).toEqual(now);
    await more(list).click();
    expect((await file(list, list.getByRole('menuitem', { name: 'Export JSON' }))).sessions).toEqual(now);
  });

  test(`a debrief changed while its deletion is asked about is not deleted unseen${how}`, async ({ page }) => {
    const list = await reportAndList(page, deaf);
    await askToDelete(list);
    await change(page);
    const now = await saved(page);
    await list.bringToFront();
    await confirm(list).click();
    await expect(list.getByText(/^Not deleted: this debrief was changed in another tab/).first()).toBeVisible();
    expect(await saved(list)).toEqual(now);
    // Asked again, it goes.
    await askToDelete(list);
    await confirm(list).click();
    await expect(more(list)).toHaveCount(0);
    expect(await saved(list)).toEqual([]);
  });

  test(`a row whose debrief is gone acts on no other that has its id${how}`, async ({ page }) => {
    const list = await reportAndList(page, deaf);
    const [first] = await saved(page);
    const other = { ...first, endedAtIso: new Date(Date.parse(first.endedAtIso) - 86_400_000).toISOString(), learnerNames: ['Second Learner'] };
    await askToDelete(list);
    await page.evaluate(([key, text]) => localStorage.setItem(key, text), [KEY, JSON.stringify([other])]);
    await confirm(list).click();
    await expect(list.getByText(/^This debrief is no longer on this device/).first()).toBeVisible();
    expect(await saved(list)).toEqual([other]);
  });
}

test('from a list that was not told, a row of a debrief that is gone exports no other', async ({ page }) => {
  const list = await reportAndList(page, true);
  const [first] = await saved(page);
  const other = { ...first, endedAtIso: new Date(Date.parse(first.endedAtIso) - 86_400_000).toISOString() };
  await page.evaluate(([key, text]) => localStorage.setItem(key, text), [KEY, JSON.stringify([other])]);
  let downloads = 0;
  list.on('download', () => (downloads += 1));
  await list.bringToFront();
  await more(list).click();
  await list.getByRole('menuitem', { name: 'Export JSON' }).click();
  await expect(list.getByText(/^This debrief is no longer on this device/).first()).toBeVisible();
  expect(downloads).toBe(0);
});
