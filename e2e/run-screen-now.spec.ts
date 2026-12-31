import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, fitsDown, inReach, test } from './fixtures';

/**
 * Now and next: what the run screen puts in front of one instructor
 * running a case alone. The Run tab opens on Now from the start, and
 * follows the events that have fired; the next event and Fire stand under
 * the panel on every tab; on a rated case Rate is one tap to the scale and
 * one tap back. The case is the bundled laryngospasm, with a script and a
 * rating scale put on it here, saved as the editor saves one.
 */
interface Case {
  id: string;
  summary: string;
  phases: { id: string; label: string }[];
  events: { id: string; label: string; autoAtSec?: number; actionIds?: string[] }[];
  expectedActions: { id: string; label: string; phase?: string }[];
}
const bundled = JSON.parse(
  readFileSync(join(__dirname, '..', 'src', 'scenarios', 'laryngospasm-lma.json'), 'utf8'),
) as Case;
const LEVELS = [
  { id: 'met', label: 'Met' },
  { id: 'not-met', label: 'Not met' },
];
const scale = (subject: 'learner' | 'team') => ({
  assessment: { subject, levels: LEVELS, rows: [{ id: 'help', label: 'Calls for help early' }] },
});
const SCRIPT = {
  scene: bundled.summary,
  phases: bundled.phases.map((phase, i) =>
    i === 0
      ? {
          ...phase,
          moveOn: 'When the jaw is relaxed.',
          script: [
            { id: 'ready', kind: 'say', text: 'Ready when you are.', as: 'surgeon' },
            { id: 'sleep', kind: 'sim', text: 'Once they push the propofol', eventId: 'propofol-induction' },
          ],
        }
      : phase,
  ),
};

const [FIRST, SECOND, THIRD, TROUBLE] = bundled.events;
const actionLabel = (id: string) => bundled.expectedActions.find((a) => a.id === id)!.label;

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const bar = (page: Page) => page.locator('[data-next-bar]');
const fire = (page: Page) => bar(page).locator('[data-fire]');
const rate = (page: Page) => page.locator('[data-rate]');
const latest = (page: Page) => page.locator('[data-now-latest]');
const mark = (page: Page, id: string, word = 'Observed') =>
  page.getByRole('button', { name: `${actionLabel(id)}: ${word}`, exact: true });
/** A tap in the instant after the lists move is not taken: a person is never this quick. */
const aMoment = (page: Page) => page.waitForTimeout(500);
/** Rate, pressed at a person's pace: the second of two in an instant is not taken. */
async function pressRate(page: Page) {
  await aMoment(page);
  await rate(page).click();
}

async function open(page: Page, extra: object = {}, start = true) {
  const scenario = { ...bundled, ...extra };
  await page.addInitScript((records) => {
    try {
      localStorage.setItem('capno:custom-scenarios:v1', JSON.stringify(records));
    } catch {
      return;
    }
  }, [{ id: scenario.id, versions: [{ savedAtIso: '2026-01-01T00:00:00.000Z', scenario }] }]);
  await page.goto(`/faculty/run/${scenario.id}`);
  await expect(page.locator('[data-tour="start"]')).toBeVisible();
  if (!start) return;
  await page.locator('[data-tour="start"]').click();
  await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
}

/** How many times an event is in the log. */
async function timesFired(page: Page, label: string) {
  const was = page.getByRole('tablist', { name: 'Run screen' }).locator('[aria-selected="true"]');
  const name = await was.innerText();
  await tab(page, 'Record').click();
  await tab(page, 'Log').click();
  const count = await page.getByRole('list', { name: 'Log' }).getByRole('listitem').filter({ hasText: label }).count();
  await tab(page, name).click();
  return count;
}

test('before the start the case is laid out to read; from it Run opens on Now, and follows what fires and not the phase', async ({ page }) => {
  await open(page, {}, false);
  await tab(page, 'Run').click();
  await expect(tab(page, 'All events')).toHaveAttribute('aria-selected', 'true');
  await expect(bar(page)).toHaveCount(0);
  await page.locator('[data-tour="start"]').click();
  await expect(tab(page, 'Now')).toHaveAttribute('aria-selected', 'true');
  await expect(bar(page)).toContainText(FIRST.label);
  await expect(mark(page, 'assess-airway-risk')).toBeVisible();
  // Not rated: no Rate.
  await expect(rate(page)).toHaveCount(0);

  await fire(page).click();
  await expect(latest(page)).toContainText(FIRST.label);
  await expect(bar(page)).toContainText(SECOND.label);
  // What the next event answers to can be marked before it fires.
  await expect(mark(page, 'confirm-lma-ventilation')).toBeVisible();

  // Two events passed over: the later one fires in one tap, out of order.
  await aMoment(page);
  await page.locator(`[data-soon="${TROUBLE.id}"]`).click();
  await expect(latest(page)).toContainText(TROUBLE.label);
  // Its actions lead, though the phase button was never pressed.
  await expect(page.getByRole('navigation', { name: 'Phase of care' }).locator('[aria-current="step"]')).toContainText(bundled.phases[0].label);
  await expect(page.locator('[data-now-group="now"] li').first()).toContainText(actionLabel('recognize-laryngospasm'));
  await expect(mark(page, 'call-for-help')).toBeVisible();
  // What was passed over is still next, and what was not marked is still there.
  await expect(bar(page)).toContainText(SECOND.label);
  await expect(page.locator('[data-now-group="earlier"]')).toContainText(actionLabel('assess-airway-risk'));
  // Every event is one tap away.
  await tab(page, 'All events').click();
  await expect(page.locator(`[data-flow-card="${THIRD.id}"]`)).toBeVisible();
});

