import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, fitsDown, inReach, openGroup, scrollAtRest, showControls, test, wheelOverTheControls, zoneBox } from './fixtures';

/**
 * The faculty run screen's panel and its tabs, what the screen remembers,
 * and how its controls are reached in a window that fits.
 *
 * The screen is the monitor beside one panel with one row of tabs (Run,
 * Controls, Patient, Record, Set up); from 1440 px wide the Controls are a
 * column of their own. A panel behind a tab is hidden, not taken off the
 * page, so it keeps what it held; and three choices are kept for the next
 * run on the same device (`src/components/controller/runLayout.ts`). Each
 * test has a browser of its own, so nothing is remembered from one test to
 * the next.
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
 * The bundled case with a scene to read aloud, which is what gives the Run
 * tab its Script view. The scene is the case's own summary, and the case is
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


test('the panel keeps a draft behind its tabs, and its tabs take the arrow keys', async ({ page }) => {
  await page.goto('/faculty/run/quick-start');
  await expect(page.locator('[data-tour="start"]')).toBeVisible();

  // The fixed markers: each zone and the clock are on the page once, and
  // so is the monitor (a second one would be a second heartbeat clock).
  for (const zone of ['monitor', 'panel', 'flow', 'controls']) {
    await expect(page.locator(`[data-run-zone="${zone}"]`)).toHaveCount(1);
  }
  await expect(page.locator('[data-run-zone="monitor"]')).toBeVisible();
  await expect(page.locator('[data-run-clock]')).toHaveCount(1);
  await expect(page.locator('[data-run-clock]')).toHaveText('0:00');
  await expect(page.locator('[data-monitor]')).toHaveCount(1);
  await expect(page.locator('[data-run-zone="monitor"] [data-monitor]')).toBeVisible();
  // Under the monitor, the box for a note.
  await expect(page.locator('[data-run-zone="monitor"] [data-note-box]')).toBeVisible();
  // One row of tabs. The Controls are one of them up to 1440 px wide, and
  // a column of their own from there.
  const wide = (page.viewportSize()?.width ?? 0) >= 1440;
  await expect(page.getByRole('tablist', { name: 'Run screen' }).getByRole('tab')).toHaveText(
    wide ? ['Run', 'Patient', 'Record', 'Set up'] : ['Run', 'Controls', 'Patient', 'Record', 'Set up'],
  );
  if (wide) await expect(page.locator('[data-run-zone="controls"]')).toBeVisible();

  // Set up opens first. A result is half typed on the Patient tab.
  await expect(tab(page, 'Set up')).toHaveAttribute('aria-selected', 'true');
  await tab(page, 'Patient').click();
  await page.getByRole('button', { name: 'Type a result…' }).click();
  await page.getByLabel('Result name').fill('A draft');

  // The row of tabs is one stop for the Tab key: the chosen tab takes it.
  await expect(tab(page, 'Patient')).toHaveAttribute('tabindex', '0');
  await expect(tab(page, 'Record')).toHaveAttribute('tabindex', '-1');
  await expect(tab(page, 'Run')).toHaveAttribute('tabindex', '-1');

  // Right goes to the record and shows it; the draft is hidden, not gone.
  await tab(page, 'Patient').focus();
  await page.keyboard.press('ArrowRight');
  await expect(tab(page, 'Record')).toBeFocused();
  await expect(tab(page, 'Record')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Result name')).toBeHidden();
  await expect(page.locator('[data-run-record]')).toBeVisible();

  await page.keyboard.press('ArrowLeft');
  await expect(tab(page, 'Patient')).toBeFocused();
  await expect(page.getByLabel('Result name')).toHaveValue('A draft');

  // End is the last tab, Home the first.
  await page.keyboard.press('End');
  await expect(tab(page, 'Set up')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Home');
  await expect(tab(page, 'Run')).toHaveAttribute('aria-selected', 'true');

  // A note written under the monitor is in the record.
  await page.getByLabel('New note').fill('Called for help early');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await tab(page, 'Record').click();
  await page.locator('[data-run-record]').getByRole('tab', { name: 'Notes', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Faculty notes' })).toContainText('Called for help early');
  // And the box says it was taken.
  await expect(page.locator('[data-last-note]')).toContainText('Called for help early');
});

test('the Run tab keeps what a hidden view held, and / brings the event list back from any tab', async ({ page }) => {
  await withScript(page);
  await page.goto(`/faculty/run/${CASE}`);
  await expect(page.locator('[data-tour="start"]')).toBeVisible();

  // Before the start a case with a script opens on it. The tour's anchor is
  // on the one view that is on screen, though all of them are on the page.
  await tab(page, 'Run').click();
  await expect(tab(page, 'Script')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-run-zone="flow"] [data-tab="script"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-run-zone="flow"] [data-tab]')).toHaveCount(3);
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

  // "/" from another tab of the panel shows the Run tab and the event list
  // first, then takes the filter.
  await tab(page, 'Record').click();
  await expect(filter).toBeHidden();
  await page.keyboard.press('/');
  await expect(tab(page, 'Run')).toHaveAttribute('aria-selected', 'true');
  await expect(tab(page, 'All events')).toHaveAttribute('aria-selected', 'true');
  await expect(filter).toBeFocused();
  await expect(filter).toHaveValue(word);
  await filter.fill('');

  // The first time the case runs the Flow trims to the critical actions.
  // Switched off, it stays off after a look at another tab.
  await page.locator('[data-tour="start"]').click();
  await expect(tab(page, 'Now')).toHaveAttribute('aria-selected', 'true');
  await tab(page, 'All events').click();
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
  await page.locator('[data-tour="start"]').click();
  await tab(page, 'All events').click();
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
  // One at a time: a press in the instant after the next event changes is not taken.
  for (const event of scenario.events.slice(0, 6)) {
    await expect(page.locator(`[data-next-bar="${event.id}"]`)).toBeVisible();
    await page.waitForTimeout(500);
    await page.keyboard.press('n');
  }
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

test('the ramp, Critical only and the open groups are remembered for the next run; the panel’s tab is not', async ({ page }) => {
  await page.goto(`/faculty/run/${CASE}`);
  await expect(page.locator('[data-tour="start"]')).toBeVisible();
  const critical = page.getByRole('button', { name: 'Critical only' });
  const showAll = page.getByRole('button', { name: 'Show all', exact: true });
  const showThem = page.getByRole('button', { name: /non-critical actions? hidden/ });

  // A browser that has stored nothing opens as the screen always has: Set
  // up open before the start, the ramp at 3 s.
  await expect(tab(page, 'Set up')).toHaveAttribute('aria-selected', 'true');
  await showControls(page);
  await expect(page.getByRole('radio', { name: '3 s' })).toHaveAttribute('aria-checked', 'true');
  expect(await storedLayout(page)).toBeNull();

  // The ramp is kept as soon as it is chosen. Critical only pressed before
  // the start, while the case is being read through, is not.
  await page.getByRole('radio', { name: '10 s' }).click();
  await tab(page, 'Run').click();
  await critical.click();
  await critical.click();
  await tab(page, 'Record').click();
  expect(await storedLayout(page)).toEqual({ rampSec: 10, criticalOnly: null, openControls: [] });

  // The first run: the panel turns to Run, and Critical only comes on by itself.
  await page.locator('[data-tour="start"]').click();
  await expect(tab(page, 'Run')).toHaveAttribute('aria-selected', 'true');
  await tab(page, 'All events').click();
  await expect(showAll).toHaveAttribute('aria-pressed', 'false');
  await expect(critical).toHaveAttribute('aria-pressed', 'true');

  // The link under the list that shows the hidden actions is a look, not a choice.
  await showThem.click();
  await expect(critical).toHaveAttribute('aria-pressed', 'false');
  expect(await storedLayout(page)).toEqual({ rampSec: 10, criticalOnly: null, openControls: [] });

  // Set with its own button: the instructor's, and kept. A tab chosen is not.
  await critical.click();
  await critical.click();
  await tab(page, 'Patient').click();
  expect(await storedLayout(page)).toEqual({ rampSec: 10, criticalOnly: false, openControls: [] });

  // After Reset the case has not started again: Set up is open, and what
  // is pressed is not kept.
  await page.locator('summary[aria-label="More session controls"]').click();
  await page.getByRole('menuitem', { name: '↺ Reset' }).click();
  await page.getByRole('menuitem', { name: 'Discard attempt and restart' }).click();
  await expect(page.locator('[data-run-clock]')).toHaveText('0:00');
  await expect(page.locator('[data-tour="start"]')).toHaveText(/Start/);
  await expect(tab(page, 'Set up')).toHaveAttribute('aria-selected', 'true');
  await tab(page, 'Run').click();
  await critical.click();
  await expect(critical).toHaveAttribute('aria-pressed', 'true');
  expect(await storedLayout(page)).toEqual({ rampSec: 10, criticalOnly: false, openControls: [] });

  await page.locator('[data-tour="start"]').click();
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await expect(page).toHaveURL(/\/debrief\/[^/]+$/);

  // The next run. Before the start it is laid out for reading as ever,
  // with the ramp as it was left.
  await page.goto(`/faculty/run/${CASE}`);
  await expect(page.locator('[data-tour="start"]')).toBeVisible();
  await expect(tab(page, 'Set up')).toHaveAttribute('aria-selected', 'true');
  await showControls(page);
  await expect(page.getByRole('radio', { name: '10 s' })).toHaveAttribute('aria-checked', 'true');
  await tab(page, 'Run').click();
  await expect(critical).toHaveAttribute('aria-pressed', 'false');
  await expect(showAll).toHaveAttribute('aria-pressed', 'true');

  // At the start Critical only stays off. (Show all folds in the same step,
  // so once it has, the Flow has made up its mind.)
  await page.locator('[data-tour="start"]').click();
  await tab(page, 'All events').click();
  await expect(showAll).toHaveAttribute('aria-pressed', 'false');
  await expect(critical).toHaveAttribute('aria-pressed', 'false');
});

test('a panel that is hidden gives up the focus', async ({ page }) => {
  // Below 1440 px wide, where the Controls are a tab like the others.
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto(`/faculty/run/${CASE}`);
  await expect(page.locator('[data-tour="start"]')).toBeVisible();

  await tab(page, 'Patient').click();
  await page.getByRole('button', { name: 'Type a result…' }).click();
  const result = page.getByLabel('Result name');
  await result.fill('Half typed');
  await expect(result).toBeFocused();

  // A tap on a tab does not move the focus in every browser (an iPad's
  // leaves it in the field), so the tab is chosen here without a pointer.
  await tab(page, 'Controls').dispatchEvent('click');
  await expect(tab(page, 'Controls')).toHaveAttribute('aria-selected', 'true');
  await expect(result).toBeHidden();
  await expect(result).not.toBeFocused();

  // With the focus given up the shortcuts work: Space starts the case, and
  // the draft is still there behind its tab.
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
  await tab(page, 'Patient').click();
  await expect(result).toHaveValue('Half typed');

  // The same for a view inside a tab: the event list's filter, then another tab.
  await tab(page, 'Run').click();
  await tab(page, 'All events').click();
  const filter = page.getByLabel('Filter events and actions');
  await filter.fill('a');
  await expect(filter).toBeFocused();
  await tab(page, 'Record').dispatchEvent('click');
  await expect(filter).toBeHidden();
  await expect(filter).not.toBeFocused();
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
 * Presses a button whose label says the opposite once pressed, then
 * presses again at the very point of the first press (where a finger
 * would still be), and says what was found: each press does what the
 * label said, and the button keeps its place and its size on both axes.
 * `labels` is what it reads before the first press and after it.
 *
 * With `within`, its place is taken within that box and not the window:
 * where the page scrolls, a row the press adds to the monitor above moves
 * the whole card down, and what is held here is that the button does not
 * move in its own row.
 */
