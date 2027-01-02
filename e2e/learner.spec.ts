import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, fitsAcross, test } from './fixtures';

/**
 * The screens a learner uses: a solo run, and a learner station beside a
 * room screen. Both run the one bundled case that comes with rules, so
 * the case answers by itself.
 */
const CASE = 'induction-hypotension';
const scenario = JSON.parse(readFileSync(join(__dirname, '..', 'src', 'scenarios', `${CASE}.json`), 'utf8')) as {
  title: string;
  patient: { name: string; allergies: string[]; pmh: string[] };
};

/**
 * A FIXTURE for the opening: the bundled case has none, so this is a copy
 * of the bundled scenario under another name, carrying the rules the app
 * ships for it with a made-up cast member and a made-up opening. The
 * lines say nothing about a patient and are not something to teach from.
 * It is put in the browser the way the case editor saves a case.
 */
const OPENING = ['Fixture opening line one: made up for the browser test.', 'Fixture opening line two: it says nothing about the patient.'];
const OPENING_AS_READ = [OPENING[0], `The fixture nurse: ${OPENING[1]}`];
const opened = (() => {
  const shipped = JSON.parse(readFileSync(join(__dirname, '..', 'src', 'lib', 'rules', 'cases', `${CASE}.json`), 'utf8')) as Record<string, unknown>;
  // A scenario's own rules are a case file less the names it takes from the scenario.
  const rules = Object.fromEntries(Object.entries(shipped).filter(([key]) => !['id', 'version', 'scenario', 'patient'].includes(key)));
  return {
    ...scenario,
    id: 'fixture-opening',
    title: 'Fixture: a case with an opening',
    rules: {
      ...rules,
      cast: { fixture_nurse: 'The fixture nurse' },
      opening: [{ tell: OPENING[0] }, { tell: OPENING[1], speaker: 'fixture_nurse' }],
    },
  };
})();
// src/lib/scenarios/customStore.ts.
const SAVED = JSON.stringify([{ id: opened.id, versions: [{ savedAtIso: '2026-01-01T00:00:00.000Z', scenario: opened }] }]);

/**
 * A FIXTURE for the tray's shelves: no bundled case has any, so this too
 * is a copy of the bundled scenario under another name, carrying the rules
 * the app ships for it with made-up shelves over its tray, a few made-up
 * bags and two made-up dials. The made-up things are not medications,
 * their words say nothing clinical, and none of it is something to teach
 * from. The shelves' names are as long as a name may be, so the tabs take
 * two lines in a narrow column; the second shelf is long, with a dial
 * between its tiles, so it scrolls inside its tab. Two of the bundled
 * tray's own are left on no shelf, for the last tab.
 */
const FIXTURE_BAGS = ['two', 'three', 'four', 'five', 'six'];
const shelved = {
  ...opened,
  id: 'fixture-shelves',
  title: 'Fixture: a tray laid out in shelves',
  rules: {
    ...Object.fromEntries(Object.entries(opened.rules).filter(([key]) => !['cast', 'opening'].includes(key))),
    medications: {
      fixture_bag: { label: 'Fixture bag', class: 'fixture', unit: 'mL', bag: { presets: [], step: 10, strength: 'fixture strength' } },
      ...Object.fromEntries(FIXTURE_BAGS.map((n) => [`fixture_bag_${n}`, { label: `Fixture bag ${n}`, class: 'fixture', unit: 'mL', bag: { presets: [], step: 10 } }])),
    },
    machine: {
      fixture_dial: { label: 'Fixture dial', unit: 'ticks', min: 0, max: 9, step: 1, initial: null },
      fixture_dial_two: { label: 'Fixture dial two', unit: 'ticks', min: 0, max: 9, step: 1, initial: null },
    },
    // A list, in the order of the tabs.
    shelves: [
      { id: 'fixture_one', label: 'Fixture shelf number one', items: ['propofol', 'fentanyl', 'rocuronium'] },
      {
        id: 'fixture_two',
        label: 'Fixture shelf number two',
        items: ['phenylephrine', 'fixture_bag', 'fixture_dial', 'fixture_bag_two', 'fixture_bag_three', 'fixture_dial_two', 'fixture_bag_four', 'fixture_bag_five', 'fixture_bag_six'],
      },
    ],
  },
};
const SAVED_SHELVED = JSON.stringify([{ id: shelved.id, versions: [{ savedAtIso: '2026-01-01T00:00:00.000Z', scenario: shelved }] }]);

