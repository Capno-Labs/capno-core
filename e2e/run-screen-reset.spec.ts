import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, showControls, test } from './fixtures';

/**
 * Reset on a hand-run case discards the attempt and restarts the case; End
 * session is how an attempt is kept (the maintainer's decision,
 * 2026-12-21). Reset clears everything of the attempt: the learner named,
 * ratings, marks, notes, half-written drafts, results sent and lines
 * ticked, in the browser's own keeping too. It keeps the instructor's
 * setup (the display code, Auto events, the pre-brief choice, the
 * remembered layout) and never touches a record already kept.
 *
 * The case is a test-only one: the bundled laryngospasm case with a scene
 * to read aloud and a line to say in its first phase (a script) and a
 * one-row rating scale that
 * rates each learner by name, saved the way the editor saves a case.
 */
const CASE = 'laryngospasm-lma';
const scenario = JSON.parse(readFileSync(join(__dirname, '..', 'src', 'scenarios', `${CASE}.json`), 'utf8')) as {
  id: string;
  summary: string;
  phases: { id: string }[];
};
const RATED = {
  ...scenario,
  scene: scenario.summary,
  // A line to say in the first phase, for the instructor to tick off.
  phases: scenario.phases.map((phase, i) =>
    i === 0 ? { ...phase, script: [{ id: 'say-asleep', kind: 'say', text: 'Tell the team the patient is asleep.' }] } : phase,
  ),
  assessment: {
    subject: 'learner',
    levels: [
      { id: 'met', label: 'Met' },
      { id: 'not-met', label: 'Not met' },
    ],
    rows: [{ id: 'calls-for-help', label: 'Calls for help early' }],
  },
};

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
/** The script's line, in the script itself (Now shows it too, until it is ticked). */
const scriptLine = (page: Page) => page.locator('[data-script-panel] [data-script-line] > button').first();
const menu = (page: Page) => page.locator('summary[aria-label="More session controls"]');
const archived = (page: Page) =>
  page.evaluate(() => (JSON.parse(localStorage.getItem('capno:sessions:v1') ?? '[]') as unknown[]).length);

test.beforeEach(async ({ page }) => {
  await page.addInitScript((record) => {
    try {
      // Only on the first page of the test: a reload keeps what the run left.
      if (!sessionStorage.getItem('reset-test-seeded')) {
        localStorage.setItem('capno:custom-scenarios:v1', JSON.stringify(record));
        sessionStorage.setItem('reset-test-seeded', '1');
      }
    } catch {
      return;
    }
  }, [{ id: RATED.id, versions: [{ savedAtIso: '2026-01-01T00:00:00.000Z', scenario: RATED }] }]);
});

/** Works the attempt: names and rates learner A, ticks a script line, takes a note, half writes another and a result. */
async function workAnAttempt(page: Page) {
  await page.locator('[data-tour="start"]').click();
  await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
  // Rate learner A.
  await tab(page, 'Record').click();
  const record = page.locator('[data-run-record]');
  await record.getByRole('tab', { name: 'Rating scale', exact: true }).click();
  const names = record.getByPlaceholder('Names, separated by commas');
  await names.fill('Learner A');
  await names.press('Enter');
  const learner = record.getByRole('radio', { name: 'Learner A' });
  if ((await learner.getAttribute('aria-checked')) !== 'true') await learner.click();
  await record.getByRole('group', { name: 'Rate: Calls for help early' }).getByRole('button', { name: 'Met', exact: true }).click();
  // Tick the script's first line.
  await tab(page, 'Run').click();
  await tab(page, 'Script').click();
  const line = scriptLine(page);
  await line.click();
  await expect(line).toHaveAttribute('aria-pressed', 'true');
  // A note taken, another half written, a result half typed.
  await page.getByLabel('New note').fill('Called for help early');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByLabel('New note').fill('A half-written note');
  await tab(page, 'Patient').click();
  await page.getByRole('button', { name: 'Type a result…' }).click();
  await page.getByLabel('Result name').fill('A half-typed result');
}

