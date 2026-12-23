import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * Session ids are four characters, so a backup can bring another learner's
 * run with the id of one that is still on a screen here. Nothing of the one
 * may reach the record of the other.
 */
const KEY = 'capno:sessions:v1';

test.use({ serviceWorkers: 'block' });
test.beforeEach(({ context }) =>
  context.addInitScript((key) => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, value: string) {
      if (k === key && this === localStorage && localStorage.getItem('test-full')) throw new DOMException('full', 'QuotaExceededError');
      write.call(this, k, value);
    };
  }, KEY),
);
test.afterEach(({ context }) => context.unrouteAll({ behavior: 'ignoreErrors' }));

interface Saved {
  sessionId: string;
  endedAtIso: string;
  learnerNames?: string[];
  assessment?: unknown;
  snapshot: { notes: { text: string }[] };
}
const saved = (page: Page): Promise<Saved[]> => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]'), KEY);
const full = (page: Page, on: boolean) =>
  page.evaluate((yes) => (yes ? localStorage.setItem('test-full', '1') : localStorage.removeItem('test-full')), on);
const openDebrief = (page: Page) => page.getByRole('button', { name: 'Open debrief →' });

/** The case with rules, ending by itself after two seconds, with a scale. */
async function runToItsEnd(context: BrowserContext, page: Page, device: 'full' | 'with room' = 'with room') {
  const scale = '"assessment":{"subject":"team","levels":[{"id":"met","label":"Met"},{"id":"not-met","label":"Not met"}],"rows":[{"id":"r1","label":"Row one"}]}';
  await context.route('**/_next/static/chunks/**/*.js', async (route) => {
    const response = await route.fetch();
    const body = (await response.text())
      .replaceAll('"ends":[{"outcome":"time","when":{"atScenarioEnd":true}}]', '"ends":[{"outcome":"time","when":{"fact":"elapsedSec","gte":2}}]')
      .replaceAll('{"id":"induction-hypotension"', `{${scale},"id":"induction-hypotension"`);
    await route.fulfill({ response, body });
  });
  await page.goto('/faculty/run/induction-hypotension');
  if (device === 'full') await full(page, true);
  await page.locator('[data-rules="automatic"]').click();
  await page.locator('[data-tour="start"]').click();
  await expect(openDebrief(page)).toBeVisible();
}

async function writeLate(page: Page, note: string) {
  await page.bringToFront();
  await page.getByLabel('New note').fill(note);
  await page.keyboard.press('Enter');
}
async function rateLate(page: Page) {
  await page.getByRole('tab', { name: 'Record', exact: true }).click();
  await page.getByRole('tab', { name: 'Rating scale', exact: true }).click();
  await page.locator('[data-rating-level="met"]').click();
}
async function deleteIt(list: Page) {
  await list.getByLabel(/^More actions for session /).click();
  await list.getByRole('menuitem', { name: 'Delete debrief' }).click();
  await list.getByRole('button', { name: 'Delete debrief', exact: true }).click();
  await expect(list.getByLabel(/^More actions for session /)).toHaveCount(0);
}
async function importOne(list: Page, session: Saved) {
  const buffer = Buffer.from(JSON.stringify({ kind: 'capno-session-export', formatVersion: 1, exportedAtIso: session.endedAtIso, sessions: [session] }));
  await list.locator('input[type=file]').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer });
  await expect(list.getByText('Imported 1 session')).toBeVisible();
}
/** Another learner's, of the day before. */
const another = (of: Saved): Saved => ({
  ...of,
  endedAtIso: new Date(Date.parse(of.endedAtIso) - 86_400_000).toISOString(),
  learnerNames: ['Second Learner'],
  snapshot: { ...of.snapshot, notes: [{ text: 'Of the second learner', t: 0 } as { text: string }] },
});

