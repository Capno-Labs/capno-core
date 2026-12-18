import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * The faculty run screen's tabs, and what the screen remembers.
 *
 * A panel behind a tab is hidden, not taken off the page, so it keeps what
 * it held; and three choices are kept for the next run on the same device
 * (`src/components/controller/runLayout.ts`). Each test has a browser of
 * its own, so nothing is remembered from one test to the next.
 */
const CASE = 'laryngospasm-lma';
const scenario = JSON.parse(readFileSync(join(__dirname, '..', 'src', 'scenarios', `${CASE}.json`), 'utf8')) as {
  id: string;
  summary: string;
  events: { id: string; label: string }[];
};
const LAYOUT_KEY = 'capno:run-layout:v1';

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const storedLayout = (page: Page) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null') as unknown, LAYOUT_KEY);

/**
 * The bundled case with a scene to read aloud, which is what gives the left
 * rail its Script tab. The scene is the case's own summary, and the case is
 * saved the way the editor saves one (`src/lib/scenarios/customStore.ts`).
 */
async function withScript(page: Page) {
  const saved = [
    {
      id: scenario.id,
      versions: [{ savedAtIso: '2026-01-01T00:00:00.000Z', scenario: { ...scenario, scene: scenario.summary } }],
    },
  ];
  await page.addInitScript((records) => {
    try {
      localStorage.setItem('capno:custom-scenarios:v1', JSON.stringify(records));
    } catch {
      return;
    }
  }, saved);
}

