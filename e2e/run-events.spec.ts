import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, inReach, test } from './fixtures';

/**
 * One vital sign changed by the instructor while the case goes on with the
 * others: from a shortcut or by itself, brought back in one press on the same
 * panel, held, and given back to the case. The case is made up here: a
 * gradual loss, with a second change of its own soon after.
 */
const bundled = JSON.parse(
  readFileSync(join(__dirname, '..', 'src', 'scenarios', 'laryngospasm-lma.json'), 'utf8'),
) as { id: string; baselineVitals: Record<string, unknown> };
const scenario = {
  ...bundled,
  baselineVitals: { ...bundled.baselineVitals, hr: 80, sbp: 120, dbp: 72, spo2: 98 },
  phases: [
    {
      id: 'main',
      label: 'Main',
      script: [
        { id: 'say', kind: 'say', text: 'It looks wet down here.', as: 'Colleague' },
        { id: 'sim', kind: 'sim', text: '', eventId: 'loss' },
      ],
    },
  ],
  events: [
    {
      id: 'loss',
      label: 'Gradual loss',
      category: 'other',
      phaseHint: 'main',
      effects: [
        { vitals: { sbp: 90, dbp: 54, hr: 120 }, overSec: 60 },
        { vitals: { sbp: 80, dbp: 46, hr: 130 }, overSec: 0, afterSec: 12 },
      ],
      actionIds: ['looks', 'asks'],
    },
  ],
  expectedActions: ['looks', 'asks'].map((id) => ({ id, label: `Someone ${id}`, phase: 'main', critical: false, points: 1 })),
  expectedProgression: [],
  rubric: [],
};

const tool = (page: Page, id: string) => page.locator(`[data-run-tools] [data-tool="${id}"]`);
const tile = (page: Page, id: string) => page.locator(`[data-change-tile="${id}"]`);
const go = (page: Page) => page.locator('[data-change-start]');
const says = (page: Page) => page.locator('[data-change-says]');
const chip = (page: Page) => page.locator('[data-manual-chip]');
const target = (page: Page, label: string) => page.getByRole('textbox', { name: `${label} target` });
/** Past the time in which a second press of the same place is the first one doubled. */
const settle = (page: Page) => page.waitForTimeout(600);

async function start(page: Page, what = scenario) {
  await page.addInitScript(
    (records) => localStorage.setItem('capno:custom-scenarios:v1', JSON.stringify(records)),
    [{ id: scenario.id, versions: [{ savedAtIso: '2026-01-01T00:00:00.000Z', scenario: what }] }],
  );
  await page.goto(`/faculty/run/${scenario.id}`);
  await page.locator('[data-tour="start"]').click();
  await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
  await page.locator('[data-sheet-toggle]').click();
}
const lose = (page: Page) => page.locator('[data-next-bar] [data-fire]').click();

test('a shortcut changes nothing until Start, then one vital sign only, and the way back is ready there', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await start(page);
  await lose(page);
  await tool(page, 'add-event').click();
  await expect(page.locator('[data-change-tile]')).toHaveCount(6);
  await expect(go(page)).toHaveCount(0);

  await tile(page, 'bradycardia').click();
  await expect(target(page, 'HR')).toHaveValue('48');
  await expect(chip(page)).toHaveCount(0);
  await expect(says(page)).toContainText('Goes on: BP');
  await expect(says(page)).toContainText('HR stays manual, 130 skipped · BP → 80/46');
  // What must be at hand in a short window, with nothing scrolled.
  for (const [what, where] of [['Start', go(page)], ['Cancel', page.locator('[data-change-cancel]')], ['the times', page.locator('[data-change-time="90"]')], ['what goes on', says(page).locator('li').last()], ['a mark', page.locator('[data-change-moment] [data-quick="looks"]')]] as const) {
    expect(await inReach(where), what).toBe(true);
  }
  await page.locator('[data-change-cancel]').click();
  await expect(go(page)).toHaveCount(0);
  await expect(chip(page)).toHaveCount(0);

  await settle(page);
  await tile(page, 'bradycardia').click();
  await page.locator('[data-change-time="0"]').click();
  // Doubled: the recovery that comes to stand under the finger is not started.
  await go(page).dblclick();
  await expect(chip(page)).toHaveText('HR manual');
  await expect(page.locator('[data-change-panel="vitals"]')).toBeVisible();
  await expect(tile(page, 'hr')).toContainText('48 Holding · Manual');
  await expect(go(page)).toContainText('Start HR recovery');
  await expect(go(page)).toContainText('30 s');
  for (const [what, where] of [['Start HR recovery', go(page)], ['the target', target(page, 'HR')], ['the times', page.locator('[data-change-time="90"]')], ['what is still to come', says(page).locator('li').first()]] as const) {
    expect(await inReach(where), what).toBe(true);
  }

  // The case's own second change: its pressure comes, its rate does not.
  await expect(tile(page, 'bp')).toContainText('80/46', { timeout: 20_000 });
  await expect(tile(page, 'hr')).toContainText('48 Holding · Manual');
  await page.locator('[data-change-moment] [data-quick="looks"]').click();
  await expect(page.locator('[data-change-moment]')).toContainText('Observed');

  // One press.
  await go(page).click();
  await expect(tile(page, 'hr')).toContainText(/→ \d+ · \d+ s/);
  await expect(chip(page)).toHaveText('HR manual');
});

