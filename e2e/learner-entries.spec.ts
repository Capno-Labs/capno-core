import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * What the learners did is one line each: entered at their station or by
 * the instructor in the Learners tab, it is once in the instructor's list
 * and once in the record, at one time and from one source, through a line
 * that drops, a station reloaded and the controller reloaded. The windows
 * are real, on one machine; the line between them is the browser's own.
 */
const CASES = [
  { name: 'a case with its rules on', id: 'induction-hypotension', on: '[data-rules="automatic"]' },
  { name: 'a case with a station and no rules', id: 'laryngospasm-lma', on: '[data-station="on"]' },
];
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const feed = (page: Page) => page.locator('[data-feed-line]');
const pad = (page: Page) => page.locator('[data-run-learners]').getByTestId('station');
const log = (page: Page) => page.locator('[data-run-record]').getByRole('listitem');

/** One step of a drug's stepper, given; held two seconds before it is sent.
 *  The stepper keeps its dose, so `again` gives the same without a step. */
async function give(where: ReturnType<typeof pad> | Page, item: string, again = false) {
  await where.locator(`[data-item="${item}"]`).click();
  if (!again) await where.getByRole('button', { name: 'Raise dose' }).click();
  await where.getByTestId('give').click();
}

/** The list as it reads: time, what, from whom. */
const read = (page: Page) => feed(page).evaluateAll((lines) => lines.map((line) => [...line.children].map((part) => part.textContent ?? '')));

for (const { name, id, on } of CASES) {
  test.describe(name, () => {
    test('the pad’s entry and a station’s are one line each, the same in the list, the log and the debrief', async ({ context, page }) => {
      await page.goto(`/faculty/run/${id}`);
      await page.locator(on).click();
      const [station] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
      await expect(station.getByTestId('station-status')).toHaveText('Waiting to start');
      await page.bringToFront();
      await tab(page, 'Learners').click();
      await expect(page.locator('[data-run-feed]')).toContainText('Nothing entered yet.');
      await page.locator('[data-tour="start"]').click();
      await tab(page, 'Learners').click();

      // An entry that arrives does not move what is about to be pressed.
      const last = page.locator('[data-feed-last]');
      await expect(last).toContainText('None yet');
      const before = (await last.boundingBox())!.height;
      await give(pad(page), 'propofol');
      await expect(feed(page)).toHaveCount(1);
      await expect(last).toContainText(/Entered by instructor.*Propofol/);
      expect((await last.boundingBox())!.height).toBe(before);

      await station.bringToFront();
      await give(station, 'phenylephrine');
      await expect(station.locator('[data-entry="sent"]')).toHaveCount(1);
      // The station is not shown what was entered for it.
      await expect(station.locator('[data-entry]')).toHaveCount(1);

      await page.bringToFront();
      await expect(feed(page)).toHaveCount(2);
      await expect(last).toContainText(/Station 1.*Phenylephrine/);
      // What the instructor does as the instructor is not the learners'.
      await page.getByLabel('New note').fill('A note for the record');
      await page.locator('[data-note-box]').getByRole('button', { name: 'Add' }).click();
      await expect(page.locator('[data-last-note]')).toContainText('A note for the record');
      const lines = await read(page);
      expect(lines.map(([, what, from]) => [what.split(' ')[0], from])).toEqual([
        ['Phenylephrine', 'Station 1'],
        ['Propofol', 'Entered by instructor'],
      ]);

      // The log says each once, at the same time and from the same source.
      await tab(page, 'Record').click();
      for (const [at, what, from] of lines) {
        const line = log(page).filter({ hasText: what });
        await expect(line).toHaveCount(1);
        await expect(line).toHaveText(`${at}${what} — ${from}`);
      }

      // Reloaded, the list is the same list.
      await page.reload();
      await expect(page.getByTestId('resumed')).toBeAttached();
      await tab(page, 'Learners').click();
      expect(await read(page)).toEqual(lines);

      await page.getByRole('button', { name: '■ End session' }).click();
      await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
      await page.waitForURL(/\/debrief\//);
      const entered = page.locator('tr', { has: page.getByRole('cell', { name: 'Learners', exact: true }) });
      await expect(entered).toHaveCount(2);
      for (const [at, what, from] of lines) {
        await expect(entered.filter({ hasText: what })).toHaveText(`${at}Learners${what} — ${from}`);
      }
    });

    test('the first drug is in reach in a short window, with nothing scrolled, before and after an entry', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 700 });
      await page.goto(`/faculty/run/${id}`);
      await page.locator(on).click();
      await page.locator('[data-tour="start"]').click();
      await tab(page, 'Learners').click();
      const first = pad(page).locator('[data-item]').first();
      await expect(first).toBeInViewport({ ratio: 1 });
      const at = (await first.boundingBox())!.y;
      await pad(page).getByTestId('call-help').click();
      await expect(page.locator('[data-feed-last]')).toContainText('Entered by instructor');
      await expect(first).toBeInViewport({ ratio: 1 });
      expect((await first.boundingBox())!.y).toBe(at);
    });

    test('a station that was reloaded, and one whose controller was, add nothing twice and lose nothing; the same dose given twice is two', async ({ context, page }) => {
      await page.goto(`/faculty/run/${id}`);
      await page.locator(on).click();
      const [station] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
      await page.bringToFront();
      await page.locator('[data-tour="start"]').click();
      await tab(page, 'Learners').click();

      await station.bringToFront();
      await expect(station.getByTestId('station-status')).toHaveText('Running');
      await give(station, 'phenylephrine');
      await expect(station.locator('[data-entry="sent"]')).toHaveCount(1);
      await page.bringToFront();
      await expect(feed(page)).toHaveCount(1);

      // The same station after a reload, and the same dose again on purpose.
      await station.bringToFront();
      await station.reload();
      await expect(station.getByTestId('station-status')).toHaveText('Running');
      // The reloaded station shows the first again, and the second beside it.
      await expect(station.locator('[data-entry="sent"]')).toHaveCount(1);
      await give(station, 'phenylephrine');
      await expect(station.locator('[data-entry="sent"]')).toHaveCount(2);
      await page.bringToFront();
      await expect(feed(page)).toHaveCount(2);

      // The controller away as the learners press: the press waits at the
      // station and goes once the controller is back.
      const address = page.url();
      await page.goto('about:blank');
      await station.bringToFront();
      await give(station, 'phenylephrine', true);
      // Not said to be sent while nobody has it.
      await expect(station.locator('[data-entry="waiting"]')).toHaveCount(1);
      await page.goto(address);
      await expect(page.getByTestId('resumed')).toBeAttached();
      await expect(station.locator('[data-entry="sent"]')).toHaveCount(3);
      await expect(station.locator('[data-entry]')).toHaveCount(3);
      await tab(page, 'Learners').click();
      await expect(feed(page)).toHaveCount(3);
      // Longer than a station waits before it sends again.
      await page.waitForTimeout(2500);
      const lines = await read(page);
      expect(lines).toHaveLength(3);
      expect(new Set(lines.map(([, what]) => what)).size).toBe(1);
      expect(lines.map(([, , from]) => from)).toEqual(['Station 1', 'Station 1', 'Station 1']);
      await tab(page, 'Record').click();
      await expect(log(page).filter({ hasText: lines[0][1] })).toHaveCount(3);
    });
  });
}