test('the next event is in view on every tab, and one tap or one key fires it once, never while typing', async ({ page }) => {
  await open(page);
  const names = await page.getByRole('tablist', { name: 'Run screen' }).getByRole('tab').allInnerTexts();
  const at: string[] = [];
  for (const name of names) {
    await tab(page, name).click();
    expect(await inReach(fire(page)), `Fire is in reach on ${name}`).toBe(true);
    const box = (await fire(page).boundingBox())!;
    at.push(`${Math.round(box.x)},${Math.round(box.y)}`);
  }
  expect(new Set(at).size, 'in the same place').toBe(1);

  // Two taps in the same instant are one.
  await tab(page, 'Patient').click();
  // Timed in the page: from here a slow machine takes longer than the instant it is about.
  await page.evaluate(
    ([first, second]) =>
      new Promise<void>((done) => {
        const button = document.querySelector<HTMLElement>(`[data-fire="${first}"]`)!;
        button.click();
        button.click();
        const look = () => {
          const next = document.querySelector<HTMLElement>(`[data-fire="${second}"]`);
          if (!next) return void setTimeout(look);
          next.click();
          done();
        };
        look();
      }),
    [FIRST.id, SECOND.id],
  );
  await aMoment(page);
  await expect(bar(page), 'nor does a tap that lands as the bar changes').toContainText(SECOND.label);
  await expect(tab(page, 'Patient')).toHaveAttribute('aria-selected', 'true');

  // N in a note is a letter.
  const note = page.getByLabel('New note');
  await note.click();
  await note.pressSequentially('none now');
  await expect(note).toHaveValue('none now');
  await expect(bar(page)).toContainText(SECOND.label);
  await note.fill('');
  await note.blur();
  await aMoment(page);
  // A doubled press is one, and the second is not the event after.
  await page.evaluate(
    (third) =>
      new Promise<void>((done) => {
        const n = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true }));
        n();
        const look = () => {
          if (!document.querySelector(`[data-fire="${third}"]`)) return void setTimeout(look);
          n();
          done();
        };
        look();
      }),
    THIRD.id,
  );
  await aMoment(page);
  await expect(bar(page)).toContainText(THIRD.label);

  // Fire pressed with a pointer gives up the focus: Space then pauses, and fires nothing.
  await aMoment(page);
  await fire(page).click();
  await expect(bar(page)).toContainText(TROUBLE.label);
  await aMoment(page);
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: '▶ Resume' })).toBeVisible();
  await expect(bar(page)).toContainText(TROUBLE.label);
  expect(await timesFired(page, FIRST.label)).toBe(1);
  expect(await timesFired(page, SECOND.label)).toBe(1);
  expect(await timesFired(page, THIRD.label)).toBe(1);
});

test('an event that fires by itself moves the bar and Now, and a tap meant for it does not fire the one after', async ({ page }) => {
  await open(page, { events: bundled.events.map((e) => (e.id === FIRST.id ? { ...e, autoAtSec: 4 } : { ...e, autoAtSec: undefined })) }, false);
  await page.locator('summary[aria-label="More session controls"]').click();
  await page.getByRole('menuitem', { name: 'Auto events: off' }).click();
  await page.locator('[data-tour="start"]').click();
  await expect(bar(page)).toContainText('auto in');
  // In the page, on the very frame the bar turns to the second event.
  await page.evaluate(
    (second) =>
      new Promise<void>((done) => {
        const look = () => {
          const button = document.querySelector<HTMLElement>(`[data-fire="${second}"]`);
          if (!button) return void setTimeout(look);
          button.click();
          done();
        };
        look();
      }),
    SECOND.id,
  );
  await expect(latest(page)).toContainText(FIRST.label);
  await aMoment(page);
  await expect(bar(page)).toContainText(SECOND.label);
});

