import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * The Next bar, Fire and the N key on a run with a case's rules on: they
 * hold only what is the instructor's to start as the run stands. An event
 * a rule of the case will fire (Automatic) or offer (Suggest) is not under
 * them; at Manual every event is. The level is changed during the run,
 * each way. The case is the one bundled case that comes with rules: of its
 * ten events the rules fire nine, and one is left to the instructor.
 */
const CASE = 'induction-hypotension';
const THEIRS = 'worsening-hypotension';
const FIRST = 'propofol-induction';
const SECOND = 'start-sevoflurane';

const scenario = JSON.parse(readFileSync(join(__dirname, '..', 'src', 'scenarios', `${CASE}.json`), 'utf8')) as { expectedActions: { id: string; label: string }[] };
const labelOf = (id: string) => scenario.expectedActions.find((a) => a.id === id)!.label;
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const bar = (page: Page) => page.locator('[data-next-bar]');
const level = async (page: Page, to: 'automatic' | 'suggest' | 'manual') => {
  await tab(page, 'Set up').click();
  await page.locator(`[data-level="${to}"]`).click();
  await expect(page.locator(`[data-level="${to}"]`)).toHaveAttribute('aria-pressed', 'true');
  await tab(page, 'Run').click();
};
const fired = (page: Page, id: string) => page.locator(`[data-fire="${id}"]`);
/** A press in the instant after the next event changed is taken as meant for the one before. */
const press = async (page: Page) => {
  await page.waitForTimeout(600);
  await page.keyboard.press('n');
};

test('Next, Fire and N hold only the instructor’s own events, and follow the rules’ level as it changes', async ({ page }) => {
  await page.goto(`/faculty/run/${CASE}`);
  await expect(page.locator('[data-tour="start"]')).toBeVisible();
  await tab(page, 'Set up').click();
  await page.locator('[data-rules="automatic"]').click();
  await expect(page.locator('[data-level="automatic"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-tour="start"]').click();
  await tab(page, 'Run').click();

  // Automatic: the first events are the case's, so the one event the rules
  // leave alone is what the bar holds.
  await expect(bar(page)).toHaveAttribute('data-next-bar', THEIRS);
  await expect(fired(page, FIRST)).toHaveCount(0);
  // It is a later phase's, and the bar says so. What the learners should
  // be doing is still where the case is: the induction, not the treatment
  // of a fall that has not come. A line to read says what the case comes to
  // next, as a condition.
  await expect(page.locator('[data-next-manual="post_induction"]')).toHaveText('Manual event');
  await tab(page, 'Now').click();
  const should = page.locator('[data-now-group="now"]');
  await expect(should).toContainText(labelOf('titrate-induction-dose'));
  await expect(should).not.toContainText(labelOf('administer-vasopressor'));
  await expect(page.locator('[data-now-group="ahead"]')).toBeVisible();
  const comesNext = page.locator(`[data-now-awaited="${FIRST}"]`);
  await expect(comesNext).toContainText('By the case');
  await expect(comesNext).toContainText('if its condition is met.');
  await expect(comesNext.locator('button')).toHaveCount(0);

  // Manual: the case fires nothing, and the script's first event is next.
  await level(page, 'manual');
  await expect(bar(page)).toHaveAttribute('data-next-bar', FIRST);
  await press(page);
  await expect(bar(page)).toHaveAttribute('data-next-bar', SECOND);

  // Suggest: what the case will offer is not under N.
  await level(page, 'suggest');
  await expect(bar(page)).toHaveAttribute('data-next-bar', THEIRS);

  // Back at Manual it is the script's order again; and at Automatic the
  // instructor's own event, which N fires.
  await level(page, 'manual');
  await expect(bar(page)).toHaveAttribute('data-next-bar', SECOND);
  await level(page, 'automatic');
  await expect(bar(page)).toHaveAttribute('data-next-bar', THEIRS);
  await press(page);

  // Nothing of the instructor's is left. The bar names what the case is
  // waiting on and promises nothing; N fires nothing; nothing was refused.
  await expect(bar(page)).toHaveAttribute('data-next-bar', '');
  const waiting = page.locator('[data-awaited]');
  await expect(waiting).toContainText('Nothing is yours to fire now. The case fires');
  await expect(waiting).toContainText('if its condition is met.');
  const awaited = await waiting.getAttribute('data-awaited');
  await expect(page.locator('[data-next-bar] [data-fire]')).toHaveCount(0);
  await press(page);
  await expect(waiting).toHaveAttribute('data-awaited', awaited!);

  // Suggest says "offers" of the same event.
  await level(page, 'suggest');
  await expect(page.locator('[data-awaited]')).toContainText('The case offers');
  await expect(page.getByText(/Not done:/)).toHaveCount(0);
});

// Found by the independent review: an event made next at Manual stayed
// under Fire and N when the rules began to act again.
test('an event made next at Manual is not under Fire or N once a rule of the case owns it, and is again at Manual', async ({ page }) => {
  const PINNED = 'post-induction-hypotension';
  const label = (
    JSON.parse(readFileSync(join(__dirname, '..', 'src', 'scenarios', `${CASE}.json`), 'utf8')) as { events: { id: string; label: string }[] }
  ).events.find((e) => e.id === PINNED)!.label;
  await page.goto(`/faculty/run/${CASE}`);
  await tab(page, 'Set up').click();
  await page.locator('[data-rules="automatic"]').click();
  await page.locator('[data-level="manual"]').click();
  await page.locator('[data-tour="start"]').click();
  await tab(page, 'All events').click();
  await page.getByRole('button', { name: `Make ${label} the next event` }).click();
  await expect(bar(page)).toHaveAttribute('data-next-bar', PINNED);

  for (const to of ['automatic', 'suggest'] as const) {
    await level(page, to);
    await expect(bar(page)).toHaveAttribute('data-next-bar', THEIRS);
    await expect(fired(page, PINNED)).toHaveCount(0);
  }
  // N fires the instructor's own event, never the pinned one.
  await press(page);
  await expect(page.locator('[data-awaited]')).toBeVisible();
  await tab(page, 'All events').click();
  await expect(page.locator(`[data-flow-card="${PINNED}"]`)).toHaveAttribute('data-flow-state', /^(upcoming|next)$/);

  // Back at Manual the pin stands, with nothing pinned anew.
  await level(page, 'manual');
  await expect(bar(page)).toHaveAttribute('data-next-bar', PINNED);
});
