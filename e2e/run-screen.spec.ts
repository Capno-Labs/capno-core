import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, fitsDown, inReach, openGroup, scrollAtRest, scrollBack, test, wheelOverTheVitals, zoneBox } from './fixtures';

/**
 * The faculty run screen's tabs, what the screen remembers, and how its
 * vitals are reached in a two-column window that fits.
 *
 * A panel behind a tab is hidden, not taken off the page, so it keeps what
 * it held; and three choices are kept for the next run on the same device
 * (`src/components/controller/runLayout.ts`). Each test has a browser of
 * its own, so nothing is remembered from one test to the next.
 */
const CASE = 'laryngospasm-lma';
/** The bundled case that comes with rules: with them on, the monitor shows the machine readings too. */
const CASE_WITH_RULES = 'induction-hypotension';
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
  //
  // A fired event is held open for two seconds; then one with nothing to
  // mark is put away on the Done line, and the list gets shorter. The way
  // back is taken once the fifth event, the last of the six with nothing to
  // mark, has been put away, so the list catches up to a list that has
  // stopped changing. Going back sooner asks something else of the list as
  // well (to stay on a card while others are put away above it), and this
  // test would then meet that or miss it by the speed of the machine.
  await tab(page, 'Script').click();
  for (let fired = 0; fired < 6; fired++) await page.keyboard.press('n');
  await expect(list.locator(`[data-flow-card="${scenario.events[4].id}"]`)).toHaveCount(0);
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

  // A browser that has stored nothing opens as the screen always has (the
  // vitals one tap away before the start, beside Set up).
  await tab(page, 'Vitals').click();
  await expect(page.getByRole('radio', { name: '3 s' })).toHaveAttribute('aria-checked', 'true');
  await expect(tab(page, 'Patient')).toHaveAttribute('aria-selected', 'true');
  expect(await storedLayout(page)).toBeNull();

  // The ramp is kept as soon as it is chosen. What is opened before the
  // start, while the case is being read through, is not.
  await page.getByRole('radio', { name: '10 s' }).click();
  await tab(page, 'Results').click();
  await critical.click();
  await critical.click();
  expect(await storedLayout(page)).toEqual({ rampSec: 10, criticalOnly: null, dockTab: null, openControls: [] });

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
  expect(await storedLayout(page)).toEqual({ rampSec: 10, criticalOnly: null, dockTab: null, openControls: [] });

  // Set with its own button, and a working tab chosen: both are the
  // instructor's and are kept.
  await critical.click();
  await critical.click();
  await tab(page, 'Results').click();
  expect(await storedLayout(page)).toEqual({ rampSec: 10, criticalOnly: false, dockTab: 'results', openControls: [] });

  // After Reset the case has not started again: what is pressed is not kept.
  await page.locator('summary[aria-label="More session controls"]').click();
  await page.getByRole('menuitem', { name: '↺ Reset' }).click();
  await page.getByRole('menuitem', { name: 'Confirm reset' }).click();
  await expect(page.locator('[data-run-clock]')).toHaveText('0:00');
  await expect(page.locator('[data-tour="start"]')).toHaveText(/Start/);
  await critical.click();
  await expect(critical).toHaveAttribute('aria-pressed', 'true');
  await tab(page, 'Log').click();
  expect(await storedLayout(page)).toEqual({ rampSec: 10, criticalOnly: false, dockTab: 'results', openControls: [] });

  await page.locator('[data-tour="start"]').click();
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await expect(page).toHaveURL(/\/debrief\/[^/]+$/);

  // The next run. Before the start it is laid out for reading as ever,
  // with the ramp as it was left.
  await page.goto(`/faculty/run/${CASE}`);
  await expect(page.locator('[data-tour="start"]')).toBeVisible();
  await tab(page, 'Vitals').click();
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

/**
 * A two-column window that fits (1024 to 1439 px wide and 900 px tall or
 * more: a large tablet). The page does not scroll there, and the left
 * column scrolls as one: the monitor, then the vitals, each at its own
 * height (`RunCockpit.tsx`). Whatever of the vitals the monitor leaves no
 * room for is reached by scrolling that column.
 */