test('the treatment of what is happening is there before the case has asked for it, and a fired event brings Now back to its top', async ({ page }) => {
  await open(page);
  await page.locator(`[data-soon="${TROUBLE.id}"]`).click();
  await expect(latest(page)).toContainText(TROUBLE.label);
  // Folded while there is something else to mark, and one tap away.
  const ahead = page.locator('[data-now-group="ahead"]');
  await expect(mark(page, 'give-succinylcholine')).toHaveCount(0);
  await aMoment(page);
  await ahead.getByRole('button').click();
  await expect(mark(page, 'give-succinylcholine')).toBeVisible();

  // An event picked from the foot of the list: what it calls for is in reach.
  await aMoment(page);
  const later = page.locator('[data-soon]').last();
  await later.scrollIntoViewIfNeeded();
  await later.click();
  const first = page.locator('[data-now-group="now"] li').first();
  await expect.poll(() => inReach(first)).toBe(true);
});

test('a tap on a row that has just moved is not taken, and one on a row that stayed is', async ({ page }) => {
  await open(page);
  await aMoment(page);
  // In the page, as soon as the event is drawn: the rows under it are new.
  await page.evaluate(
    ([first, label]) =>
      new Promise<void>((done) => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true }));
        const look = () => {
          if (!document.querySelector(`[data-now-latest="${first}"]`)) return void setTimeout(look);
          const button = document.querySelector(`button[aria-label=${JSON.stringify(label)}]`)!;
          button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
          done();
        };
        look();
      }),
    [FIRST.id, `${actionLabel('assess-airway-risk')}: Observed`],
  );
  await expect(latest(page)).toContainText(FIRST.label);
  await expect(mark(page, 'assess-airway-risk')).toHaveAttribute('aria-pressed', 'false');
  // The list’s first row stays where it is as those below it settle.
  await aMoment(page);
  await mark(page, 'assess-airway-risk').click();
  // The instant the marked row leaves from under it.
  await page.evaluate(
    (label) =>
      new Promise<void>((done) => {
        const look = () => {
          if (!document.querySelector('[data-now-marked]')) return void setTimeout(look);
          const button = document.querySelector(`button[aria-label=${JSON.stringify(label)}]`)!;
          button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
          done();
        };
        look();
      }),
    `${actionLabel('confirm-lma-ventilation')}: Observed`,
  );
  await expect(mark(page, 'confirm-lma-ventilation')).toHaveAttribute('aria-pressed', 'true');
});

test('working by key, the focus stays on its row when an event sends the row to another list', async ({ page }) => {
  await open(page);
  // By key: a key pressed before the focus moves is what tells the browser so.
  await page.keyboard.press('ArrowDown');
  await mark(page, 'assess-airway-risk').focus();
  await page.keyboard.press('n');
  await expect(bar(page)).toContainText(SECOND.label);
  await aMoment(page);
  await page.keyboard.press('n');
  await expect(page.locator('[data-now-group="earlier"]')).toContainText(actionLabel('assess-airway-risk'));
  await expect(mark(page, 'assess-airway-risk')).toBeFocused();
  // Space there marks, and does not pause the case.
  await page.keyboard.press('Space');
  await expect(mark(page, 'assess-airway-risk')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
});

test('on a run with a case’s rules on, a doubled press fires the event once and Now follows it', async ({ page }) => {
  await page.goto('/faculty/run/induction-hypotension');
  await page.locator('[data-rules="automatic"]').click();
  // With the rules deciding nothing, every event is the instructor's to
  // fire, in the script's order: at Automatic the bar holds only the one
  // event this case's rules leave alone (`next-by-case.spec.ts`).
  await page.locator('[data-level="manual"]').click();
  await page.locator('[data-tour="start"]').click();
  await expect(fire(page)).toBeVisible();
  // The level changed what is next a moment ago: a press this soon would be taken as meant for the one before.
  await aMoment(page);
  const first = (await fire(page).getAttribute('data-fire'))!;
  const label = (await fire(page).getAttribute('aria-label'))!.replace('Fire next: ', '');
  // Both in the page: from here a slow machine makes the second a press of its own.
  await fire(page).evaluate((el: HTMLElement) => {
    el.click();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true }));
  });
  await expect(page.locator(`[data-now-latest="${first}"]`)).toBeVisible();
  expect(await timesFired(page, label)).toBe(1);
  // From the event list too: a tap on its card, and N before the case has taken it.
  await tab(page, 'All events').click();
  await aMoment(page);
  const second = (await fire(page).getAttribute('data-fire'))!;
  const secondLabel = (await fire(page).getAttribute('aria-label'))!.replace('Fire next: ', '');
  await page.locator(`[data-flow-card="${second}"]`).evaluate((card, name) => {
    [...card.querySelectorAll('button')].find((b) => b.textContent?.includes(name))!.click();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true }));
  }, secondLabel);
  await expect(page.locator(`[data-now-latest="${second}"]`)).toHaveCount(1);
  expect(await timesFired(page, secondLabel)).toBe(1);
});