/**
 * A FIXTURE for what is counted one container at a time: no bundled case
 * has any, so this is the same copy of the bundled scenario with two
 * made-up things that are neither drawn up in a syringe nor hung in a bag.
 * One is counted in milligrams and has made-up words for what one of it
 * is; the other is counted in units and has none. Their figures are
 * arbitrary: they are not medications, and none of it is something to
 * teach from. The tray has no shelves, so it is one list.
 */
const counting = {
  ...opened,
  id: 'fixture-counted',
  title: 'Fixture: something counted one at a time',
  rules: {
    ...Object.fromEntries(Object.entries(opened.rules).filter(([key]) => !['cast', 'opening'].includes(key))),
    medications: {
      fixture_counted: { label: 'Fixture counted', class: 'fixture', unit: 'mg', counted: { presets: [], step: 7, strength: 'fixture words' } },
      fixture_unit: { label: 'Fixture unit', class: 'fixture', unit: 'units', counted: { presets: [], step: 1 } },
    },
  },
};
const SAVED_COUNTING = JSON.stringify([{ id: counting.id, versions: [{ savedAtIso: '2026-01-01T00:00:00.000Z', scenario: counting }] }]);

test('a solo run: start, give a drug, reload, end', async ({ page }) => {
  await page.goto(`/solo/${CASE}`);
  await expect(page.getByTestId('solo-patient')).toContainText(scenario.patient.name);
  await expect(page.getByTestId('solo-practice')).toBeVisible();
  // The bundled case has no opening: its start card is as it always was.
  await expect(page.getByTestId('solo-opening')).toHaveCount(0);

  await page.getByTestId('solo-start').click();
  await expect(page.getByTestId('solo-running')).toBeVisible();
  const station = page.getByTestId('station');
  await expect(station.getByTestId('station-patient')).toBeVisible();
  await expect(station.getByTestId('opening-open')).toHaveCount(0);

  // A learner's screen never names the case.
  await expect(page.getByText(scenario.title)).toHaveCount(0);
  expect(await fitsAcross(page), 'nothing wider than the window').toBe(true);

  // The bundled case has no shelves: its tray is one list under its
  // heading, with no tabs, and its first item picked, as it always was.
  await expect(station.getByRole('heading', { name: 'Drugs and fluids' })).toBeVisible();
  await expect(station.getByRole('tablist')).toHaveCount(0);
  await expect(station.locator('[data-item]').first()).toHaveAttribute('aria-pressed', 'true');

  // Draw a dose up and give it: it is on the record at the foot.
  await station.locator('[data-item="propofol"]').click();
  await station.getByRole('button', { name: 'Raise dose' }).click();
  await expect(station.getByTestId('amount')).not.toHaveText('--');
  await station.getByTestId('give').click();
  await expect(station.locator('[data-entry]').first()).toContainText(/propofol/i);

  // The clock moves, and a reload brings the same run back.
  await expect(station.getByTestId('station-clock')).not.toHaveText('0:00');
  await page.reload();
  await expect(page.getByTestId('solo-running')).toBeVisible();
  await expect(page.getByTestId('station-clock')).not.toHaveText('0:00');

  await page.getByRole('button', { name: '■ End' }).click();
  await page.getByRole('button', { name: 'Confirm: end the case' }).click();
  await expect(page.getByTestId('solo-ended')).toBeVisible();
});

