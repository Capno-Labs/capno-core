import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, openGroup, test } from './fixtures';

/**
 * What an instructor prepares before Start, and the learner station turned
 * on or off after it: nothing prepared is lost without a word, a change
 * that would lose something asks first, and one that loses nothing is one
 * tap. And a station turned on before Start may be opened during the run.
 */

const example = JSON.parse(readFileSync(join(__dirname, '..', 'src/scenarios/laryngospasm-lma.json'), 'utf8'));
const rated = {
  ...example,
  assessment: {
    subject: 'learner',
    levels: [
      { id: 'met', label: 'Met' },
      { id: 'not-met', label: 'Not met' },
    ],
    rows: [{ id: 'help', label: 'Calls for help early' }],
  },
};

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const choice = (page: Page) => page.getByTestId('station-choice');
const press = (page: Page, to: 'on' | 'off') => choice(page).locator(`[data-station="${to}"]`).click();
const isSet = (page: Page, to: 'on' | 'off') =>
  expect(choice(page).locator(`[data-station="${to}"]`)).toHaveAttribute('aria-pressed', 'true');
const code = (page: Page) => page.locator('[data-session-code]').first();

/** A note sent, one half written, two learners named and the second chosen. */
async function prepare(page: Page) {
  const note = page.getByLabel('New note');
  await note.fill('First setup note');
  await note.press('Enter');
  await expect(note).toHaveAttribute('placeholder', /First setup note/);
  await note.fill('Unfinished setup note');
  await tab(page, 'Record').click();
  await tab(page, 'Rating scale').click();
  const record = page.locator('[data-run-record]');
  const names = record.getByPlaceholder('Names, separated by commas');
  await names.fill('Learner A, Learner B');
  await names.press('Enter');
  await record.getByRole('radio', { name: 'Learner B' }).click();
  await tab(page, 'Set up').click();
}

async function isPrepared(page: Page) {
  const record = page.locator('[data-run-record]');
  await expect(page.getByLabel('New note')).toHaveValue('Unfinished setup note');
  await tab(page, 'Record').click();
  await tab(page, 'Log').click();
  await expect(record.getByRole('listitem').filter({ hasText: 'First setup note' })).toHaveCount(1);
  await tab(page, 'Rating scale').click();
  await expect(record.getByPlaceholder('Names, separated by commas')).toHaveValue('Learner A, Learner B');
  await expect(record.getByRole('radio', { name: 'Learner B' })).toHaveAttribute('aria-checked', 'true');
  await tab(page, 'Set up').click();
}

for (const to of ['on', 'off'] as const) {
  test(`turning the station ${to} keeps the notes, the learners and what is half written, in one tap`, async ({ page }) => {
    await page.addInitScript(
      (rows) => localStorage.setItem('capno:custom-scenarios:v1', JSON.stringify(rows)),
      [{ id: rated.id, versions: [{ savedAtIso: '2026-01-01T00:00:00.000Z', scenario: rated }] }],
    );
    await page.goto('/faculty/run/laryngospasm-lma');
    if (to === 'off') await press(page, 'on');
    const was = await code(page).innerText();
    await prepare(page);
    await press(page, to);
    await isSet(page, to);
    await expect(page.getByTestId('restart-setup')).toHaveCount(0);
    await expect(code(page)).toHaveText(was);
    await isPrepared(page);
    // And it is still there once the case runs.
    await page.locator('[data-tour="start"]').click();
    await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
    await tab(page, 'Set up').click();
    await isPrepared(page);
  });
}

test('a change that would lose something names it and asks; Cancel changes nothing', async ({ page, context }) => {
  await page.goto('/faculty/run/laryngospasm-lma');
  const was = await code(page).innerText();
  const note = page.getByLabel('New note');
  await note.fill('First setup note');
  await note.press('Enter');
  await note.fill('Unfinished setup note');
  // Before the start a learner turns an alarm off at the display: it is theirs, and cannot be done again for them.
  const display = await context.newPage();
  await display.goto(`/student?code=${was}`);
  await display.evaluate(
    ([code]) => {
      const line = new BroadcastChannel(`capno:${code}`);
      line.postMessage({ type: 'monitor', id: 'press-1', request: { kind: 'alarmOff', vital: 'spo2', off: true } });
    },
    [was],
  );
  await page.bringToFront();
  await tab(page, 'Record').click();
  await tab(page, 'Log').click();
  const record = page.locator('[data-run-record]');
  await expect(record.getByRole('listitem').filter({ hasText: /SpO.*alarm/i })).toHaveCount(1);
  await tab(page, 'Set up').click();

  await press(page, 'on');
  const question = page.getByTestId('restart-setup');
  await expect(question).toContainText('alarm settings');
  await question.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(question).toHaveCount(0);
  await isSet(page, 'off');
  await expect(note).toHaveValue('Unfinished setup note');
  await expect(note).toHaveAttribute('placeholder', /First setup note/);
  await expect(code(page)).toHaveText(was);

  await press(page, 'on');
  await question.getByRole('button', { name: 'Restart setup' }).click();
  await isSet(page, 'on');
  await expect(code(page)).toHaveText(was);
  await expect(note).toHaveValue('Unfinished setup note');
  await expect(note).toHaveAttribute('placeholder', /First setup note/);
});