test('what is written late is not put into another run that has the id by now, and that one is not opened', async ({ context, page }) => {
  await runToItsEnd(context, page);
  const [first] = await saved(page);
  const list = await context.newPage();
  await list.goto('/debrief');

  // Deleted, with nothing in its place.
  await deleteIt(list);
  await writeLate(page, 'Of the first learner');
  await expect(page.getByText(/^Not saved: the case has ended/).first()).toBeVisible();
  await expect(page.getByLabel('New note')).toHaveValue('Of the first learner');
  await openDebrief(page).click();
  await expect(page.getByText(/^The original record of this run/).first()).toBeVisible();
  expect(await saved(page)).toEqual([]);

  // Another in its place.
  await list.bringToFront();
  await importOne(list, another(first));
  const before = await saved(list);
  expect(before.map((s) => [s.sessionId, s.learnerNames])).toEqual([[first.sessionId, ['Second Learner']]]);
  await writeLate(page, 'Of the first learner');
  await rateLate(page);
  await openDebrief(page).click();
  await expect(page.locator('[data-rating-level="met"]')).toHaveAttribute('aria-pressed', 'false');
  await expect(page).toHaveURL(/\/faculty\/run\//);
  await expect(page.getByLabel('New note')).toHaveValue('Of the first learner');
  expect(await saved(page)).toEqual(before);
});

test('one that waits to be saved and another that comes with its id are two records, on every screen', async ({ context, page }) => {
  await runToItsEnd(context, page, 'full');
  await writeLate(page, 'Of the first learner');
  const first: Saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('capno:sessions-unsaved:v1')!)[0].session);
  const list = await context.newPage();
  await list.goto('/debrief');
  await full(list, false);
  await importOne(list, another(first));
  const [other] = await saved(list);
  expect(other.sessionId).toBe(first.sessionId);

  // The run screen is still on the first.
  await writeLate(page, 'Late, of the first learner');
  await expect(page.locator('[data-last-note]')).toContainText('Late, of the first learner');
  await openDebrief(page).click();
  await expect(page).toHaveURL(/\/debrief\/[^/]+$/);
  await expect(page.getByText('This session is not saved on this device')).toBeVisible();
  await expect(page.getByText('Late, of the first learner').first()).toBeVisible();
  await expect(page.getByText('Of the second learner')).toHaveCount(0);
  expect(await saved(page)).toEqual([other]);

  await page.getByRole('button', { name: 'Save again' }).click();
  await expect(page.getByText('This session is not saved on this device')).toHaveCount(0);
  const both = await saved(page);
  expect(both.map((s) => s.snapshot.notes.map((n) => n.text))).toEqual([
    ['Of the first learner', 'Late, of the first learner'],
    ['Of the second learner'],
  ]);
  expect(both[1]).toEqual(other);
});

test('a debrief open while another comes with its id stays on its own session', async ({ context, page }) => {
  await runToItsEnd(context, page, 'full');
  await writeLate(page, 'Of the first learner');
  await openDebrief(page).click();
  await expect(page.getByText('This session is not saved on this device')).toBeVisible();
  await page.getByRole('button', { name: '+ Add note' }).click();
  const draft = page.getByPlaceholder('Add a debrief note');
  await draft.fill('Half written');
  const was = new URL(page.url()).pathname;
  const first: Saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('capno:sessions-unsaved:v1')!)[0].session);
  const list = await context.newPage();
  await list.goto('/debrief');
  await full(list, false);
  await importOne(list, another(first));
  await expect.poll(() => new URL(page.url()).pathname).not.toBe(was);
  await expect(draft).toHaveValue('Half written');
  await draft.press('Enter');
  for (const reloaded of [false, true]) {
    if (reloaded) await page.reload();
    await expect(page.getByText('This session is not saved on this device')).toBeVisible();
    await expect(page.getByText('Of the first learner').first()).toBeVisible();
    await expect(page.getByText('Half written').first()).toBeVisible();
    await expect(page.getByText('Of the second learner')).toHaveCount(0);
  }
});

test('going back to a debrief that got a new id opens it, not the other', async ({ context, page }) => {
  await runToItsEnd(context, page, 'full');
  await writeLate(page, 'Of the first learner');
  await openDebrief(page).click();
  await expect(page.getByText('This session is not saved on this device')).toBeVisible();
  const was = new URL(page.url()).pathname;
  const first: Saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('capno:sessions-unsaved:v1')!)[0].session);
  const list = await context.newPage();
  await list.goto('/debrief');
  await full(list, false);
  await importOne(list, another(first));
  await expect.poll(() => new URL(page.url()).pathname).not.toBe(was);
  const at = new URL(page.url()).pathname;
  await page.bringToFront();
  await page.getByRole('link', { name: 'Run next student' }).first().click();
  await expect(page.locator('[data-tour="start"]')).toBeVisible();
  await page.goBack();
  await expect(page.getByText('Of the first learner').first()).toBeVisible();
  await expect(page.getByText('Of the second learner')).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe(at);
});
