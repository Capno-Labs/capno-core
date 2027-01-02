import type { BrowserContext, Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { DEVICES, saveDeviceCases, tubeInPlace, withDevices } from './stationDevicesCase';

/**
 * Where the learner station's devices meet what a station keeps of one
 * attempt and hands to nobody else: a page reloaded after a device was
 * changed, an entry a reload cannot confirm, and the next learner's link
 * opened in the tab two stations were worked in.
 */
test.use({ serviceWorkers: 'block' });

const TAKEN = { timeout: 20_000 };
const RUN = 'capno:rules-run:v1';
const device = (station: Page | Locator, id: keyof typeof DEVICES) => station.locator(`[data-device="${id}"]`);
/** A removal question takes no answer for a moment after it opens. */
const settle = (page: Page) => page.waitForTimeout(500);
/** How many inputs of one kind the run this page keeps holds. */
const inputs = (page: Page, type: string) => page.evaluate(([key, t]) => (sessionStorage.getItem(key) ?? '').split(`"type":"${t}"`).length - 1, [RUN, type] as const);
/** The device changes asked of the run this page keeps, in order. */
const changes = (page: Page) =>
  page.evaluate((key) => {
    const kept = sessionStorage.getItem(key) ?? '';
    return [...kept.matchAll(/"type":"device","device":"([a-z_]+)","to":"(on|off)"/g)].map((m) => `${m[1]}:${m[2]}`);
  }, RUN);
const LIMITS = /is not available on this station|This station joined at|Not confirmed/;

test.beforeEach(async ({ context }) => saveDeviceCases(context));

/** A solo run: a step, a device put on, a check the case answers. */
async function soloWithThree(page: Page) {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(`/solo/${withDevices.id}`);
  await page.getByTestId('solo-start').click();
  const station = page.getByTestId('station');
  await expect(station.getByTestId('station-status')).toHaveText('Running');
  const step = station.locator('[data-step]').first();
  await step.click();
  await expect(step).toHaveAttribute('data-act-state', 'sent', TAKEN);
  const mask = device(station, 'fixture_mask');
  await mask.getByRole('button', { name: DEVICES.fixture_mask.putOn }).click();
  await expect(mask).toHaveAttribute('data-on', 'on', TAKEN);
  await expect(mask).not.toHaveAttribute('data-asked', /./, TAKEN);
  await station.locator('[data-acts="checks"]').click();
  const check = station.locator('[data-finding]').first();
  await check.click();
  await expect(check).toHaveAttribute('data-act-state', 'sent', TAKEN);
  await expect(station.getByTestId('station-said-newest-line')).not.toBeEmpty(TAKEN);
  const history = station.getByTestId('station-history');
  await expect(history.locator('[data-entry-text]')).toHaveCount(3, TAKEN);
  await expect(history.locator('[data-entry="sent"], [data-history-latest]')).toHaveCount(3);
  return { station, step, check, mask, history, stepId: (await step.getAttribute('data-step'))!, checkId: (await check.getAttribute('data-finding'))! };
}
const running = async (page: Page, station: Locator) => {
  await expect(page.getByTestId('solo-running')).toBeVisible();
  if ((await station.getByTestId('station-status').textContent()) !== 'Running') await page.getByTestId('solo-pause').click();
  await expect(station.getByTestId('station-status')).toHaveText('Running');
};

test('a page reloaded after a device was changed shows its step, the device entry and the reply again, each once in the record, and sends none again', async ({ page }) => {
  const { station, mask, history, stepId, checkId } = await soloWithThree(page);
  const entries = await history.locator('[data-entry-text]').allInnerTexts();
  expect(entries).toContain(DEVICES.fixture_mask.putOn);
  const told = await station.getByTestId('station-said').locator('li').allInnerTexts();
  expect(told.length).toBeGreaterThan(0);
  expect(await changes(page)).toEqual(['fixture_mask:on']);
  expect([await inputs(page, 'perform'), await inputs(page, 'ask')]).toEqual([1, 1]);

  for (let time = 0; time < 2; time++) {
    await page.reload();
    await running(page, station);
    // The three are all there, as they were: a device entry does not cost the rest.
    await expect(history.locator('[data-entry-text]')).toHaveCount(3, TAKEN);
    expect(await history.locator('[data-entry-text]').allInnerTexts()).toEqual(entries);
    await expect(history.locator('[data-entry="sent"], [data-history-latest]')).toHaveCount(3);
    expect(await station.getByTestId('station-said').locator('li').allInnerTexts()).toEqual(told);
    await expect(station.getByText(LIMITS)).toHaveCount(0);
    await expect(station.locator(`[data-step="${stepId}"]`)).toHaveAttribute('data-act-state', 'sent');
    await expect(station.locator(`[data-finding="${checkId}"]`)).toHaveAttribute('data-act-state', 'sent');
    // The device is as the session has it, with no request out.
    await expect(mask).toHaveAttribute('data-on', 'on', TAKEN);
    await expect(station.locator('[data-asked]')).toHaveCount(0);
    await expect(station.locator('[data-device-doubt]')).toHaveCount(0);
    // Nothing confirmed went again, however long the page stands.
    await page.waitForTimeout(2500);
    expect(await changes(page)).toEqual(['fixture_mask:on']);
    expect([await inputs(page, 'perform'), await inputs(page, 'ask')]).toEqual([1, 1]);
  }

  // It goes on from there: the mask comes off once.
  await mask.locator('[data-device-off]').click();
  await settle(page);
  await mask.locator('[data-device-confirm]').click();
  await expect(mask).toHaveAttribute('data-on', 'off', TAKEN);
  expect(await changes(page)).toEqual(['fixture_mask:on', 'fixture_mask:off']);
  await expect(history.locator('[data-entry-text]')).toHaveCount(4, TAKEN);
});

test('an entry a reload cannot confirm reads as not confirmed at the foot, in the list, on its action, its check and its device, and is not sent again', async ({ page }) => {
  const { station, mask, history, stepId, checkId } = await soloWithThree(page);
  // The fault: the tab kept that the three were on their way, and not that
  // the session has them, and the outbox that comes back has none of them
  // (a tab with no room can keep the one and not the other). Written into
  // the tab's own copy of the history, and the page is left in the same
  // breath, so the page that comes back reads it.
  await page.evaluate(() => {
    const key = sessionStorage.getItem('capno:station-history-at:v1')!;
    const kept = JSON.parse(sessionStorage.getItem(key)!) as { entries: { state: string }[] };
    for (const entry of kept.entries) entry.state = 'waiting';
    sessionStorage.setItem(key, JSON.stringify(kept));
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const name = sessionStorage.key(i)!;
      if (name.startsWith('capno:station-queue:')) sessionStorage.removeItem(name);
    }
    location.reload();
  });
  await running(page, station);

  // The foot: the newest entry, in words and to a screen reader.
  const foot = station.locator('[data-foot="record"]');
  await expect(foot).toHaveAttribute('data-entry', 'unconfirmed', TAKEN);
  await expect(foot.locator('[data-entry-stands]')).toHaveText('Not confirmed: ask your instructor');
  // Its whole name to a screen reader: nowhere called recorded.
  const name = (await foot.getAttribute('aria-label'))!;
  expect(name).toMatch(/^Latest entry: .+, Not confirmed: ask your instructor\. Show earlier entries$/);
  expect(name).not.toMatch(/recorded/i);
  // The list: all three, none called recorded.
  await foot.click();
  await expect(history).toBeVisible();
  await expect(history.locator('[data-entry-stands]')).toHaveCount(3);
  for (const stands of await history.locator('[data-entry-stands]').all()) await expect(stands).toHaveText('Not confirmed: ask your instructor');
  await expect(history.locator('[data-entry="unconfirmed"]')).toHaveCount(2);
  await page.keyboard.press('Escape');
  // What the station was told says so of each, and to ask first.
  const said = station.getByTestId('station-said').locator('li').filter({ hasText: /^.*Not confirmed: .*Ask your instructor before you enter it again/s });
  await expect(said).toHaveCount(3);

  // The action and the check: marked in doubt, never "Recorded" or "Asked".
  for (const [group, selector] of [['actions', `[data-step="${stepId}"]`], ['checks', `[data-finding="${checkId}"]`]] as const) {
    await station.locator(`[data-acts="${group}"]`).click();
    const button = station.locator(selector);
    await expect(button).toHaveAttribute('data-act-state', 'unconfirmed');
    await expect(button.locator('[data-act-note]')).toHaveText(/^Not confirmed \(\d+:\d\d\): ask your instructor$/);
    await expect(button).toHaveAttribute('aria-label', /Not confirmed \(\d+:\d\d\): ask your instructor/);
    expect(await button.getAttribute('aria-label')).not.toMatch(/recorded|asked at/i);
    await expect(button).toHaveAttribute('title', /Not confirmed/);
    await expect(button).not.toContainText(/Recorded|Asked/);
    await expect(button).not.toContainText('✓');
  }
  // The device reads as the session has it, and says its request is not known to have arrived.
  await expect(mask).toHaveAttribute('data-on', 'on', TAKEN);
  await expect(mask.locator('[data-device-doubt]')).toContainText('Your last request was not confirmed: ask your instructor');
  await expect(device(station, 'fixture_tube').locator('[data-device-doubt]')).toHaveCount(0);

  // Nothing was sent again, and nothing was taken for not done: the run has each once, as it had.
  await page.waitForTimeout(3000);
  expect(await changes(page)).toEqual(['fixture_mask:on']);
  expect([await inputs(page, 'perform'), await inputs(page, 'ask')]).toEqual([1, 1]);
  // It is the same after another reload.
  await page.reload();
  await running(page, station);
  await expect(foot).toHaveAttribute('data-entry', 'unconfirmed', TAKEN);
  await expect(said).toHaveCount(3);
  expect([await inputs(page, 'perform'), await inputs(page, 'ask')]).toEqual([1, 1]);
  // A learner who is told to enter it again can: it goes once, and reads as recorded.
  await station.locator('[data-acts="actions"]').click();
  const again = station.locator(`[data-step="${stepId}"]`);
  await again.click();
  await expect(again).toHaveAttribute('data-act-state', 'sent', TAKEN);
  expect(await inputs(page, 'perform')).toBe(2);
});