for (const [what, v5] of [
  ['nothing changed', false],
  ['a lead added and taken off again', false],
  ['a lead left on', true],
] as const) {
  test(`after a reload with ${what}, the station goes off in one tap and the monitor stays as it was set`, async ({ page }) => {
    await page.goto('/faculty/run/laryngospasm-lma');
    const lead = (name: string) => page.locator('[data-group="leads"]').getByRole('button', { name });
    await press(page, 'on');
    await isSet(page, 'on');
    if (what !== 'nothing changed') {
      await openGroup(page, 'leads');
      await lead('Add V5 lead').click();
      await expect(lead('Remove V5 lead')).toBeVisible();
      if (!v5) await lead('Remove V5 lead').click();
      if (!v5) await expect(lead('Add V5 lead')).toBeVisible();
    }
    await page.reload();
    await expect(page.getByTestId('resumed')).toBeAttached();
    await tab(page, 'Set up').click();
    await isSet(page, 'on');
    await press(page, 'off');
    await isSet(page, 'off');
    await expect(page.getByTestId('restart-setup')).toHaveCount(0);
    await openGroup(page, 'leads');
    await expect(lead(v5 ? 'Remove V5 lead' : 'Add V5 lead')).toBeVisible();
  });
}

test('what a run with a station does not have is said before it is turned on, and when it can be opened', async ({ page }) => {
  await page.goto('/faculty/run/laryngospasm-lma');
  await expect(choice(page)).toContainText('Turn on the station before Start. Once enabled, learners can open the station link during the run.');
  await expect(choice(page)).toContainText('no Reset, no skipping ahead and no learners’ alarm setup');
  await press(page, 'on');
  await expect(choice(page)).toContainText('Learners can open the station link now or at any time during the run.');
});

test('a station turned on before Start is first opened after it, and takes the learners’ entry once', async ({ page, context }) => {
  await page.goto('/faculty/run/laryngospasm-lma');
  await press(page, 'on');
  await page.locator('[data-tour="start"]').click();
  await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
  await tab(page, 'Set up').click();
  const [station] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
  await station.bringToFront();
  await expect(station.getByTestId('station-status')).toHaveText('Running');
  await station.getByTestId('call-help').click();
  await page.bringToFront();
  await tab(page, 'Record').click();
  await tab(page, 'Log').click();
  await expect(page.locator('[data-run-record]').getByRole('listitem').filter({ hasText: /Called for help/ })).toHaveCount(1);
});

test('a station that has joined is still joined when it is turned off and on again', async ({ page, context }) => {
  await page.goto('/faculty/run/laryngospasm-lma');
  await press(page, 'on');
  const [station] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
  await expect(station.getByTestId('station-status')).toHaveText(/Waiting/);
  await page.bringToFront();
  await press(page, 'off');
  await isSet(page, 'off');
  await press(page, 'on');
  await isSet(page, 'on');
  await page.locator('[data-tour="start"]').click();
  await station.bringToFront();
  await expect(station.getByTestId('station-status')).toHaveText('Running');
});

test('an event added from a template is kept without a question', async ({ page }) => {
  await page.goto('/faculty/run/laryngospasm-lma');
  const list = page.locator('[data-flow-list]');
  await tab(page, 'Run').click();
  await page.getByRole('button', { name: '+ Add event' }).click();
  await list.getByLabel('Start from a template').selectOption('tpl-hypotension');
  await list.getByRole('button', { name: 'Add event', exact: true }).click();
  await expect(list.getByText('Hypotension', { exact: true })).toBeVisible();
  await tab(page, 'Set up').click();
  await press(page, 'on');
  await isSet(page, 'on');
  await expect(page.getByTestId('restart-setup')).toHaveCount(0);
  await tab(page, 'Run').click();
  await expect(list.getByText('Hypotension', { exact: true })).toBeVisible();
});
