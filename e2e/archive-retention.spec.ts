import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * A session leaves the device only when someone deletes it: a device that is
 * full keeps every one it has, and the new ones wait in the tab, without
 * holding up the next learner. The full device is the browser refusing the
 * archive's writes past a set size.
 */

const archiveKey = 'capno:sessions:v1';
const pendingKey = 'capno:sessions-unsaved:v1';

test.use({ serviceWorkers: 'block' });

const limited = (context: BrowserContext) =>
  context.addInitScript((key) => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, value: string) {
      if (this === localStorage && k === key) {
        const limit = sessionStorage.getItem('test-session-budget');
        if (limit !== null && value.length > Number(limit)) throw new DOMException('full', 'QuotaExceededError');
      }
      write.call(this, k, value);
    };
  }, archiveKey);
const budget = (page: Page, limit: number | null) =>
  page.evaluate((n) => (n === null ? sessionStorage.removeItem('test-session-budget') : sessionStorage.setItem('test-session-budget', String(n))), limit);
const savedIds = (page: Page) =>
  page.evaluate((k) => (JSON.parse(localStorage.getItem(k) ?? '[]') as { sessionId: string }[]).map((s) => s.sessionId), archiveKey);
const idOf = (page: Page) => decodeURIComponent(new URL(page.url()).pathname.split('/').pop()!);

async function runAndEnd(page: Page) {
  await page.locator('[data-tour="start"]').click();
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await expect(page).toHaveURL(/\/debrief\/[^/]+$/);
}
/** `count` debriefs, S01 the oldest, made from the one this build saved. */
const fill = (page: Page, count: number) =>
  page.evaluate(
    ({ key, n }) => {
      const template = JSON.parse(localStorage.getItem(key)!)[0];
      const list = Array.from({ length: n }, (_, i) => {
        const sessionId = 'S' + String(n - i).padStart(2, '0');
        return { ...template, sessionId, endedAtIso: new Date(Date.UTC(2026, 0, 1, 0, n - i)).toISOString(), snapshot: { ...template.snapshot, sessionId } };
      });
      localStorage.setItem(key, JSON.stringify(list));
      return JSON.stringify(list).length;
    },
    { key: archiveKey, n: count },
  );
async function deleteDebrief(page: Page, id: string) {
  await page.getByLabel(`More actions for session ${id}`, { exact: true }).click();
  await page.getByRole('menuitem', { name: 'Delete debrief' }).click();
  await page.getByRole('button', { name: 'Delete debrief', exact: true }).click();
}
const row = (page: Page, id: string) => page.getByRole('listitem').filter({ hasText: id });

test('delete one debrief, retain all others and retry only when there is room', async ({ context, page }) => {
  await limited(context);
  await page.goto('/faculty/run/quick-start');
  await runAndEnd(page);
  // Use a record produced by this build, then vary only ids, time and synthetic note length.
  await page.evaluate(({ archiveKey, pendingKey }) => {
    const template = JSON.parse(localStorage.getItem(archiveKey)!)[0];
    const unit = JSON.stringify(template).length;
    function make(i: number, pad = 0) {
      const sessionId = 'S' + String(i).padStart(2, '0');
      const notes = pad ? [{ t: 0, text: 'x'.repeat(pad * unit) }] : [];
      return {
        ...template, sessionId, endedAtIso: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
        snapshot: { ...template.snapshot, sessionId, notes },
      };
    }
    const list = Array.from({ length: 50 }, (_, i) => make(50 - i, i === 0 ? 3 : 0));
    const raw = JSON.stringify(list);
    localStorage.setItem(archiveKey, raw);
    sessionStorage.setItem(pendingKey, JSON.stringify([{ session: make(51, 27), base: null }]));
    sessionStorage.setItem('test-session-budget', String(raw.length));
  }, { archiveKey, pendingKey });

  await page.goto('/debrief');
  const pending = page.getByRole('listitem').filter({ hasText: 'S51' });
  await expect(pending).toContainText('Not saved on this device');
  await deleteDebrief(page, 'S50');
  await expect(page.getByLabel('More actions for session S50', { exact: true })).toHaveCount(0);
  const expected = Array.from({ length: 49 }, (_, i) => 'S' + String(49 - i).padStart(2, '0'));
  expect(await savedIds(page)).toEqual(expected);
  await page.reload();
  await expect(pending).toContainText('Not saved on this device');
  await pending.getByRole('link', { name: 'Open debrief' }).click();
  await page.evaluate(() => sessionStorage.removeItem('test-session-budget'));
  await page.getByRole('button', { name: 'Save again' }).click();
  await expect(page.locator('[data-unsaved]')).toHaveCount(0);
  expect(await savedIds(page)).toEqual(['S51', ...expected]);
});