test('a learner station works a case run from the room screen', async ({ context, page }) => {
  await page.goto(`/room/${CASE}`);
  await expect(page.getByTestId('room-station')).toBeVisible();

  // The station opens in a window of its own, joined by the key in its link.
  const [station] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
  await expect(station.getByTestId('station-patient')).toBeVisible();
  // The key is taken out of the address bar as the page opens.
  expect(new URL(station.url()).hash).toBe('');
  // The bundled case has no opening: nothing is drawn for one, here or there.
  await expect(station.getByTestId('station-status')).toHaveText('Waiting to start');
  await expect(station.getByTestId('station-opening')).toHaveCount(0);
  await expect(page.getByTestId('room-opening')).toHaveCount(0);

  await page.bringToFront();
  await page.getByTestId('room-start').click();
  await expect(page.getByTestId('room-running')).toBeVisible();
  await expect(page.getByText(scenario.title)).toHaveCount(0);

  // A step reported at the station is recorded there with its time.
  await station.bringToFront();
  await expect(station.getByText(scenario.title)).toHaveCount(0);
  const step = station.locator('[data-step]').first();
  await expect(step).toBeEnabled();
  await step.click();
  await expect(step).toContainText('Recorded at');

  // What the station is told stays, in the order it was said: a second
  // answer comes under the first and does not replace it. The answers are
  // the case's own, in the scenario's own words.
  const said = station.getByTestId('station-said');
  await station.locator('[data-finding="allergies"]').click();
  await station.locator('[data-finding="history"]').click();
  await expect(said.locator('li')).toHaveCount(2);
  await expect(said.locator('li')).toContainText([
    `Allergies: ${scenario.patient.allergies.join('; ')}.`,
    `History: ${scenario.patient.pmh.join('; ')}.`,
  ]);
  // Asked again and again, the list grows longer than its window, keeps
  // every line, and stands at its end, where the newest line is. The
  // window is the region that reads the lines out, and the list is in it.
  const log = station.getByRole('log', { name: 'What you were told' });
  await expect(log.getByTestId('station-said')).toHaveCount(1);
  const findings = station.locator('[data-finding]');
  const each = await findings.count();
  for (let round = 0; round < 2; round++) for (let i = 0; i < each; i++) await findings.nth(i).click();
  await expect(said.locator('li')).toHaveCount(2 + 2 * each);
  await expect(said.locator('li').first()).toContainText('Allergies:');
  const atItsEnd = () => log.evaluate((box) => box.scrollTop + box.clientHeight >= box.scrollHeight - 1);
  await expect.poll(() => log.evaluate((box) => box.scrollHeight > box.clientHeight)).toBe(true);
  await expect.poll(atItsEnd).toBe(true);
  expect(await fitsAcross(station), 'nothing wider than the window').toBe(true);

  // A learner who has scrolled back to read is left there when a line
  // arrives: a button says one has come, and takes them to it.
  const newLine = station.getByTestId('station-said-newest');
  await expect(newLine).toHaveCount(0);
  await log.evaluate(
    (box) =>
      new Promise<void>((moved) => {
        box.addEventListener('scroll', () => moved(), { once: true });
        box.scrollTop = 0;
      }),
  );
  await findings.first().click();
  await expect(said.locator('li')).toHaveCount(3 + 2 * each);
  await expect(newLine).toBeVisible();
  expect(await log.evaluate((box) => box.scrollTop)).toBeLessThan(2);
  await newLine.click();
  await expect(newLine).toHaveCount(0);
  await expect.poll(atItsEnd).toBe(true);

  // Ended on the room screen, the run is kept for the instructor's debrief.
  await page.bringToFront();
  await page.getByRole('button', { name: '■ End' }).click();
  await page.getByRole('button', { name: 'Confirm: end the case' }).click();
  await expect(page.getByTestId('room-ended')).toBeVisible();

  await page.goto('/debrief');
  await expect(page.locator('a[href^="/debrief/"]').first()).toBeVisible();
});

