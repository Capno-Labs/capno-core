import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, inReach, test } from './fixtures';

/**
 * The run sheet in place of the Now view: off until asked for; the live
 * row's actions are marked where they stand; nothing on it fires; reading
 * ahead in it is not lost when an event fires. What must be in view at once
 * is measured as the page stands, before anything scrolls to it. The case is
 * made up here: five changes, and three things to watch for after the second.
 */
const bundled = JSON.parse(
  readFileSync(join(__dirname, '..', 'src', 'scenarios', 'laryngospasm-lma.json'), 'utf8'),
) as { id: string };
const PARTS = [
  { id: 'one', label: 'First change', say: 'We can start.', effects: [], actions: ['Answers the question'] },
  {
    id: 'two',
    label: 'Second change',
    say: 'Something looks different.',
    effects: [{ vitals: { hr: 99, sbp: 101, dbp: 61 }, overSec: 90 }],
    actions: ['Looks at the screen', 'Asks the room', 'Says it out loud'],
  },
  { id: 'three', label: 'Third change', say: 'Tell me what you see.', effects: [{ vitals: { hr: 104 } }], actions: ['Gives an update'] },
  { id: 'four', label: 'Fourth change', say: 'And now?', effects: [], actions: ['Looks again'] },
  { id: 'five', label: 'Fifth change', say: 'That is better.', effects: [{ vitals: { hr: 80 } }], actions: ['Closes the loop'] },
];
const actionId = (part: string, i: number) => `${part}-${i}`;
const RESULT = 'Made-up lab panel';
const scenario = {
  ...bundled,
  results: [{ id: 'made-up', label: RESULT, items: [{ name: 'Test value', value: '1' }] }],
  phases: PARTS.map((p) => ({
    id: p.id,
    label: p.label,
    script: [
      { id: `say-${p.id}`, kind: 'say', text: p.say, as: 'Colleague' },
      { id: `sim-${p.id}`, kind: 'sim', text: '', eventId: p.id },
    ],
  })),
  events: PARTS.map((p) => ({
    id: p.id,
    label: p.label,
    category: 'other',
    phaseHint: p.id,
    effects: p.effects,
    actionIds: p.actions.map((_, i) => actionId(p.id, i)),
    // This one sends a result and changes nothing else.
    ...(p.id === 'four' ? { releasesResults: ['made-up'] } : {}),
  })),
  expectedActions: PARTS.flatMap((p) =>
    p.actions.map((label, i) => ({ id: actionId(p.id, i), label, phase: p.id, critical: false, points: 1 })),
  ),
  expectedProgression: [],
  rubric: [],
};

const sheet = (page: Page) => page.locator('[data-run-sheet]');
const row = (page: Page, id: string) => page.locator(`[data-sheet-row="${id}"]`);
const quick = (page: Page, id: string) => page.locator(`[data-quick="${id}"]`);
const fire = (page: Page) => page.locator('[data-next-bar] [data-fire]');
const back = (page: Page) => page.locator('[data-sheet-back]');
const toggle = (page: Page) => page.locator('[data-sheet-toggle]');
/** One of the four marks of an action on the sheet: All events, behind its tab, has them too. */
const mark = (page: Page, id: string, status: string) => sheet(page).locator(`[data-mark="${id}:${status}"]`);
const tool = (page: Page, id: string) => page.locator(`[data-run-tools] [data-tool="${id}"]`);
const lastOf = (part: string) => actionId(part, PARTS.find((p) => p.id === part)!.actions.length - 1);

async function open(page: Page, played: { id: string } = scenario) {
  await page.addInitScript(
    (records) => localStorage.setItem('capno:custom-scenarios:v1', JSON.stringify(records)),
    [{ id: played.id, versions: [{ savedAtIso: '2026-01-01T00:00:00.000Z', scenario: played }] }],
  );
  await page.goto(`/faculty/run/${played.id}`);
}

async function start(page: Page, played: { id: string } = scenario) {
  await open(page, played);
  await page.locator('[data-tour="start"]').click();
  await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
}

/** Fires what is next, once the last firing's own guard has passed. */
async function fireAs(page: Page, id: string) {
  await page.waitForTimeout(500);
  await expect(fire(page)).toHaveAttribute('data-fire', id);
  await fire(page).click();
  await expect(row(page, id)).toHaveAttribute('data-sheet-state', 'last');
}