async function pressTwiceInPlace(page: Page, button: Locator, labels: [string, string], within?: Locator) {
  // Both boxes are read in one go, in the same frame: on a running case
  // the monitor above can change height between two reads (a reading's
  // "ago" grows a digit and wraps), and where the page scrolls that moves
  // everything under it.
  const around = within ? await within.elementHandle() : null;
  const place = () =>
    button.evaluate((el, box) => {
      const at = el.getBoundingClientRect();
      const origin = box ? box.getBoundingClientRect() : { x: 0, y: 0 };
      return {
        box: { x: at.x - origin.x, y: at.y - origin.y, width: at.width, height: at.height },
        origin: { x: origin.x, y: origin.y },
      };
    }, around);
  const centre = async () => {
    const { box, origin } = await place();
    return { x: origin.x + box.x + box.width / 2, y: origin.y + box.y + box.height / 2 };
  };
  await expect(button).toHaveText(labels[0]);
  expect(await inReach(button), `${labels[0]} can be seen and pressed`).toBe(true);
  const before = (await place()).box;
  const first = await centre();
  await page.mouse.click(first.x, first.y);
  await expect(button).toHaveText(labels[1]);
  expect((await place()).box, `${labels[1]} is where ${labels[0]} was, the same size`).toEqual(before);
  // The same point, as the finger has it: in the window, or in its card where the card moved.
  // A row added to the monitor can push it under the bar at the window's foot
  // on a small phone: it is scrolled back to, as a person would.
  if (within && !(await inReach(button))) await button.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const again = within ? await centre() : first;
  await page.mouse.click(again.x, again.y);
  await expect(button).toHaveText(labels[0]);
  expect((await place()).box, `and so is ${labels[0]} again`).toEqual(before);
}

