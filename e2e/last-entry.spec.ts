import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * The last thing a learner enters, where the session ends before its two
 * seconds of Undo have. It is in the record once, or not at all where it
 * was taken back; where it cannot be had, the instructor is told and
 * nobody is told that it was sent. And a station whose window was copied
 * is two stations. Real windows on one machine; the line between them is
 * the browser's own, and is cut by the test where one is to be out of reach.
 */
const scenario = JSON.parse(readFileSync(join(__dirname, '..', 'src', 'scenarios', 'induction-hypotension.json'), 'utf8')) as object;
/** A FIXTURE: the standard tray, on a case that its own rules end at eight seconds. */
const short = {
  ...scenario,
  id: 'fixture-short-case',
  title: 'Fixture: a case that ends itself',
  rules: { use: ['shelves/standard'], steps: { fixture_step: 'A fixture step' }, ends: [{ outcome: 'over', when: { fact: 'elapsedSec', gte: 8 } }] },
};
const SAVED = JSON.stringify([{ id: short.id, versions: [{ savedAtIso: '2026-01-01T00:00:00.000Z', scenario: short }] }]);

const CASES = [
  { name: 'rules on', id: 'induction-hypotension', on: '[data-rules="automatic"]' },
  { name: 'no rules', id: 'laryngospasm-lma', on: '[data-station="on"]' },
];
const ending = (page: Page) => page.locator('[data-ending]');
const missing = (page: Page) => page.locator('[data-entry-missing]');
const pad = (page: Page) => page.locator('[data-run-learners]').getByTestId('station');

const openStation = async (page: Page) => {
  await page.bringToFront();
  const [station] = await Promise.all([page.context().waitForEvent('page'), page.getByTestId('open-station').click()]);
  await expect(station.getByTestId('station-status')).toHaveText('Waiting to start');
  return station;
};
const start = async (page: Page) => {
  await page.bringToFront();
  await page.locator('[data-tour="start"]').click();
  await page.getByRole('tab', { name: 'Learners', exact: true }).click();
};
const give = async (where: Page | Locator, item = 'propofol') => {
  await where.locator(`[data-item="${item}"]`).click();
  await where.getByRole('button', { name: 'Raise dose' }).click();
  await where.getByTestId('give').click();
};
const pressEnd = async (page: Page) => {
  await page.bringToFront();
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
};
/** Cut a window off from the others, or put it back. */
const cutOff = (page: Page, off: boolean) =>
  page.evaluate((out) => {
    const held = window as unknown as { posts?: typeof BroadcastChannel.prototype.postMessage };
    held.posts ??= BroadcastChannel.prototype.postMessage;
    BroadcastChannel.prototype.postMessage = out ? () => undefined : held.posts;
  }, off);

type Kept = { snapshot: { elapsedSec: number; notes: { text: string }[]; log: { t: number; label: string; from?: { via: string; by: string } }[] } };
/** The records kept in this browser: what each says the learners entered, and its notes. */
const records = (page: Page) =>
  page.evaluate(() => {
    const kept = JSON.parse(localStorage.getItem('capno:sessions:v1') ?? '[]') as Kept[];
    return kept.map(({ snapshot }) => ({
      entries: snapshot.log.filter((l) => l.from).map((l) => ({ text: l.label, via: l.from!.via, inTime: l.t <= snapshot.elapsedSec })),
      notes: snapshot.notes.map((n) => n.text),
    }));
  });
const PROPOFOL = (via: string) => ({ text: expect.stringContaining('Propofol'), via, inTime: true });

for (const { name, id, on } of CASES) {
  test.describe(name, () => {
    for (const source of ['pad', 'station'] as const) {
      test(`an entry from the ${source} still inside its Undo at End is in the record once, and in the debrief`, async ({ page }) => {
        await page.goto(`/faculty/run/${id}`);
        await page.locator(on).click();
        const station = source === 'station' ? await openStation(page) : null;
        await start(page);
        const where = station ?? pad(page);
        if (station) await station.bringToFront();
        await expect(where.getByTestId('station-status')).toHaveText('Running');
        await give(where);
        await pressEnd(page);
        await expect(page).toHaveURL(/\/debrief\/[^/]+$/);
        expect(await records(page)).toEqual([{ entries: [PROPOFOL(source === 'pad' ? 'voice' : 'touch')], notes: [] }]);
        if (station) {
          await expect(station.locator('[data-entry="sent"]')).toHaveCount(1);
          await expect(station.getByTestId('station-status')).not.toContainText('not confirmed');
        }
      });
    }

    test('a station out of reach at End: the instructor is told, and may go back, wait for it, or end without it', async ({ page }) => {
      await page.goto(`/faculty/run/${id}`);
      await page.locator(on).click();
      const station = await openStation(page);
      await start(page);
      await station.bringToFront();
      await expect(station.getByTestId('station-status')).toHaveText('Running');
      await give(station);
      await expect(station.locator('[data-entry="held"]')).toHaveCount(1);
      await cutOff(station, true);
      await pressEnd(page);

      // Told who and when, on the run screen. Nothing is saved yet, and the station says nothing was sent.
      await expect(missing(page)).toContainText(/Station 1 \(begun at 0:0\d\)/);
      await expect(page).toHaveURL(new RegExp(`/faculty/run/${id}$`));
      expect(await records(page)).toEqual([]);
      await expect(station.locator('[data-entry="waiting"]')).toContainText('not confirmed');
      await expect(station.getByTestId('station-status')).toHaveText('Case ended: the last entry was not confirmed. Tell your instructor');

      // Back to the case: it goes on.
      await page.getByRole('button', { name: 'Back to the case' }).click();
      await expect(ending(page)).toHaveCount(0);
      await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();

      // End again: past the time an entry may take, it is not waited for a second time.
      await station.bringToFront();
      await cutOff(station, false);
      await expect(station.locator('[data-entry="sent"]')).toHaveCount(1);
      await give(station, 'phenylephrine');
      await cutOff(station, true);
      await pressEnd(page);
      await page.getByRole('button', { name: 'End without it' }).click();
      await expect(page).toHaveURL(/\/debrief\/[^/]+$/);
      expect(await records(page)).toEqual([
        { entries: [PROPOFOL('touch')], notes: [expect.stringMatching(/^Station 1 began an entry at 0:\d\d that was not received/)] },
      ]);
      // It gets through too late: it is told so, and the record is as it was.
      await cutOff(station, false);
      await expect(station.locator('[data-entry="refused"]')).toContainText('not done');
      expect((await records(page))[0].entries).toHaveLength(1);
    });
  });
}