/** Scrolls the list as a hand on a wheel does. */
const wheelTo = (page: Page, where: 'top' | 'foot') =>
  page.locator('[data-sheet-list]').evaluate((el, to) => {
    el.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
    el.scrollTop = to === 'top' ? 0 : el.scrollHeight;
  }, where);

test('the run sheet is off until asked for, takes the place of Now, and gives it back', async ({ page }) => {
  await start(page);
  await expect(page.locator('[data-now-list]')).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);
  await toggle(page).click();

  await expect(page.locator('[data-now]')).toHaveCount(0);
  await expect(page.locator('[data-sheet-row]:not([data-sheet-state="rest"])')).toHaveCount(PARTS.length);
  await expect(row(page, 'one')).toHaveAttribute('data-sheet-state', 'next');
  await expect(row(page, 'one')).toContainText('We can start.');
  await expect(page.locator('[data-run-zone="monitor"] [data-run-activity]')).toBeVisible();
  await expect(page.locator('[data-run-zone="monitor"] [data-note-box]')).toBeVisible();

  // The vital signs are one tap away, and the sheet one tap back.
  await tool(page, 'vitals').click();
  await expect(page.locator('[data-change-panel="vitals"]')).toBeVisible();
  await expect(sheet(page)).toBeHidden();
  await page.locator('[data-to-sheet]').click();
  await expect(sheet(page)).toBeVisible();

  await quick(page, actionId('one', 0)).click();
  await toggle(page).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.locator('[data-now]')).toBeVisible();
  await expect(page.locator('[data-next-bar]')).toHaveAttribute('data-next-bar', 'one');
});

for (const [width, height] of [[1440, 900], [1024, 640]]) {
  test(`at ${width} by ${height} the live row, its last mark, the monitor and Fire are in view together`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await start(page);
    await toggle(page).click();
    await fireAs(page, 'one');
    await fireAs(page, 'two');

    // Measured as it stands: nothing below has scrolled the page or the list.
    await expect(row(page, 'two').locator('[data-sheet-changes]')).toContainText('over 1:30');
    expect(await inReach(row(page, 'two').locator('[data-sheet-changes]')), 'what it changes').toBe(true);
    const line = row(page, 'two').locator('[data-sheet-lines="due"] [data-sheet-line]');
    await expect(line).toHaveCount(1);
    await expect(line).toContainText('Something looks different.');
    expect(await inReach(line), 'its line').toBe(true);
    for (const [i, label] of PARTS[1].actions.entries()) {
      expect(await inReach(quick(page, actionId('two', i))), `the mark of “${label}”`).toBe(true);
      expect((await quick(page, actionId('two', i)).boundingBox())!.height, 'room for a finger').toBeGreaterThanOrEqual(44);
    }
    expect(await inReach(page.locator('[data-run-zone="monitor"] [data-monitor]')), 'the monitor is whole').toBe(true);
    expect(await inReach(fire(page)), 'Fire').toBe(true);
    await expect(page.locator('[data-next-bar]')).toContainText('Third change');
    const tools = page.locator('[data-run-tools] button');
    for (const one of await tools.all()) {
      expect(await inReach(one), 'a tool').toBe(true);
      expect((await one.boundingBox())!.height, 'room for a finger').toBeGreaterThanOrEqual(44);
    }
    const tops = await tools.evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().top)));
    expect(new Set(tops).size, 'two rows').toBe(2);
    expect(await inReach(page.locator('[data-run-history]')), 'the way to the log').toBe(true);
    await expect(page.locator('[data-run-activity]')).toContainText('Second change');
    expect(await inReach(page.locator('[data-note-box] input')), 'the note box').toBe(true);
    // Small print under this could not be read.
    expect(Number(await page.locator('[data-monitor-scale]').getAttribute('data-monitor-scale'))).toBeGreaterThanOrEqual(0.8);
    const cut = await page
      .locator('[data-monitor-face] [data-tile-value]')
      .evaluateAll((all) => all.filter((one) => one.parentElement!.scrollWidth > one.parentElement!.clientWidth + 1).map((one) => one.textContent));
    expect(cut, 'no number is cut off').toEqual([]);
    if (width === 1440) for (const p of PARTS) expect(await inReach(row(page, p.id)), p.label).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight), 'the page does not scroll').toBeLessThanOrEqual(1);

    // A press at that very place marks that action, and nothing moves.
    const box = (await quick(page, lastOf('two')).boundingBox())!;
    await page.waitForTimeout(500);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(quick(page, lastOf('two'))).toContainText('Observed');
    expect((await quick(page, lastOf('two')).boundingBox())!.y, 'it stays where it was').toBeCloseTo(box.y, 0);
    await expect(quick(page, actionId('two', 0))).not.toContainText('Observed');
    await expect(row(page, 'two')).toHaveAttribute('data-sheet-state', 'last');
  });
}