test('what was typed for the recovery stays through Hold, other vitals and other tools; the case gets it back only when told', async ({ page }) => {
  await start(page);
  await tool(page, 'vitals').click();
  await target(page, 'HR').fill('50');
  await page.locator('[data-change-time="0"]').click();
  await go(page).click();
  await expect(tile(page, 'hr')).toContainText('50 Holding');

  await target(page, 'HR').fill('92');
  await page.locator('[data-change-time="60"]').click();
  await settle(page);
  await go(page).click();
  await expect(tile(page, 'hr')).toContainText('→ 92');
  await page.locator('[data-change-hold]').click();
  await expect(tile(page, 'hr')).toContainText('Holding');
  await tile(page, 'spo2').click();
  await target(page, 'SpO₂').fill('90');
  await page.locator('[data-change-time="0"]').click();
  await settle(page);
  await go(page).click();
  await expect(chip(page)).toHaveText('HR, SpO₂ manual');
  await tool(page, 'results').click();
  await tool(page, 'vitals').click();
  await tile(page, 'hr').click();
  await expect(target(page, 'HR')).toHaveValue('92');
  await expect(page.locator('[data-change-time="60"]')).toHaveAttribute('aria-pressed', 'true');

  // The focused view says it too, and leads back here.
  await tool(page, 'more').click();
  await tool(page, 'focused').click();
  await expect(chip(page)).toHaveText('HR, SpO₂ manual');
  await chip(page).click();
  await expect(target(page, 'HR')).toHaveValue('92');
  await expect(page.locator('[data-change-time="60"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-change-time="0"]').click();
  await settle(page);
  await go(page).click();
  await expect(tile(page, 'hr')).toContainText('92 Holding');
  await settle(page);
  await page.locator('[data-change-back]').click();
  await expect(chip(page)).toHaveText('SpO₂ manual');
  await expect(tile(page, 'hr')).toContainText('80');
  await expect(page.locator('[data-run-activity]')).toContainText('Back to the case plan');
});

// The second name is long enough that what comes next takes two lines, whatever the device's font.
for (const [lines, label] of [['', scenario.events[0].label], [', what comes next in two lines', 'Gradual loss that nobody has seen']] as const) test(`a short window with three marks${lines}: what comes next and what the case goes on with can be seen, for one number and for a pressure`, async ({ page }, info) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  const three = ['looks', 'asks', 'calls'];
  await start(page, {
    ...scenario,
    // The second change comes late enough to be still to come all through.
    events: scenario.events.map((e) => ({ ...e, label, actionIds: three, effects: e.effects.map((f) => (f.afterSec ? { ...f, afterSec: 90 } : f)) })),
    expectedActions: three.map((id) => ({ id, label: `Someone ${id}`, phase: 'main', critical: false, points: 1 })),
  });
  await lose(page);
  await tool(page, 'vitals').click();
  /** All of it at once, with nothing scrolled. */
  const seen = async (which: string, goesOn: string) => {
    await expect(says(page).locator('li').nth(0)).toContainText(`${label}: `);
    await expect(says(page).locator('li').nth(1)).toContainText(`Goes on: ${goesOn} → `);
    await page.screenshot({ path: info.outputPath(`${which}.png`) });
    for (const [what, where] of [
      ['Start', go(page)],
      ['Hold', page.locator('[data-change-hold]')],
      ['the target', page.locator('[data-change-form] input').last()],
      ['the first time', page.locator('[data-change-time="0"]')],
      ['the last time', page.locator('[data-change-time="90"]')],
      ['the next change', says(page).locator('li').nth(0)],
      ['what goes on', says(page).locator('li').nth(1)],
      ['what is said', page.locator('[data-change-said]')],
      ...three.map((id) => [id, page.locator(`[data-change-moment] [data-quick="${id}"]`)] as const),
    ] as const) {
      expect(await inReach(where), `${which}: ${what}`).toBe(true);
    }
  };
  await target(page, 'HR').fill('60');
  await page.locator('[data-change-time="60"]').click();
  await go(page).click();
  await expect(go(page)).toContainText('Start HR recovery');
  await seen('hr', 'BP');
  await expect(says(page)).toContainText('HR stays manual, 130 skipped');

  await tile(page, 'bp').click();
  await settle(page);
  await go(page).click();
  await expect(go(page)).toContainText('Start BP recovery');
  if (lines) {
    const tall = await says(page).locator('li').nth(0).evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight));
    expect(Math.round(tall), 'lines of what comes next').toBe(2);
  }
  await seen('bp', 'HR');
});

