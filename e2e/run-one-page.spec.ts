import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * A tab that is duplicated has a copy of the run it hosts. One page runs it,
 * the other says so, and somebody can move it there.
 */
const KEY = 'capno:rules-run:v1';
const calls = (page: Page) => page.evaluate((key) => (sessionStorage.getItem(key)?.match(/call_help/g) ?? []).length, KEY);
const records = (page: Page) =>
  page.evaluate(() => (JSON.parse(localStorage.getItem('capno:sessions:v1') ?? '[]') as unknown[]).map((s) => JSON.stringify(s)));
const elsewhere = (page: Page) => page.getByTestId('run-elsewhere');
/** As the browser duplicates a tab: with a copy of what it keeps. */
async function duplicate(context: BrowserContext, page: Page): Promise<Page> {
  const [copy] = await Promise.all([context.waitForEvent('page'), page.evaluate(() => void window.open(location.href))]);
  return copy;
}

/** A run under way with a learner station in a window of its own. */
async function begin(context: BrowserContext, page: Page): Promise<Page> {
  await page.goto('/faculty/run/induction-hypotension');
  await page.locator('[data-rules="automatic"]').click();
  const [station] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').first().click()]);
  await expect(station.getByTestId('station-patient')).toBeVisible();
  await page.bringToFront();
  await page.locator('[data-tour="start"]').click();
  await expect(station.getByTestId('station-status')).toHaveText('Running');
  await page.getByLabel('New note').fill('Before the move');
  await page.keyboard.press('Enter');
  return station;
}

/** Cut a window off from the others, or put it back. */
const cutOff = (page: Page, off: boolean) =>
  page.evaluate((out) => {
    const held = window as unknown as { posts?: typeof BroadcastChannel.prototype.postMessage };
    held.posts ??= BroadcastChannel.prototype.postMessage;
    BroadcastChannel.prototype.postMessage = out ? () => undefined : held.posts;
  }, off);

async function end(page: Page) {
  await page.bringToFront();
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await expect(page.getByRole('button', { name: 'Start debrief' })).toBeVisible();
}

test('a duplicated run screen runs nothing, and the run can be moved there and back', async ({ context, page }) => {
  const station = await begin(context, page);
  const copy = await duplicate(context, page);
  await expect(elsewhere(copy)).toContainText('open on another page');
  await station.bringToFront();
  await station.getByTestId('call-help').click();
  await expect.poll(() => calls(page)).toBe(1);
  expect(await calls(copy)).toBe(0);

  await copy.bringToFront();
  await copy.getByRole('button', { name: 'Move it here' }).click();
  await expect(copy.getByRole('button', { name: '■ End session' })).toBeVisible();
  await expect(copy.getByText('Before the move').first()).toBeAttached();
  await expect(elsewhere(page)).toContainText('moved to another page');
  expect(await calls(copy)).toBe(1);

  // Reloaded, each stays what it is: the first has nothing old to bring back.
  await copy.reload();
  await expect(copy.getByRole('button', { name: '■ End session' })).toBeVisible();

  await page.bringToFront();
  await page.getByRole('button', { name: 'Move it back here' }).click();
  await expect(page.getByRole('button', { name: '■ End session' })).toBeVisible();
  await expect(elsewhere(copy)).toBeVisible();
  await end(page);
  const kept = await records(page);
  expect(kept).toHaveLength(1);
  expect(kept[0]).toContain('Before the move');
  expect(kept[0]).toContain('call_help');

  // The copy learns that it is over, also after a reload, and starts no second record.
  await copy.bringToFront();
  await copy.getByRole('button', { name: 'Move it back here' }).click();
  await expect(elsewhere(copy)).toContainText('This session has ended');
  await copy.getByRole('button', { name: 'Start another session here' }).click();
  await expect(copy.locator('[data-tour="start"]')).toBeVisible();
  expect(await records(page)).toHaveLength(1);
});

test('a copy does not take up an old run by itself when the page that ran it has gone', async ({ context, page }) => {
  await begin(context, page);
  const copy = await duplicate(context, page);
  await expect(elsewhere(copy)).toBeVisible();
  await end(page);
  await copy.bringToFront();
  await copy.reload();
  await expect(elsewhere(copy)).toContainText('This session has ended');
  expect(await records(page)).toHaveLength(1);
});