test('a mark is changed and cleared in place, and a doubled tap is one', async ({ page }) => {
  await start(page);
  await toggle(page).click();
  const action = quick(page, actionId('one', 0));
  const choice = (status: string) => mark(page, actionId('one', 0), status);
  await action.dblclick();
  await expect(action).toContainText('Observed');
  await expect(choice('done')).toBeHidden();

  await page.waitForTimeout(500);
  await action.click();
  await page.waitForTimeout(500);
  await choice('delayed').click();
  await expect(action).toContainText('Delayed');

  await page.waitForTimeout(500);
  await action.click();
  await page.waitForTimeout(500);
  await choice('delayed').click();
  await expect(action).not.toContainText('Delayed');
  await expect(row(page, 'one')).toHaveAttribute('data-sheet-state', 'next');
});

/**
 * Presses what is at the middle of `then`, `ms` after a press at the middle of
 * `first`, inside the page, so that how fast the test runs has no part in it.
 */
const pressTwice = (page: Page, first: string, then: string, ms: number) =>
  page.evaluate(
    async ([a, b, wait]) => {
      const press = (selector: string) => {
        const box = document.querySelector(selector)!.getBoundingClientRect();
        const at = { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
        const hit = document.elementFromPoint(at.clientX, at.clientY)!;
        hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, ...at }));
      };
      press(a as string);
      await new Promise((done) => setTimeout(done, wait as number));
      press(b as string);
    },
    [first, then, ms] as const,
  );

test('a quick correction is taken, and recorded once; the same spot pressed twice is one press', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await start(page);
  await toggle(page).click();
  const id = actionId('one', 0);
  const other = `[data-sheet-action="${id}"] > button`;
  await pressTwice(page, other, `[data-mark="${id}:delayed"]`, 150);
  await expect(quick(page, id)).toContainText('Delayed');
  await expect(quick(page, id)).toContainText(/\d:\d\d/);
  const entries = page.locator('[data-run-activity]').getByRole('listitem').filter({ hasText: PARTS[0].actions[0] });
  await expect(entries).toHaveCount(1);
  await expect(entries).toContainText('Delayed');

  // Opened and closed by the same spot: the doubled press is not the closing.
  await page.waitForTimeout(500);
  await pressTwice(page, other, other, 150);
  await expect(mark(page, id, 'done')).toBeVisible();
  await expect(entries).toHaveCount(1);
});

test('a quick correction by key is taken, and a doubled key is one press', async ({ page }) => {
  await start(page);
  await toggle(page).click();
  const id = actionId('one', 0);
  const other = page.locator(`[data-sheet-action="${id}"] > button`);
  // A click made by key has no detail, and the focus has moved by the second.
  await other.evaluate(async (button: HTMLElement) => {
    button.click();
    await new Promise((done) => setTimeout(done, 150));
    (document.activeElement as HTMLElement).click();
  });
  await expect(mark(page, id, 'done')).toBeFocused();
  await expect(mark(page, id, 'done')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Tab');
  // Not every browser goes to a button by Tab.
  await mark(page, id, 'delayed').focus();
  await page.keyboard.press('Enter');
  await expect(quick(page, id)).toContainText('Delayed');
});

/** Fires what is next and, as soon as the sheet shows it, presses the middle of an action's mark. */
const fireAndPress = (page: Page, event: string, action: string) =>
  page.evaluate(
    async ([fired, pressed]) => {
      document.querySelector<HTMLElement>('[data-next-bar] [data-fire]')!.click();
      const drawn = () => document.querySelector(`[data-sheet-row="${fired}"]`)?.getAttribute('data-sheet-state') === 'last';
      const from = performance.now();
      while (!drawn() && performance.now() - from < 2000) await new Promise((next) => setTimeout(next, 5));
      const box = document.querySelector(`[data-quick="${pressed}"]`)!.getBoundingClientRect();
      const at = { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
      document
        .elementFromPoint(at.clientX, at.clientY)!
        .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, ...at }));
    },
    [event, action] as const,
  );