test.describe('in a two-column window that fits', () => {
  // The wheel is turned for real, and Playwright's WebKit takes no wheel
  // while it stands in for a tablet: here it is a window of that engine.
  test.use({ isMobile: false });

  const startButton = (page: Page) => page.locator('[data-tour="start"]');
  const sliders = (page: Page) => page.locator('[data-run-zone="vitals"] input[type="range"]');
  /** The last control of the vitals, once its group (ECG leads) is open: it
   *  adds a second ECG lead, and then takes it away. */
  const lastControl = (page: Page) => page.locator('[data-run-zone="vitals"] [data-tour="vitals"] button').last();

  /**
   * Turns the wheel over the vitals until their last control is in reach,
   * and says what was found on the way: the page never scrolls, and the
   * Flow and the dock stay where they were.
   */
  async function wheelToTheLastControl(page: Page) {
    expect(await fitsDown(page), 'the page is no taller than the window').toBe(true);
    const flow = await zoneBox(page, 'flow');
    const dock = await zoneBox(page, 'dock');
    await openGroup(page, 'leads');
    const last = lastControl(page);
    await expect(last).toHaveText('Add V5 lead');

    await wheelOverTheVitals(page, () => inReach(last));
    await expect.poll(() => inReach(last), 'the wheel brings the last control into the window').toBe(true);
    expect(await zoneBox(page, 'flow'), 'the Flow has not moved').toEqual(flow);
    expect(await zoneBox(page, 'dock'), 'the dock has not moved').toEqual(dock);
    expect(await fitsDown(page), 'the page is still no taller than the window').toBe(true);
  }

  /** Presses the last control where the wheel left it: it does what it says. A second press puts the monitor back. */
  async function pressTheLastControl(page: Page) {
    const last = lastControl(page);
    expect(await inReach(last)).toBe(true);
    await last.click();
    await expect(last).toHaveText('Remove V5 lead');
    await last.click();
    await expect(last).toHaveText('Add V5 lead');
  }

  for (const size of [
    { width: 1366, height: 950 },
    { width: 1024, height: 900 },
  ]) {
    test(`with a case’s rules on, a wheel over the vitals reaches their last control at ${size.width} by ${size.height}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto(`/faculty/run/${CASE_WITH_RULES}`);
      await expect(startButton(page)).toBeVisible();
      await page.locator('[data-rules="automatic"]').click();
      await expect(page.getByTestId('rules-panel')).toBeVisible();

      // Before the start the Set up tab is open over the vitals; with the
      // Vitals tab chosen, the machine readings on the monitor leave the
      // vitals little of the column.
      await tab(page, 'Vitals').click();
      await wheelToTheLastControl(page);
      await pressTheLastControl(page);

      // Running, the monitor with the machine readings on it still leaves
      // the vitals a strip of the column or none.
      await scrollBack(page);
      await startButton(page).click();
      await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
      await expect(
        page.locator('[data-run-zone="monitor"]').getByRole('button', { name: 'Paw alarm setup' }),
        'the monitor shows the machine readings',
      ).toBeVisible();
      await wheelToTheLastControl(page);
      // The left column is what scrolled: the monitor went up with the vitals.
      expect((await zoneBox(page, 'monitor')).top, 'the monitor scrolled with the vitals').toBeLessThan(0);
      await pressTheLastControl(page);
    });
  }

  test('in a tall window the monitor and the vitals scroll as one column too', async ({ page }) => {
    // The same case run by hand, in a window tall enough for the monitor
    // to leave the vitals room once the case is running.
    await page.setViewportSize({ width: 1280, height: 1300 });
    await page.goto(`/faculty/run/${CASE_WITH_RULES}`);
    await expect(startButton(page)).toBeVisible();
    await expect(sliders(page)).toHaveCount(8);
    await tab(page, 'Vitals').click();

    // Before the start the band under the bar takes that room. The column
    // scrolls, and the vitals are seen in the whole of it: when the wheel
    // brings the last slider into the window, the first is still in it.
    await wheelOverTheVitals(page, () => inReach(sliders(page).last()));
    await expect.poll(() => inReach(sliders(page).last()), 'the wheel brings the last slider into the window').toBe(true);
    expect(await inReach(sliders(page).first()), 'with the first slider still in it').toBe(true);
    await wheelToTheLastControl(page);
    await pressTheLastControl(page);

    // Running, with nothing scrolled, the monitor is whole and all eight
    // sliders are in the window under it.
    await scrollBack(page);
    await startButton(page).click();
    await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
    const monitor = page.locator('[data-run-zone="monitor"]');
    expect(await inReach(monitor), 'the monitor is whole').toBe(true);
    for (const slider of await sliders(page).all()) {
      expect(await inReach(slider), 'every slider is in the window').toBe(true);
    }

    // The rest is reached as in any window of this kind. The column is
    // what scrolls, so the monitor goes up as the vitals do: it does not
    // stay put over them.
    const atRest = await zoneBox(page, 'monitor');
    await wheelToTheLastControl(page);
    expect((await zoneBox(page, 'monitor')).top, 'the monitor went up with the vitals').toBeLessThan(atRest.top);
    await pressTheLastControl(page);
  });

  test('the vitals have no scroll box of their own at any height: the left column is the one that scrolls', async ({ page }) => {
    // One layout for every window of this kind, so that nothing a press
    // adds to the monitor, and no change in the window's height, can
    // change which box scrolls. Heights from the shortest that fits to a
    // large tablet held upright.
    const heights = [900, 950, 1024, 1200, 1366];
    const boxes = () =>
      page.locator('[data-run-zone="vitals"]').evaluate((vitals) => {
        const ofTheVitals = getComputedStyle(vitals);
        // The column is the box the monitor's zone and the vitals are in.
        const ofTheColumn = getComputedStyle(vitals.parentElement!);
        return {
          vitals: ofTheVitals.overflowY,
          column: ofTheColumn.overflowY,
          // A scroll past the column's end stays in the column.
          pastTheEnd: ofTheColumn.overscrollBehaviorY,
        };
      });
    await page.setViewportSize({ width: 1366, height: heights[0] });
    await page.goto(`/faculty/run/${CASE}`);
    await expect(startButton(page)).toBeVisible();
    for (const running of [false, true]) {
      if (running) {
        await startButton(page).click();
        await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
      }
      for (const height of heights) {
        await page.setViewportSize({ width: 1366, height });
        expect(await boxes(), `at 1366 by ${height}, ${running ? 'running' : 'before the start'}`).toEqual({
          vitals: 'visible',
          column: 'auto',
          pastTheEnd: 'contain',
        });
        expect(await fitsDown(page), 'the page is no taller than the window').toBe(true);
      }
    }

    // It is this kind of window only. In three zones (1440 px wide or
    // more) the vitals are a rail beside the monitor: a scroll box of
    // their own that keeps its scroll to itself, pinned at the top of the
    // grid.
    await page.setViewportSize({ width: 1440, height: 900 });
    const rail = await page.locator('[data-run-zone="vitals"]').evaluate((vitals) => {
      const style = getComputedStyle(vitals);
      return { scrolls: style.overflowY, pastTheEnd: style.overscrollBehaviorY, position: style.position };
    });
    expect(rail, 'in three zones the vitals keep their own scroll').toEqual({
      scrolls: 'auto',
      pastTheEnd: 'contain',
      position: 'sticky',
    });
  });

  for (const size of [
    { width: 1366, height: 1024 },
    { width: 1280, height: 1300 },
    { width: 1024, height: 1366 },
  ]) {
    test(`a control that adds a row to the monitor moves no further than that row at ${size.width} by ${size.height}`, async ({ page }) => {
      // A large tablet on its side (1366 by 1024, full screen), a tall
      // window, and the same tablet held upright. The control is in the
      // column that scrolls, under the monitor, and the row it adds to the
      // monitor is over it. The control stays within the height of a row
      // of where it was pressed: a press never sends it a screen away.
      await page.setViewportSize(size);
      await page.goto('/faculty/run/anaphylaxis');
      await startButton(page).click();
      await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
      await openGroup(page, 'leads');
      const last = lastControl(page);
      await expect(last).toHaveText('Add V5 lead');
      await wheelOverTheVitals(page, () => inReach(last));
      await expect.poll(() => inReach(last), 'the wheel brings the control into the window').toBe(true);

      const top = async () => (await last.boundingBox())!.y;
      // The row this control adds, a V5 trace, is under 100px.
      const ROW = 100;
      let pressed = await top();
      await last.click();
      await expect(last).toHaveText('Remove V5 lead');
      expect(Math.abs((await top()) - pressed), 'with the row added, the control is where it was, give or take the row').toBeLessThanOrEqual(ROW);

      // And the other way. (The row may have pushed the control under the
      // foot of the column: the wheel brings it back.)
      await wheelOverTheVitals(page, () => inReach(last));
      await expect.poll(() => inReach(last)).toBe(true);
      pressed = await top();
      await last.click();
      await expect(last).toHaveText('Add V5 lead');
      expect(Math.abs((await top()) - pressed), 'and with the row taken away').toBeLessThanOrEqual(ROW);
    });
  }

  test('the tour’s step on the vitals gives the monitor back when it is left', async ({ page }) => {
    // The tour brings each step's anchor into sight. In this layout the
    // vitals are brought into sight by scrolling the left column, and no
    // later step is in that column: the step itself has to put it back.
    await page.setViewportSize({ width: 1366, height: 950 });
    await page.goto(`/faculty/run/${CASE}?demo=1`);
    // This browser has seen the tour (`fixtures.ts`), so it is asked for.
    // Its button is in the bar while the tour is closed, and the bar is a
    // row taller for it: the monitor's place is measured both ways.
    const restart = page.getByRole('button', { name: '↻ Restart tour' });
    await expect(restart).toBeVisible();
    const withTheTourClosed = await zoneBox(page, 'monitor');
    await restart.click();
    const card = page.getByRole('dialog', { name: /^Demo tour/ });
    await expect(card).toBeVisible();
    const toTheStep = async (title: string) => {
      while (!(await card.getAttribute('aria-label'))!.endsWith(title)) {
        await card.getByRole('button', { name: 'Next →' }).click();
      }
    };
    // With the tour open, before any step has scrolled anything.
    const monitor = await zoneBox(page, 'monitor');

    // First through the step in a hurry: on to it from the step before,
    // and off it again one frame later. That once left the column at the
    // vitals in WebKit. It comes first because it was seen to do so on a
    // column that no step had scrolled yet, and not after one had.
    await toTheStep('Pace the case from the Flow panel');
    await page.evaluate(async () => {
      const next = () =>
        [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"][aria-label^="Demo tour"] button')].find(
          (button) => button.textContent === 'Next →',
        )!;
      next().click();
      await new Promise((frame) => requestAnimationFrame(frame));
      next().click();
    });
    await expect(card).toHaveAttribute('aria-label', /Mark learner actions/);
    // A column that the step went on scrolling after it was left would
    // only now be on its way. It is given a second to show, and then the
    // monitor has to be where it was.
    await page.waitForTimeout(1000);
    await scrollAtRest(page);
    expect(await zoneBox(page, 'monitor'), 'a step left as soon as it is reached gives the monitor back').toEqual(monitor);

    // Then at an ordinary pace. Back on the step, the left column has
    // scrolled: the monitor has gone up, and the vitals are shown from
    // their top, where the sliders the step is about are. All eight can
    // be seen and pressed.
    await card.getByRole('button', { name: '← Back' }).click();
    await expect(card).toHaveAttribute('aria-label', /Drive the physiology/);
    await expect.poll(async () => (await zoneBox(page, 'monitor')).top, 'the step scrolls the left column').toBeLessThan(monitor.top - 100);
    await scrollAtRest(page);
    await expect(sliders(page)).toHaveCount(8);
    expect(await inReach(sliders(page).first()), 'the step shows the first slider').toBe(true);
    expect(await inReach(sliders(page).last()), 'and the last').toBe(true);

    // On to the next step: the monitor is back where it was.
    await card.getByRole('button', { name: 'Next →' }).click();
    await expect.poll(() => zoneBox(page, 'monitor'), 'the next step gives the monitor back').toEqual(monitor);

    // Back to the step, and the tour closed from there: the same.
    await card.getByRole('button', { name: '← Back' }).click();
    await expect.poll(async () => (await zoneBox(page, 'monitor')).top).toBeLessThan(monitor.top - 100);
    await card.getByRole('button', { name: 'Skip tour' }).click();
    await expect(card).toHaveCount(0);
    await expect.poll(() => zoneBox(page, 'monitor'), 'closing the tour gives the monitor back').toEqual(withTheTourClosed);
    expect(await fitsDown(page), 'the page is still no taller than the window').toBe(true);
  });
});

test('the Set up tab is open before the start and one tap away after it; the bar keeps only what is used all the time', async ({ page }) => {
  await page.goto(`/faculty/run/${CASE}`);
  const setup = page.locator('[data-run-setup]');
  const vitals = page.locator('[data-run-zone="vitals"] [data-tab-panel="vitals"]');
  await expect(setup).toBeVisible();
  await expect(vitals).toBeHidden();
  // Connecting the display is there, with the code the bar shows.
  const code = (await page.locator('[data-session-code]').first().innerText()).trim();
  await expect(page.locator('[data-tour="connect"]')).toContainText(code);
  // No band stands between the bar and the zones any more.
  await expect(page.getByText('Before you start')).toHaveCount(0);
  await expect(page.getByTestId('rules-panel')).toHaveCount(0);
  // The bar: Start, the menu, End; copying, Auto events and Reset are in the menu.
  await expect(page.getByRole('button', { name: 'Auto events: off' })).toHaveCount(0);
  await expect(page.locator('summary[aria-label="More session controls"]')).toBeVisible();

  await page.locator('[data-tour="start"]').click();
  await expect(vitals).toBeVisible();
  await expect(setup).toBeHidden();
  await tab(page, 'Set up').click();
  await expect(setup).toBeVisible();
  // What could be chosen only before the start is not offered now.
  await expect(page.getByText('Show the patient pre-brief until Start')).toHaveCount(0);
  await tab(page, 'Vitals').click();
  await expect(vitals).toBeVisible();
});

test('after the sliders the vitals fold, each group saying what it is set to; the case’s rhythms come first, and what is open is remembered', async ({ page }) => {
  await page.goto('/faculty/run/anaphylaxis');
  await tab(page, 'Vitals').click();
  const vitals = page.locator('[data-run-zone="vitals"] [data-tour="vitals"]');
  const group = (name: string) => vitals.locator(`[data-group="${name}"]`);
  const summary = (name: string) => group(name).locator('[data-group-summary]');

  // The sliders are open; every group after them is folded and reads its value.
  await expect(vitals.locator('input[type="range"]')).toHaveCount(8);
  for (const name of ['rhythm', 'ecg', 'capno', 'machine', 'alarms', 'twitch', 'leads']) {
    await expect(group(name).locator('> button'), name).toHaveAttribute('aria-expanded', 'false');
  }
  await expect(summary('rhythm')).toHaveText('Sinus Rhythm');
  await expect(summary('ecg')).toHaveText('Normal');
  await expect(summary('leads')).toHaveText('II only');
  await expect(vitals.getByRole('button', { name: 'Atrial Fibrillation' })).toHaveCount(0);

  // Open, the case's own rhythms come first, in the order the case names
  // them; every other rhythm follows.
  await openGroup(page, 'rhythm');
  await expect(vitals.locator('[data-rhythms="case"] button')).toHaveText(['Sinus Rhythm', 'Sinus Tachycardia', 'PEA']);
  await expect(vitals.locator('[data-rhythms="others"]').getByRole('button', { name: 'Atrial Fibrillation' })).toBeVisible();
  await vitals.locator('[data-rhythms="case"]').getByRole('button', { name: 'Sinus Tachycardia' }).click();
  await expect(summary('rhythm')).toHaveText('Sinus Tachycardia');

  // A group's line follows what it is set to, folded or not.
  await openGroup(page, 'leads');
  await group('leads').getByRole('button', { name: 'Add V5 lead' }).click();
  await expect(summary('leads')).toHaveText('II and V5');
  await group('leads').locator('> button').click();
  await expect(group('leads').getByRole('button', { name: 'Remove V5 lead' })).toHaveCount(0);
  await expect(summary('leads')).toHaveText('II and V5');

  // The next run on this device opens with the same groups open: Rhythm,
  // not the leads that were closed again.
  await page.goto('/faculty/run/last-nerve-block');
  await tab(page, 'Vitals').click();
  await expect(group('rhythm').locator('> button')).toHaveAttribute('aria-expanded', 'true');
  await expect(group('leads').locator('> button')).toHaveAttribute('aria-expanded', 'false');
  // And this case's rhythms are its own.
  await expect(vitals.locator('[data-rhythms="case"] button')).toHaveText([
    'Sinus Rhythm',
    'Sinus Tachycardia',
    'Ventricular Tachycardia',
    'Asystole',
  ]);
});
