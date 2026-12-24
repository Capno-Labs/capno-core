import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * A rating changed in a tab with no room must not come back after a reload
 * as what it was before the change.
 */
const levels = [
  { id: 'met', label: 'Met' },
  { id: 'not-met', label: 'Not met' },
];
const rows = ['r1', 'r2'].map((id) => ({ id, label: `Row ${id}` }));
const scenario = {
  ...JSON.parse(readFileSync(join(__dirname, '..', 'src/scenarios/laryngospasm-lma.json'), 'utf8')),
  id: 'saved-case',
  assessment: { subject: 'team', levels, rows },
};

/** Take the tab's room, all but `spare` characters of it. */
const fill = (page: Page, key: string, spare = 0) =>
  page.evaluate(
    ([at, left]) => {
      let [fits, not] = [0, 9 * 1024 * 1024];
      while (fits + 1 < not) {
        const next = (fits + not) >>> 1;
        try {
          sessionStorage.setItem(at, '.'.repeat(next));
          fits = next;
        } catch {
          not = next;
        }
      }
      sessionStorage.setItem(at, '.'.repeat(Math.max(0, fits - left)));
    },
    [key, spare] as [string, number],
  );
const empty = (page: Page) =>
  page.evaluate(() => Object.keys(sessionStorage).filter((key) => key.startsWith('test:')).forEach((key) => sessionStorage.removeItem(key)));
const level = (page: Page, row: string, id: string) => page.locator(`[data-rating-row="${row}"] [data-rating-level="${id}"]`);
/** A rated row is folded to its name and its level; one not rated stands open. */
const folded = (page: Page, row: string) => page.locator(`[data-rating-row="${row}"]`).getByRole('button', { name: /^Change rating/ });
const warning = (page: Page) => page.locator('[data-ratings-warning]');

async function openScale(page: Page) {
  await page.getByRole('tab', { name: 'Record', exact: true }).click();
  await page.getByRole('tab', { name: 'Rating scale', exact: true }).click();
}

/** A run under way on its rating scale, `crowded` so that no room was set aside for it. */
async function begin(page: Page, crowded: boolean, start = true) {
  await page.goto('/');
  await page.evaluate(
    (s) => localStorage.setItem('capno:custom-scenarios:v1', JSON.stringify([{ id: s.id, versions: [{ savedAtIso: '2026-01-01T00:00:00.000Z', scenario: s }] }])),
    scenario,
  );
  if (crowded) await fill(page, 'test:before', 16_000);
  await page.goto('/faculty/run/saved-case');
  await page.locator('[data-station="on"]').click();
  if (!start) return;
  await page.locator('[data-tour="start"]').click();
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('capno:rules-run:v1') ?? '{}').started)).toBe(true);
  await openScale(page);
}

/** More than the few characters a full tab can still make room for: who rates. */
async function overflow(page: Page) {
  const rater = page.getByPlaceholder('Your name (optional)');
  await rater.fill('A rater whose name is longer than what is left');
  await rater.press('Enter');
}

async function endedWith(page: Page): Promise<Record<string, string>> {
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await expect(page.getByRole('button', { name: 'Start debrief' })).toBeVisible();
  const all = await page.evaluate(() => JSON.parse(localStorage.getItem('capno:sessions:v1') ?? '[]'));
  expect(all).toHaveLength(1);
  return Object.fromEntries((all[0].assessment?.ratings ?? []).map((r: { rowId: string; levelId: string }) => [r.rowId, r.levelId]));
}

test('in a tab that has become full, a changed rating and a first one are kept over a reload', async ({ page }) => {
  await begin(page, false);
  await level(page, 'r1', 'met').click();
  await fill(page, 'test:full');
  await level(page, 'r1', 'not-met').click();
  await level(page, 'r2', 'met').click();
  await expect(warning(page)).toHaveCount(0);
  await page.reload();
  await openScale(page);
  await expect(folded(page, 'r1')).toContainText('Not met');
  await expect(warning(page)).toHaveCount(0);
  expect(await endedWith(page)).toEqual({ r1: 'not-met', r2: 'met' });
});

for (const roomBack of [true, false]) {
  test(`with no room at all the page says so, and ${roomBack ? 'keeps the change if there is room as it is left' : 'the old rating does not come back'}`, async ({ page }) => {
    await begin(page, true);
    await level(page, 'r1', 'met').click();
    await level(page, 'r2', 'met').click();
    await expect(warning(page)).toHaveCount(0);
    await fill(page, 'test:full');
    await overflow(page);
    await level(page, 'r1', 'not-met').click();
    await expect(warning(page)).toContainText('If the page is reloaded');
    if (roomBack) await empty(page);
    await page.reload();
    await openScale(page);
    await expect(folded(page, 'r2')).toContainText('Met');
    if (roomBack) {
      await expect(folded(page, 'r1')).toContainText('Not met');
      await expect(warning(page)).toHaveCount(0);
    } else {
      await expect(level(page, 'r1', 'met')).toHaveAttribute('aria-pressed', 'false');
      await expect(warning(page)).toContainText('may have been lost when the page was reloaded');
    }
    await empty(page);
    expect(await endedWith(page)).toEqual(roomBack ? { r1: 'not-met', r2: 'met' } : { r2: 'met' });
  });
}