test('as an event fires, a press on a mark that stayed put is taken and one on a mark that just came is not', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await start(page);
  await toggle(page).click();
  await fireAs(page, 'one');
  await fireAs(page, 'two');
  await page.waitForTimeout(500);
  await fireAndPress(page, 'three', actionId('three', 0));
  await expect(row(page, 'three')).toHaveAttribute('data-sheet-state', 'last');
  await page.waitForTimeout(500);
  await expect(quick(page, actionId('three', 0))).not.toContainText('Observed');

  // Reading the first row, which nothing below it moves.
  await row(page, 'one').getByRole('button').click();
  await expect(back(page)).toBeVisible();
  await page.waitForTimeout(500);
  await fireAndPress(page, 'four', actionId('one', 0));
  await expect(row(page, 'four')).toHaveAttribute('data-sheet-state', 'last');
  await expect(quick(page, actionId('one', 0))).toContainText('Observed');
});

test('a sheet read before the start is not what the run starts on; pausing keeps it, a Reset does not', async ({ page }) => {
  await open(page);
  // Set up is the tab open before the start.
  await page.getByRole('tab', { name: 'Run', exact: true }).click();
  await page.locator('[data-run-zone="flow"] [data-tab="now"]').click();
  await toggle(page).click();
  await expect(sheet(page)).toBeVisible();
  await expect(quick(page, actionId('one', 0))).toHaveCount(0);
  await page.locator('[data-tour="start"]').click();
  await expect(page.locator('[data-now-list]')).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);

  await toggle(page).click();
  await page.getByRole('button', { name: '⏸ Pause' }).click();
  await expect(sheet(page)).toBeVisible();
  await page.getByRole('button', { name: '▶ Resume' }).click();
  await expect(sheet(page)).toBeVisible();

  await page.locator('summary[aria-label="More session controls"]').click();
  await page.getByRole('menuitem', { name: '↺ Reset' }).click();
  await page.getByRole('menuitem', { name: 'Discard attempt and restart' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await page.locator('[data-tour="start"]').click();
  await expect(page.locator('[data-now-list]')).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);
});

test('reading ahead fires and marks nothing, is not moved by what fires, and Back to live returns', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await start(page);
  await toggle(page).click();
  await expect(sheet(page).locator('[data-fire], [data-soon], [data-choice]')).toHaveCount(0);

  await row(page, 'four').getByRole('button').click();
  await expect(row(page, 'four')).toContainText(`Sends to the displays: ${RESULT}`);
  await expect(row(page, 'four')).not.toContainText('a note in the log');
  await expect(page.locator('[data-run-activity]')).not.toContainText('Fourth change');
  await expect(row(page, 'one')).toHaveAttribute('data-sheet-state', 'next');

  await wheelTo(page, 'foot');
  await expect(back(page)).toBeVisible();
  const top = async () => (await row(page, 'four').boundingBox())!.y;
  const before = await top();
  await fireAs(page, 'one');
  expect(Math.abs((await top()) - before), 'the row being read stays put').toBeLessThanOrEqual(2);
  expect(await inReach(fire(page)), 'Fire while reading ahead').toBe(true);

  await back(page).click();
  await expect(back(page)).toHaveCount(0);
  await expect.poll(() => inReach(quick(page, actionId('one', 0))), { message: 'back to what fired last' }).toBe(true);
  // Left to itself it follows.
  await fireAs(page, 'two');
  expect(await inReach(quick(page, lastOf('two'))), 'it follows what fires').toBe(true);
});

test('what was passed over with no mark is counted, and a tap away', async ({ page }) => {
  await start(page);
  await toggle(page).click();
  await fireAs(page, 'one');
  await fireAs(page, 'two');
  const missing = page.locator('[data-sheet-missing]');
  await expect(missing).toContainText('1 earlier to mark');
  await missing.click();
  await expect(quick(page, actionId('one', 0))).toBeVisible();
  await page.waitForTimeout(500);
  await quick(page, actionId('one', 0)).click();
  await expect(missing).toHaveCount(0);
});