test('the dock keeps a draft behind its tab, and its tabs take the arrow keys', async ({ page }) => {
  await page.goto('/faculty/run/quick-start');
  await expect(page.locator('[data-tour="start"]')).toBeVisible();

  // The fixed markers: each zone and the clock are on the page once, and
  // so is the monitor (a second one would be a second heartbeat clock).
  for (const zone of ['monitor', 'vitals', 'flow', 'dock']) {
    await expect(page.locator(`[data-run-zone="${zone}"]`)).toHaveCount(1);
    await expect(page.locator(`[data-run-zone="${zone}"]`)).toBeVisible();
  }
  await expect(page.locator('[data-run-clock]')).toHaveCount(1);
  await expect(page.locator('[data-run-clock]')).toHaveText('0:00');
  await expect(page.locator('[data-monitor]')).toHaveCount(1);
  await expect(page.locator('[data-run-zone="monitor"] [data-monitor]')).toBeVisible();
  // The dock has two rows of tabs over the same panes, one per width, and
  // only one is shown: a tab is found by its role, which leaves out the
  // hidden row, or by its marker among the tabs that can be seen.
  await expect(page.locator('[data-run-zone="dock"] [data-tab="log"]')).toHaveCount(2);
  await expect(page.locator('[data-run-zone="dock"] [data-tab="log"]:visible')).toHaveCount(1);

  // The patient opens first. A result is half typed on the Results tab.
  await expect(tab(page, 'Patient')).toHaveAttribute('aria-selected', 'true');
  await tab(page, 'Results').click();
  await page.getByRole('button', { name: 'Type a result…' }).click();
  await page.getByLabel('Result name').fill('A draft');

  // The row of tabs is one stop for the Tab key: the chosen tab takes it.
  await expect(tab(page, 'Results')).toHaveAttribute('tabindex', '0');
  await expect(tab(page, 'Log')).toHaveAttribute('tabindex', '-1');
  await expect(tab(page, 'Patient')).toHaveAttribute('tabindex', '-1');

  // Left goes to the log and shows it; the draft is hidden, not gone.
  await tab(page, 'Results').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(tab(page, 'Log')).toBeFocused();
  await expect(tab(page, 'Log')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Result name')).toBeHidden();

  await page.keyboard.press('ArrowRight');
  await expect(tab(page, 'Results')).toBeFocused();
  await expect(page.getByLabel('Result name')).toHaveValue('A draft');

  // End is the last tab, Home the first, whichever layout the window has.
  await page.keyboard.press('End');
  await expect(tab(page, 'Patient')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(tab(page, 'Patient')).toHaveAttribute('aria-selected', 'false');
});

test('the left rail keeps what a hidden tab held, and / brings the event list back', async ({ page }) => {
  await withScript(page);
  await page.goto(`/faculty/run/${CASE}`);
  await expect(page.locator('[data-tour="start"]')).toBeVisible();

  // A case with a script opens on it. The tour's anchor is on the one panel
  // that is on screen, though all of them are on the page.
  await expect(tab(page, 'Script')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-run-zone="flow"] [data-tab="script"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-run-zone="flow"] [data-tab]')).toHaveCount(2);
  await expect(page.locator('[data-tour="flow"]')).toHaveCount(1);
  await expect(page.locator('[data-tour="flow"]')).toBeVisible();
  await expect(page.locator('[data-tab-panel="events"]')).toBeHidden();

  // A filter typed in the event list is still there after a look at the script.
  const word = scenario.events[5].label;
  await tab(page, 'All events').click();
  const filter = page.getByLabel('Filter events and actions');
  await filter.fill(word);
  await tab(page, 'Script').click();
  await expect(filter).toBeHidden();
  await expect(page.locator('[data-tour="flow"]')).toHaveCount(1);
  await expect(page.locator('[data-tour="flow"]')).toBeVisible();

  // "/" from the script shows the event list first, then takes the filter.
  await page.keyboard.press('/');
  await expect(tab(page, 'All events')).toHaveAttribute('aria-selected', 'true');
  await expect(filter).toBeFocused();
  await expect(filter).toHaveValue(word);
  await filter.fill('');

  // The first time the case runs the Flow trims to the critical actions.
  // Switched off, it stays off after a look at another tab.
  await page.locator('[data-tour="start"]').click();
  const critical = page.getByRole('button', { name: 'Critical only' });
  await expect(critical).toHaveAttribute('aria-pressed', 'true');
  await critical.click();
  await expect(critical).toHaveAttribute('aria-pressed', 'false');
  await tab(page, 'Script').click();
  await expect(critical).toBeHidden();
  await tab(page, 'All events').click();
  await expect(critical).toHaveAttribute('aria-pressed', 'false');
});

test('the event list keeps its place behind a tab, and catches up with what fired', async ({ page }) => {
  // A wide, short window: the controller fits it, and the event list is a
  // scroll box of its own with more in it than it can show.
  await page.setViewportSize({ width: 1440, height: 700 });
  await withScript(page);
  await page.goto(`/faculty/run/${CASE}`);
  await expect(page.locator('[data-tour="start"]')).toBeVisible();
  await tab(page, 'All events').click();
  await page.locator('[data-tour="start"]').click();
  await expect(page.getByRole('button', { name: 'Show all', exact: true })).toHaveAttribute('aria-pressed', 'false');

  const list = page.locator('[data-flow-list]');
  const scrolledTo = () => list.evaluate((el) => el.scrollTop);
  expect(await list.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(60);

  // Scrolled a little, hidden behind the script, shown again: the same place.
  await list.evaluate((el) => {
    el.scrollTop = 40;
  });
  await expect.poll(scrolledTo).toBe(40);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await tab(page, 'Script').click();
  await expect(list).toBeHidden();
  await tab(page, 'All events').click();
  await expect.poll(scrolledTo).toBe(40);

  // Six events fired from the keyboard while the list is hidden. From where
  // the list was left the last of them would be out of sight; on the way
  // back the list has moved to it, as it does when it is on screen.
  await tab(page, 'Script').click();
  for (let fired = 0; fired < 6; fired++) await page.keyboard.press('n');
  await tab(page, 'All events').click();
  const place = () =>
    list.evaluate((el, id) => {
      const card = el.querySelector(`[data-flow-card="${id}"]`);
      if (!card) return null;
      const box = el.getBoundingClientRect();
      const rect = card.getBoundingClientRect();
      const top = rect.top - box.top + el.scrollTop;
      return { top, bottom: top + rect.height, scrolledTo: el.scrollTop, height: el.clientHeight };
    }, scenario.events[5].id);
  await expect(list.locator(`[data-flow-card="${scenario.events[5].id}"]`)).toBeVisible();
  await expect
    .poll(async () => {
      const at = await place();
      return at !== null && at.top >= at.scrolledTo && at.bottom <= at.scrolledTo + at.height;
    })
    .toBe(true);
  const at = (await place())!;
  expect(at.bottom, 'the list had to move to show it').toBeGreaterThan(40 + at.height);
});

test('the ramp, Critical only and the dock tab are remembered for the next run', async ({ page }) => {
  await page.goto(`/faculty/run/${CASE}`);
  await expect(page.locator('[data-tour="start"]')).toBeVisible();
  const critical = page.getByRole('button', { name: 'Critical only' });
  const showAll = page.getByRole('button', { name: 'Show all', exact: true });
  const showThem = page.getByRole('button', { name: /non-critical actions? hidden/ });

  // A browser that has stored nothing opens as the screen always has.
  await expect(page.getByRole('radio', { name: '3 s' })).toHaveAttribute('aria-checked', 'true');
  await expect(tab(page, 'Patient')).toHaveAttribute('aria-selected', 'true');
  expect(await storedLayout(page)).toBeNull();

  // The ramp is kept as soon as it is chosen. What is opened before the
  // start, while the case is being read through, is not.
  await page.getByRole('radio', { name: '10 s' }).click();
  await tab(page, 'Results').click();
  await critical.click();
  await critical.click();
  expect(await storedLayout(page)).toEqual({ rampSec: 10, criticalOnly: null, dockTab: null });

  // The first run: Critical only comes on by itself, and the dock turns
  // from what was open to the notes and the log.
  await page.locator('[data-tour="start"]').click();
  await expect(showAll).toHaveAttribute('aria-pressed', 'false');
  await expect(critical).toHaveAttribute('aria-pressed', 'true');
  await expect(tab(page, 'Results')).toHaveAttribute('aria-selected', 'false');

  // Two things done during a run that are looks, not choices: the link
  // under the list that shows the hidden actions, and the Patient tab.
  await showThem.click();
  await expect(critical).toHaveAttribute('aria-pressed', 'false');
  await tab(page, 'Patient').click();
  await expect(tab(page, 'Patient')).toHaveAttribute('aria-selected', 'true');
  expect(await storedLayout(page)).toEqual({ rampSec: 10, criticalOnly: null, dockTab: null });

  // Set with its own button, and a working tab chosen: both are the
  // instructor's and are kept.
  await critical.click();
  await critical.click();
  await tab(page, 'Results').click();
  expect(await storedLayout(page)).toEqual({ rampSec: 10, criticalOnly: false, dockTab: 'results' });

  // After Reset the case has not started again: what is pressed is not kept.
  await page.getByRole('button', { name: '↺ Reset' }).click();
  await page.getByRole('button', { name: 'Confirm reset' }).click();
  await expect(page.locator('[data-run-clock]')).toHaveText('0:00');
  await expect(page.locator('[data-tour="start"]')).toHaveText(/Start/);
  await critical.click();
  await expect(critical).toHaveAttribute('aria-pressed', 'true');
  await tab(page, 'Log').click();
  expect(await storedLayout(page)).toEqual({ rampSec: 10, criticalOnly: false, dockTab: 'results' });

  await page.locator('[data-tour="start"]').click();
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await expect(page).toHaveURL(/\/debrief\/[^/]+$/);

  // The next run. Before the start it is laid out for reading as ever,
  // with the ramp as it was left.
  await page.goto(`/faculty/run/${CASE}`);
  await expect(page.locator('[data-tour="start"]')).toBeVisible();
  await expect(page.getByRole('radio', { name: '10 s' })).toHaveAttribute('aria-checked', 'true');
  await expect(tab(page, 'Patient')).toHaveAttribute('aria-selected', 'true');
  await expect(critical).toHaveAttribute('aria-pressed', 'false');
  await expect(showAll).toHaveAttribute('aria-pressed', 'true');

  // At the start the dock turns to the tab chosen last time, and Critical
  // only stays off. (Show all folds in the same step, so once it has, the
  // Flow has made up its mind.)
  await page.locator('[data-tour="start"]').click();
  await expect(tab(page, 'Results')).toHaveAttribute('aria-selected', 'true');
  await expect(showAll).toHaveAttribute('aria-pressed', 'false');
  await expect(critical).toHaveAttribute('aria-pressed', 'false');
});

test('below the wide layout, a dock pane that is hidden gives up the focus', async ({ page }) => {
  // Narrower than the layout that shows the notes beside the log: the dock
  // shows one pane at a time, and Notes is a tab like the other three.
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto('/faculty/run/quick-start');
  await expect(page.locator('[data-tour="start"]')).toBeVisible();

  await tab(page, 'Notes').click();
  const note = page.getByLabel('New note');
  await note.fill('A draft');
  await expect(note).toBeFocused();

  // A tap on a tab does not move the focus in every browser (an iPad's
  // leaves it in the field), so the tab is chosen here without a pointer.
  await tab(page, 'Log').dispatchEvent('click');
  await expect(tab(page, 'Log')).toHaveAttribute('aria-selected', 'true');
  await expect(note).toBeHidden();
  await expect(note).not.toBeFocused();

  // With the focus given up the shortcuts work: Space starts the case. At
  // the start the dock turns to the notes, and the draft is still there.
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
  await expect(note).toBeVisible();
  await expect(note).toHaveValue('A draft');

  // The same the other way: a result half typed, then the Notes tab.
  await tab(page, 'Results').click();
  await page.getByRole('button', { name: 'Type a result…' }).click();
  const result = page.getByLabel('Result name');
  await result.fill('Half typed');
  await expect(result).toBeFocused();
  await tab(page, 'Notes').dispatchEvent('click');
  await expect(result).toBeHidden();
  await expect(result).not.toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeHidden();
});

test('the faculty run screen asks to keep the screen awake', async ({ page }) => {
  // A stand-in for the Screen Wake Lock, so the request can be seen.
  await page.addInitScript(() => {
    const asked: string[] = [];
    Object.defineProperty(window, 'wakeAsked', { value: asked });
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: {
        request: async (type: string) => {
          asked.push(type);
          return { release: async () => {} };
        },
      },
    });
  });
  await page.goto('/faculty/run/quick-start');
  await expect(page.locator('[data-tour="start"]')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { wakeAsked: string[] }).wakeAsked))
    .toContain('screen');
});