test('the last entry is never cut short: a name that ends in its strength keeps the amount after it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  await page.goto('/faculty/run/laryngospasm-lma');
  await page.locator('[data-station="on"]').click();
  await page.locator('[data-tour="start"]').click();
  await tab(page, 'Learners').click();
  const last = page.locator('[data-feed-last]');
  const text = page.locator('[data-feed-last-text]');
  // Read out as it changes, and on the page before the first entry is.
  await expect(last).toHaveAttribute('aria-live', 'polite');
  await expect(text).toHaveText('None yet');
  const height = (await last.boundingBox())!.height;
  await pad(page).getByRole('tab', { name: 'Emergency' }).click();
  await give(pad(page), 'epinephrine_100');
  await expect(text).toHaveText(/^Epinephrine 100 mcg\/mL [\d.]+ mcg IV$/);
  /** Whether all of the text is drawn inside its own box, and on how many lines. */
  const drawn = () =>
    text.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const words = range.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return {
        inside: words.left >= box.left - 1 && words.right <= box.right + 1 && words.bottom <= box.bottom + 1,
        cut: el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight,
        lines: Math.round(box.height / parseFloat(getComputedStyle(el).lineHeight)),
      };
    });
  expect(await drawn()).toEqual({ inside: true, cut: false, lines: 1 });
  expect((await last.boundingBox())!.height).toBe(height);
  // The longest the bundled trays can write.
  await pad(page).getByRole('tab', { name: 'Pumps' }).click();
  await pad(page).getByRole('button', { name: 'Raise Lipid emulsion infusion' }).click();
  await expect(text).toHaveText('Lipid emulsion infusion set to 0.25 mL/kg/min');
  expect(await drawn()).toEqual({ inside: true, cut: false, lines: 1 });
  expect((await last.boundingBox())!.height).toBe(height);
  // Longer than its line, it goes on to another.
  await last.evaluate((el) => void (el.style.width = '200px'));
  expect(await drawn()).toEqual({ inside: true, cut: false, lines: 2 });
});