/** The link "Copy station link" puts on the clipboard, read as it is copied. */
async function copiedLink(page: Page): Promise<string> {
  await page.bringToFront();
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => void ((window as unknown as { copied?: string }).copied = text) },
    });
  });
  await page.getByTestId('copy-station-link').first().click();
  const link = await page.evaluate(() => (window as unknown as { copied?: string }).copied ?? '');
  expect(link).toMatch(/\/station\?code=[A-Z0-9]+.*#/);
  return link;
}
const record = (page: Page, text: string) => page.locator('[data-run-record]').getByRole('listitem').filter({ hasText: text });
async function openLog(page: Page) {
  await page.bringToFront();
  await page.getByRole('tab', { name: 'Record', exact: true }).click();
  await page.locator('[data-run-record]').getByRole('tab', { name: 'Log', exact: true }).click();
}
async function station(context: BrowserContext, link: string) {
  const tab = await context.newPage();
  await tab.setViewportSize({ width: 1024, height: 768 });
  await tab.goto(link);
  await expect(tab.getByTestId('station-status')).toHaveText('Waiting to start', TAKEN);
  return tab;
}

test('two stations on one tube, then the next learner’s link in the first station’s tab: one placement, one removal, and the next learner finds the case as it is written', async ({ context, page }) => {
  test.setTimeout(180_000);
  const tube = DEVICES.fixture_tube;
  await page.goto(`/faculty/run/${tubeInPlace.id}`);
  const start = page.locator('[data-tour="start"]');
  const code = (await page.locator('[data-session-code]').first().innerText()).trim();
  await page.locator('[data-rules="automatic"]').click();
  const display = await context.newPage();
  await display.goto('/student');
  await display.getByLabel('Session code').fill(code);
  await display.getByRole('button', { name: /join/i }).click();
  await expect(display.locator('[data-monitor]')).toBeVisible();
  const firstLink = await copiedLink(page);
  const first = await station(context, firstLink);
  const second = await station(context, firstLink);
  await page.bringToFront();
  await start.click();
  for (const one of [first, second]) {
    await one.bringToFront();
    await expect(one.getByTestId('station-status')).toHaveText('Running', TAKEN);
    await expect(device(one, 'fixture_tube')).toHaveAttribute('data-on', 'on', TAKEN);
  }

  // The tube comes out (the first station), and both then ask for it to be placed, each before the other's press is taken.
  await first.bringToFront();
  await device(first, 'fixture_tube').locator('[data-device-off]').click();
  await settle(first);
  await device(first, 'fixture_tube').locator('[data-device-confirm]').click();
  for (const one of [first, second]) await expect(device(one, 'fixture_tube')).toHaveAttribute('data-on', 'off', TAKEN);
  await device(first, 'fixture_tube').getByRole('button', { name: tube.putOn }).click();
  await second.bringToFront();
  await device(second, 'fixture_tube').getByRole('button', { name: tube.putOn }).click();
  for (const one of [first, second]) {
    await expect(device(one, 'fixture_tube')).toHaveAttribute('data-on', 'on', TAKEN);
    await expect(device(one, 'fixture_tube')).not.toHaveAttribute('data-asked', /./, TAKEN);
  }
  // The second asks about taking it out and leaves the question standing;
  // the first takes it out. The second's question is gone, and a press
  // where its answer was does nothing: a removal asked of a tube that has
  // changed since is not made.
  await device(second, 'fixture_tube').locator('[data-device-off]').click();
  const stale = device(second, 'fixture_tube').locator('[data-device-confirm]');
  await expect(stale).toBeVisible();
  const where = (await stale.boundingBox())!;
  await first.bringToFront();
  await device(first, 'fixture_tube').locator('[data-device-off]').click();
  await settle(first);
  await device(first, 'fixture_tube').locator('[data-device-confirm]').click();
  for (const one of [first, second]) await expect(device(one, 'fixture_tube')).toHaveAttribute('data-on', 'off', TAKEN);
  await second.bringToFront();
  await expect(stale).toHaveCount(0);
  await second.mouse.click(where.x + where.width / 2, where.y + where.height / 2);
  await second.waitForTimeout(2500);
  // A step too, so the first learner has an ordinary entry and a reply to leave behind.
  await first.bringToFront();
  await first.getByTestId('call-help').click();
  await expect(first.locator('[data-entry="sent"]').first()).toBeVisible(TAKEN);

  // The record: taken out, placed once, taken out once more; nothing else of the tube.
  await openLog(page);
  await expect(record(page, `${tube.label}: ${tube.on}`)).toHaveCount(1, TAKEN);
  await expect(record(page, `${tube.label}: ${tube.off}`)).toHaveCount(2);
  await page.waitForTimeout(2500);
  await expect(record(page, `${tube.label}: ${tube.on}`)).toHaveCount(1);
  await expect(record(page, `${tube.label}: ${tube.off}`)).toHaveCount(2);

  // The next student, and its link in the first station's tab.
  const entriesBefore = await first.locator('[data-entry]').count();
  expect(entriesBefore).toBeGreaterThan(0);
  await page.getByRole('button', { name: '■ End session' }).click();
  await page.getByRole('button', { name: 'Confirm end → debrief' }).click();
  await page.waitForURL(/\/debrief\/[^/]+$/);
  const firstRecord = page.url();
  await expect(first.getByTestId('station-status')).toHaveText('Case ended', TAKEN);
  await page.getByRole('link', { name: 'Run next student' }).first().click();
  await expect(start).toBeVisible();
  await expect(page.locator('[data-session-code]').first()).toHaveText(code);
  await page.getByRole('tab', { name: 'Set up', exact: true }).click();
  await page.locator('[data-rules="automatic"]').click();
  const nextLink = await copiedLink(page);
  expect(new URL(nextLink).hash).not.toBe(new URL(firstLink).hash);
  await first.bringToFront();
  const loadedAt = await first.evaluate(() => performance.timeOrigin);
  await first.goto(nextLink);
  expect(await first.evaluate(() => performance.timeOrigin)).toBe(loadedAt);
  await expect(first.getByTestId('station-status')).toHaveText('Waiting to start', TAKEN);
  await expect(first.locator('[data-entry]')).toHaveCount(0);
  await expect(first.getByTestId('station-said').locator('li')).toHaveCount(0);
  await expect(first.locator('[data-asked], [data-device-confirm], [data-device-doubt]')).toHaveCount(0);
  await expect.poll(() => new URL(first.url()).hash).toBe('');

  await page.bringToFront();
  await start.click();
  await first.bringToFront();
  await expect(first.getByTestId('station-status')).toHaveText('Running', TAKEN);
  // The case as it is written: the tube in place again, the others off, nothing entered, nothing said, nothing waiting.
  await expect(device(first, 'fixture_tube')).toHaveAttribute('data-on', 'on', TAKEN);
  await expect(device(first, 'fixture_mask')).toHaveAttribute('data-on', 'off');
  await expect(device(first, 'fixture_airway')).toHaveAttribute('data-on', 'off');
  await expect(first.locator('[data-entry]')).toHaveCount(0);
  await expect(first.locator('[data-asked], [data-device-confirm], [data-device-doubt]')).toHaveCount(0);
  await expect(first.getByText(LIMITS)).toHaveCount(0);
  // The display went on by itself.
  await expect(display.locator('[data-monitor]')).toBeVisible();
  await expect(display.getByText('Session ended', { exact: true })).toHaveCount(0);
  // The station nobody moved is still the last run's, and can press nothing into this one.
  await second.bringToFront();
  await expect(second.getByTestId('station-status')).toHaveText('Case ended');
  await expect(device(second, 'fixture_tube').locator('button').first()).toBeDisabled();
  // The new run's record has nothing of the tube, and the first run's is as it was.
  await openLog(page);
  await page.waitForTimeout(2500);
  await expect(record(page, `${tube.label}:`)).toHaveCount(0);
  await expect(page.locator('[data-run-record]').getByRole('listitem').filter({ hasText: 'Called for help' })).toHaveCount(0);
  const earlier = await context.newPage();
  await earlier.goto(firstRecord);
  await expect(earlier.getByText(`${tube.label}: ${tube.on}`)).toHaveCount(1);
  await expect(earlier.getByText(`${tube.label}: ${tube.off}`)).toHaveCount(2);
});