/**
 * A window that fits: 1024 px wide and 640 px tall or more. The page does
 * not scroll there, and each column scrolls on its own: the open tab, from
 * 1440 px the Controls, and the monitor's (`RunCockpit.tsx`), where the
 * monitor preview is scaled to fit (`FitMonitor.tsx`). Whatever of the
 * Controls the window leaves no room for is reached by scrolling them, and
 * the monitor stays where it is.
 */
test.describe('in a window that fits', () => {
  // The wheel is turned for real, and Playwright's WebKit takes no wheel
  // while it stands in for a tablet: here it is a window of that engine.
  test.use({ isMobile: false });

  const startButton = (page: Page) => page.locator('[data-tour="start"]');
  const sliders = (page: Page) => page.locator('[data-run-zone="controls"] input[type="range"]');
  /** The last control of the vitals, once its group (ECG leads) is open: it
   *  adds a second ECG lead, and then takes it away. */
  const lastControl = (page: Page) => page.locator('[data-run-zone="controls"] [data-group="leads"] button').last();

  /**
   * Turns the wheel over the Controls until their last control is in
   * reach, and says what was found on the way: the page never scrolls, and
   * the monitor stays where it was.
   */
  async function wheelToTheLastControl(page: Page) {
    expect(await fitsDown(page), 'the page is no taller than the window').toBe(true);
    await openGroup(page, 'leads');
    const monitor = await zoneBox(page, 'monitor');
    const last = lastControl(page);
    await expect(last).toHaveText('Add V5 lead');

    await wheelOverTheControls(page, () => inReach(last));
    await expect.poll(() => inReach(last), 'the wheel brings the last control into the window').toBe(true);
    expect(await zoneBox(page, 'monitor'), 'the monitor has not moved').toEqual(monitor);
    expect(await fitsDown(page), 'the page is still no taller than the window').toBe(true);
  }

  /**
   * Presses the last control where the wheel left it, twice, both times at
   * the point the first press was made: it does what it says each time, and
   * neither the row it adds to the monitor (a V5 trace, in another column)
   * nor its own longer label moves it or changes its size.
   */
  async function pressTheLastControl(page: Page) {
    const last = lastControl(page);
    const summary = page.locator('[data-run-zone="controls"] [data-group="leads"] [data-group-summary]');
    await pressTwiceInPlace(page, last, ['Add V5 lead', 'Remove V5 lead']);
    await expect(summary).toHaveText('II only');
  }

  for (const size of [
    { width: 1366, height: 950 },
    { width: 1024, height: 900 },
    { width: 1440, height: 900 },
    { width: 1920, height: 1080 },
  ]) {
    test(`with a case’s rules on, a wheel over the Controls reaches their last control at ${size.width} by ${size.height}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto(`/faculty/run/${CASE_WITH_RULES}`);
      await expect(startButton(page)).toBeVisible();
      await page.locator('[data-rules="automatic"]').click();
      await expect(page.getByTestId('rules-panel')).toBeVisible();

      await wheelToTheLastControl(page);
      await pressTheLastControl(page);

      // Running, the monitor shows the machine readings too, and is still
      // whole where it was.
      await startButton(page).click();
      await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
      await expect(
        page.locator('[data-run-zone="monitor"]').getByRole('button', { name: 'Paw alarm setup' }),
        'the monitor shows the machine readings',
      ).toBeVisible();
      expect(await inReach(page.locator('[data-run-zone="monitor"] [data-monitor]')), 'the monitor is whole').toBe(true);
      await showControls(page);
      await wheelToTheLastControl(page);
      await pressTheLastControl(page);
    });
  }

  /** Puts every row the monitor can have on it: machine readings (the rules do), an arterial line, V5 and a twitch monitor. */
  async function everyRowOn(page: Page) {
    await page.goto(`/faculty/run/${CASE_WITH_RULES}`);
    await expect(startButton(page)).toBeVisible();
    await page.locator('[data-rules="automatic"]').click();
    await startButton(page).click();
    await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
    await showControls(page);
    const controls = page.locator('[data-run-zone="controls"]');
    await controls.getByRole('button', { name: 'Place A-line', exact: true }).click();
    for (const [group, name] of [
      ['leads', 'Add V5 lead'],
      ['twitch', 'Attach twitch monitor'],
    ] as const) {
      await openGroup(page, group);
      await controls.locator(`[data-group="${group}"]`).getByRole('button', { name, exact: true }).click();
    }
    const monitor = page.locator('[data-run-zone="monitor"]');
    for (const tile of ['ART', 'ST V5', 'TOF', 'Paw']) {
      await expect(monitor.getByRole('button', { name: `${tile} alarm setup` }).or(monitor.getByText(tile, { exact: true })).first()).toBeVisible();
    }
  }

  // Tablets on their side (an iPad at 1024 by 768, iPad Air and Pro 11
  // inch, iPad Pro 12.9 inch, and an iPad mini and an Air with Safari's
  // bars taking some of the height) and two laptops.
  for (const size of [
    { width: 1024, height: 768 },
    { width: 1133, height: 680 },
    { width: 1180, height: 750 },
    { width: 1180, height: 820 },
    { width: 1194, height: 834 },
    { width: 1366, height: 1024 },
    { width: 1280, height: 720 },
    { width: 1366, height: 768 },
  ]) {
    test(`with every row on the monitor, the whole monitor, the clock and the phase stay in view at ${size.width} by ${size.height}`, async ({ page }) => {
      await page.setViewportSize(size);
      await everyRowOn(page);
      const monitor = page.locator('[data-run-zone="monitor"] [data-monitor]');
      // The preview is scaled to its column, never below the least that reads.
      const scale = Number(await page.locator('[data-monitor-scale]').getAttribute('data-monitor-scale'));
      expect(scale, 'the preview is not scaled below 60%').toBeGreaterThanOrEqual(0.6);
      expect(await fitsDown(page), 'the page is no taller than the window').toBe(true);
      expect(await inReach(monitor), 'the whole monitor is in view').toBe(true);
      // The bar: the clock, the phase, and the session's controls.
      for (const what of [
        page.locator('[data-run-clock]'),
        page.getByRole('navigation', { name: 'Phase of care' }),
        page.getByRole('button', { name: '⏸ Pause' }),
        page.getByRole('button', { name: '■ End session' }),
      ]) {
        expect(await inReach(what), `${await what.first().innerText()} is in reach`).toBe(true);
      }
      // The last of the Controls is reached by the wheel, and the monitor stays where it is.
      const at = await zoneBox(page, 'monitor');
      const last = page.locator('[data-run-zone="controls"] [data-group="leads"] button').last();
      await wheelOverTheControls(page, () => inReach(last));
      await expect.poll(() => inReach(last)).toBe(true);
      expect(await zoneBox(page, 'monitor'), 'the monitor has not moved').toEqual(at);
      expect(await inReach(monitor), 'and is still whole').toBe(true);
      // Paused and resumed from the bar.
      await page.getByRole('button', { name: '⏸ Pause' }).click();
      await expect(page.getByRole('button', { name: '▶ Resume' })).toBeVisible();
      await page.getByRole('button', { name: '▶ Resume' }).click();
      await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
    });
  }

  // The short windows, where the monitor is scaled near or to its floor.
  for (const size of [
    { width: 1133, height: 680 },
    { width: 1024, height: 768 },
    { width: 1180, height: 750 },
    { width: 1280, height: 720 },
  ]) {
    test(`with every row on, a note is taken and confirmed with the whole monitor and its alarm strip in view, nothing scrolled, at ${size.width} by ${size.height}`, async ({ page }) => {
      await page.setViewportSize(size);
      await everyRowOn(page);
      await tab(page, 'Run').click();
      const column = page.locator('[data-run-zone="monitor"]');
      const monitor = column.locator('[data-monitor]');
      const strip = monitor.getByText('No active alarms').or(monitor.getByRole('alert')).first();
      const note = page.getByLabel('New note');
      // Read where they are before anything scrolls them into view.
      const allInView = async (when: string) => {
        expect(await column.evaluate((el) => el.scrollTop), `${when}: nothing in the monitor's column is scrolled`).toBe(0);
        expect(await inReach(monitor), `${when}: the whole monitor`).toBe(true);
        expect(await inReach(strip), `${when}: its alarm strip`).toBe(true);
        expect(await inReach(note), `${when}: the note box`).toBe(true);
        expect(await inReach(page.getByRole('button', { name: 'Add', exact: true })), `${when}: Add`).toBe(true);
      };
      await allInView('before a note');
      for (const [n, words] of [
        [1, 'Called for help early'],
        [2, 'Asked for the cuff to cycle'],
      ] as const) {
        await note.fill(words);
        await page.getByRole('button', { name: 'Add', exact: true }).click();
        // Taken once, and said so in the box itself, with the monitor still whole.
        await expect(note).toHaveValue('');
        await expect(note).toHaveAttribute('placeholder', new RegExp(`^Last note at \\d+:\\d\\d: ${words}$`));
        await expect(page.locator('[data-last-note]')).toContainText(words);
        await allInView(`after note ${n}`);
      }
      await tab(page, 'Record').click();
      await page.locator('[data-run-record]').getByRole('tab', { name: 'Notes', exact: true }).click();
      await expect(page.getByRole('list', { name: 'Faculty notes' }).getByRole('listitem')).toHaveCount(2);
    });
  }

  test('the alarm setup opens at full size over a scaled monitor, and works', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await everyRowOn(page);
    const scale = Number(await page.locator('[data-monitor-scale]').getAttribute('data-monitor-scale'));
    expect(scale, 'the preview is scaled here').toBeLessThan(1);
    await page.locator('[data-run-zone="monitor"]').getByRole('button', { name: 'HR alarm setup' }).click();
    const dialog = page.getByRole('dialog', { name: 'Alarm setup' });
    await expect(dialog).toBeVisible();
    // Not inside the scaled picture: drawn at the size it was made for.
    expect(await dialog.evaluate((el) => el.closest('[style*="scale("]') === null), 'outside the scale').toBe(true);
    const raise = dialog.getByRole('button', { name: 'Raise HR high alarm limit' });
    const box = (await raise.boundingBox())!;
    const unscaled = await raise.evaluate((el) => ({ width: (el as HTMLElement).offsetWidth, height: (el as HTMLElement).offsetHeight }));
    expect({ width: box.width, height: box.height }, 'its buttons at their own size').toEqual(unscaled);
    expect(await inReach(raise), 'and in reach').toBe(true);
    // Over the monitor, and it does what it says.
    const over = (await page.locator('[data-run-zone="monitor"] [data-monitor]').boundingBox())!;
    const at = (await dialog.boundingBox())!;
    expect(at.y).toBeGreaterThanOrEqual(over.y - 1);
    expect(at.y + at.height).toBeLessThanOrEqual(over.y + over.height + 1);
    const limits = page.locator('[data-run-zone="monitor"]').getByRole('button', { name: 'HR alarm setup' });
    const before = await limits.innerText();
    await raise.click();
    await expect(limits).not.toHaveText(before);
    await dialog.getByRole('button', { name: 'Close alarm setup' }).click();
    await expect(dialog).toHaveCount(0);
  });

  test('each column keeps its scroll to itself, and the monitor stays whole at every height', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(`/faculty/run/${CASE}`);
    await expect(startButton(page)).toBeVisible();
    await startButton(page).click();
    await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
    await showControls(page);
    for (const size of [
      { width: 1366, height: 900 },
      { width: 1366, height: 1024 },
      { width: 1024, height: 1366 },
      { width: 1440, height: 900 },
      { width: 1920, height: 1080 },
    ]) {
      await page.setViewportSize(size);
      const where = `at ${size.width} by ${size.height}`;
      expect(await fitsDown(page), `the page is no taller than the window ${where}`).toBe(size.width < 1024 ? false : true);
      if (size.width < 1024) continue;
      expect(await inReach(page.locator('[data-run-zone="monitor"] [data-monitor]')), `the monitor is whole ${where}`).toBe(true);
      // The Controls scroll in a box of their own, which keeps a scroll past its end.
      const box = await page.locator('[data-run-zone="controls"]').evaluate((el) => {
        const style = getComputedStyle(el.parentElement!);
        return { scrolls: style.overflowY, pastTheEnd: style.overscrollBehaviorY };
      });
      expect(box, `the Controls' own scroll ${where}`).toEqual({ scrolls: 'auto', pastTheEnd: 'contain' });
    }
  });

  test('the tour never moves the monitor', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 950 });
    await page.goto(`/faculty/run/${CASE}?demo=1`);
    // This browser has seen the tour (`fixtures.ts`), so it is asked for.
    const restart = page.getByRole('button', { name: '↻ Restart tour' });
    await expect(restart).toBeVisible();
    await restart.click();
    const card = page.getByRole('dialog', { name: /^Demo tour/ });
    await expect(card).toBeVisible();
    const monitor = await zoneBox(page, 'monitor');

    // Every step, at an ordinary pace: the step on the vitals shows the
    // Controls' tab and the sliders; the monitor stays where it is.
    for (;;) {
      await scrollAtRest(page);
      expect(await zoneBox(page, 'monitor'), `the monitor at “${await card.getAttribute('aria-label')}”`).toEqual(monitor);
      const at = (await card.getAttribute('aria-label')) ?? '';
      // The steps on the Flow open the Run tab, from Set up before the start
      // and from the Controls after the step on the vitals.
      if (/Pace the case|Mark learner actions/.test(at)) {
        await expect(tab(page, 'Run')).toHaveAttribute('aria-selected', 'true');
        await expect(page.locator('[data-tour="flow"]')).toBeVisible();
      }
      if (/Drive the physiology/.test(at)) {
        await expect(tab(page, 'Controls')).toHaveAttribute('aria-selected', 'true');
        await expect(sliders(page)).toHaveCount(8);
        expect(await inReach(sliders(page).first()), 'the step shows the first slider').toBe(true);
      }
      const next = card.getByRole('button', { name: 'Next →' });
      if (!(await next.count())) break;
      await next.click();
    }
  });
});

