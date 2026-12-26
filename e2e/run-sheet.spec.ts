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

  // The Controls are one tap away, and the sheet one tap back.
  await page.getByRole('tab', { name: 'Controls', exact: true }).click();
  await expect(page.locator('[data-run-zone="controls"]')).toBeVisible();
  await expect(sheet(page)).toBeHidden();
  await page.getByRole('tab', { name: 'Run', exact: true }).click();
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
  const choice = (status: string) => page.locator(`[data-mark="${actionId('one', 0)}:${status}"]`);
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
  await expect(entries).toContainText('delayed');

  // Opened and closed by the same spot: the doubled press is not the closing.
  await page.waitForTimeout(500);
  await pressTwice(page, other, other, 150);
  await expect(page.locator(`[data-mark="${id}:done"]`)).toBeVisible();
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
  await expect(page.locator(`[data-mark="${id}:done"]`)).toBeFocused();
  await expect(page.locator(`[data-mark="${id}:done"]`)).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Tab');
  // Not every browser goes to a button by Tab.
  await page.locator(`[data-mark="${id}:delayed"]`).focus();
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