test('a case with no script has its run sheet too', async ({ page }) => {
  await start(page, { ...scenario, phases: scenario.phases.map(({ id, label }) => ({ id, label })) } as { id: string });
  await toggle(page).click();
  await fireAs(page, 'one');
  await fireAs(page, 'two');
  await expect(sheet(page).locator('[data-sheet-line]')).toHaveCount(0);
  await expect(quick(page, lastOf('two'))).toBeVisible();
});

test('the tools open what the tabs hold, at the right part, and go back to the sheet', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await start(page);
  await toggle(page).click();
  await expect(page.getByRole('tablist', { name: 'Run screen' })).toHaveCount(0);

  const group = (id: string) => page.locator(`[data-run-zone="controls"] [data-group="${id}"]`);
  await tool(page, 'rhythm').click();
  await expect(tool(page, 'rhythm')).toHaveAttribute('aria-pressed', 'true');
  await expect(group('rhythm').getByRole('button').first()).toHaveAttribute('aria-expanded', 'true');
  expect(await inReach(group('rhythm').getByRole('button').first()), 'Rhythm').toBe(true);
  await tool(page, 'airway').click();
  await expect(group('capno').getByRole('button').first()).toHaveAttribute('aria-expanded', 'true');
  expect(await inReach(group('capno').getByRole('button').first()), 'CO₂ waveform').toBe(true);
  await expect(group('rhythm').getByRole('button').first()).toHaveAttribute('aria-expanded', 'false');
  // Closed by hand, it is open again when it is next asked for.
  for (const [id, part] of [['rhythm', 'rhythm'], ['airway', 'capno']]) {
    const head = group(part).getByRole('button').first();
    await page.waitForTimeout(500);
    if ((await tool(page, id).getAttribute('aria-pressed')) !== 'true') await tool(page, id).click();
    await head.click();
    await expect(head).toHaveAttribute('aria-expanded', 'false');
    await page.locator('[data-to-sheet]').click();
    await page.waitForTimeout(500);
    await tool(page, id).click();
    await expect(head).toHaveAttribute('aria-expanded', 'true');
  }
  // Opened by a tool is not opened for good.
  expect(await page.evaluate(() => localStorage.getItem('capno:run-layout:v1') ?? '')).not.toContain('capno"');

  await tool(page, 'results').click();
  await expect(page.locator('[data-run-part="results"]')).toBeVisible();
  await expect(page.locator('[data-run-part="results"]')).toContainText(RESULT);
  await tool(page, 'reference').click();
  await expect(tool(page, 'results')).toHaveAttribute('aria-pressed', 'false');
  expect(await inReach(page.locator('[data-run-part="chart"] h2')), 'the chart').toBe(true);
  await page.waitForTimeout(500);
  await tool(page, 'reference').click();
  await expect(sheet(page)).toBeVisible();

  // The rest, behind More.
  for (const [id, shows] of [
    ['log', '[data-run-record]'],
    ['notes', '[data-run-record]'],
    ['patient', '[data-run-patient]'],
    ['setup', '[data-run-setup]'],
    ['events', '[data-flow-card]'],
  ]) {
    await page.waitForTimeout(500);
    await tool(page, 'more').click();
    await page.waitForTimeout(500);
    await tool(page, id).click();
    await expect(page.locator(shows).first()).toBeVisible();
    await expect(tool(page, 'vitals')).toBeVisible();
  }
  await page.waitForTimeout(500);
  await tool(page, 'more').click();
  await page.waitForTimeout(500);
  await tool(page, 'focused').click();
  await expect(page.locator('[data-now]')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Controls', exact: true })).toBeVisible();
});

test('a quick press on another tool is taken, and a doubled one is one press', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await start(page);
  await toggle(page).click();
  const at = (id: string) => `[data-run-tools] [data-tool="${id}"]`;
  const record = page.locator('[data-run-record]');
  const change = page.locator('[data-change-panel]');

  // More, doubled: the grid turns once.
  await pressTwice(page, at('more'), at('more'), 150);
  await expect(tool(page, 'log')).toBeVisible();
  await expect(tool(page, 'vitals')).toHaveCount(0);

  // One of its tools, doubled: what comes to stand in that place is not pressed.
  await page.waitForTimeout(500);
  const place = await tool(page, 'log').boundingBox();
  await pressTwice(page, at('log'), at('add-event'), 150);
  expect(await tool(page, 'add-event').boundingBox(), 'the same place').toEqual(place);
  await expect(record).toBeVisible();
  await expect(change).toHaveCount(0);

  // Two places, one quickly after the other: both are meant.
  await page.waitForTimeout(500);
  await tool(page, 'vitals').click();
  await expect(change).toBeVisible();
  await page.waitForTimeout(500);
  await pressTwice(page, at('more'), at('log'), 150);
  await expect(record).toBeVisible();
  await pressTwice(page, at('rhythm'), at('results'), 150);
  await expect(page.locator('[data-run-part="results"]')).toBeVisible();
});