test('Reset asks, says what is lost and how to keep it; cancelled, the attempt is untouched', async ({ page }) => {
  await page.goto(`/faculty/run/${CASE}`);
  await workAnAttempt(page);
  await menu(page).click();
  await page.getByRole('menuitem', { name: '↺ Reset' }).click();
  const question = page.locator('[data-reset-question]');
  await expect(question).toContainText('Discard this attempt');
  await expect(question).toContainText('End session');
  await expect(page.getByRole('menuitem', { name: 'Discard attempt and restart' })).toBeVisible();
  // Not confirmed: the menu closed, nothing of the attempt is gone.
  await page.keyboard.press('Escape');
  await page.mouse.click(5, 5);
  await expect(page.getByRole('menuitem', { name: 'Discard attempt and restart' })).toBeHidden();
  await expect(page.getByLabel('Result name')).toHaveValue('A half-typed result');
  await expect(page.getByLabel('New note')).toHaveValue('A half-written note');
  await expect(page.locator('[data-run-clock]')).not.toHaveText('0:00');
  await tab(page, 'Run').click();
  await expect(scriptLine(page)).toHaveAttribute('aria-pressed', 'true');
  await tab(page, 'Record').click();
  await page.locator('[data-run-record]').getByRole('tab', { name: 'Notes', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Faculty notes' })).toContainText('Called for help early');
  await page.locator('[data-run-record]').getByRole('tab', { name: 'Rating scale', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Rate: Calls for help early' }).or(page.getByRole('button', { name: /Change rating: Calls for help early/ })).first()).toBeVisible();
  await expect(page.locator('[data-run-record]').getByPlaceholder('Names, separated by commas')).toHaveValue('Learner A');
});

test('Reset discards the attempt: the restarted case and its record hold nothing of it, and the setup carries on', async ({ page }) => {
  await page.goto(`/faculty/run/${CASE}`);
  const code = (await page.locator('[data-session-code]').first().innerText()).trim();
  // The instructor's setup: Auto events on.
  await menu(page).click();
  await page.getByRole('menuitem', { name: 'Auto events: off' }).click();
  await workAnAttempt(page);
  const kept = await archived(page);

  await menu(page).click();
  await page.getByRole('menuitem', { name: '↺ Reset' }).click();
  await page.getByRole('menuitem', { name: 'Discard attempt and restart' }).click();

  // A new start: the clock at zero, Set up open, the same display code.
  await expect(page.locator('[data-run-clock]')).toHaveText('0:00');
  await expect(page.locator('[data-tour="start"]')).toHaveText(/Start/);
  await expect(tab(page, 'Set up')).toHaveAttribute('aria-selected', 'true');
  expect((await page.locator('[data-session-code]').first().innerText()).trim()).toBe(code);
  // The setup carries on.
  await menu(page).click();
  await expect(page.getByRole('menuitem', { name: 'Auto events: on' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.click(5, 5);
  // Nothing of the attempt: drafts, ticks, notes, the learner, the rating.
  await expect(page.getByLabel('New note')).toHaveValue('');
  await expect(page.getByLabel('New note')).not.toHaveAttribute('placeholder', /Last note/);
  await tab(page, 'Patient').click();
  await expect(page.getByLabel('Result name')).toHaveCount(0);
  await tab(page, 'Run').click();
  await expect(page.locator('[data-script-line] > button[aria-pressed="true"]')).toHaveCount(0);
  await tab(page, 'Record').click();
  const record = page.locator('[data-run-record]');
  await record.getByRole('tab', { name: 'Notes', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Faculty notes' })).toHaveCount(0);
  await record.getByRole('tab', { name: 'Log', exact: true }).click();
  await expect(record.getByText('Called for help early')).toHaveCount(0);
  await record.getByRole('tab', { name: 'Rating scale', exact: true }).click();
  await expect(record.getByPlaceholder('Names, separated by commas')).toHaveValue('');
  await expect(record.getByRole('button', { name: /Change rating/ })).toHaveCount(0);
  // Nothing of it was kept as a record, and nothing kept before is touched.
  expect(await archived(page), 'the discarded attempt is not saved').toBe(kept);
  expect(
    await page.evaluate(() => sessionStorage.getItem('capno:assessment:v1')),
    'nor are its ratings kept in the tab',
  ).toBeNull();

  // Learner B's run, ended: its debrief holds B alone.
  await page.locator('[data-tour="start"]').click();
  await tab(page, 'Record').click();
  await record.getByRole('tab', { name: 'Rating scale', exact: true }).click();
  const names = record.getByPlaceholder('Names, separated by commas');
  await names.fill('Learner B');
  await names.press('Enter');
  const learner = record.getByRole('radio', { name: 'Learner B' });
  if ((await learner.getAttribute('aria-checked')) !== 'true') await learner.click();
  await record.getByRole('group', { name: 'Rate: Calls for help early' }).getByRole('button', { name: 'Not met', exact: true }).click();
  await page.getByLabel('New note').fill('B was slow to call');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await expect(page).toHaveURL(/\/debrief\/[^/]+$/);
  const debrief = page.locator('main');
  await expect(debrief).toContainText('B was slow to call');
  await expect(debrief).not.toContainText('Called for help early');
  await expect(debrief).not.toContainText('Learner A');
  expect(await archived(page), 'one record more: B’s').toBe(kept + 1);
});

test('within an attempt, a tab change or a pause still keeps the drafts', async ({ page }) => {
  await page.goto(`/faculty/run/${CASE}`);
  await workAnAttempt(page);
  await page.getByRole('button', { name: '⏸ Pause' }).click();
  await showControls(page);
  await tab(page, 'Patient').click();
  await expect(page.getByLabel('Result name')).toHaveValue('A half-typed result');
  await expect(page.getByLabel('New note')).toHaveValue('A half-written note');
  await page.getByRole('button', { name: '▶ Resume' }).click();
  await expect(page.getByLabel('New note')).toHaveValue('A half-written note');
});

test('a second learner, chosen and rated, stays chosen through a turn to portrait and back', async ({ page }) => {
  // From an independent review of this step (2026-12-21): the learner being
  // rated is the instructor's place in the scale, and a tablet turned in the
  // hand must not lose it.
  await page.setViewportSize({ width: 1133, height: 680 });
  await page.goto(`/faculty/run/${CASE}`);
  await page.locator('[data-tour="start"]').click();
  await tab(page, 'Record').click();
  await tab(page, 'Rating scale').click();
  const names = page.getByPlaceholder('Names, separated by commas');
  await names.fill('Student A, Student B');
  await names.press('Enter');
  const choice = page.getByRole('radio', { name: /Student B/ });
  await choice.click();
  await page.locator('[data-rating-level="met"]').click();
  for (const [width, height] of [
    [680, 1133],
    [1133, 680],
  ]) {
    await page.setViewportSize({ width, height });
    const where = `at ${width} by ${height}`;
    await expect(choice, where).toBeVisible();
    await expect(choice, where).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('[data-rating-progress]'), where).toContainText('1 of 1 rated for Student B');
    await expect(page.locator('[data-monitor]'), where).toHaveCount(1);
  }
});
