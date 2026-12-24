import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/** One debrief open in two tabs: nothing saved in one is lost to the other. */

const archiveKey = 'capno:sessions:v1';
test.use({ serviceWorkers: 'block' });

const saved = (page: Page) =>
  page.evaluate((key) => {
    const [s] = JSON.parse(localStorage.getItem(key)!);
    return {
      marks: s.snapshot.actions.map((a: { status: string }) => a.status) as string[],
      notes: s.snapshot.notes.map((n: { text: string }) => n.text) as string[],
      learners: (s.learnerNames ?? []) as string[],
      earned: s.score.earned as number,
    };
  }, archiveKey);
const status = (page: Page) => page.getByLabel(/^Amend status for /).first();

/** The debrief of a case just run, in two tabs. With `deaf`, the second is
 *  not told of what the first saves, as when both save at about once. */
async function inTwoTabs(page: Page, { deaf = false } = {}) {
  await page.goto('/faculty/run/induction-hypotension');
  await page.locator('[data-tour="start"]').click();
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await expect(page).toHaveURL(/\/debrief\/[^/]+$/);
  await expect(status(page)).toBeVisible();
  const other = await page.context().newPage();
  if (deaf) await other.addInitScript(() => window.addEventListener('storage', (e) => e.stopImmediatePropagation(), true));
  await other.goto(page.url());
  await expect(status(other)).toBeVisible();
  return other;
}
async function mark(page: Page, to = 'done') {
  await page.bringToFront();
  await status(page).selectOption(to);
}
async function addNote(page: Page, text: string) {
  await page.bringToFront();
  await page.getByRole('button', { name: '+ Add note' }).click();
  await page.getByPlaceholder('Add a debrief note').fill(text);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('listitem').filter({ hasText: text })).toBeVisible();
}
const note = (page: Page, text: string) => page.getByRole('listitem').filter({ hasText: text });

for (const deaf of [false, true]) {
  for (const markFirst of [true, false]) {
    test(`${markFirst ? 'a mark, then a note' : 'a note, then a mark'} in the other tab: both are kept${deaf ? ', when neither had seen the other' : ''}`, async ({ page }) => {
      const other = await inTwoTabs(page, { deaf });
      const before = await saved(page);
      await (markFirst ? mark(page) : addNote(page, 'Keep this'));
      if (!deaf) await expect(markFirst ? status(other) : note(other, 'Keep this'), 'the other tab shows it').toHaveText(markFirst ? /./ : /Keep this/);
      await (markFirst ? addNote(other, 'Keep this') : mark(other));
      const now = await saved(other);
      expect(now.marks[0]).toBe('done');
      expect(now.notes).toEqual(['Keep this']);
      expect(now.earned).toBeGreaterThan(before.earned);
      await other.reload();
      await expect(status(other)).toHaveValue('done');
      await expect(note(other, 'Keep this')).toBeVisible();
      const download = other.waitForEvent('download');
      await other.getByRole('button', { name: 'Export JSON' }).click();
      const stream = await (await download).createReadStream();
      let text = '';
      for await (const part of stream) text += part;
      const [exported] = JSON.parse(text).sessions;
      expect(exported.score.earned).toBe(now.earned);
      expect(exported.snapshot.notes[0].text).toBe('Keep this');
      expect(exported.snapshot.actions[0].status).toBe('done');
    });
  }

  test(`the same note, mark and names changed in both: neither is saved over the other unasked${deaf ? ', when neither had seen the other' : ''}`, async ({ page }) => {
    const other = await inTwoTabs(page, { deaf });
    await addNote(page, 'As first written');
    if (deaf) await other.reload();
    await note(other, 'As first written').getByRole('button', { name: 'edit' }).click();
    await other.getByLabel('Edit note text').fill('Written in the second tab');

    await page.bringToFront();
    await note(page, 'As first written').getByRole('button', { name: 'edit' }).click();
    await page.getByLabel('Edit note text').fill('Written in the first tab');
    await page.keyboard.press('Enter');

    await other.bringToFront();
    if (deaf) await other.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(other.locator('[data-overtaken="note"]')).toContainText('changed or deleted this note');
    await expect(other.getByLabel('Edit note text')).toHaveValue('Written in the second tab');
    expect((await saved(other)).notes).toEqual(['Written in the first tab']);
    await other.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(note(other, 'Written in the second tab')).toBeVisible();
    expect((await saved(other)).notes).toEqual(['Written in the first tab', 'Written in the second tab']);

    // Names: the first tab types, the second saves others meanwhile.
    const names = (tab: Page) => tab.getByPlaceholder('Comma-separated learner names');
    const editNames = async (tab: Page, text: string) => {
      await tab.bringToFront();
      await tab.locator('header p', { hasText: 'Learners:' }).getByRole('button', { name: 'edit' }).click();
      await names(tab).fill(text);
    };
    await editNames(other, 'Sam');
    await editNames(page, 'Alex');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await other.bringToFront();
    if (deaf) await other.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(other.locator('[data-overtaken="learners"]')).toContainText('“Alex”');
    expect((await saved(other)).learners).toEqual(['Alex']);
    await other.getByRole('button', { name: 'cancel' }).click();
    await expect(names(other)).toHaveCount(0);
    expect((await saved(other)).learners).toEqual(['Alex']);

    // A mark is one press: with the newer already shown, it is a change of that.
    await mark(page, 'delayed');
    if (!deaf) await expect(status(other), 'the other tab shows it').toHaveValue('delayed');
    await mark(other, 'done');
    if (deaf) {
      await expect(other.getByText(/^Not changed: this action was marked in another tab/)).toBeVisible();
      await expect(status(other)).toHaveValue('delayed');
      expect((await saved(other)).marks[0]).toBe('delayed');
      await mark(other, 'done');
    }
    await expect.poll(async () => (await saved(other)).marks[0]).toBe('done');
  });
}