test('the page that ran it closed, the copy says where it stands and goes on only when told to', async ({ context, page }) => {
  await begin(context, page);
  const copy = await duplicate(context, page);
  await expect(elsewhere(copy)).toBeVisible();
  await page.close({ runBeforeUnload: false });
  await copy.getByRole('button', { name: 'Move it here' }).click();
  await expect(elsewhere(copy)).toContainText('No page is running this session now');
  await copy.getByRole('button', { name: /^Go on from/ }).click();
  await expect(copy.getByRole('button', { name: '■ End session' })).toBeVisible();
});

test('a copy told that it may go on does not, once another has gone on and ended', async ({ context, page }) => {
  await begin(context, page);
  const copy = await duplicate(context, page);
  const third = await duplicate(context, page);
  await expect(elsewhere(copy)).toBeVisible();
  await expect(elsewhere(third)).toBeVisible();
  await page.close({ runBeforeUnload: false });
  for (const other of [copy, third]) {
    await other.bringToFront();
    await other.getByRole('button', { name: 'Move it here' }).click();
    await expect(other.getByRole('button', { name: /^Go on from/ })).toBeVisible();
  }
  await third.getByRole('button', { name: /^Go on from/ }).click();
  await end(third);
  await third.close({ runBeforeUnload: false });
  await copy.bringToFront();
  await copy.getByRole('button', { name: /^Go on from/ }).click();
  await expect(elsewhere(copy)).toContainText('This session has ended');
  expect(await records(copy)).toHaveLength(1);
});

test('a page that cannot answer keeps the run', async ({ context, page }) => {
  await begin(context, page);
  const copy = await duplicate(context, page);
  await expect(elsewhere(copy)).toBeVisible();
  // As a page that hangs: it hears nothing said on the run's line.
  await copy.evaluate(() => {
    BroadcastChannel.prototype.postMessage = () => {};
  });
  await copy.getByRole('button', { name: 'Move it here' }).click();
  await expect(elsewhere(copy).getByRole('alert')).toContainText('did not answer');
  await expect(page.getByRole('button', { name: '■ End session' })).toBeVisible();
});

test('a session that is ending finishes where End was pressed, and is not moved', async ({ context, page }) => {
  const station = await begin(context, page);
  const copy = await duplicate(context, page);
  const third = await duplicate(context, page);
  await expect(elsewhere(copy)).toBeVisible();
  await expect(elsewhere(third)).toBeVisible();
  // An entry the station has begun and cannot send for now: End waits for it.
  await station.bringToFront();
  await station.locator('[data-item="propofol"]').click();
  await station.getByRole('button', { name: 'Raise dose' }).click();
  await station.getByTestId('give').click();
  await expect(station.locator('[data-entry="held"]')).toHaveCount(1);
  await cutOff(station, true);
  await page.bringToFront();
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await expect(page.locator('[data-entry-missing]')).toBeVisible();
  for (const other of [copy, third]) {
    await other.bringToFront();
    await other.getByRole('button', { name: 'Move it here' }).click();
    await expect(elsewhere(other).getByRole('alert')).toContainText('the session is ending');
  }
  expect(await records(page)).toHaveLength(0);

  // The entry comes: the page that was ending makes the one record, with it.
  await station.bringToFront();
  await cutOff(station, false);
  await page.bringToFront();
  await expect(page).toHaveURL(/\/debrief\//);
  const kept = await records(page);
  expect(kept).toHaveLength(1);
  expect(kept[0]).toContain('Propofol');
  for (const other of [copy, third]) {
    await other.bringToFront();
    await other.getByRole('button', { name: 'Move it here' }).click();
    await expect(elsewhere(other)).toContainText('This session has ended');
  }
  expect(await records(page)).toHaveLength(1);
});

test('a duplicated room screen runs nothing and names no case', async ({ context, page }) => {
  await page.goto('/room/induction-hypotension');
  await page.getByRole('button', { name: /start/i }).first().click();
  await expect.poll(() => page.evaluate((key) => JSON.parse(sessionStorage.getItem(key) ?? '{}').started, KEY)).toBe(true);
  const copy = await duplicate(context, page);
  await expect(elsewhere(copy)).toContainText('open on another page');
  await expect(copy.getByText(/hypotension/i)).toHaveCount(0);
  await copy.getByRole('button', { name: 'Move it here' }).click();
  await expect(elsewhere(copy)).toHaveCount(0);
  await expect(elsewhere(page)).toContainText('moved to another page');
});

test('a duplicated tab opens another case at once, and the first run goes on', async ({ context, page }) => {
  await begin(context, page);
  const copy = await duplicate(context, page);
  await expect(elsewhere(copy)).toBeVisible();
  await copy.goto('/faculty/run/anaphylaxis');
  await expect(copy.locator('[data-tour="start"]')).toBeVisible();
  await expect(copy.getByTestId('unfinished-run')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '■ End session' })).toBeVisible();
  expect(await records(page)).toHaveLength(0);
});