test('the Set up tab is open before the start and one tap away after it; the bar keeps only what is used all the time', async ({ page }) => {
  await page.goto(`/faculty/run/${CASE}`);
  const setup = page.locator('[data-run-setup]');
  const run = page.locator('[data-run-zone="flow"]');
  await expect(setup).toBeVisible();
  await expect(run).toBeHidden();
  // Connecting the display is there, with the code the bar shows.
  const code = (await page.locator('[data-session-code]').first().innerText()).trim();
  await expect(page.locator('[data-tour="connect"]')).toContainText(code);
  // No band stands between the bar and the columns.
  await expect(page.getByText('Before you start')).toHaveCount(0);
  await expect(page.getByTestId('rules-panel')).toHaveCount(0);
  // The bar: Start, the menu, End; copying, Auto events and Reset are in the menu.
  await expect(page.getByRole('button', { name: 'Auto events: off' })).toHaveCount(0);
  await expect(page.locator('summary[aria-label="More session controls"]')).toBeVisible();

  await page.locator('[data-tour="start"]').click();
  await expect(run).toBeVisible();
  await expect(setup).toBeHidden();
  await tab(page, 'Set up').click();
  await expect(setup).toBeVisible();
  // What could be chosen only before the start is not offered now.
  await expect(page.getByText('Show the patient pre-brief until Start')).toHaveCount(0);
  await tab(page, 'Run').click();
  await expect(run).toBeVisible();
});