test('the recovery nobody touched is there after the focused view, and moves the number', async ({ page }) => {
  await start(page);
  await tool(page, 'add-event').click();
  await tile(page, 'bradycardia').click();
  await page.locator('[data-change-time="0"]').click();
  await go(page).click();
  await expect(tile(page, 'hr')).toContainText('48 Holding');
  await tool(page, 'more').click();
  await tool(page, 'focused').click();
  await chip(page).click();
  await expect(target(page, 'HR')).toHaveValue('80');
  await expect(page.locator('[data-change-time="30"]')).toHaveAttribute('aria-pressed', 'true');
  await go(page).click();
  await expect(tile(page, 'hr')).toContainText('→ 80');
});

test('by key, two buttons soon after each other are both pressed, and a doubled key is one press', async ({ page }) => {
  await start(page);
  await lose(page);
  await tool(page, 'add-event').click();
  await page.evaluate(() => {
    const at: number[] = [];
    Object.assign(window, { pressedAt: at });
    addEventListener('click', () => at.push(performance.now()), true);
  });
  for (const id of ['looks', 'asks']) {
    await page.locator(`[data-change-moment] [data-quick="${id}"]`).focus();
    await page.keyboard.press('Enter');
  }
  // Soon enough after each other to have been taken for one press.
  const [first, second] = await page.evaluate(() => (window as unknown as { pressedAt: number[] }).pressedAt);
  expect(second - first).toBeLessThan(500);
  for (const id of ['looks', 'asks']) await expect(page.locator(`[data-change-moment] [data-quick="${id}"]`)).toContainText('Observed');
  await tile(page, 'bradycardia').click();
  await page.locator('[data-change-time="0"]').click();
  await settle(page);
  await go(page).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(tile(page, 'hr')).toContainText('48 Holding');
});

test('a target that cannot be is refused, and a paused case takes a change', async ({ page }) => {
  await start(page);
  await tool(page, 'vitals').click();
  await tile(page, 'bp').click();
  await target(page, 'SBP').fill('70');
  await target(page, 'DBP').fill('69');
  await expect(says(page).getByRole('alert')).toHaveText('With a systolic of 70 the diastolic is 50 at most.');
  await expect(go(page)).toBeDisabled();
  await target(page, 'DBP').fill('');
  await expect(go(page)).toBeDisabled();
  await target(page, 'DBP').fill('40');
  await page.locator('[data-change-time="5"]').click();
  await page.getByRole('button', { name: '⏸ Pause' }).click();
  await go(page).click();
  await expect(tile(page, 'bp')).toContainText('→ 70/40 · 5 s');
  await settle(page);
  await expect(tile(page, 'bp')).toContainText('→ 70/40 · 5 s');
  await page.locator('[data-tour="start"]').click();
  await expect(tile(page, 'bp')).toContainText('70/40 Holding');
});

test('the learners’ monitor shows the number and nothing of how it came', async ({ page, context }) => {
  await start(page);
  const code = (await page.locator('[data-session-code]').first().innerText()).trim();
  const display = await context.newPage();
  await display.goto(`/student?code=${code}`);
  await expect(display.locator('[data-monitor]')).toBeVisible();
  await page.bringToFront();
  await tool(page, 'add-event').click();
  await tile(page, 'desaturation').click();
  await page.locator('[data-change-time="0"]').click();
  await go(page).click();
  await expect(chip(page)).toHaveText('SpO₂ manual');
  await display.bringToFront();
  await expect(display.locator('[data-monitor]')).toContainText('88');
  await expect(display.locator('body')).not.toContainText(/manual|desaturation|recovery|case plan/i);
});