test('with no room at all, ending without a reload saves the change', async ({ page }) => {
  await begin(page, true);
  await level(page, 'r1', 'met').click();
  await fill(page, 'test:full');
  await overflow(page);
  await level(page, 'r1', 'not-met').click();
  await expect(warning(page)).toBeVisible();
  expect(await endedWith(page)).toEqual({ r1: 'not-met' });
});

test('in a full tab a change of a few letters is still kept', async ({ page }) => {
  await begin(page, true);
  await level(page, 'r1', 'met').click();
  await fill(page, 'test:full');
  await level(page, 'r1', 'not-met').click();
  await expect(warning(page)).toHaveCount(0);
  await page.reload();
  await openScale(page);
  await expect(folded(page, 'r1')).toContainText('Not met');
  await expect(warning(page)).toHaveCount(0);
  expect(await endedWith(page)).toEqual({ r1: 'not-met' });
});

test('the first rating of all, in a crowded tab that has since become full, is kept over a reload', async ({ page }) => {
  await begin(page, true);
  await fill(page, 'test:full');
  await level(page, 'r1', 'not-met').click();
  await page.reload();
  await openScale(page);
  await expect(folded(page, 'r1')).toContainText('Not met');
  await expect(warning(page)).toHaveCount(0);
  expect(await endedWith(page)).toEqual({ r1: 'not-met' });
});

test('where not even a word fits, a run brought back says that ratings may be lost', async ({ page }) => {
  await page.addInitScript(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === 'capno:assessment:v1') throw new DOMException('full', 'QuotaExceededError');
      write.call(this, key, value);
    };
  });
  await begin(page, false);
  await expect(warning(page)).toHaveCount(0);
  await level(page, 'r1', 'not-met').click();
  await expect(warning(page)).toContainText('If the page is reloaded');
  await page.reload();
  await openScale(page);
  await expect(warning(page)).toContainText('may have been lost when the page was reloaded');
  expect(await endedWith(page)).toEqual({});
});

test('a scale nobody touched says nothing after a reload', async ({ page }) => {
  await begin(page, true);
  await fill(page, 'test:full');
  await page.reload();
  await openScale(page);
  await expect(level(page, 'r1', 'met')).toHaveAttribute('aria-pressed', 'false');
  await expect(warning(page)).toHaveCount(0);
});

test('ratings kept by an earlier version of the app stand when a later one does not fit', async ({ page }) => {
  await begin(page, true);
  await level(page, 'r1', 'met').click();
  // As that version wrote them, with no room to spare.
  await page.evaluate((key) => {
    const { sessionId, record } = JSON.parse(sessionStorage.getItem(key)!);
    sessionStorage.setItem(key, JSON.stringify({ sessionId, record }));
  }, 'capno:assessment:v1');
  await fill(page, 'test:full');
  await page.reload();
  await openScale(page);
  await level(page, 'r2', 'not-met').click();
  await expect(warning(page)).toContainText('If the page is reloaded');
  await page.reload();
  await openScale(page);
  await expect(folded(page, 'r1')).toContainText('Met');
  await expect(warning(page)).toContainText('may have been lost when the page was reloaded');
  expect(await endedWith(page)).toEqual({ r1: 'met' });
});

test('where the tab stops taking ratings, a new one does not cost those kept before', async ({ page }) => {
  await begin(page, false);
  await level(page, 'r1', 'met').click();
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('refused', 'QuotaExceededError');
    };
  });
  await level(page, 'r2', 'not-met').click();
  await expect(warning(page)).toContainText('The latest changes here');
  await page.reload();
  await openScale(page);
  await expect(folded(page, 'r1')).toContainText('Met');
  await expect(level(page, 'r2', 'not-met')).toHaveAttribute('aria-pressed', 'false');
  await expect(warning(page)).toContainText('may have been lost when the page was reloaded');
  // It is not lost sight of with the next one kept.
  await level(page, 'r2', 'not-met').click();
  await expect(warning(page)).toContainText('may have been lost when the page was reloaded');
  expect(await endedWith(page)).toEqual({ r1: 'met', r2: 'not-met' });
});