test('a mark made with the mouse does not hold the list down when the next event fires', async ({ page }) => {
  await page.setViewportSize({ width: 1133, height: 680 });
  await open(page);
  await page.locator(`[data-soon="${TROUBLE.id}"]`).click();
  await expect(latest(page)).toContainText(TROUBLE.label);
  await aMoment(page);
  // The last thing still to mark, at the foot of the list.
  const low = mark(page, 'adequate-depth-before-lma');
  await low.scrollIntoViewIfNeeded();
  await low.click();
  const list = page.locator('[data-now-list]');
  await list.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press('n');
  await expect(bar(page)).toContainText(SECOND.label);
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(0);
  // And it is folded away as any mark is.
  await expect(page.locator('[data-now-marked]')).toContainText('Marked 1', { timeout: 6000 });
});

test('where the page scrolls, an event brings the page to Now for someone working there, and not from under a note', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 700 });
  await open(page, { events: bundled.events.map((e) => (e.id === THIRD.id ? { ...e, autoAtSec: 12 } : { ...e, autoAtSec: undefined })) }, false);
  await page.locator('summary[aria-label="More session controls"]').click();
  await page.getByRole('menuitem', { name: 'Auto events: off' }).click();
  await page.locator('[data-tour="start"]').click();
  await expect(bar(page)).toContainText(FIRST.label);
  // Picked at the foot of Now, with its top scrolled away.
  const later = page.locator('[data-soon]').last();
  await later.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await aMoment(page);
  await later.click();
  await expect.poll(() => inReach(latest(page))).toBe(true);

  // A note half typed, further down than Now's top: the page stays.
  await page.getByLabel('New note').click();
  await page.keyboard.type('A half');
  await page.evaluate(() => window.scrollTo(0, 100_000));
  const at = await page.evaluate(() => window.scrollY);
  await expect(page.locator(`[data-now-latest="${THIRD.id}"]`)).toHaveCount(1, { timeout: 20_000 });
  expect(await page.evaluate(() => window.scrollY)).toBeCloseTo(at, -2);
});

test('an event fired again is what happened last', async ({ page }) => {
  await open(page);
  await fire(page).click();
  await expect(bar(page)).toContainText(SECOND.label);
  await aMoment(page);
  await fire(page).click();
  await expect(latest(page)).toContainText(SECOND.label);
  await tab(page, 'All events').click();
  await aMoment(page);
  // Put away with nothing to mark, or still open.
  await expect(page.locator('[data-flow-done-group] > button')).toBeVisible();
  await page.locator('[data-flow-done-group] > button').click();
  const card = page.locator(`[data-flow-card="${FIRST.id}"]`);
  if ((await card.getByRole('button', { name: /Fire again/ }).count()) === 0) await card.getByRole('button').first().click();
  await card.getByRole('button', { name: /Fire again/ }).click();
  await tab(page, 'Now').click();
  await expect(latest(page)).toContainText(FIRST.label);
});

test('with nothing left to fire the bar says so, and what is not marked can still be', async ({ page }) => {
  await open(page, { events: bundled.events.slice(0, 2) });
  await page.keyboard.press('n');
  await expect(bar(page)).toContainText(SECOND.label);
  await aMoment(page);
  await page.keyboard.press('n');
  await expect(bar(page)).toContainText('Every event has fired');
  await expect(fire(page)).toHaveCount(0);
  await page.keyboard.press('n');
  await expect(latest(page)).toContainText(SECOND.label);
  await expect(mark(page, 'assess-airway-risk')).toBeVisible();
});