test.describe('a case that its own rules end', () => {
  test.beforeEach(({ context }) =>
    context.addInitScript((saved) => {
      // A new window is a blank page first, and a blank page has no storage.
      try {
        localStorage.setItem('capno:custom-scenarios:v1', saved);
      } catch {
        return;
      }
    }, SAVED),
  );

  test('has an entry that was inside its Undo as it ended', async ({ page }) => {
    await page.goto(`/faculty/run/${short.id}`);
    await page.locator('[data-rules="automatic"]').click();
    const station = await openStation(page);
    await start(page);
    await station.bringToFront();
    await station.locator('[data-item="propofol"]').click();
    await station.getByRole('button', { name: 'Raise dose' }).click();
    // A second before the end.
    await expect(page.locator('[data-run-clock]')).toHaveText(/0:07/, { timeout: 12_000 });
    await station.getByTestId('give').click();
    await expect.poll(() => records(page), { timeout: 8000 }).toEqual([{ entries: [PROPOFOL('touch')], notes: [] }]);
    await expect(station.locator('[data-entry="sent"]')).toHaveCount(1);
  });

  test('ends by itself on the room screen where nobody is there to be asked, and its record says what is missing', async ({ page }) => {
    await page.goto(`/room/${short.id}`);
    const station = await openStation(page);
    await station.bringToFront();
    await expect(station.getByTestId('station-status')).toHaveText('Waiting to start');
    await page.bringToFront();
    await page.getByTestId('room-start').click();
    await station.bringToFront();
    await station.locator('[data-item="propofol"]').click();
    await station.getByRole('button', { name: 'Raise dose' }).click();
    await expect(station.getByTestId('station-clock')).toHaveText(/0:06/, { timeout: 12_000 });
    await station.getByTestId('give').click();
    await expect(station.locator('[data-entry="held"]')).toHaveCount(1);
    await cutOff(station, true);
    await expect
      .poll(() => records(page), { timeout: 12_000 })
      .toEqual([{ entries: [], notes: [expect.stringMatching(/^Station 1 began an entry at 0:0\d that was not received/)] }]);
  });
});

test('a station’s window copied while it runs is a second station: both entries are kept, and a reload keeps each its own', async ({ page }) => {
  await page.goto('/faculty/run/induction-hypotension');
  await page.locator('[data-rules="automatic"]').click();
  const first = await openStation(page);
  await start(page);
  await first.bringToFront();
  await expect(first.getByTestId('station-status')).toHaveText('Running');
  // The browser copies the tab's storage into a window opened from it.
  const [second] = await Promise.all([first.waitForEvent('popup'), first.evaluate(() => void window.open(location.href, '_blank'))]);
  await expect(second.getByTestId('station-status')).toHaveText('Running');
  const name = (tab: Page) => tab.evaluate(() => sessionStorage.getItem('capno:station-device:v1'));
  const names = [await name(first), await name(second)];
  expect(names[0]).not.toBe(names[1]);

  await give(first);
  await second.bringToFront();
  await give(second, 'phenylephrine');
  await expect(second.locator('[data-entry="sent"]')).toHaveCount(1);
  await expect(page.locator('[data-feed-line]')).toHaveCount(2);

  // Reloaded, each is still itself; one pressed as it was reloaded is not lost and not doubled.
  await give(second, 'phenylephrine');
  await expect(second.locator('[data-entry="held"]')).toHaveCount(1);
  await second.reload();
  await first.reload();
  await expect(second.getByTestId('station-status')).toHaveText('Running');
  await expect(first.getByTestId('station-status')).toHaveText('Running');
  expect([await name(first), await name(second)]).toEqual(names);
  await expect(page.locator('[data-feed-line]')).toHaveCount(3);
  await pressEnd(page);
  await expect(page).toHaveURL(/\/debrief\/[^/]+$/);
  expect((await records(page))[0].entries).toHaveLength(3);
});
