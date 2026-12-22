import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, fitsAcross, test } from './fixtures';

/**
 * The standard tray on a learner station: the five shelves of library
 * items a case can use (`src/lib/rules/cases/library.json`).
 *
 * A FIXTURE: no scenario of the app has the tray, so this is a scratch
 * case made here from the library's own items. It is a copy of a bundled
 * scenario under another name, whose rules are the five shelf items and
 * one step: no rule marks or moves anything. It is put in the browser
 * the way the case editor saves a case. What each shelf should hold is
 * read from the library file, so this test follows the library; that the
 * library holds the right things is `src/lib/rules/cases/tray.test.ts`.
 */
const root = join(__dirname, '..', 'src');
const scenario = JSON.parse(readFileSync(join(root, 'scenarios', 'induction-hypotension.json'), 'utf8')) as { title: string };
type Item = { medications?: Record<string, { label: string }>; machine?: Record<string, { label: string }>; shelves?: { label: string; items: string[] }[] };
const library = JSON.parse(readFileSync(join(root, 'lib', 'rules', 'cases', 'library.json'), 'utf8')) as Record<string, Item>;

const WHOLE_TRAY = ['shelves/standard', 'shelves/emergency', 'shelves/other', 'shelves/fluids', 'shelves/pumps'];
const TABS = ['Standard', 'Emergency', 'Other', 'Fluids', 'Pumps'];
const named = (part: 'medications' | 'machine') => Object.fromEntries(Object.values(library).flatMap((item) => Object.entries(item[part] ?? {}).map(([id, thing]) => [id, thing.label])));
const drugs: Record<string, string> = named('medications');
const dials: Record<string, string> = named('machine');
const shelves = WHOLE_TRAY.map((id) => library[id].shelves![0]);

const trayCase = {
  ...scenario,
  id: 'fixture-standard-tray',
  title: 'Fixture: the standard tray',
  // One step, so that the tray stands between the machine and the steps, as
  // it does on a case with rules. Alone it has the whole width
  // (`station-any-case.spec.ts`).
  rules: { use: WHOLE_TRAY, steps: { fixture_step: 'A fixture step' }, ends: [{ outcome: 'time', when: { atScenarioEnd: true } }] },
};
// src/lib/scenarios/customStore.ts.
const SAVED = JSON.stringify([{ id: trayCase.id, versions: [{ savedAtIso: '2026-01-01T00:00:00.000Z', scenario: trayCase }] }]);