test('on a full device one learner follows another with nothing to answer, and room made later saves both', async ({ context, page }) => {
  await limited(context);
  await page.goto('/faculty/run/quick-start');
  await runAndEnd(page);
  await budget(page, await fill(page, 12));
  const full = Array.from({ length: 12 }, (_, i) => 'S' + String(12 - i).padStart(2, '0'));

  await page.goto('/faculty/run/quick-start');
  await runAndEnd(page);
  const first = idOf(page);
  await expect(page.getByText('This session is not saved on this device')).toBeVisible();
  // Straight to the next learner: no question, nothing to dismiss.
  await page.getByRole('link', { name: 'Run next student' }).first().click();
  await expect(page.locator('[data-tour="start"]')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await runAndEnd(page);
  const second = idOf(page);
  expect(await savedIds(page)).toEqual(full);

  await page.goto('/debrief');
  await expect(row(page, first)).toContainText('Not saved on this device');
  await expect(row(page, second)).toContainText('Not saved on this device');
  await deleteDebrief(page, 'S01');
  await expect(row(page, 'S01')).toHaveCount(0);
  await deleteDebrief(page, 'S02');
  await expect(row(page, 'S02')).toHaveCount(0);
  await deleteDebrief(page, 'S03');
  await expect(row(page, first)).not.toContainText('Not saved');
  await expect(row(page, second)).not.toContainText('Not saved');
  expect(await savedIds(page)).toEqual([second, first, ...full.slice(0, 9)]);
});

test('from 50 debriefs on the page suggests a backup, and a deletion the browser refuses is said', async ({ context, page }) => {
  await limited(context);
  await page.goto('/faculty/run/quick-start');
  await runAndEnd(page);
  await fill(page, 49);
  await page.goto('/debrief');
  await expect(row(page, 'S49')).toBeVisible();
  await expect(page.getByTestId('backup-reminder')).toHaveCount(0);
  await fill(page, 51);
  await page.reload();
  await expect(page.getByTestId('backup-reminder')).toContainText('51 debriefs are saved on this device');
  await budget(page, 0);
  await deleteDebrief(page, 'S51');
  await expect(page.getByText(/^Not deleted: this browser refused/)).toBeVisible();
  await expect(row(page, 'S51')).toBeVisible();
  expect(await savedIds(page)).toHaveLength(51);
});

test('saved debriefs that cannot be read are not taken for none, nor written over; only the instructor starts again', async ({ page }) => {
  await page.goto('/debrief');
  await page.evaluate((key) => localStorage.setItem(key, '[broken'), archiveKey);
  await page.reload();
  await expect(page.getByText('The debriefs saved on this device cannot be read')).toBeVisible();
  await expect(page.getByText('No debriefs yet.')).toHaveCount(0);
  await page.goto('/faculty/run/quick-start');
  await runAndEnd(page);
  await expect(page.getByText('This session is not saved on this device')).toBeVisible();
  await expect(page.locator('[data-unsaved]')).toContainText('cannot be read');
  await expect(page.locator('[data-unsaved]')).not.toContainText('To make room');
  const id = idOf(page);
  expect(await page.evaluate((key) => localStorage.getItem(key), archiveKey)).toBe('[broken');

  await page.goto('/debrief/ZZZZ');
  await expect(page.getByText('This debrief cannot be read.')).toBeVisible();
  await page.goto('/debrief');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download the file' }).click();
  expect((await download).suggestedFilename()).toMatch(/^capno-unreadable-/);
  await page.getByRole('button', { name: 'Delete and start again' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  expect(await page.evaluate((key) => localStorage.getItem(key), archiveKey)).toBe('[broken');
  await page.getByRole('button', { name: 'Delete and start again' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete and start again' }).click();
  await expect(page.getByText('The debriefs saved on this device cannot be read')).toHaveCount(0);
  await expect(row(page, id)).not.toContainText('Not saved');
  expect(await savedIds(page)).toEqual([id]);
});

for (const waiting of [true, false]) {
  test(`closing the tab ${waiting ? 'asks first while a session waits in it' : 'asks nothing when every session is saved'}`, async ({ context, page }) => {
    await limited(context);
    await page.goto('/faculty/run/quick-start');
    if (waiting) await budget(page, 0);
    await runAndEnd(page);
    await expect(page.locator('[data-unsaved]')).toHaveCount(waiting ? 1 : 0);
    // Outside the instructor's pages too: any page can be the one in the tab.
    await page.goto('/student');
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    const asked: string[] = [];
    page.on('dialog', (dialog) => {
      asked.push(dialog.type());
      void dialog.accept();
    });
    const closed = page.waitForEvent('close');
    await page.close({ runBeforeUnload: true });
    await closed;
    expect(asked).toEqual(waiting ? ['beforeunload'] : []);
  });
}

test('a run duplicated with its tab and ended in both is two records, each with its own notes', async ({ context, page }) => {
  // Where the browser has no locks (a page not over HTTPS), both pages go on.
  await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'locks', { value: undefined }));
  await page.goto('/faculty/run/induction-hypotension');
  await page.locator('[data-rules="automatic"]').click();
  await page.locator('[data-tour="start"]').click();
  await expect
    .poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('capno:rules-run:v1') ?? '{}').started))
    .toBe(true);
  // A window a page opens has a copy of its tab's storage, as a duplicate has.
  const opened = context.waitForEvent('page');
  await page.evaluate(() => void window.open(location.href));
  const copy = await opened;
  await expect(copy.getByTestId('resumed')).toBeVisible();
  const end = async (tab: Page, note: string) => {
    await tab.bringToFront();
    await tab.getByLabel('New note').fill(note);
    await tab.keyboard.press('Enter');
    await expect(tab.locator('[data-last-note]')).toContainText(note);
    await tab.getByRole('button', { name: '■ End session' }).click();
    await tab.getByRole('button', { name: 'Confirm end → debrief' }).click();
    await expect(tab).toHaveURL(/\/debrief\/[^/]+$/);
    await expect(tab.getByText(note).first()).toBeVisible();
    return idOf(tab);
  };
  const first = await end(page, 'Note in the first tab');
  const second = await end(copy, 'Note in the copy');
  expect(second).not.toBe(first);
  expect((await savedIds(page)).sort()).toEqual([first, second].sort());
  await page.reload();
  await expect(page.getByText('Note in the first tab').first()).toBeVisible();
  await expect(page.getByText('Note in the copy')).toHaveCount(0);
});

test('a session under the old storage name with the id of another is listed beside it, and opens', async ({ page }) => {
  await page.goto('/faculty/run/quick-start');
  await runAndEnd(page);
  await page.evaluate((key) => {
    const old = JSON.parse(localStorage.getItem(key)!)[0];
    old.endedAtIso = '2022-01-01T00:00:00.000Z';
    old.snapshot.notes = [{ t: 0, text: 'Earlier record' }];
    localStorage.setItem('labsim:sessions:v1', JSON.stringify([old]));
  }, archiveKey);
  const id = idOf(page);
  await page.goto('/debrief');
  await expect(page.getByRole('link', { name: 'Open debrief' })).toHaveCount(2);
  const ids = await savedIds(page);
  expect(ids).toHaveLength(2);
  expect(ids[0]).toBe(id);
  await page.goto(`/debrief/${ids[1]}`);
  await expect(page.getByText('Earlier record').first()).toBeVisible();
});
