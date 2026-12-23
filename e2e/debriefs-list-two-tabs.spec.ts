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

/** What the report on the page is of, or that there is none. */
const report = (page: Page) => page.locator('header.card').filter({ hasText: 'Session report' });

/** In `page`, the debrief is deleted and a backup with another run of the
 *  same short id is imported. Returns the two titles. */
async function replaceByImport(page: Page) {
  await page.goto('/debrief');
  await expect(more(page)).toBeVisible();
  const backup = await file(page, exportAll(page));
  const [run] = backup.sessions as (Saved & { scenario: { title: string } })[];
  const was = run.scenario.title;
  run.endedAtIso = new Date(Date.parse(run.endedAtIso) - 86_400_000).toISOString();
  run.scenario.title = 'Another run';
  await askToDelete(page);
  await confirm(page).click();
  await expect(more(page)).toHaveCount(0);
  await page.locator('input[type="file"]').setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  await expect(page.getByRole('heading', { name: 'Another run' })).toBeVisible();
  return { was, now: 'Another run' };
}

test('Open debrief on a row whose debrief is gone opens no other: the list says so, and shows what is there', async ({ page }) => {
  const list = await reportAndList(page, true);
  await page.bringToFront();
  const { was, now } = await replaceByImport(page);
  await list.bringToFront();
  await expect(list.getByRole('heading', { name: was })).toBeVisible();
  await list.getByRole('link', { name: 'Open debrief' }).click();
  await expect(list.getByText(/^This debrief is no longer on this device/).first()).toBeVisible();
  await expect(list.getByRole('heading', { name: now })).toBeVisible();
  await expect(list).toHaveURL(/\/debrief$/);
  // The row is the other's now, and opens it.
  await list.getByRole('link', { name: 'Open debrief' }).click();
  await expect(report(list)).toContainText(now);
});

test('an address from the list opens the run it was of, after a reload too, and never another with its id', async ({ page }) => {
  const list = await reportAndList(page, true);
  await list.bringToFront();
  const address = await list.getByRole('link', { name: 'Open debrief' }).getAttribute('href');
  // As a link opened in a new tab: no press on the list, so the page itself has to tell.
  const tab = await page.context().newPage();
  await tab.goto(address!);
  await expect(report(tab)).toBeVisible();
  await page.bringToFront();
  const { was, now } = await replaceByImport(page);
  await tab.bringToFront();
  // Deleted elsewhere, it stays on the page that shows it.
  await expect(report(tab)).toContainText(was);
  await tab.reload();
  await expect(tab.getByText(/no longer on this device: it was deleted/)).toBeVisible();
  await expect(tab.getByText(now)).toHaveCount(0);
  // An address without the run in it, as after End, opens what has the id.
  await tab.goto(address!.split('?')[0]);
  await expect(report(tab)).toContainText(now);
});