test('the standard tray: five tabs, each with its items, a long shelf that says it goes on, a striped and a barred label, a record that is not cut, and nothing wider than a tablet', async ({ context, page }) => {
  await context.addInitScript((saved) => {
    // A new window is a blank page first, and a blank page has no storage.
    try {
      localStorage.setItem('capno:custom-scenarios:v1', saved);
    } catch {
      return;
    }
  }, SAVED);

  // A station of its own, beside the room screen that hosts the run.
  await page.goto(`/room/${trayCase.id}`);
  const [station] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
  await expect(station.getByTestId('station-status')).toHaveText('Waiting to start');
  // A tablet on its side: the size the tray has to fit.
  await station.setViewportSize({ width: 1024, height: 768 });

  // Five tabs, in the tray's order, every one whole and on the screen. No
  // sixth: everything the tray has is on a shelf.
  expect(shelves.map((shelf) => shelf.label)).toEqual(TABS);
  const row = station.getByRole('tablist', { name: 'Shelves of the tray' });
  const tabs = row.getByRole('tab');
  await expect(tabs).toHaveText(TABS);
  const tabsShown = () =>
    row.evaluate((strip) => {
      const box = strip.getBoundingClientRect();
      const each = [...strip.querySelectorAll('[role="tab"]')].map((tab) => tab.getBoundingClientRect());
      return {
        whole: each.every((tab) => tab.left >= box.left - 1 && tab.right <= box.right + 1 && tab.top >= box.top - 1 && tab.bottom <= box.bottom + 1),
        tall: each.every((tab) => tab.height >= 44),
        scrolls: strip.scrollWidth > strip.clientWidth + 1 || strip.scrollHeight > strip.clientHeight + 1,
      };
    });
  expect(await tabsShown()).toEqual({ whole: true, tall: true, scrolls: false });

  // Each tab shows what its shelf holds, in the shelf's order: a tile for
  // each drug and bag under its name, a dial for each infusion. And at
  // this size nothing on any of them is wider than the window.
  const shown = station.locator('[role="tabpanel"]:not([hidden])');
  for (const [i, shelf] of shelves.entries()) {
    await tabs.nth(i).click();
    await expect(tabs.nth(i)).toHaveAttribute('aria-selected', 'true');
    const tiles = shelf.items.filter((id) => id in drugs);
    const turned = shelf.items.filter((id) => id in dials);
    expect(tiles.length + turned.length, `${shelf.label}: everything on it is in the library`).toBe(shelf.items.length);
    await expect(shown.locator('[data-item]')).toHaveCount(tiles.length);
    expect(await shown.locator('[data-item]').evaluateAll((all) => all.map((tile) => tile.getAttribute('data-item')))).toEqual(tiles);
    await expect(shown.locator('[data-item] [data-label-name]')).toHaveText(tiles.map((id) => drugs[id]));
    expect(await shown.locator('[data-control]').evaluateAll((all) => all.map((dial) => dial.getAttribute('data-control')))).toEqual(turned);
    for (const id of turned) await expect(shown.locator(`[data-control="${id}"]`)).toContainText(dials[id]);
    // In order down the shelf, a dial among the tiles where the shelf has one there.
    expect(await shown.locator('[data-item], [data-control]').evaluateAll((all) => all.map((thing) => thing.getAttribute('data-item') ?? thing.getAttribute('data-control')))).toEqual(shelf.items);
    expect(await fitsAcross(station), `${shelf.label}: nothing wider than the tablet`).toBe(true);
    expect(await tabsShown()).toEqual({ whole: true, tall: true, scrolls: false });
  }
  // An infusion on a shelf is not with the machine as well.
  await expect(station.getByRole('region', { name: 'Machine' }).locator('[data-control]')).toHaveCount(0);

  // The Emergency shelf is longer than its tab at this size: its last tile
  // is out of view, and the shelf's edge can fall between two rows. So the
  // shelf says it goes on: a band across its foot, inside the shelf's own
  // box and taking no room of its own. A shelf that is all in view has none.
  const more = station.getByTestId('shelf-more');
  // How much of a thing is in view on the shelf: all of it, some, or none.
  const inView = (find: string) =>
    shown.evaluate((shelf, selector) => {
      const edge = shelf.getBoundingClientRect();
      const box = shelf.querySelector(selector)!.getBoundingClientRect();
      const seen = Math.min(box.bottom, edge.bottom) - Math.max(box.top, edge.top);
      return seen >= box.height - 1 ? 'all' : seen > 0 ? 'some' : 'none';
    }, find);
  for (const fits of [0, 3]) {
    await tabs.nth(fits).click();
    await expect(tabs.nth(fits)).toHaveAttribute('aria-selected', 'true');
    await expect(shown.locator('[data-item]').last()).toBeVisible();
    await expect(more, `${TABS[fits]}: all in view, so nothing says more`).toHaveCount(0);
  }
  await tabs.nth(1).click();
  await expect(more).toBeVisible();
  await expect(more).toHaveText(/More below/);
  expect(await inView('[data-item="hydrocortisone"]'), 'the last tile starts out of view').toBe('none');
  const doseTop = () => station.getByTestId('dose').evaluate((panel) => panel.getBoundingClientRect().top);
  const before = await doseTop();
  expect(
    await more.evaluate((band) => {
      const shelf = document.querySelector('[role="tabpanel"]:not([hidden])')!.getBoundingClientRect();
      const box = band.getBoundingClientRect();
      return { height: box.height, atFoot: Math.abs(box.bottom - shelf.bottom) <= 1, inside: box.left >= shelf.left - 1 && box.right <= shelf.right + 1 };
    }),
  ).toEqual({ height: 24, atFoot: true, inside: true });
  // A tap on the band moves the shelf on. At its end the band is gone,
  // the last tile is all in view, and nothing under the shelf has moved.
  const atEnd = () => shown.evaluate((shelf) => shelf.scrollTop + shelf.clientHeight >= shelf.scrollHeight - 1);
  let presses = 0;
  for (; presses < 8 && !(await atEnd()); presses += 1) await more.click();
  expect(presses, 'the end is a press or two away').toBeGreaterThan(0);
  expect(await atEnd()).toBe(true);
  await expect(more).toHaveCount(0);
  expect(await inView('[data-item="hydrocortisone"]')).toBe('all');
  expect(await inView('[data-item="naloxone"]')).not.toBe('none');
  expect(await doseTop()).toBe(before);
  // Scrolled back, it says so again.
  await shown.evaluate((shelf) => shelf.scrollTo(0, 0));
  await expect(more).toBeVisible();

  // What a tile reads under its name is the strength as supplied: a
  // syringe's per millilitre, an inhaler's per puff, a bag's own words, and
  // "bag" where the library gives a bag none.
  const reads = async (tab: number, id: string, text: string) => {
    await tabs.nth(tab).click();
    await expect(shown.locator(`[data-item="${id}"]`)).toHaveText(new RegExp(`${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
  };
  await reads(1, 'vasopressin', '1 unit/mL');
  await reads(1, 'naloxone', '400 mcg/mL');
  await reads(1, 'albuterol', '90 mcg/puff');
  await reads(1, 'dantrolene', '20 mg vial + 60 mL sterile water');
  await reads(2, 'oxytocin', 'bag');
  await reads(3, 'saline', '1,000 mL bag');

  // A label's marking is drawn. Naloxone's band is striped in white over
  // its colour; an epinephrine syringe has its name in white on a black
  // bar, with its band plain; atropine has neither.
  await tabs.nth(1).click();
  const drawn = (id: string) =>
    shown.locator(`[data-item="${id}"]`).evaluate((tile) => {
      const band = getComputedStyle(tile.querySelector('[data-label-band]')!);
      const name = tile.querySelector('[data-label-name]')!;
      const ink = getComputedStyle(name);
      return {
        marking: tile.getAttribute('data-marking'),
        striped: band.backgroundImage.includes('repeating-linear-gradient'),
        bandWide: tile.querySelector('[data-label-band]')!.getBoundingClientRect().width,
        nameOn: ink.backgroundColor,
        nameIn: ink.color,
        // The name is all there: nothing of it is cut off by its bar or its tile.
        nameWhole: name.scrollWidth <= name.clientWidth + 1 && name.getBoundingClientRect().right <= tile.getBoundingClientRect().right,
      };
    });
  expect(await drawn('naloxone')).toMatchObject({ marking: 'stripes', striped: true, bandWide: 10, nameWhole: true });
  expect(await drawn('sugammadex')).toMatchObject({ marking: 'stripes', striped: true });
  for (const id of ['epinephrine_10', 'epinephrine_100']) {
    expect(await drawn(id), id).toMatchObject({ marking: 'bar', striped: false, nameOn: 'rgb(0, 0, 0)', nameIn: 'rgb(255, 255, 255)', nameWhole: true });
  }
  const plain = await drawn('atropine');
  expect(plain).toMatchObject({ marking: null, striped: false, nameWhole: true });
  expect(plain.nameOn).not.toBe('rgb(0, 0, 0)');
  // Naloxone's stripes are over the blue of its class, not over white.
  expect(await shown.locator('[data-item="naloxone"] [data-label-band]').evaluate((band) => getComputedStyle(band).backgroundImage)).toContain('rgb(124, 192, 242)');

  // Started, a drug is given from the tray: with no dose one tap away, the
  // stepper is the way to an amount. The picked syringe keeps its marking.
  await page.bringToFront();
  await page.getByTestId('room-start').click();
  await expect(page.getByTestId('room-running')).toBeVisible();
  await station.bringToFront();
  await expect(station.getByTestId('station-status')).toHaveText('Running');
  const dose = station.getByTestId('dose');
  await shown.locator('[data-item="epinephrine_100"]').click();
  await expect(dose.locator('[data-preset]')).toHaveCount(0);
  await expect(station.getByTestId('amount')).toHaveText('--');
  expect(await dose.locator('strong').evaluate((name) => [getComputedStyle(name).backgroundColor, getComputedStyle(name).color])).toEqual(['rgb(0, 0, 0)', 'rgb(255, 255, 255)']);
  await station.getByRole('button', { name: 'Raise dose' }).click();
  await expect(station.getByTestId('amount')).toHaveText('50 mcg');
  await expect(station.getByTestId('drawn')).toHaveText('0.5 mL');
  expect(await fitsAcross(station), 'nothing wider than the tablet with a dose panel open').toBe(true);
  // With the dose panel open the shelf is shorter. The picked tile is all
  // in view on it, and above the band.
  await expect(more).toBeVisible();
  const pickClear = () =>
    shown.evaluate((shelf) => {
      const edge = shelf.getBoundingClientRect();
      const tile = shelf.querySelector('[data-item][aria-pressed="true"]')!.getBoundingClientRect();
      const band = document.querySelector('[data-testid="shelf-more"]')?.getBoundingClientRect();
      return tile.top >= edge.top && tile.bottom <= (band ? band.top : edge.bottom);
    });
  expect(await pickClear(), 'the picked tile is clear of the band').toBe(true);
  await station.getByTestId('give').click();
  await expect(station.locator('[data-entry]').first()).toContainText('Epinephrine 100 mcg/mL 50 mcg');
  // A striped syringe draws its stripes along its barrel too. A tile picked
  // from far down the shelf is brought clear of the band as well.
  await shown.locator('[data-item="naloxone"]').click();
  await expect.poll(pickClear, 'naloxone: its tile is clear of the band').toBe(true);
  await station.getByRole('button', { name: 'Raise dose' }).click();
  await expect(station.getByTestId('amount')).toHaveText('20 mcg');
  expect(await station.getByTestId('syringe').evaluate((barrel) => [...barrel.querySelectorAll('i')].some((part) => getComputedStyle(part).backgroundImage.includes('repeating-linear-gradient')))).toBe(true);
  await station.getByTestId('give').click();
  await expect(station.locator('[data-entry]').first()).toContainText('Naloxone 0.4 mg/mL 20 mcg');
  // What is counted in millilitres is given by the container.
  await shown.locator('[data-item="sodium_bicarbonate"]').click();
  await station.getByRole('button', { name: 'Raise dose' }).click();
  await expect(station.getByTestId('amount')).toHaveText('50 mL');
  await station.getByTestId('give').click();
  await expect(station.locator('[data-entry]').first()).toContainText('Sodium bicarbonate 8.4% 50 mL');

  // An infusion is a dial on its shelf: it starts off, and one press is one step.
  await tabs.nth(4).click();
  await expect(station.getByTestId('value-propofol_infusion')).toHaveText('0');
  await station.getByRole('button', { name: 'Raise Propofol infusion' }).click();
  await expect(station.getByTestId('value-propofol_infusion')).toHaveText('25');
  await expect(station.locator('[data-entry]').first()).toContainText('Propofol infusion 25 mcg/kg/min');

  // The record at the foot holds four lines now, three of them with a
  // strength in the name. None is cut short: a line that ended after
  // "Epinephrine 100 mcg/..." would show a strength where the amount is
  // read. Each is all there, on as many lines as it takes.
  await expect(station.locator('[data-entry]')).toHaveCount(4);
  const recorded = await station.locator('[data-entry]').evaluateAll((entries) =>
    entries.map((entry) => {
      const text = entry.querySelector('[data-entry-text]')!;
      const box = entry.getBoundingClientRect();
      const inner = text.getBoundingClientRect();
      return {
        text: text.textContent,
        whole: text.scrollWidth <= text.clientWidth + 1 && text.scrollHeight <= text.clientHeight + 1 && inner.right <= box.right + 1 && inner.bottom <= box.bottom + 1,
        cut: getComputedStyle(text).textOverflow === 'ellipsis',
      };
    }),
  );
  expect(recorded.map((entry) => entry.text)).toEqual([
    'Propofol infusion 25 mcg/kg/min',
    'Sodium bicarbonate 8.4% 50 mL',
    'Naloxone 0.4 mg/mL 20 mcg (0.05 mL)',
    'Epinephrine 100 mcg/mL 50 mcg (0.5 mL)',
  ]);
  for (const entry of recorded) expect(entry, entry.text ?? '').toMatchObject({ whole: true, cut: false });
  expect(await fitsAcross(station), 'nothing wider than the tablet with four lines recorded').toBe(true);

  // A learner's screen never names the case.
  await expect(station.getByText(trayCase.title)).toHaveCount(0);
  await expect(station.getByText(scenario.title)).toHaveCount(0);

  // A tablet upright: the tiles are at their narrowest, narrower than the
  // longest names on the tray. No name is cut by its tile: one that does
  // not fit goes on to a second line.
  await station.setViewportSize({ width: 768, height: 1024 });
  for (const [i, shelf] of shelves.entries()) {
    await tabs.nth(i).click();
    await expect(tabs.nth(i)).toHaveAttribute('aria-selected', 'true');
    const cutNames = await shown.locator('[data-item]').evaluateAll((tiles) =>
      tiles
        .filter((tile) => {
          const name = tile.querySelector('[data-label-name]')!;
          return name.scrollWidth > name.clientWidth + 1 || name.getBoundingClientRect().right > tile.getBoundingClientRect().right;
        })
        .map((tile) => tile.getAttribute('data-item')),
    );
    expect(cutNames, `${shelf.label}: no name is cut by its tile`).toEqual([]);
    expect(await fitsAcross(station), `${shelf.label}: nothing wider than the tablet upright`).toBe(true);
  }

  // On a phone the station is one column: the five tabs are still all
  // there, on as many lines as they take, and the page is no wider than
  // the window on any shelf.
  await station.setViewportSize({ width: 390, height: 844 });
  for (const [i, shelf] of shelves.entries()) {
    await tabs.nth(i).click();
    await expect(tabs.nth(i)).toHaveAttribute('aria-selected', 'true');
    expect(await tabsShown()).toEqual({ whole: true, tall: true, scrolls: false });
    expect(await fitsAcross(station), `${shelf.label}: nothing wider than the phone`).toBe(true);
  }

  await page.bringToFront();
  await page.getByRole('button', { name: '■ End' }).click();
  await page.getByRole('button', { name: 'Confirm: end the case' }).click();
  await expect(page.getByTestId('room-ended')).toBeVisible();
});

test('the standard tray, counted one at a time: a tablet, a vial and a unit of blood have a tile with no syringe, are given by the count, and are recorded in their own unit', async ({ context, page }) => {
  await context.addInitScript((saved) => {
    // A new window is a blank page first, and a blank page has no storage.
    try {
      localStorage.setItem('capno:custom-scenarios:v1', saved);
    } catch {
      return;
    }
  }, SAVED);

  await page.goto(`/room/${trayCase.id}`);
  const [station] = await Promise.all([context.waitForEvent('page'), page.getByTestId('open-station').click()]);
  await expect(station.getByTestId('station-status')).toHaveText('Waiting to start');
  await station.setViewportSize({ width: 1024, height: 768 });
  await page.bringToFront();
  await page.getByTestId('room-start').click();
  await expect(page.getByTestId('room-running')).toBeVisible();
  await station.bringToFront();
  await expect(station.getByTestId('station-status')).toHaveText('Running');

  const tabs = station.getByRole('tablist', { name: 'Shelves of the tray' }).getByRole('tab');
  const shown = station.locator('[role="tabpanel"]:not([hidden])');
  const dose = station.getByTestId('dose');
  const amount = station.getByTestId('amount');
  const give = station.getByTestId('give');
  const more = station.getByRole('button', { name: 'Raise dose' });
  const newest = station.locator('[data-entry]').first().locator('[data-entry-text]');
  // What the library counts one at a time, read from the library as the first test reads its shelves.
  type Counted = { label: string; unit: string; counted?: { step: number; strength?: string } };
  const counted = Object.fromEntries(
    Object.values(library as Record<string, { medications?: Record<string, Counted> }>).flatMap((item) => Object.entries(item.medications ?? {}).filter(([, m]) => m.counted !== undefined)),
  );
  expect(Object.keys(counted), 'the tray counts two powders, a premixed bag, two tablets and three blood products').toEqual([
    'dantrolene',
    'magnesium_sulfate',
    'hydrocortisone',
    'aspirin',
    'misoprostol',
    'red_cells',
    'plasma',
    'platelets',
  ]);
  /** A counted tile: outlined, no colour band, and under its name what one of it is. */
  const tile = async (tab: number, id: string, reads: string) => {
    await tabs.nth(tab).click();
    await expect(tabs.nth(tab)).toHaveAttribute('aria-selected', 'true');
    const found = shown.locator(`[data-item="${id}"]`);
    await expect(found).toHaveAttribute('data-kind', 'counted');
    await expect(found.locator('[data-label-band]')).toHaveCount(0);
    await expect(found).toHaveText(new RegExp(`${reads.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
    return found;
  };

  // A tablet, on the Other shelf: the tile reads what one tablet is.
  const aspirin = await tile(2, 'aspirin', '325 mg tablet');
  await tile(2, 'misoprostol', '200 mcg tablet');
  await aspirin.click();
  await expect(aspirin).toHaveAttribute('aria-pressed', 'true');
  await expect(dose.locator('strong')).toHaveText('Aspirin');
  // Beside the name, the case's words for what one is.
  await expect(dose).toContainText('325 mg tablet');
  // Nothing to draw it up in, no volume, and no amount one tap away.
  await expect(dose.getByTestId('syringe')).toHaveCount(0);
  await expect(dose.locator('[data-preset]')).toHaveCount(0);
  await expect(amount).toHaveText('--');
  await expect(give).toBeDisabled();
  // One press is one tablet, and the amount reads as a mass.
  await more.click();
  await expect(amount).toHaveText('325 mg');
  await more.click();
  await expect(amount).toHaveText('650 mg');
  await expect(give).toHaveText('Give 650 mg');
  await expect(dose.getByTestId('drawn')).toHaveCount(0);
  expect(await fitsAcross(station), 'nothing wider than the tablet with a counted dose panel open').toBe(true);
  await give.click();
  await expect(newest).toHaveText('Aspirin 650 mg');

  // A unit of blood, on the Fluids shelf after the two bags: no source
  // gives a unit a strength, so the tile reads what one press gives.
  await tabs.nth(3).click();
  expect(await shown.locator('[data-item]').evaluateAll((all) => all.map((found) => [found.getAttribute('data-item'), found.getAttribute('data-kind')]))).toEqual([
    ['crystalloid', 'fluid'],
    ['saline', 'fluid'],
    ['red_cells', 'counted'],
    ['plasma', 'counted'],
    ['platelets', 'counted'],
  ]);
  const redCells = await tile(3, 'red_cells', '1 unit');
  await tile(3, 'plasma', '1 unit');
  await tile(3, 'platelets', '1 unit');
  await redCells.click();
  await expect(dose.locator('strong')).toHaveText('Red blood cells');
  // With no such words the panel has the name alone: the tile's "1 unit"
  // beside an amount of two or three would be read as the amount.
  await expect(dose).not.toContainText('1 unit');
  await expect(dose.getByTestId('syringe')).toHaveCount(0);
  await more.click();
  await expect(amount).toHaveText('1 unit');
  await more.click();
  await expect(amount).toHaveText('2 units');
  await give.click();
  await expect(newest).toHaveText('Red blood cells 2 units');
  // And one of them is one unit, on the button and on the record.
  await shown.locator('[data-item="platelets"]').click();
  await more.click();
  await expect(give).toHaveText('Give 1 unit');
  await give.click();
  await expect(newest).toHaveText('Platelets 1 unit');

  // A powder, on the Emergency shelf: counted by the vial, in the
  // milligrams a vial holds, with nothing to draw the mixed solution up in.
  const dantrolene = await tile(1, 'dantrolene', '20 mg vial + 60 mL sterile water');
  await dantrolene.click();
  await expect(dose.getByTestId('syringe')).toHaveCount(0);
  await expect(amount).toHaveText('--');
  await more.click();
  await expect(amount).toHaveText('20 mg');
  await more.click();
  await expect(amount).toHaveText('40 mg');
  await expect(dose.getByTestId('drawn')).toHaveCount(0);
  await give.click();
  await expect(newest).toHaveText('Dantrolene 40 mg');
  // The premixed bag is counted whole, in grams.
  const magnesium = await tile(1, 'magnesium_sulfate', '2 g/50 mL (40 mg/mL)');
  await magnesium.click();
  await more.click();
  await expect(give).toHaveText('Give 2 g');

  // The session took each: four lines sent, and none came back refused.
  await expect(station.locator('[data-entry="sent"]')).toHaveCount(4);
  await expect(station.locator('[data-entry="refused"]')).toHaveCount(0);
  await expect(station.getByText(/Not done/)).toHaveCount(0);

  // Every counted tile of the tray reads its library words, or with none what one press gives.
  for (const [i, shelf] of shelves.entries()) {
    for (const id of shelf.items.filter((item) => item in counted)) {
      const one = counted[id];
      await tile(i, id, one.counted!.strength ?? `${one.counted!.step} ${one.unit === 'units' && one.counted!.step === 1 ? 'unit' : one.unit}`);
    }
  }

  // Nothing wider than the window on the three shelves with counted tiles, on a tablet and on a phone.
  for (const size of [{ width: 1024, height: 768 }, { width: 390, height: 844 }]) {
    await station.setViewportSize(size);
    for (const tab of [1, 2, 3]) {
      await tabs.nth(tab).click();
      await expect(tabs.nth(tab)).toHaveAttribute('aria-selected', 'true');
      expect(await fitsAcross(station), `${TABS[tab]} at ${size.width}: nothing wider than the window`).toBe(true);
      // No counted tile's name or words are cut by its tile.
      const cut = await shown.locator('[data-item][data-kind="counted"]').evaluateAll((tiles) =>
        tiles.filter((found) => [...found.querySelectorAll('span')].some((text) => text.scrollWidth > text.clientWidth + 1 || text.getBoundingClientRect().right > found.getBoundingClientRect().right)).map((found) => found.getAttribute('data-item')),
      );
      expect(cut, `${TABS[tab]} at ${size.width}: nothing on a counted tile is cut`).toEqual([]);
    }
  }

  await page.bringToFront();
  await page.getByRole('button', { name: '■ End' }).click();
  await page.getByRole('button', { name: 'Confirm: end the case' }).click();
  await expect(page.getByTestId('room-ended')).toBeVisible();
});