const SAVED_KEY = 'capno:custom-scenarios:v1';
const savedCase = (summary: string) =>
  JSON.stringify([
    {
      id: 'saved-case',
      versions: [
        {
          savedAtIso: '2026-01-01T00:00:00.000Z',
          scenario: {
            ...JSON.parse(readFileSync(join(__dirname, '..', 'src/scenarios/laryngospasm-lma.json'), 'utf8')),
            id: 'saved-case',
            summary,
            assessment: {
              subject: 'team',
              levels: [
                { id: 'met', label: 'Met' },
                { id: 'not-met', label: 'Not met' },
              ],
              rows: [{ id: 'r1', label: 'Row one' }],
            },
          },
        },
      ],
    },
  ]);
const save = (page: Page, summary: string) => page.evaluate(([at, saved]) => localStorage.setItem(at, saved), [SAVED_KEY, savedCase(summary)]);

/** A run of a case saved in this browser, and a duplicate of its tab. It has
 *  no rules: with a learner station its run is one that is kept. */
async function beginSaved(context: BrowserContext, page: Page): Promise<Page> {
  await page.goto('/');
  await save(page, 'As it began.');
  await page.goto('/faculty/run/saved-case');
  await page.locator('[data-station="on"]').click();
  await page.locator('[data-tour="start"]').click();
  await page.getByLabel('New note').fill('Before the move');
  await page.keyboard.press('Enter');
  const copy = await duplicate(context, page);
  await expect(elsewhere(copy)).toBeVisible();
  return copy;
}

test('the ratings made so far go with the run, into its record', async ({ context, page }) => {
  const copy = await beginSaved(context, page);
  // Rated after the copy was made, so it can only have come with the move.
  await page.bringToFront();
  await page.getByRole('tab', { name: 'Record', exact: true }).click();
  await page.getByRole('tab', { name: 'Rating scale', exact: true }).click();
  await page.locator('[data-rating-level="met"]').click();
  await copy.bringToFront();
  await copy.getByRole('button', { name: 'Move it here' }).click();
  await end(copy);
  const kept = await records(copy);
  expect(kept).toHaveLength(1);
  expect(kept[0]).toContain('Before the move');
  expect(JSON.parse(kept[0]).assessment.ratings).toMatchObject([{ rowId: 'r1', levelId: 'met' }]);
});

for (const where of ['on every page', 'on the page it is moved to'] as const) {
  test(`a run whose case has changed ${where} is not moved, and nothing of it is lost`, async ({ context, page }) => {
    const copy = await beginSaved(context, page);
    if (where === 'on every page') await save(page, 'Edited while it ran.');
    else
      await copy.evaluate(
        ([at, saved]) => {
          const read = Storage.prototype.getItem;
          Storage.prototype.getItem = function (key: string) {
            return key === at ? saved : read.call(this, key);
          };
        },
        [SAVED_KEY, savedCase('Another version.')],
      );
    await copy.getByRole('button', { name: 'Move it here' }).click();
    await expect(elsewhere(copy).getByRole('alert')).toContainText('has changed since');
    await end(page);
    const kept = await records(page);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toContain('Before the move');
  });
}