/** How the monitor's column stands: each tool's top, and what hangs out below the column. */
type Stand = { tools: number[]; below: number };

test('the sheet opens and closes in its place: nothing in the column is cut off first and moved after', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await start(page);
  await expect(page.locator('[data-monitor-scale]')).not.toHaveAttribute('data-monitor-scale', '1.00');
  /** Presses, and reads the column before a frame of it is drawn and in the frames of the next second. */
  const press = () =>
    page.evaluate(async () => {
      const stand = () => {
        const column = document.querySelector('[data-fit-column]')!;
        return {
          tools: [...document.querySelectorAll('[data-run-tools] button')].map((one) => Math.round(one.getBoundingClientRect().top)),
          below: Math.round(column.lastElementChild!.getBoundingClientRect().bottom - column.getBoundingClientRect().bottom),
        };
      };
      document.querySelector<HTMLElement>('[data-sheet-toggle]')!.click();
      for (let i = 0; i < 5; i++) await Promise.resolve();
      const stood = [stand()];
      for (const until = performance.now() + 1000; performance.now() < until; ) {
        await new Promise(requestAnimationFrame);
        stood.push(stand());
      }
      return stood;
    });
  const opened: Stand[] = await press();
  expect(opened[0].tools.length, 'the tools are there').toBeGreaterThan(0);
  expect([...new Set(opened.map((one) => JSON.stringify(one)))], 'opened, it stands still').toHaveLength(1);
  expect(opened[0].below, 'and whole').toBeLessThanOrEqual(0);
  const closed: Stand[] = await press();
  expect(closed[0].tools).toEqual([]);
  expect([...new Set(closed.map((one) => JSON.stringify(one)))], 'closed, it stands still').toHaveLength(1);
  expect(closed[0].below, 'and whole').toBeLessThanOrEqual(0);
});

for (const [what, part] of [['tools', '[data-run-tools]'], ['note box', '[data-note-box]']]) {
  test(`the monitor gives way in the same frame when the ${what} beside it on the sheet grow${what === 'tools' ? '' : 's'}`, async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 640 });
    await start(page);
    await toggle(page).click();
    await expect(tool(page, 'vitals')).toBeVisible();
    await page.waitForTimeout(500);
    const below = await page.evaluate(async (selector) => {
      const column = document.querySelector('[data-fit-column]')!;
      const grown = document.querySelector<HTMLElement>(selector)!;
      const out = () => Math.round(column.lastElementChild!.getBoundingClientRect().bottom - column.getBoundingClientRect().bottom);
      const seen: number[] = [];
      // Told after the page's own observers, and before the frame is drawn.
      const watch = new ResizeObserver(() => seen.push(out()));
      watch.observe(grown);
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      const before = seen.length;
      grown.style.minHeight = `${grown.offsetHeight + 80}px`;
      await new Promise((done) => setTimeout(done, 1000));
      watch.disconnect();
      return { frames: seen.slice(before), after: out() };
    }, part);
    expect(below.frames.length, 'it was seen to grow').toBeGreaterThan(0);
    expect(Math.max(...below.frames), 'in the frame it grew in').toBeLessThanOrEqual(0);
    expect(below.after, 'and after').toBeLessThanOrEqual(0);
  });
}