test('a note deleted in the other tab while it is changed here: what was typed is not lost', async ({ page }) => {
  const other = await inTwoTabs(page);
  await addNote(page, 'Asked for help');
  await addNote(page, 'Named the cause');
  await note(other, 'Asked for help').getByRole('button', { name: 'edit' }).click();
  await other.getByLabel('Edit note text').fill('Asked for help, and why');
  await note(page, 'Asked for help').getByRole('button', { name: 'delete' }).click();
  await note(page, 'Asked for help').getByRole('button', { name: 'confirm delete?' }).click();
  await expect(other.locator('[data-overtaken="note"]')).toContainText('changed or deleted');
  await expect(note(other, 'Named the cause')).toBeVisible();
  await other.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(note(other, 'Asked for help, and why')).toBeVisible();
  expect((await saved(other)).notes).toEqual(['Named the cause', 'Asked for help, and why']);
});

test('a note deleted in the other tab, and another added there: yours is not put over the one added', async ({ page }) => {
  const other = await inTwoTabs(page);
  await addNote(page, 'Asked for help');
  await note(other, 'Asked for help').getByRole('button', { name: 'edit' }).click();
  await other.getByLabel('Edit note text').fill('Asked for help, and why');
  await note(page, 'Asked for help').getByRole('button', { name: 'delete' }).click();
  await note(page, 'Asked for help').getByRole('button', { name: 'confirm delete?' }).click();
  await addNote(page, 'Something else');
  await expect(note(other, 'Something else')).toBeVisible();
  await other.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(note(other, 'Asked for help, and why')).toBeVisible();
  expect((await saved(other)).notes).toEqual(['Something else', 'Asked for help, and why']);
});

test('ratings made in both tabs are all kept, and a name typed over a newer one waits in its box', async ({ page }) => {
  await page.goto('/faculty/run/quick-start');
  await page.locator('[data-tour="start"]').click();
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await expect(page).toHaveURL(/\/debrief\/[^/]+$/);
  await page.evaluate((key) => {
    const [s] = JSON.parse(localStorage.getItem(key)!);
    s.scenario.assessment = {
      title: 'Scale',
      subject: 'team',
      levels: [{ id: 'met', label: 'Met' }, { id: 'not', label: 'Not met' }],
      rows: [{ id: 'r1', label: 'Row one' }, { id: 'r2', label: 'Row two' }],
    };
    localStorage.setItem(key, JSON.stringify([s]));
  }, archiveKey);
  await page.reload();
  const other = await page.context().newPage();
  await other.addInitScript(() => window.addEventListener('storage', (e) => e.stopImmediatePropagation(), true));
  await other.goto(page.url());
  const rate = (tab: Page, row: string, level: string) => tab.locator(`[data-rating-row="${row}"] [data-rating-level="${level}"]`).click();
  const record = () =>
    page.evaluate((key) => {
      const { ratings = [], ratedBy } = JSON.parse(localStorage.getItem(key)!)[0].assessment ?? {};
      return { ratings: Object.fromEntries(ratings.map((r: { rowId: string; levelId: string }) => [r.rowId, r.levelId])), ratedBy };
    }, archiveKey);
  const rater = (tab: Page) => tab.getByLabel('Rated by');

  await expect(other.locator('[data-rating-row="r2"]')).toBeVisible();
  await rate(page, 'r1', 'met');
  await rater(page).fill('First');
  await rater(page).press('Enter');
  // Passing through a box changes nothing.
  await other.bringToFront();
  await rater(other).focus();
  await rater(other).blur();
  await rate(other, 'r2', 'not');
  expect(await record()).toEqual({ ratings: { r1: 'met', r2: 'not' }, ratedBy: 'First' });

  await page.bringToFront();
  await rater(page).fill('Changed again');
  await rater(page).press('Enter');
  await other.bringToFront();
  await rater(other).fill('Second');
  await rater(other).press('Enter');
  await expect(other.getByText(/^Not changed: this name was changed in another tab/)).toBeVisible();
  await expect(rater(other)).toHaveValue('Second');
  expect((await record()).ratedBy).toBe('Changed again');
  // Passing through the box again is not an answer.
  await rater(other).blur();
  await rater(other).focus();
  await rater(other).blur();
  await expect(rater(other)).toHaveValue('Second');
  expect((await record()).ratedBy).toBe('Changed again');
  await rater(other).press('Enter');
  expect((await record()).ratedBy).toBe('Second');
  await rater(other).fill('Never mind');
  await rater(other).press('Escape');
  await expect(rater(other)).toHaveValue('Second');
});

test('a change that a tab with an older list writes over is there again, and a deletion stays one', async ({ page }) => {
  const other = await inTwoTabs(page);
  const list = () => other.evaluate((key) => localStorage.getItem(key)!, archiveKey);
  /** The other tab saves the list as it was before it heard of the change. */
  const writeOver = (older: string) => other.evaluate(([key, was]) => localStorage.setItem(key, was), [archiveKey, older]);
  const before = await list();
  await addNote(page, 'Keep this');
  await writeOver(before);
  await expect.poll(async () => (await saved(other)).notes).toEqual(['Keep this']);
  await expect(note(other, 'Keep this')).toBeVisible();

  await page.bringToFront();
  await page.goto('/debrief');
  const withNote = await list();
  await page.locator('summary[aria-label^="More actions for session"]').click();
  await page.getByRole('menuitem', { name: 'Delete debrief' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete debrief' }).click();
  await expect.poll(list).toBe('[]');
  await writeOver(withNote);
  await expect.poll(list).toBe('[]');
});