for (const again of [false, true]) {
  test(`where the tab stops taking ratings, the one before a change does not come back${again ? ', also when it takes them again' : ''}`, async ({ page }) => {
    // Refused from when the test says so; over a reload only if it is to last.
    await page.addInitScript((lasts) => {
      const write = Storage.prototype.setItem;
      const refusing = () => (window as { refuse?: boolean }).refuse || (lasts && sessionStorage.getItem('test:refuse'));
      Storage.prototype.setItem = function (key: string, value: string) {
        if (key === 'capno:assessment:v1' && refusing()) throw new DOMException('refused', 'QuotaExceededError');
        write.call(this, key, value);
      };
    }, !again);
    await begin(page, false);
    await level(page, 'r1', 'met').click();
    await page.evaluate(() => {
      (window as { refuse?: boolean }).refuse = true;
      sessionStorage.setItem('test:refuse', '1');
    });
    await level(page, 'r1', 'not-met').click();
    await expect(warning(page)).toContainText('all of it is lost');
    await page.reload();
    await openScale(page);
    await expect(level(page, 'r1', 'met')).toHaveAttribute('aria-pressed', 'false');
    await expect(warning(page)).toContainText('may have been lost when the page was reloaded');
    expect(await endedWith(page)).toEqual({});
  });
}

test('a run reloaded before its start, and then started, says nothing of ratings lost', async ({ page }) => {
  await begin(page, false, false);
  await page.getByLabel('New note').fill('Before the start');
  await page.keyboard.press('Enter');
  await page.reload();
  await expect(page.getByTestId('resumed')).toBeAttached();
  await page.locator('[data-tour="start"]').click();
  await openScale(page);
  await expect(level(page, 'r1', 'met')).toHaveAttribute('aria-pressed', 'false');
  await expect(warning(page)).toHaveCount(0);
});

/** A duplicate of the tab, which offers to take the run. */
async function duplicate(context: BrowserContext, page: Page): Promise<Page> {
  const [copy] = await Promise.all([context.waitForEvent('page'), page.evaluate(() => void window.open(location.href))]);
  await expect(copy.getByTestId('run-elsewhere')).toBeVisible();
  return copy;
}
const held = (page: Page) =>
  page.evaluate(() => [sessionStorage.getItem('capno:assessment:v1'), sessionStorage.getItem('capno:assessment:whole:v1')]);

test('a rating the first tab had no room for goes with the run, and nothing of it is left behind', async ({ context, page }) => {
  await begin(page, true);
  await level(page, 'r1', 'met').click();
  const copy = await duplicate(context, page);
  await empty(copy);
  await fill(page, 'test:full');
  await overflow(page);
  await level(page, 'r1', 'not-met').click();
  await expect(warning(page)).toContainText('If the page is reloaded');
  await copy.bringToFront();
  await copy.getByRole('button', { name: 'Move it here' }).click();
  await openScale(copy);
  await expect(folded(copy, 'r1')).toContainText('Not met');
  await expect(warning(copy)).toHaveCount(0);
  // The first page has none of them, and puts none back as it is left.
  await expect(page.getByTestId('run-elsewhere')).toBeVisible();
  await empty(page);
  await page.reload();
  expect(await held(page)).toEqual([null, null]);
  await copy.reload();
  await openScale(copy);
  await expect(folded(copy, 'r1')).toContainText('Not met');
  await expect(warning(copy)).toHaveCount(0);
  expect(await endedWith(copy)).toEqual({ r1: 'not-met' });
});

test('that ratings were lost is still said where the run is moved to', async ({ context, page }) => {
  await begin(page, true);
  await level(page, 'r1', 'met').click();
  await fill(page, 'test:full');
  await overflow(page);
  await level(page, 'r1', 'not-met').click();
  await page.reload();
  await openScale(page);
  await expect(warning(page)).toContainText('may have been lost when the page was reloaded');
  await empty(page);
  const copy = await duplicate(context, page);
  await copy.getByRole('button', { name: 'Move it here' }).click();
  await openScale(copy);
  await expect(warning(copy)).toContainText('may have been lost when the page was reloaded');
  await copy.reload();
  await openScale(copy);
  await expect(warning(copy)).toContainText('may have been lost when the page was reloaded');
});

test('a try of a draft takes no room for ratings, keeps none, and warns of nothing', async ({ context, page }) => {
  await begin(page, false);
  await level(page, 'r1', 'met').click();
  const [copy] = await Promise.all([context.waitForEvent('page'), page.evaluate(() => void window.open('/editor?id=saved-case'))]);
  await expect(copy.getByTestId('try-it')).toBeVisible();
  const before = await held(copy);
  expect(before[0]).toContain('"met"');
  await copy.getByTestId('try-it').click();
  await copy.locator('[data-tour="start"]').click();
  await openScale(copy);
  await fill(copy, 'test:full');
  await level(copy, 'r1', 'not-met').click();
  await expect(level(copy, 'r1', 'not-met')).toHaveAttribute('aria-pressed', 'true');
  await expect(warning(copy)).toHaveCount(0);
  expect(await held(copy)).toEqual(before);
});
