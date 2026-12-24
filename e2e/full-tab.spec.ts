import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * The tab that hosts a run has no room left for one character more, for
 * real: its storage is filled to the browser's own limit. What a station
 * was told is in has to be there after a reload, or the record has to say
 * that it may lack something.
 */
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const feed = (page: Page) => page.locator('[data-feed-line]');

async function give(station: Page, item: string) {
  await station.locator(`[data-item="${item}"]`).click();
  await station.getByRole('button', { name: 'Raise dose' }).click();
  await station.getByTestId('give').click();
}

/** Until not one character more is taken, with the room set aside gone too. */
const fill = (page: Page) =>
  page.evaluate(() => {
    sessionStorage.removeItem('capno:rules-run:room');
    let n = 0;
    for (let size = 4_000_000; size >= 1; size = Math.floor(size / 2)) {
      for (;;) {
        try {
          sessionStorage.setItem(`f${n}`, 'x'.repeat(size));
          n += 1;
        } catch {
          break;
        }
      }
    }
  });

for (const elsewhere of [true, false]) {
  test(`a full tab, ${elsewhere ? 'with' : 'and no'} room elsewhere in the browser: a station's entry ${elsewhere ? 'is there once after a reload' : 'may be missing, and the record says so'}`, async ({ context, page }) => {
    if (!elsewhere) await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined }));
    await page.goto('/faculty/run/induction-hypotension');
    await page.locator('[data-rules="automatic"]').click();
    const [station] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
    await expect(station.getByTestId('station-status')).toHaveText('Waiting to start');
    await page.bringToFront();
    await page.locator('[data-tour="start"]').click();
    await tab(page, 'Learners').click();
    await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('capno:rules-run:v1') ?? '{}').started)).toBe(true);
    await fill(page);

    await station.bringToFront();
    await give(station, 'propofol');
    await expect(station.locator('[data-entry="sent"]')).toHaveCount(1);
    await page.bringToFront();
    await expect(feed(page)).toHaveCount(1);
    const warning = page.getByText(/no room/i);
    if (elsewhere) await expect(warning).toHaveCount(0);
    else await expect(warning.first()).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('resumed')).toBeAttached();
    await tab(page, 'Learners').click();
    await expect(feed(page)).toHaveCount(elsewhere ? 1 : 0);

    // What comes after is taken as ever, and once.
    await station.bringToFront();
    await give(station, 'phenylephrine');
    await page.bringToFront();
    await expect(feed(page)).toHaveCount(elsewhere ? 2 : 1);

    await page.getByRole('button', { name: '■ End session' }).click();
    await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
    await page.waitForURL(/\/debrief\//);
    await expect(page.locator('tr', { hasText: 'Propofol' }).filter({ has: page.getByRole('cell', { name: 'Learners', exact: true }) })).toHaveCount(elsewhere ? 1 : 0);
    await expect(page.locator('[data-record-gap]')).toHaveCount(elsewhere ? 0 : 1);
  });
}

test('a full tab with an unfinished run: asked for the next learner, it is saved whole', async ({ context, page }) => {
  await page.goto('/faculty/run/induction-hypotension');
  await page.locator('[data-rules="automatic"]').click();
  const [station] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
  await expect(station.getByTestId('station-status')).toHaveText('Waiting to start');
  await page.bringToFront();
  await page.locator('[data-tour="start"]').click();
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('capno:rules-run:v1') ?? '{}').started)).toBe(true);
  await fill(page);
  await station.bringToFront();
  await give(station, 'propofol');
  await expect(station.locator('[data-entry="sent"]')).toHaveCount(1);
  await page.bringToFront();
  await page.goto('/faculty/run/laryngospasm-lma');
  await expect(page.getByTestId('unfinished-run')).toContainText('is not finished');
  await page.getByRole('button', { name: 'Save it and start a new session' }).click();
  await expect(page.locator('[data-tour="start"]')).toBeVisible();
  const all = await page.evaluate(() => JSON.parse(localStorage.getItem('capno:sessions:v1') ?? '[]') as { snapshot: { log: { label: string }[] } }[]);
  expect(all).toHaveLength(1);
  expect(all[0].snapshot.log.filter((l) => /propofol/i.test(l.label)).length).toBeGreaterThan(0);
  expect(JSON.stringify(all[0].snapshot.log)).not.toContain('no room to keep');
});

test('a full tab that is duplicated: each comes back after a reload with what was entered in it', async ({ context, page }) => {
  // Where the browser has no locks (a page not over HTTPS), both pages go on.
  await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'locks', { value: undefined }));
  await page.goto('/faculty/run/induction-hypotension');
  await page.locator('[data-rules="automatic"]').click();
  await page.locator('[data-tour="start"]').click();
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('capno:rules-run:v1') ?? '{}').started)).toBe(true);
  await fill(page);
  // As Duplicate does: a page opened by this one begins with a copy of its storage.
  const [second] = await Promise.all([context.waitForEvent('page'), page.evaluate(() => void window.open(location.href))]);
  await expect(second.getByTestId('resumed')).toBeAttached();

  const enter = async (where: Page, item: string) => {
    await where.bringToFront();
    await tab(where, 'Learners').click();
    await give(where, item);
    await expect(feed(where)).toHaveCount(1);
  };
  await enter(page, 'propofol');
  await enter(second, 'phenylephrine');

  for (const [where, item] of [[page, 'Propofol'], [second, 'Phenylephrine']] as const) {
    await where.bringToFront();
    await where.reload();
    await expect(where.getByTestId('resumed')).toBeAttached();
    await tab(where, 'Learners').click();
    await expect(feed(where)).toHaveCount(1);
    await expect(feed(where)).toContainText(item);
  }
});