test('after the sliders the vitals fold, each group saying what it is set to; the case’s rhythms come first, and what is open is remembered', async ({ page }) => {
  await page.goto('/faculty/run/anaphylaxis');
  await showControls(page);
  const vitals = page.locator('[data-run-zone="controls"]');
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
  await showControls(page);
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

for (const size of [
  { width: 375, height: 812 },
  { width: 320, height: 640 },
]) test(`on a phone ${size.width} wide, the buttons that say the opposite once pressed stay under the finger`, async ({ page }) => {
  // The narrowest the Controls are drawn: a phone held upright, where a
  // row's words take most of its width and a longer label would wrap the
  // button onto a line of its own, or squeeze it beside another button.
  await page.setViewportSize(size);
  await page.goto('/faculty/run/anaphylaxis');
  await expect(page.locator('[data-tour="start"]')).toBeVisible();
  for (const running of [false, true]) {
    if (running) {
      await page.locator('[data-tour="start"]').click();
      await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
    }
    for (const [group, labels] of [
      ['leads', ['Add V5 lead', 'Remove V5 lead']],
      ['twitch', ['Attach twitch monitor', 'Remove twitch monitor']],
      ['machine', ['Show machine readings', 'Hide machine readings']],
    ] as const) {
      await openGroup(page, group);
      const card = page.locator(`[data-run-zone="controls"] [data-group="${group}"]`);
      const button = card.getByRole('button', { name: new RegExp(`^(${labels[0]}|${labels[1]})$`) });
      // Its own row: the words beside it change with the press, and it must not move in it.
      const row = button.locator('xpath=ancestor::div[1]');
      await button.scrollIntoViewIfNeeded();
      await pressTwiceInPlace(page, button, [...labels], row);
    }
  }
  // None of those presses was the bar's.
  await expect(page.locator('[data-next-bar="cefazolin-given"]')).toBeVisible();
});

test('turned on its side and back, the screen keeps the drafts, the tab, one monitor and one clock', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto(`/faculty/run/${CASE}`);
  await page.locator('[data-tour="start"]').click();
  await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
  await page.getByLabel('New note').fill('A half-written note');
  await tab(page, 'Patient').click();
  await page.getByRole('button', { name: 'Type a result…' }).click();
  await page.getByLabel('Result name').fill('A half-typed result');
  const clock = page.locator('[data-run-clock]');
  const seconds = async () => {
    const [m, s] = (await clock.innerText()).split(':').map(Number);
    return m * 60 + s;
  };
  for (const size of [
    { width: 820, height: 1180 },
    { width: 1180, height: 820 },
    { width: 1024, height: 768 },
  ]) {
    await page.setViewportSize(size);
    const where = `at ${size.width} by ${size.height}`;
    await expect(page.getByLabel('New note'), where).toHaveValue('A half-written note');
    await expect(page.getByLabel('Result name'), where).toHaveValue('A half-typed result');
    await expect(tab(page, 'Patient'), where).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-monitor]'), where).toHaveCount(1);
    await expect(page.locator('[data-run-clock]'), where).toHaveCount(1);
  }
  // One clock: it runs at the rate of time, not faster.
  const from = await seconds();
  await page.waitForTimeout(3000);
  const ran = (await seconds()) - from;
  expect(ran, 'three seconds of time run three seconds on the clock').toBeGreaterThanOrEqual(2);
  expect(ran).toBeLessThanOrEqual(4);
});