test('a mark holds its place for a moment, is folded away, and is corrected there; marking fires nothing', async ({ page }) => {
  await open(page);
  const risk = mark(page, 'assess-airway-risk');
  await aMoment(page);
  const box = (await risk.boundingBox())!;
  expect(Math.min(box.width, box.height), 'a mark is big enough for a finger').toBeGreaterThanOrEqual(44);
  await risk.click();
  await expect(risk).toHaveAttribute('aria-pressed', 'true');
  expect(await risk.boundingBox(), 'the row does not move under the finger').toEqual(box);
  // Corrected where it is.
  await mark(page, 'assess-airway-risk', 'Delayed').click();
  await expect(risk).toHaveAttribute('aria-pressed', 'false');
  const folded = page.locator('[data-now-marked] > button');
  await expect(folded).toContainText('Marked 1');
  await expect(risk).toHaveCount(0);

  // Changed later, and taken back.
  await aMoment(page);
  await folded.click();
  await page.getByRole('button', { name: `Change mark — ${actionLabel('assess-airway-risk')}` }).click();
  await aMoment(page);
  await mark(page, 'assess-airway-risk', 'Delayed').click();
  await expect(page.locator('[data-now-group="now"]')).toContainText(actionLabel('assess-airway-risk'));
  await expect(page.locator('[data-now-marked]')).toHaveCount(0);
  await expect(bar(page)).toContainText(FIRST.label);

  // By key: the row that has the focus stays while it has it.
  await mark(page, 'adequate-depth-before-lma').focus();
  await page.keyboard.press('Enter');
  await expect(mark(page, 'adequate-depth-before-lma')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(3000);
  await expect(mark(page, 'adequate-depth-before-lma')).toBeFocused();
  await expect(bar(page)).toContainText(FIRST.label);
});

test('Rate is one tap to the scale and one back, to the tab, the view and the place that were left, with nothing lost', async ({ page }) => {
  await open(page, { ...scale('learner'), ...SCRIPT });
  // A filter typed in the event list, and the list scrolled.
  await tab(page, 'All events').click();
  const list = page.locator('[data-flow-list]');
  await page.getByRole('button', { name: 'Show all', exact: true }).click();
  const fitted = await fitsDown(page);
  const place = () => (fitted ? list.evaluate((el) => el.scrollTop) : page.evaluate(() => window.scrollY));
  if (fitted) await list.evaluate((el) => (el.scrollTop = 120));
  else await page.evaluate(() => window.scrollTo(0, 500));
  await expect.poll(place).toBeGreaterThan(100);
  const was = await place();

  // A doubled tap opens the scale, and does not close it again.
  await rate(page).dblclick();
  const row = page.getByRole('group', { name: 'Rate: Calls for help early' });
  await expect(row).toBeVisible();
  await expect(tab(page, 'Record')).toHaveAttribute('aria-selected', 'true');
  expect(await inReach(fire(page)), 'the next event is still in view').toBe(true);
  const names = page.getByPlaceholder('Names, separated by commas');
  await names.fill('Learner A');
  await names.press('Enter');
  await row.getByRole('button', { name: 'Met', exact: true }).click();
  // The same button goes back, and says where.
  await expect(rate(page)).toHaveText('← Run');
  await pressRate(page);
  await expect(tab(page, 'All events')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(place).toBe(was);

  // From another tab, back to that tab; the rating is as it was made.
  await tab(page, 'Patient').click();
  await pressRate(page);
  await expect(row.getByRole('button', { name: 'Met', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(rate(page)).toHaveText('← Patient');
  await pressRate(page);
  await expect(tab(page, 'Patient')).toHaveAttribute('aria-selected', 'true');
  // Left by a tab instead: that is no longer where they were.
  await pressRate(page);
  await tab(page, 'Set up').or(tab(page, 'Run')).first().click();
  await tab(page, 'Record').click();
  await expect(rate(page)).toHaveText('← Run');
  // From the record's log, back to the log.
  await tab(page, 'Record').click();
  await tab(page, 'Log').click();
  await pressRate(page);
  await pressRate(page);
  await expect(tab(page, 'Log')).toHaveAttribute('aria-selected', 'true');
  // Rating marked no action and fired nothing.
  await tab(page, 'Run').click();
  await tab(page, 'Now').click();
  await expect(bar(page)).toContainText(FIRST.label);
  await expect(page.locator('[data-now-marked]')).toHaveCount(0);
});

test('a scale for the whole team has Rate too', async ({ page }) => {
  await open(page, scale('team'));
  await pressRate(page);
  await expect(page.getByRole('group', { name: 'Rate: Calls for help early' })).toBeVisible();
});

test('on a case with a script, Now has the lines still to say, and the whole script is a tap away', async ({ page }) => {
  await open(page, SCRIPT, false);
  await tab(page, 'Run').click();
  await expect(tab(page, 'Script')).toHaveAttribute('aria-selected', 'true');
  await page.locator('[data-tour="start"]').click();
  await expect(tab(page, 'Now')).toHaveAttribute('aria-selected', 'true');
  const line = page.locator('[data-now] [data-script-line="ready"] > button');
  await expect(line).toContainText('Ready when you are.');
  await expect(page.locator('[data-now-move-on]')).toContainText('When the jaw is relaxed.');
  await expect(bar(page)).toContainText('Once they push the propofol');
  await aMoment(page);
  await line.click();
  await expect(line).toHaveAttribute('aria-pressed', 'true');
  await expect(line).toHaveCount(0);
  // Ticked in the script too, where it can be unticked.
  await tab(page, 'Script').click();
  const inScript = page.locator('[data-script-panel] [data-script-line="ready"] > button');
  await expect(inScript).toHaveAttribute('aria-pressed', 'true');
  await inScript.click();
  await tab(page, 'Now').click();
  await expect(line).toHaveAttribute('aria-pressed', 'false');
});

test('a student display is shown nothing of Now, the bar or the rating', async ({ page, context }) => {
  await open(page, { ...scale('learner'), ...SCRIPT });
  const code = (await page.locator('[data-session-code]').first().innerText()).trim();
  const display = await context.newPage();
  await display.goto(`/student?code=${code}`);
  await expect(display.locator('[data-monitor]')).toBeVisible();
  await page.keyboard.press('n');
  await expect(bar(page)).toContainText(SECOND.label);
  const words = await display.locator('body').innerText();
  for (const word of [FIRST.label, SECOND.label, 'Ready when you are', 'Calls for help early', actionLabel('assess-airway-risk')]) {
    expect(words).not.toContain(word);
  }
  await expect(display.locator('[data-now], [data-next-bar], [data-rate]')).toHaveCount(0);
});

for (const size of [
  { width: 820, height: 1180 },
  { width: 1500, height: 600 },
  { width: 390, height: 844 },
]) {
  test(`where the page scrolls, at ${size.width} by ${size.height}, the next event stays at the foot of the window`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page, scale('learner'));
    for (const to of [0, 300, 100_000]) {
      await page.evaluate((y) => window.scrollTo(0, y), to);
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      expect(await inReach(fire(page)), `scrolled to ${to}`).toBe(true);
      expect(await inReach(rate(page)), `and Rate, scrolled to ${to}`).toBe(true);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no wider than the window').toBe(true);
    // Pressed with the panel's top just under the bar at the top: the scale opens clear of it.
    await page.evaluate(() => {
      const panel = document.querySelector('[role="tablist"][aria-label="Run screen"]')!;
      const over = document.querySelector('[data-run-bar]')!.getBoundingClientRect().bottom;
      window.scrollBy(0, panel.getBoundingClientRect().top - over + 40);
    });
    await pressRate(page);
    await expect(page.getByRole('group', { name: 'Rate: Calls for help early' })).toBeVisible();
    expect(await inReach(page.getByRole('tablist', { name: 'Run screen' })), 'the panel’s top is in view').toBe(true);
    await pressRate(page);
    await expect(tab(page, 'Now')).toHaveAttribute('aria-selected', 'true');
  });
}

/** The case worked to its recovery with the complication left out, as one its author has not marked optional
 *  (`optional-events.spec.ts` has those). */
const LAST = bundled.events[bundled.events.length - 1];
const PASSED = { ...bundled.events[bundled.events.length - 2], optional: undefined };
const review = (page: Page) => page.locator('[data-review-events]');
async function recovered(page: Page) {
  await open(page, { events: [FIRST, SECOND, PASSED, LAST] });
  await fire(page).click();
  await expect(bar(page)).toContainText(SECOND.label);
  await aMoment(page);
  await fire(page).click();
  await expect(bar(page)).toContainText(PASSED.label);
  await aMoment(page);
  await page.locator(`[data-soon="${LAST.id}"]`).click();
  await expect(latest(page)).toContainText(LAST.label);
}

test('after the last event, one passed over is not next: neither Fire nor N starts it, on any tab', async ({ page }) => {
  await recovered(page);
  for (const name of ['Run', 'Patient', 'Record']) {
    await tab(page, name).click();
    await expect(bar(page)).toContainText('The last event has fired. 1 other has not.');
    await expect(fire(page)).toHaveCount(0);
    await aMoment(page);
    await page.keyboard.press('n');
    await page.keyboard.press('n');
  }
  expect(await timesFired(page, PASSED.label)).toBe(0);
  // Now offers no tap that would start it either.
  await tab(page, 'Run').click();
  await expect(page.locator('[data-soon]')).toHaveCount(0);

  // Review opens the events from any tab, and fires nothing.
  await tab(page, 'Patient').click();
  await review(page).click();
  await expect(tab(page, 'All events')).toHaveAttribute('aria-selected', 'true');
  const card = page.locator(`[data-flow-card="${PASSED.id}"]`);
  await expect(card).toBeInViewport();
  await expect(card).toHaveAttribute('data-flow-state', 'upcoming');
  await expect(page.locator('[data-flow-state="next"]')).toHaveCount(0);
  expect(await timesFired(page, PASSED.label)).toBe(0);

  // Chosen there it fires, once, and nothing is next after it.
  await tab(page, 'All events').click();
  await card.getByRole('button').first().click();
  await expect(bar(page)).toContainText('Every event has fired');
  expect(await timesFired(page, PASSED.label)).toBe(1);
});

test('after the last event, one made next is next again, for Fire and N; a Reset starts from the first', async ({ page }) => {
  await recovered(page);
  await aMoment(page);
  await review(page).click();
  await page.getByRole('button', { name: `Make ${PASSED.label} the next event` }).click();
  await expect(bar(page)).toContainText(PASSED.label);
  await expect(page.locator(`[data-flow-card="${PASSED.id}"]`)).toHaveAttribute('data-flow-state', 'next');
  // Taken back, it is passed over again.
  await page.getByRole('button', { name: '⤫ unpin' }).click();
  await expect(review(page)).toBeVisible();
  await page.getByRole('button', { name: `Make ${PASSED.label} the next event` }).click();
  await tab(page, 'Patient').click();
  await aMoment(page);
  await page.keyboard.press('n');
  await expect(bar(page)).toContainText('Every event has fired');
  expect(await timesFired(page, PASSED.label)).toBe(1);

  await page.locator('summary[aria-label="More session controls"]').click();
  await page.getByRole('menuitem', { name: '↺ Reset' }).click();
  await page.getByRole('menuitem', { name: 'Discard attempt and restart' }).click();
  await page.locator('[data-tour="start"]').click();
  await expect(tab(page, 'Now')).toHaveAttribute('aria-selected', 'true');
  await expect(bar(page)).toContainText(FIRST.label);
});

for (const [where, width, height] of [
  ['in a fitted window', 1180, 750],
  ['on a tablet held upright', 820, 1180],
  ['on a phone', 390, 844],
  ['on a phone on its side', 844, 390],
] as const) {
  test(`Review brings the first event passed over into view, clear of the bars, ${where}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    // Pressed in the page: on the lowest window the bars leave a tab too
    // little room to be scrolled to and pressed by its middle.
    const press = (target: ReturnType<Page['locator']>) => target.evaluate((el: HTMLElement) => el.click());
    await press(tab(page, 'All events'));
    await page.getByRole('textbox', { name: 'Filter events and actions' }).fill(LAST.label);
    await press(page.locator(`[data-flow-card="${LAST.id}"] button`).first());
    await expect(review(page)).toBeVisible();
    await press(tab(page, 'Patient'));
    await aMoment(page);
    await review(page).click();
    const first = page.locator(`[data-flow-card="${FIRST.id}"]`);
    const clear = () =>
      first.evaluate((el) => {
        const { top, bottom, left, width: wide } = el.getBoundingClientRect();
        return [top + 2, bottom - 2].every((y) => el.contains(document.elementFromPoint(left + wide / 4, y)));
      });
    await expect.poll(clear).toBe(true);
    // And it stays: what the list was following does not take it away.
    await page.waitForTimeout(2600);
    expect(await clear()).toBe(true);

    // Pressed on the list itself, from wherever it was left: under the bar too.
    for (const at of [0, 60, 120, 180]) {
      await first.evaluate((el, y) => {
        window.scrollBy(0, el.getBoundingClientRect().top - y);
        document.querySelector('[data-flow-list]')!.scrollTop = 0;
      }, at);
      await review(page).click();
      await expect.poll(clear, `left at ${at}`).toBe(true);
    }
    await expect(page.locator(`[data-flow-card="${FIRST.id}"]`)).toHaveAttribute('data-flow-state', 'upcoming');
  });
}

test('before the last event a detour changes nothing: what was passed over is still next', async ({ page }) => {
  await open(page);
  await page.locator(`[data-soon="${TROUBLE.id}"]`).click();
  await expect(latest(page)).toContainText(TROUBLE.label);
  await expect(bar(page)).toContainText(FIRST.label);
  await expect(review(page)).toHaveCount(0);
});

test('a doubled press that fires the last event does not also open the events', async ({ page }) => {
  await open(page, { events: [FIRST, SECOND, LAST] });
  await page.locator(`[data-soon="${SECOND.id}"]`).click();
  await tab(page, 'All events').click();
  await page.getByRole('button', { name: `Make ${LAST.label} the next event` }).click();
  await tab(page, 'Patient').click();
  await expect(bar(page)).toContainText(LAST.label);
  await aMoment(page);
  await page.evaluate(
    (last) =>
      new Promise<void>((done) => {
        document.querySelector<HTMLElement>(`[data-fire="${last}"]`)!.click();
        const look = () => {
          const button = document.querySelector<HTMLElement>('[data-review-events]');
          if (!button) return void setTimeout(look);
          button.click();
          done();
        };
        look();
      }),
    LAST.id,
  );
  await expect(review(page)).toBeVisible();
  await aMoment(page);
  await expect(tab(page, 'Patient')).toHaveAttribute('aria-selected', 'true');
});

test('an automatic event passed over still fires at its time after the last event', async ({ page }) => {
  await open(page, { events: [FIRST, { ...SECOND, autoAtSec: 12 }, LAST] }, false);
  await page.locator('summary[aria-label="More session controls"]').click();
  await page.getByText(/^Auto events: off/).click();
  await page.keyboard.press('Escape');
  await page.locator('[data-tour="start"]').click();
  await fire(page).click();
  await aMoment(page);
  await page.locator(`[data-soon="${LAST.id}"]`).click();
  await expect(review(page)).toBeVisible();
  // Review in Fire's place, and the top bar still counts down to it.
  await expect(page.locator('[data-run-bar]')).toContainText(`⏱ ${SECOND.label}`);
  await expect(bar(page)).toContainText('Every event has fired', { timeout: 20_000 });
  await expect(latest(page)).toContainText(SECOND.label);
});

test('Review keeps the event it found in view while marked cards above it are put away', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 750 });
  await open(page);
  await tab(page, 'All events').click();
  // Every event but the seventh, the way a tap fires each.
  const left = bundled.events[6];
  for (const event of bundled.events) {
    if (event === left) continue;
    await page.locator(`[data-flow-card="${event.id}"] button`).first().click();
    await aMoment(page);
  }
  await expect(review(page)).toBeVisible();
  await page.waitForTimeout(2200);
  // Marked in one go, and Review pressed while those cards are still held.
  await page.evaluate((id) => {
    for (const card of document.querySelectorAll<HTMLElement>('[data-flow-card]')) {
      if (card.dataset.flowCard === id) break;
      for (const button of card.querySelectorAll<HTMLElement>('button[aria-label$=": Observed"]')) button.click();
    }
  }, left.id);
  await review(page).click();
  const inView = () =>
    page.locator(`[data-flow-card="${left.id}"]`).evaluate((el) => {
      const list = el.closest('[data-flow-list]')!.getBoundingClientRect();
      const card = el.getBoundingClientRect();
      return card.top >= list.top - 1 && card.bottom <= list.bottom + 1;
    });
  await expect.poll(inView).toBe(true);
  await page.waitForTimeout(2600);
  expect(await inView()).toBe(true);
});

for (const target of ['same point', 'new card'] as const) {
  test(`a double tap on Make next chooses the event without firing it (${target})`, async ({ page, isMobile }) => {
    await page.clock.install();
    await recovered(page);
    await aMoment(page);
    await review(page).click();
    const pin = page.getByRole('button', { name: `Make ${PASSED.label} the next event` });
    await expect(pin).toBeInViewport();
    // Stop the page clock before the gesture. The test runner can take longer
    // than the double-tap interval to locate the replacement card in WebKit.
    await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1500));
    const box = (await pin.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const pressHere = () => (isMobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
    await pressHere();
    const card = page.locator(`[data-flow-card="${PASSED.id}"]`);
    await expect(card).toHaveAttribute('data-flow-state', 'next');
    const chosen = card.getByRole('button').first();
    await page.clock.runFor(120);
    if (target === 'same point') await pressHere();
    else await chosen.click();
    await expect(bar(page)).toContainText(PASSED.label);
    await expect(card).toHaveAttribute('data-flow-state', 'next');
    await page.clock.runFor(600);
    await page.clock.resume();
    expect(await timesFired(page, PASSED.label)).toBe(0);
    // A later, deliberate press still works, exactly once.
    await chosen.click();
    await expect(bar(page)).toContainText('Every event has fired');
    expect(await timesFired(page, PASSED.label)).toBe(1);
  });
}

test('with rules on, the last event fired and the case paused at once: it has fired, and N fires nothing passed over', async ({ page }) => {
  await page.goto('/faculty/run/induction-hypotension');
  await page.locator('[data-rules="automatic"]').click();
  // With the rules deciding nothing, a tap on a card's name fires its
  // event: at Automatic this case's last event is the case's, and is fired
  // from "Fire now" inside its card (`event-hands.spec.ts`).
  await page.locator('[data-level="manual"]').click();
  await page.locator('[data-tour="start"]').click();
  await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
  await tab(page, 'All events').click();
  await aMoment(page);
  const [first, last] = await page.evaluate(() => {
    const cards = [...document.querySelectorAll<HTMLElement>('[data-flow-card]')];
    cards.at(-1)!.querySelector('button')!.click();
    [...document.querySelectorAll('button')].find((b) => b.textContent!.includes('⏸ Pause'))!.click();
    return [cards[0].dataset.flowCard!, cards.at(-1)!.dataset.flowCard!];
  });
  // Fired before the case was held, and the bar knows it.
  const resume = page.getByRole('button', { name: /Resume/ });
  await expect(resume).toBeVisible();
  await expect(review(page)).toBeVisible();
  await aMoment(page);
  await page.keyboard.press('n');
  await aMoment(page);
  await expect(resume).toBeVisible();
  await expect(review(page)).toBeVisible();
  await tab(page, 'Now').click();
  await expect(page.locator(`[data-now-latest="${last}"]`)).toBeVisible();
  await tab(page, 'All events').click();
  await expect(page.locator(`[data-flow-card="${first}"]`)).toHaveAttribute('data-flow-state', 'upcoming');
});