test('a case with an opening: learners read it before the start, and open it again during the run', async ({ context, page }) => {
  await context.addInitScript((saved) => {
    // A new window is a blank page first, and a blank page has no storage.
    try {
      localStorage.setItem('capno:custom-scenarios:v1', saved);
    } catch {
      return;
    }
  }, SAVED);

  // The room screen's start card draws it, under the names the cast gives.
  await page.goto(`/room/${opened.id}`);
  await expect(page.getByTestId('room-opening').locator('li')).toHaveText(OPENING_AS_READ);

  // A station has it before the start: on the screen while it waits.
  const [station] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
  await expect(station.getByTestId('station-status')).toHaveText('Waiting to start');
  const card = station.getByTestId('station-opening');
  await expect(card.locator('li')).toHaveText(OPENING_AS_READ);
  await expect(station.getByTestId('opening-open')).toHaveCount(0);
  expect(await fitsAcross(station), 'nothing wider than the window').toBe(true);

  // Started, the room screen is the monitor and nothing of the opening.
  await page.bringToFront();
  await page.getByTestId('room-start').click();
  await expect(page.getByTestId('room-running')).toBeVisible();
  await expect(page.getByText(OPENING[0])).toHaveCount(0);

  // At the station the card has made way for the work, and Opening opens the same lines again.
  await station.bringToFront();
  await expect(station.getByTestId('station-status')).toHaveText('Running');
  await expect(card).toHaveCount(0);
  await station.getByTestId('opening-open').click();
  const sheet = station.getByTestId('opening-sheet');
  await expect(sheet.locator('li')).toHaveText(OPENING_AS_READ);
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toHaveCount(0);
  // From the keyboard: the sheet opens with Close in focus, Tab does not
  // leave it for the screen behind, and Escape puts the keyboard back on
  // the button that opened it.
  const opener = station.getByTestId('opening-open');
  await opener.press('Enter');
  const close = sheet.getByRole('button', { name: 'Close' });
  await expect(close).toBeFocused();
  await station.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await station.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(opener).toBeFocused();
  // It is not something the case said during the run, and it names no case.
  // The region that reads lines out is there from the start, with nothing in it.
  await expect(station.getByRole('log', { name: 'What you were told' })).toBeEmpty();
  await expect(station.getByTestId('station-said')).toHaveCount(0);
  await expect(station.getByText(opened.title)).toHaveCount(0);
  await expect(station.locator('[data-step]').first()).toBeEnabled();

  await page.bringToFront();
  await page.getByRole('button', { name: '■ End' }).click();
  await page.getByRole('button', { name: 'Confirm: end the case' }).click();
  await expect(page.getByTestId('room-ended')).toBeVisible();

  // A solo run draws it on its start card, and its station opens it again.
  await page.goto(`/solo/${opened.id}`);
  await expect(page.getByTestId('solo-opening').locator('li')).toHaveText(OPENING_AS_READ);
  await page.getByTestId('solo-start').click();
  await expect(page.getByTestId('solo-running')).toBeVisible();
  await expect(page.getByTestId('solo-opening')).toHaveCount(0);
  await page.getByTestId('opening-open').click();
  await expect(page.getByTestId('opening-sheet').locator('li')).toHaveText(OPENING_AS_READ);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('opening-sheet')).toHaveCount(0);
  await expect(page.getByText(opened.title)).toHaveCount(0);
  expect(await fitsAcross(page), 'nothing wider than the window').toBe(true);

  await page.getByRole('button', { name: '■ End' }).click();
  await page.getByRole('button', { name: 'Confirm: end the case' }).click();
  await expect(page.getByTestId('solo-ended')).toBeVisible();
});