const RATINGS_KEY = 'capno:assessment:v1';
const rateAs = async (page: Page, level: 'met' | 'not-met') => {
  await page.bringToFront();
  await page.getByRole('tab', { name: 'Record', exact: true }).click();
  await page.getByRole('tab', { name: 'Rating scale', exact: true }).click();
  await page.locator(`[data-rating-level="${level}"]`).click();
  await expect.poll(() => page.evaluate((key) => sessionStorage.getItem(key), RATINGS_KEY)).toContain(`"${level}"`);
};
/** Take the tab's room up to its last `spare` characters. */
const fillTab = (page: Page, key: string, spare: number) =>
  page.evaluate(([at, left]) => {
    let [fits, not] = [0, 9 * 1024 * 1024];
    while (fits + 1 < not) {
      const next = (fits + not) >>> 1;
      try {
        sessionStorage.setItem(at as string, '.'.repeat(next));
        fits = next;
      } catch {
        not = next;
      }
    }
    sessionStorage.setItem(at as string, '.'.repeat(Math.max(0, fits - (left as number))));
  }, [key, spare] as const);

test('moved into a tab with no room, the ratings are kept there over a reload', async ({ context, page }) => {
  await page.goto('/');
  // Too full for the room a run sets aside, so there is none to give up.
  await fillTab(page, 'test:before', 16_000);
  const copy = await beginSaved(context, page);
  await rateAs(page, 'met');
  await fillTab(copy, 'test:full', 0);
  await copy.bringToFront();
  await copy.getByRole('button', { name: 'Move it here' }).click();
  await expect(elsewhere(page)).toContainText('moved to another page');
  await copy.evaluate(() => ['test:before', 'test:full'].forEach((key) => sessionStorage.removeItem(key)));
  await copy.reload();
  await end(copy);
  const kept = await records(copy);
  expect(kept).toHaveLength(1);
  expect(kept[0]).toContain('Before the move');
  expect(JSON.parse(kept[0]).assessment.ratings).toMatchObject([{ rowId: 'r1', levelId: 'met' }]);
});

test('a tab that cannot keep the ratings does not take the run, and keeps no earlier ones', async ({ context, page }) => {
  const first = await beginSaved(context, page);
  await first.close();
  await rateAs(page, 'not-met');
  const copy = await duplicate(context, page);
  await expect(elsewhere(copy)).toBeVisible();
  await rateAs(page, 'met');
  await copy.evaluate((refused) => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === refused) throw new DOMException('full', 'QuotaExceededError');
      write.call(this, key, value);
    };
  }, RATINGS_KEY);
  await copy.bringToFront();
  await copy.getByRole('button', { name: 'Move it here' }).click();
  await expect(elsewhere(copy).getByRole('alert')).toContainText('no room');
  expect(await copy.evaluate((key) => sessionStorage.getItem(key), RATINGS_KEY)).toBeNull();
  await end(page);
  const kept = await records(page);
  expect(kept).toHaveLength(1);
  expect(JSON.parse(kept[0]).assessment.ratings).toMatchObject([{ rowId: 'r1', levelId: 'met' }]);
});

for (const other of [false, true]) {
  test(`a draft of ${other ? 'another' : 'the same'} case is tried in a copied tab, and the run and the copy stay as they were`, async ({ context, page }) => {
    await begin(context, page);
    await expect.poll(() => page.evaluate((key) => sessionStorage.getItem(key), KEY)).toContain('Before the move');
    const id = other ? 'laryngospasm-lma' : 'induction-hypotension';
    const [copy] = await Promise.all([context.waitForEvent('page'), page.evaluate((to) => void window.open(to), `/editor?id=${id}`)]);
    await copy.getByLabel('Title', { exact: true }).fill('A draft that is being tried');
    const held = await copy.evaluate((key) => sessionStorage.getItem(key), KEY);
    expect(held).toContain('Before the move');
    await copy.getByTestId('try-it').click();
    await expect(copy.getByTestId('try-banner')).toBeVisible();
    await copy.locator('[data-tour="start"]').click();
    await expect(copy.getByRole('button', { name: '■ End the try' })).toBeVisible();
    // Longer than a page waits to be let go of a run.
    await copy.waitForTimeout(1500);
    await expect(elsewhere(copy)).toHaveCount(0);
    expect(await copy.evaluate((key) => sessionStorage.getItem(key), KEY)).toBe(held);
    await copy.getByRole('button', { name: '■ End the try' }).click();
    await copy.getByRole('button', { name: 'Confirm end → editor' }).click();
    await expect(copy.getByLabel('Title', { exact: true })).toHaveValue('A draft that is being tried');
    expect(await records(copy)).toHaveLength(0);
    await end(page);
    expect(await records(page)).toHaveLength(1);
  });
}