test('two alarms and every limit are read whole in a short window, and an alarm moves none of the tools', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  const alarming = {
    ...scenario,
    events: scenario.events.map((e) => (e.id === 'one' ? { ...e, effects: [{ vitals: { hr: 118, sbp: 86, dbp: 52 }, overSec: 0 }] } : e)),
  };
  await start(page, alarming);
  await toggle(page).click();
  const places = () => page.locator('[data-run-tools] button').evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().top)));
  const before = await places();
  await fireAs(page, 'one');
  const cycle = page.locator('[data-cycle-cuff]');
  expect((await cycle.boundingBox())!.height, 'room for a finger').toBeGreaterThanOrEqual(44);
  await cycle.click();

  const alert = page.locator('[data-monitor] [role="alert"]');
  await expect(alert).toContainText(/hr high 118/i);
  await expect(alert).toContainText(/sbp low 86/i);
  /** What runs out of `box`, to any side. */
  const cutOff = (box: string, parts: string) =>
    page.evaluate(
      ([outer, inner]) =>
        [...document.querySelectorAll(outer)].flatMap((frame) => {
          const f = frame.getBoundingClientRect();
          return [...frame.querySelectorAll(inner)]
            .filter((part) => {
              const p = part.getBoundingClientRect();
              return p.left < f.left - 1 || p.right > f.right + 1 || p.top < f.top - 1 || p.bottom > f.bottom + 1 || (part.scrollWidth > part.clientWidth + 1 && getComputedStyle(part).overflowX !== 'visible');
            })
            .map((part) => part.textContent);
        }),
      [box, parts],
    );
  expect(await cutOff('[data-monitor] [role="alert"]', 'span'), 'an alarm').toEqual([]);
  expect(await cutOff('[data-monitor-face] [aria-label$="alarm setup"]', 'span, div'), 'a limit or a reading').toEqual([]);
  expect(await cutOff('[data-monitor]', '[data-monitor-face] *'), 'anything on the monitor').toEqual([]);
  await expect(page.locator('[data-monitor]').getByRole('button', { name: 'Temp alarm setup' }).locator('[data-tile-limits]')).toHaveText(/\d$/);

  expect(await places(), 'the tools stay where they were').toEqual(before);
  expect(await inReach(page.locator('[data-monitor]')), 'the monitor is whole').toBe(true);
  expect(await inReach(page.locator('[data-note-box] input')), 'the note box').toBe(true);
  expect(await inReach(fire(page)), 'Fire').toBe(true);
  // Silenced, they are still read whole.
  await page.getByRole('button', { name: 'Silence alarms' }).click();
  await expect(alert).toContainText('✓');
  expect(await cutOff('[data-monitor] [role="alert"]', 'span'), 'a silenced alarm').toEqual([]);
});

test('activity leaves out routine cuff readings and the log keeps them; the note box is by it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await start(page);
  await toggle(page).click();
  await fireAs(page, 'one');
  const activity = page.locator('[data-run-activity]');
  for (let i = 0; i < 5; i++) await page.locator('[data-cycle-cuff]').click();
  await expect(activity).toContainText('First change · fired');
  await expect(activity).not.toContainText('NIBP');

  await page.locator('[data-note-box] input').fill('spoke up early');
  await page.locator('[data-note-box] input').press('Enter');
  await expect(activity.getByRole('listitem').first()).toContainText('Note · spoke up early');

  await page.locator('[data-run-history]').click();
  const log = page.getByRole('list', { name: 'Log', exact: true });
  await expect(log).toBeVisible();
  expect(await log.getByRole('listitem').filter({ hasText: 'cuff cycle' }).count()).toBeGreaterThanOrEqual(5);
  await page.locator('[data-to-sheet]').click();
  await expect(sheet(page)).toBeVisible();
});

test('the instructor\'s monitor keeps its alarms and their setup, and the learners\' monitor keeps its own face', async ({ page, context }) => {
  await start(page);
  const code = (await page.locator('[data-session-code]').first().innerText()).trim();
  await expect(page.locator('[data-monitor-face]')).toHaveCount(0);
  await toggle(page).click();
  await expect(page.locator('[data-monitor]')).toHaveCount(1);
  await expect(page.locator('[data-monitor-face="faculty"]')).toBeVisible();
  for (const name of ['HR', 'SpO₂', 'EtCO₂', 'NIBP', 'RR', 'Temp']) {
    await expect(page.locator('[data-monitor]').getByRole('button', { name: `${name} alarm setup` })).toBeVisible();
  }
  await expect(page.getByRole('button', { name: 'Silence alarms' })).toBeVisible();
  const pause = page.locator('[data-pause-alarms]');
  await pause.click();
  await expect(pause).toHaveAttribute('aria-pressed', 'true');
  await pause.click();
  await expect(pause).toHaveAttribute('aria-pressed', 'false');

  const display = await context.newPage();
  await display.goto(`/student?code=${code}`);
  await expect(display.locator('[data-monitor]')).toBeVisible();
  await expect(display.locator('[data-monitor-face]')).toHaveCount(0);
});