test('a tray laid out in shelves: a learner changes shelf, gives from the second, and the pick is put away with its shelf', async ({ context, page }) => {
  await context.addInitScript((saved) => {
    // A new window is a blank page first, and a blank page has no storage.
    try {
      localStorage.setItem('capno:custom-scenarios:v1', saved);
    } catch {
      return;
    }
  }, SAVED_SHELVED);

  await page.goto(`/solo/${shelved.id}`);
  await page.getByTestId('solo-start').click();
  await expect(page.getByTestId('solo-running')).toBeVisible();
  const station = page.getByTestId('station');
  await expect(station.getByTestId('station-status')).toHaveText('Running');

  // A row of tabs stands where the tray's heading was: one for each shelf,
  // in the case's order, and a last one for what the case put on none. The
  // heading is still there to be found by, and is drawn nowhere.
  const row = station.getByRole('tablist', { name: 'Shelves of the tray' });
  const tabs = row.getByRole('tab');
  await expect(tabs).toHaveText(['Fixture shelf number one', 'Fixture shelf number two', 'Other']);
  await expect(station.getByRole('heading', { name: 'Drugs and fluids' })).toHaveCount(1);
  await expect(station.getByText('Tap one, set an amount, give')).toHaveCount(0);
  const [first, second, other] = [tabs.nth(0), tabs.nth(1), tabs.nth(2)];
  await expect(first).toHaveAttribute('aria-selected', 'true');
  // Every tab is on the screen, whole, a finger's worth tall: a row too
  // long for its column goes on to a second line, and is never cut or
  // scrolled, so no shelf is out of sight. Nothing is wider than the window.
  const tabsShown = () =>
    row.evaluate((strip) => {
      const box = strip.getBoundingClientRect();
      const each = [...strip.querySelectorAll('[role="tab"]')].map((tab) => tab.getBoundingClientRect());
      return {
        whole: each.every((tab) => tab.left >= box.left - 1 && tab.right <= box.right + 1 && tab.top >= box.top - 1 && tab.bottom <= box.bottom + 1),
        tall: each.every((tab) => tab.height >= 44),
        scrolls: strip.scrollWidth > strip.clientWidth + 1 || strip.scrollHeight > strip.clientHeight + 1,
        lines: new Set(each.map((tab) => Math.round(tab.top))).size,
      };
    });
  expect(await tabsShown()).toMatchObject({ whole: true, tall: true, scrolls: false });
  expect(await fitsAcross(page), 'nothing wider than the window').toBe(true);

  // Nothing is picked until a tile is tapped.
  const shown = station.locator('[role="tabpanel"]:not([hidden])');
  const picked = station.locator('[data-item][aria-pressed="true"]');
  const dose = station.getByTestId('dose');
  // Where the station's column is narrow (a tablet on its side), a dose is
  // set in the tray's own panel and the shelves are one tap back; where it
  // is wide they stand beside it, and there is no way back to take.
  const backToShelf = async () => {
    if (await station.getByTestId('dose-back').isVisible()) await station.getByTestId('dose-back').click();
    await expect(station.getByTestId('dose-back')).toBeHidden();
  };
  await expect(shown.locator('[data-item]')).toHaveText([/Propofol/, /Fentanyl/, /Rocuronium/]);
  await expect(picked).toHaveCount(0);
  await expect(dose).toContainText('Tap a drug or a fluid');
  await expect(station.getByTestId('give')).toHaveCount(0);

  // Pick on the first shelf and set an amount; then change shelf. The pick
  // is put away: nothing sits in the dose panel with its tile out of sight.
  await shown.locator('[data-item="propofol"]').click();
  await station.getByRole('button', { name: 'Raise dose' }).click();
  await expect(picked).toHaveCount(1);
  await expect(dose).toContainText('Propofol');
  await expect(station.getByTestId('amount')).not.toHaveText('--');
  await backToShelf();
  await second.click();
  await expect(second).toHaveAttribute('aria-selected', 'true');
  await expect(picked).toHaveCount(0);
  await expect(dose).not.toContainText('Propofol');
  await expect(station.getByTestId('give')).toHaveCount(0);
  // The shelf left behind is still on the page, and not in view.
  await expect(station.locator('[data-item="propofol"]')).toBeHidden();
  // And it is put away for good: back on its shelf nothing is picked, and
  // no drug stands ready to give that nobody has tapped.
  await first.click();
  await expect(first).toHaveAttribute('aria-selected', 'true');
  await expect(shown.locator('[data-item="propofol"]')).toBeVisible();
  await expect(picked).toHaveCount(0);
  await expect(station.getByTestId('give')).toHaveCount(0);
  await second.click();
  await expect(shown.locator('[data-item]')).toHaveText([/Phenylephrine/, /Fixture bag/, /Fixture bag two/, /Fixture bag three/, /Fixture bag four/, /Fixture bag five/, /Fixture bag six/]);

  // A control the shelf lists is drawn in its tab, and not with the machine.
  await expect(shown.locator('[data-control="fixture_dial"]')).toBeVisible();
  await expect(shown.locator('[data-control]')).toHaveCount(2);
  const machine = station.getByRole('region', { name: 'Machine' });
  await expect(machine.locator('[data-control^="fixture_dial"]')).toHaveCount(0);
  await expect(machine.locator('[data-control="volatile"]')).toBeVisible();
  // This shelf is longer than its tab and scrolls inside it. A dial is
  // taller than a tile, and each thing on the shelf still ends before the
  // next begins: nothing is drawn over anything else.
  const apart = () =>
    shown.evaluate((shelf) => {
      const boxes = [...shelf.querySelectorAll('[data-item], [data-control]')].map((thing) => thing.getBoundingClientRect());
      const clear = (a: DOMRect, b: DOMRect) => a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1;
      return { scrolls: shelf.scrollHeight > shelf.clientHeight + 1, apart: boxes.every((a, i) => boxes.slice(i + 1).every((b) => clear(a, b))) };
    });
  expect(await apart()).toEqual({ scrolls: true, apart: true });

  // A tablet on its side, 1024 by 768. Under the monitor a dose is set in
  // the tray's own panel: the shelf gives its place to it, whole, and comes
  // back by one tap with the shelf that was open and nothing picked. So a
  // drug picked from far down the long shelf has its whole dose panel, Give
  // included, on the screen, and nothing else on the page has moved for it.
  const usual = page.viewportSize()!;
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect.poll(async () => (await tabsShown()).lines).toBe(2);
  expect(await tabsShown()).toMatchObject({ whole: true, tall: true, scrolls: false });
  // Whether a thing is in sight, all of it: inside the window, and inside
  // everything around it that clips or scrolls.
  const inSight = (selector: string) =>
    station.evaluate((root, find) => {
      const thing = root.querySelector(find)!;
      const box = thing.getBoundingClientRect();
      let top = Math.max(box.top, 0);
      let bottom = Math.min(box.bottom, window.innerHeight);
      for (let around = thing.parentElement; around; around = around.parentElement) {
        if (getComputedStyle(around).overflowY === 'visible') continue;
        const edge = around.getBoundingClientRect();
        top = Math.max(top, edge.top);
        bottom = Math.min(bottom, edge.bottom);
      }
      return bottom - top >= box.height - 1;
    }, selector);
  // The last bag on the shelf, and the drug whose dose panel is the tallest.
  for (const item of ['fixture_bag_six', 'phenylephrine']) {
    await shown.locator(`[data-item="${item}"]`).scrollIntoViewIfNeeded();
    await shown.locator(`[data-item="${item}"]`).click();
    await expect(station.getByTestId('dose-back')).toBeVisible();
    await expect.poll(() => inSight('[data-testid="give"]'), `${item}: Give is on the screen`).toBe(true);
    await expect.poll(() => inSight('[data-testid="dose-back"]'), `${item}: the way back is on the screen`).toBe(true);
    expect(await fitsAcross(page), `${item}: nothing wider than the window`).toBe(true);
    // One tap back: the same shelf, still its own length, and nothing picked.
    await backToShelf();
    await expect(second).toHaveAttribute('aria-selected', 'true');
    await expect(picked).toHaveCount(0);
    expect(await apart()).toEqual({ scrolls: true, apart: true });
  }
  await page.setViewportSize(usual);

  // Give a drug from the second shelf: it is on the record at the foot.
  await shown.locator('[data-item="phenylephrine"]').scrollIntoViewIfNeeded();
  await shown.locator('[data-item="phenylephrine"]').click();
  await station.getByRole('button', { name: 'Raise dose' }).click();
  await station.getByTestId('give').click();
  await expect(station.locator('[data-entry]').first()).toContainText(/phenylephrine/i);
  await backToShelf();

  // A bag with a strength reads it where "bag" was, and one with no amount
  // one tap away is given by the stepper alone.
  const bag = shown.locator('[data-item="fixture_bag"]');
  await expect(bag).toContainText('fixture strength');
  await bag.click();
  await expect(dose.locator('[data-preset]')).toHaveCount(0);
  await expect(station.getByTestId('amount')).toHaveText('--');
  await expect(station.getByTestId('give')).toBeDisabled();
  await station.getByRole('button', { name: 'Raise dose' }).click();
  await expect(station.getByTestId('amount')).toHaveText('10 mL');
  await station.getByTestId('give').click();
  await expect(station.locator('[data-entry]').first()).toContainText('Fixture bag 10 mL');
  await backToShelf();

  // From the keyboard the row is one stop, and the arrows move along it
  // and choose as they go. Going on to the last tab puts the bag away too.
  await second.focus();
  await page.keyboard.press('ArrowRight');
  await expect(other).toBeFocused();
  await expect(other).toHaveAttribute('aria-selected', 'true');
  await expect(picked).toHaveCount(0);
  // What the case put on no shelf is here, a bag reading "bag" as before.
  await expect(shown.locator('[data-item]')).toHaveText([/Ephedrine/, /Lactated Ringer's\s*bag/]);

  // Back on the first shelf, the pick that was put away has not come back.
  await page.keyboard.press('Home');
  await expect(first).toHaveAttribute('aria-selected', 'true');
  await expect(picked).toHaveCount(0);
  await expect(dose).toContainText('Tap a drug or a fluid');

  await expect(page.getByText(shelved.title)).toHaveCount(0);
  expect(await fitsAcross(page), 'nothing wider than the window').toBe(true);

  // On a screen too narrow for two of these tabs side by side, the row
  // still shows every one, on lines of its own, and the page stays as wide
  // as the window.
  await page.setViewportSize({ width: 320, height: 720 });
  await expect.poll(async () => (await tabsShown()).lines).toBeGreaterThan(1);
  expect(await tabsShown()).toMatchObject({ whole: true, tall: true, scrolls: false });
  expect(await fitsAcross(page), 'nothing wider than the narrow window').toBe(true);
  await first.focus();
  await page.keyboard.press('End');
  await expect(other).toHaveAttribute('aria-selected', 'true');
  await expect(other).toBeFocused();

  await page.getByRole('button', { name: '■ End' }).click();
  await page.getByRole('button', { name: 'Confirm: end the case' }).click();
  await expect(page.getByTestId('solo-ended')).toBeVisible();
});

test('something counted one at a time: a tile in the tray’s one list, no syringe to draw it up in, and given by the count', async ({ context, page }) => {
  await context.addInitScript((saved) => {
    // A new window is a blank page first, and a blank page has no storage.
    try {
      localStorage.setItem('capno:custom-scenarios:v1', saved);
    } catch {
      return;
    }
  }, SAVED_COUNTING);

  await page.goto(`/solo/${counting.id}`);
  await page.getByTestId('solo-start').click();
  await expect(page.getByTestId('solo-running')).toBeVisible();
  const station = page.getByTestId('station');
  await expect(station.getByTestId('station-status')).toHaveText('Running');

  // No shelves: one list under its heading. What is counted comes after
  // the syringes and the bag, each tile reading what one of it is: the
  // case's words for it, or else what one press gives.
  await expect(station.getByRole('tablist')).toHaveCount(0);
  await expect(station.getByRole('heading', { name: 'Drugs and fluids' })).toBeVisible();
  await expect(station.locator('[data-item]')).toHaveText([/Propofol/, /Fentanyl/, /Rocuronium/, /Phenylephrine/, /Ephedrine/, /Lactated Ringer's\s*bag/, /Fixture counted\s*fixture words/, /Fixture unit\s*1 unit/]);
  const counted = station.locator('[data-item="fixture_counted"]');
  await expect(counted).toHaveAttribute('data-kind', 'counted');
  // A syringe's tile has its label's colour band, and what is counted has none.
  await expect(station.locator('[data-item="propofol"] [data-label-band]')).toHaveCount(1);
  await expect(counted.locator('[data-label-band]')).toHaveCount(0);

  // Picked, it has a stepper and nothing to draw it up in: no syringe, no
  // volume, and no amount one tap away, since the fixture offers none.
  const dose = station.getByTestId('dose');
  const amount = station.getByTestId('amount');
  const give = station.getByTestId('give');
  const more = station.getByRole('button', { name: 'Raise dose' });
  const less = station.getByRole('button', { name: 'Lower dose' });
  await counted.click();
  await expect(counted).toHaveAttribute('aria-pressed', 'true');
  await expect(dose).toContainText('Fixture counted');
  await expect(dose).toContainText('fixture words');
  await expect(dose.getByTestId('syringe')).toHaveCount(0);
  await expect(dose.locator('[data-preset]')).toHaveCount(0);
  await expect(amount).toHaveText('--');
  await expect(give).toBeDisabled();
  // One press is one of them, in its own unit; never fewer than one.
  await more.click();
  await expect(amount).toHaveText('7 mg');
  await more.click();
  await expect(amount).toHaveText('14 mg');
  await less.click();
  await less.click();
  await expect(amount).toHaveText('7 mg');
  await more.click();
  await expect(give).toHaveText('Give 14 mg');
  await expect(dose.getByTestId('drawn')).toHaveCount(0);
  await give.click();
  await expect(station.locator('[data-entry]').first().locator('[data-entry-text]')).toHaveText('Fixture counted 14 mg');
  await expect(station.locator('[data-entry="refused"]')).toHaveCount(0);

  // Counted in units, one of it reads as one unit, on the tile, in the
  // dose panel and on the record.
  const unit = station.locator('[data-item="fixture_unit"]');
  // On a tablet on its side the dose was set in the tray's panel: the tray is one tap back.
  const backToTray = async () => {
    if (await station.getByTestId('dose-back').isVisible()) await station.getByTestId('dose-back').click();
    await expect(station.getByTestId('dose-back')).toBeHidden();
  };
  await backToTray();
  await unit.click();
  await expect(amount).toHaveText('--');
  // It has no words for what one is, so the panel has its name alone:
  // the tile's "1 unit" beside an amount would be read as the amount.
  await expect(dose.locator('strong')).toHaveText('Fixture unit');
  await expect(dose).not.toContainText('1 unit');
  await more.click();
  await expect(amount).toHaveText('1 unit');
  await more.click();
  await expect(amount).toHaveText('2 units');
  await less.click();
  await expect(give).toHaveText('Give 1 unit');
  await give.click();
  await expect(station.locator('[data-entry]').first().locator('[data-entry-text]')).toHaveText('Fixture unit 1 unit');
  // The session took both: neither came back refused.
  await expect(station.locator('[data-entry="sent"]')).toHaveCount(2);
  await expect(station.locator('[data-entry="refused"]')).toHaveCount(0);

  // A drug drawn up in a syringe still has its syringe and its volume.
  await backToTray();
  await station.locator('[data-item="propofol"]').click();
  await expect(dose.getByTestId('syringe')).toBeVisible();
  await more.click();
  await expect(dose.getByTestId('drawn')).toBeVisible();

  await expect(page.getByText(counting.title)).toHaveCount(0);
  expect(await fitsAcross(page), 'nothing wider than the window').toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await backToTray();
  await expect(counted).toContainText('fixture words');
  expect(await fitsAcross(page), 'nothing wider than a phone').toBe(true);

  await page.getByRole('button', { name: '■ End' }).click();
  await page.getByRole('button', { name: 'Confirm: end the case' }).click();
  await expect(page.getByTestId('solo-ended')).toBeVisible();
});
