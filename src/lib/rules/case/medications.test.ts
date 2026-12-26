import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../engine';
import scenarioJson from '../../../scenarios/induction-hypotension.json';
import { OPEN_HOST } from '../builtin';
import { standsOn, withoutStandardTray, withStandardTray } from '../host';
import { blankCase, choices, standing, withShelved, type Draft } from './author';
import {
  broughtIn,
  fieldsWith,
  libraryMedication,
  medicationFrom,
  missingOf,
  namedInRules,
  newMedicationId,
  newShelfId,
  ownMedications,
  roomForShelf,
  shelvesFor,
  unitsFor,
  unsourced,
  withMedication,
  withoutMedication,
  withSource,
  type MedicationFields,
} from './medications';

/**
 * EVERYTHING BELOW IS MADE UP FOR THE TEST, NOT TEACHING CONTENT.
 *
 * "Fixture drug" is not a drug, and every strength, step, amount and
 * source here is an arbitrary value chosen to be easy to tell apart in a
 * test. None of it is a dose anyone should teach or learn from.
 *
 * Simulation only — not for clinical use.
 */
const scenario = scenarioJson as unknown as Scenario;
const blank = blankCase(scenario);
/** A case with the app's standard tray on, as rules begun in the editor have. */
const trayed = withStandardTray(OPEN_HOST, blank);
const whole = (draft: Draft) => {
  const stands = standsOn(OPEN_HOST, draft, scenario);
  if (!stands.file) throw new Error(stands.errors.join('; '));
  return stands.file;
};
const SOURCE = 'made-up/source, page 0';
const syringe: MedicationFields = { label: 'Fixture drug', kind: 'syringe', unit: 'mg', perMl: '3', step: '1', color: '#123abc', source: SOURCE };
const add = (draft: Draft, fields: MedicationFields, shelf?: { id: string; label?: string }) => {
  const file = whole(draft);
  const id = newMedicationId(fields.label, draft, file, OPEN_HOST.library)!;
  return { id, draft: withMedication(draft, file, id, medicationFrom(id, fields)!, shelf) };
};

describe('a drug of the author’s own', () => {
  it('is written from what was filled in, with its source in its note and no amount one tap away', () => {
    const { id, draft } = add(trayed, syringe);
    expect(id).toBe('fixture-drug');
    expect(draft.medications).toEqual({
      'fixture-drug': { label: 'Fixture drug', class: 'fixture-drug', unit: 'mg', syringe: { perMl: 3, presets: [], step: 1, color: '#123abc' }, note: SOURCE },
    });
    const stands = standsOn(OPEN_HOST, draft, scenario);
    expect(stands.errors).toEqual([]);
    const tile = stands.view!.drugs.find((d) => d.id === 'fixture-drug');
    expect(tile).toMatchObject({ label: 'Fixture drug', unit: 'mg', presets: [] });
    // The source is the author's and faculty's: nothing of it is in what a station is sent.
    expect(JSON.stringify(stands.view)).not.toContain('made-up/source');
    // It can be picked as what counts, like anything else on the tray.
    expect(choices(stands.file!, scenario).some((c) => 'give' in (c.criterion as object) && (c.criterion as { give: string }).give === 'fixture-drug')).toBe(true);
    expect(ownMedications(draft)).toEqual([{ id: 'fixture-drug', label: 'Fixture drug', unit: 'mg', kind: 'syringe', source: SOURCE, sourced: true }]);
    expect(unsourced(draft)).toEqual([]);
  });

  it('is kept without a source, and says so until one is written', () => {
    const { draft } = add(trayed, { ...syringe, source: '   ' });
    // No note at all is written for an empty source, and the rules still run.
    expect((draft.medications as Record<string, Record<string, unknown>>)['fixture-drug']).not.toHaveProperty('note');
    expect(standsOn(OPEN_HOST, draft, scenario).errors).toEqual([]);
    expect(unsourced(draft).map((m) => m.id)).toEqual(['fixture-drug']);
    const written = withSource(draft, 'fixture-drug', SOURCE);
    expect(unsourced(written)).toEqual([]);
    expect((written.medications as Record<string, Record<string, unknown>>)['fixture-drug']).toMatchObject({ note: SOURCE, syringe: { perMl: 3, presets: [], step: 1, color: '#123abc' } });
    // Taken back to nothing, the note goes and the reminder returns; a drug the case does not write is left alone.
    expect(unsourced(withSource(written, 'fixture-drug', ' ')).map((m) => m.id)).toEqual(['fixture-drug']);
    expect(withSource(written, 'phenylephrine', SOURCE)).toBe(written);
  });

  it('a bag and something counted are written the same way, each in the units it can be given in', () => {
    expect(unitsFor('syringe')).toEqual(['mcg', 'mg', 'g', 'units']);
    expect(unitsFor('counted')).toEqual(['mcg', 'mg', 'g', 'units']);
    expect(unitsFor('bag')).toEqual(['mL', 'L']);
    const bag = add(trayed, { ...syringe, label: 'Fixture bag', kind: 'bag', unit: 'mL', step: '7', perMl: '', color: '' });
    expect((bag.draft.medications as Record<string, unknown>)['fixture-bag']).toEqual({ label: 'Fixture bag', class: 'fixture-bag', unit: 'mL', bag: { presets: [], step: 7 }, note: SOURCE });
    const counted = add(bag.draft, { ...syringe, label: 'Fixture tablet', kind: 'counted', unit: 'mg', step: '9' });
    expect((counted.draft.medications as Record<string, unknown>)['fixture-tablet']).toEqual({ label: 'Fixture tablet', class: 'fixture-tablet', unit: 'mg', counted: { presets: [], step: 9 }, note: SOURCE });
    const stands = standsOn(OPEN_HOST, counted.draft, scenario);
    expect(stands.errors).toEqual([]);
    expect(stands.view!.fluids.some((f) => f.id === 'fixture-bag')).toBe(true);
    expect(stands.view!.counted!.some((c) => c.id === 'fixture-tablet')).toBe(true);
    expect(ownMedications(counted.draft).map((m) => m.kind)).toEqual(['bag', 'counted']);
  });

  it('is not written while something is missing, and says what', () => {
    expect(missingOf(syringe)).toEqual([]);
    expect(missingOf({ label: ' ', kind: 'syringe', unit: '', perMl: '', step: '', color: '', source: '' })).toEqual([
      'its name',
      'its unit',
      'how much one mL holds',
      'what one press changes',
      'its label colour',
    ]);
    // A unit the kind cannot be given in, and numbers that are not amounts.
    expect(missingOf({ ...syringe, unit: 'mL' })).toEqual(['its unit']);
    expect(missingOf({ ...syringe, kind: 'bag', unit: 'mg' })).toEqual(['its unit']);
    for (const typed of ['0', '-1', 'abc', '', '1e999']) expect(missingOf({ ...syringe, step: typed }), typed).toEqual(['what one press changes']);
    expect(missingOf({ ...syringe, kind: 'counted', step: '' })).toEqual(['what one holds']);
    expect(medicationFrom('fixture-drug', { ...syringe, perMl: '0' })).toBeNull();
    // A missing source is never one of them.
    expect(missingOf({ ...syringe, source: '' })).toEqual([]);
  });

  it('a change of unit or of how it is held empties the numbers typed before it, and nothing else does', () => {
    // The unit: so much "in one mL" and "one press" were typed in mg, and are not read as mcg.
    expect(fieldsWith(syringe, { unit: 'mcg' })).toEqual({ ...syringe, unit: 'mcg', perMl: '', step: '' });
    // Syringe to counted: the step was what one press changes, and is not taken as what one container holds.
    expect(fieldsWith(syringe, { kind: 'counted' })).toEqual({ ...syringe, kind: 'counted', perMl: '', step: '' });
    // To a bag: the unit cannot stand either.
    expect(fieldsWith(syringe, { kind: 'bag' })).toEqual({ ...syringe, kind: 'bag', unit: '', perMl: '', step: '' });
    expect(fieldsWith({ ...syringe, kind: 'bag', unit: 'mL', perMl: '' }, { unit: 'L' }).step).toBe('');
    // Each emptied form is one that cannot be added until the numbers are typed again.
    expect(medicationFrom('fixture-drug', fieldsWith(syringe, { kind: 'counted' }))).toBeNull();
    expect(missingOf(fieldsWith(syringe, { unit: 'mcg' }))).toEqual(['how much one mL holds', 'what one press changes']);
    // The same unit or kind picked again, and every other field, leaves the numbers as typed.
    expect(fieldsWith(syringe, { unit: 'mg' })).toEqual(syringe);
    expect(fieldsWith(syringe, { kind: 'syringe' })).toEqual(syringe);
    expect(fieldsWith(syringe, { label: 'Another', source: '', color: '#000000', step: '2', perMl: '4' })).toEqual({ ...syringe, label: 'Another', source: '', color: '#000000', step: '2', perMl: '4' });
  });

  it('takes an id that is no other thing’s on the tray or the machine, and no class’s, and none while the case cannot be read', () => {
    const file = whole(trayed);
    expect(newMedicationId('Phenylephrine', trayed, file, OPEN_HOST.library)).toBe('phenylephrine-2');
    // The name of a class the tray has: a new drug is its own class and joins no other.
    expect(Object.values(file.medications).some((m) => m.class === 'vasopressor')).toBe(true);
    expect(newMedicationId('Vasopressor', trayed, file, OPEN_HOST.library)).toBe('vasopressor-2');
    expect(newMedicationId('…', trayed, file, OPEN_HOST.library)).toBe('drug');
    expect(newMedicationId('123', trayed, file, OPEN_HOST.library)).toBe('drug-123');
    expect(newMedicationId('Fixture drug', trayed, undefined, OPEN_HOST.library)).toBeNull();
    const { draft } = add(trayed, syringe);
    expect(add(draft, syringe).id).toBe('fixture-drug-2');
    // A rule written for a class of the library's does not count it.
    const ruled = { ...draft, actions: { 'administer-vasopressor': { done: { giveClass: 'vasopressor' } } } };
    expect(standsOn(OPEN_HOST, ruled, scenario).errors).toEqual([]);
    expect(whole(ruled).medications['fixture-drug'].class).toBe('fixture-drug');
  });

  it('takes the same id whether the library item that has the name is in the case yet or not', () => {
    // The tray off: nothing of the library is in the case, and its names are still not taken.
    const off = withoutStandardTray(OPEN_HOST, trayed);
    expect(Object.keys(whole(off).medications)).toEqual([]);
    const drug = add(off, { ...syringe, label: 'Phenylephrine' });
    expect(drug.id).toBe('phenylephrine-2');
    const classed = add(drug.draft, { ...syringe, label: 'Vasopressor' });
    expect(classed.id).toBe('vasopressor-2');
    for (const id of Object.keys(whole(trayed).machine)) expect(newMedicationId(id, off, whole(off), OPEN_HOST.library), id).not.toBe(id);
    // The tray put back: the library's drug is the library's, as it was, and its class has only its own.
    const back = withStandardTray(OPEN_HOST, classed.draft);
    const stands = standsOn(OPEN_HOST, back, scenario);
    expect(stands.errors).toEqual([]);
    expect(stands.file!.medications.phenylephrine).toEqual(whole(trayed).medications.phenylephrine);
    const of = (file: typeof stands.file, name: string) => Object.entries(file!.medications).filter(([, m]) => m.class === name).map(([id]) => id);
    expect(of(stands.file, 'vasopressor')).toEqual(of(whole(trayed), 'vasopressor'));
    // An id an author writes in the case file over a library drug's still stands in its place.
    const written: Draft = { ...trayed, medications: { phenylephrine: medicationFrom('phenylephrine', { ...syringe, label: 'Fixture override' })! } };
    expect(whole(written).medications.phenylephrine.label).toBe('Fixture override');
  });

  it('a rule for its class waits for it only while it is the one thing of that class', () => {
    const { id, draft } = add(trayed, syringe);
    const ruled: Draft = { ...draft, actions: { 'administer-vasopressor': { done: { giveClass: id } } } };
    expect(standsOn(OPEN_HOST, ruled, scenario).errors).toEqual([]);
    expect(namedInRules(ruled, id, whole(ruled))).toBe(true);
    expect(namedInRules(ruled, id)).toBe(true);
    expect(standsOn(OPEN_HOST, withoutMedication(ruled, whole(ruled), id, OPEN_HOST.library), scenario).errors.length).toBeGreaterThan(0);
    // Written by hand into a class the tray has others of: the rule does not wait for this one.
    const medications = draft.medications as Record<string, Record<string, unknown>>;
    const joined: Draft = { ...draft, medications: { [id]: { ...medications[id], class: 'vasopressor' } }, actions: { 'administer-vasopressor': { done: { giveClass: 'vasopressor' } } } };
    expect(namedInRules(joined, id, whole(joined))).toBe(false);
    expect(standsOn(OPEN_HOST, withoutMedication(joined, whole(joined), id, OPEN_HOST.library), scenario).errors).toEqual([]);
    // A rule for another class is not one that waits for it.
    expect(namedInRules({ ...draft, actions: { 'administer-vasopressor': { done: { giveClass: 'vasopressor' } } } }, id, whole(draft))).toBe(false);
  });

  it('does not take the name a rule or a shelf of the case still waits for: a new drug is not marked in a removed one’s place', () => {
    // Two names that come to the same id, in different units.
    const first = add(trayed, { ...syringe, label: 'Fixture α' });
    expect(first.id).toBe('fixture');
    for (const done of [{ give: 'fixture' }, { giveClass: 'fixture' }, { total: 'fixture', unit: 'mg', gte: 1 }] as const) {
      const ruled: Draft = { ...first.draft, actions: { 'administer-vasopressor': { done } } };
      expect(standsOn(OPEN_HOST, ruled, scenario).errors, JSON.stringify(done)).toEqual([]);
      const removed = withoutMedication(ruled, whole(ruled), 'fixture', OPEN_HOST.library);
      const stopped = standsOn(OPEN_HOST, removed, scenario).errors;
      expect(stopped.length).toBeGreaterThan(0);
      // The second takes another id, and its own class: the rule still waits, and still says so.
      const second = add(removed, { ...syringe, label: 'Fixture β', unit: 'mcg' });
      expect(second.id).toBe('fixture-2');
      expect((second.draft.medications as Record<string, { class: string }>)['fixture-2'].class).toBe('fixture-2');
      expect(second.draft.actions).toEqual(ruled.actions);
      expect(standsOn(OPEN_HOST, second.draft, scenario).errors).toEqual(stopped);
    }
    // Named in an event's rule, deep in it, and listed on a shelf written by hand: kept from a new drug the same.
    const deep: Draft = { ...trayed, events: [{ id: 'made-up-rule', fire: scenario.events[0].id, when: { all: [{ any: [{ give: 'made-up-one' }] }] } }], shelves: [{ id: 'made-up-shelf', label: 'Made-up shelf', items: ['made-up-two'] }] };
    expect(newMedicationId('Made-up one', deep, whole(trayed), OPEN_HOST.library)).toBe('made-up-one-2');
    expect(newMedicationId('Made-up two', deep, whole(trayed), OPEN_HOST.library)).toBe('made-up-two-2');
    // A name nothing waits for is taken as it is, and a rule's other words are not names.
    expect(newMedicationId('Made-up three', deep, whole(trayed), OPEN_HOST.library)).toBe('made-up-three');
    expect(newMedicationId('Made-up rule', deep, whole(trayed), OPEN_HOST.library)).toBe('made-up-rule');
  });

  it('a shelf that holds as much as a shelf can takes no more: not offered, not written, and a case broken that way is mended by taking out', () => {
    const items = (n: number) => Array.from({ length: n }, (_, i) => `made-up-${i}`);
    const medications = (n: number) => Object.fromEntries(items(n).map((id) => [id, medicationFrom(id, { ...syringe, label: id })!]));
    const filled = (n: number): Draft => ({ ...trayed, medications: medications(n), shelves: [{ id: 'made-up-shelf', label: 'Made-up shelf', items: items(n) }] });
    // One short of full: offered, and the drug goes on it, which fills it.
    const nearly = filled(31);
    expect(standsOn(OPEN_HOST, nearly, scenario).errors).toEqual([]);
    expect(shelvesFor(nearly, OPEN_HOST.library)).toEqual([{ id: 'made-up-shelf', label: 'Made-up shelf', full: false }]);
    const full = add(nearly, syringe, { id: 'made-up-shelf' }).draft;
    expect((full.shelves as { items: string[] }[])[0].items).toHaveLength(32);
    expect(standsOn(OPEN_HOST, full, scenario).errors).toEqual([]);
    // Full: said so, and a write is refused whole, with the draft handed back as it was.
    expect(shelvesFor(full, OPEN_HOST.library)).toEqual([{ id: 'made-up-shelf', label: 'Made-up shelf', full: true }]);
    const file = whole(full);
    const more = medicationFrom('fixture-more', { ...syringe, label: 'Fixture more' })!;
    expect(withMedication(full, file, 'fixture-more', more, { id: 'made-up-shelf' })).toBe(full);
    // On no shelf it is still added.
    expect(Object.keys(withMedication(full, file, 'fixture-more', more).medications as object)).toContain('fixture-more');
    // A tray with no room for another shelf refuses a new one the same way.
    const eight = { ...file, shelves: Array.from({ length: 8 }, (_, i) => ({ id: `s${i}`, label: 'S', items: [] })) };
    expect(withMedication(full, eight, 'fixture-more', more, { id: 'made-up-new', label: 'New' })).toBe(full);
    // A shelf whose list cannot be read is not one to add to.
    expect(shelvesFor({ shelves: [{ id: 'made-up-shelf', label: 'L', items: 'text' }] }, OPEN_HOST.library)[0].full).toBe(true);

    // Written by hand past what a shelf holds, the case cannot be read whole. Taking the drug out mends it.
    const over: Draft = { ...full, medications: { ...(full.medications as object), 'fixture-more': more }, shelves: [{ id: 'made-up-shelf', label: 'Made-up shelf', items: [...items(31), 'fixture-drug', 'fixture-more'] }] };
    expect(standsOn(OPEN_HOST, over, scenario).file).toBeUndefined();
    const mended = withoutMedication(over, undefined, 'fixture-more', OPEN_HOST.library);
    expect(mended).toEqual(full);
    expect(standsOn(OPEN_HOST, mended, scenario).errors).toEqual([]);
    // The last thing on a shelf, taken out of a case that cannot be read: the shelf goes with it.
    const lone: Draft = { ...blank, medications: { 'fixture-drug': {} }, shelves: [{ id: 'made-up-shelf', label: 'Made-up shelf', items: ['fixture-drug'] }] };
    expect(withoutMedication(lone, undefined, 'fixture-drug', OPEN_HOST.library)).toEqual(blank);
    // Where a library item the case uses has a drug of that id, shelves written by hand are left as
    // written, and so is everything else in the draft. The item here brings a drug and nothing more.
    const stocked = { 'made-up/drugs': { medications: { 'made-up-stock': {} } } };
    const shelves = [{ id: 'made-up-shelf', label: 'L', items: ['made-up-stock'] }];
    const hand: Draft = { ...blank, version: 7, use: ['made-up/drugs'], medications: { 'made-up-stock': {} }, shelves };
    expect(withoutMedication(hand, undefined, 'made-up-stock', stocked)).toEqual({ ...blank, version: 7, use: ['made-up/drugs'], shelves });
    // The same draft using no library item: nothing stands under the id, so it comes off the shelf, and the shelf it emptied goes.
    expect(withoutMedication({ ...hand, use: [] }, undefined, 'made-up-stock', stocked)).toEqual({ ...blank, version: 7, use: [] });
  });

  it('goes on a shelf of the case’s own, or a new one, and on no shelf otherwise; never on one the library brings', () => {
    const none = add(trayed, syringe);
    expect(none.draft.shelves).toBeUndefined();
    expect(whole(none.draft).shelves.some((s) => s.items.includes('fixture-drug'))).toBe(false);
    // The library's shelves are not offered, with the tray on or off; a name of one of them gets an id of its own.
    expect(shelvesFor(trayed, OPEN_HOST.library)).toEqual([]);
    expect(newShelfId('Standard', trayed, whole(trayed), OPEN_HOST.library)).toBe('standard-2');
    const off = withoutStandardTray(OPEN_HOST, trayed);
    expect(newShelfId('Standard', off, whole(off), OPEN_HOST.library)).toBe('standard-2');
    expect(newShelfId('Made-up shelf', trayed, undefined, OPEN_HOST.library)).toBeNull();
    // A new shelf, named as asked and cut to what a tab holds; it goes last, and the library's are as they were.
    const shelf = newShelfId('Made-up shelf', trayed, whole(trayed), OPEN_HOST.library)!;
    expect(shelf).toBe('made-up-shelf');
    const on = add(trayed, syringe, { id: shelf, label: '  A made-up shelf with a name longer than a tab  ' });
    expect(on.draft.shelves).toEqual([{ id: 'made-up-shelf', label: 'A made-up shelf with a n', items: ['fixture-drug'] }]);
    const file = whole(on.draft);
    expect(file.shelves.slice(0, -1)).toEqual(whole(trayed).shelves);
    expect(standsOn(OPEN_HOST, on.draft, scenario).errors).toEqual([]);
    // It is then one of the shelves offered, and a second drug goes on it beside the first.
    expect(shelvesFor(on.draft, OPEN_HOST.library)).toEqual([{ id: 'made-up-shelf', label: 'A made-up shelf with a n', full: false }]);
    const two = add(on.draft, { ...syringe, label: 'Fixture two' }, { id: shelf });
    expect(two.draft.shelves).toEqual([{ id: 'made-up-shelf', label: 'A made-up shelf with a n', items: ['fixture-drug', 'fixture-two'] }]);
    // A shelf written by hand under a library shelf's id is the author's, and is not one the form adds to.
    expect(shelvesFor({ ...trayed, shelves: [{ id: 'standard', label: 'Renamed', items: [] }, { id: 'made-up-shelf', label: 'Mine', items: [] }, 7, { label: 'No id' }] }, OPEN_HOST.library)).toEqual([
      { id: 'made-up-shelf', label: 'Mine', full: false },
    ]);
    // Room for one more only while the tray has fewer than it can hold.
    expect(roomForShelf(whole(trayed))).toBe(true);
    expect(roomForShelf(undefined)).toBe(false);
    expect(roomForShelf({ ...whole(trayed), shelves: Array.from({ length: 8 }, (_, i) => ({ id: `s${i}`, label: 'S', items: [] })) })).toBe(false);
  });

  it('the standard tray is taken off and put back with a drug of the case’s own in it, and the case runs each time', () => {
    const shelf = { id: 'made-up-shelf', label: 'Made-up shelf' };
    for (const on of [undefined, shelf]) {
      const { draft } = add(trayed, syringe, on);
      const off = withoutStandardTray(OPEN_HOST, draft);
      expect(standsOn(OPEN_HOST, off, scenario).errors, String(on?.id)).toEqual([]);
      expect(Object.keys(whole(off).medications)).toEqual(['fixture-drug']);
      // Added and removed, then the tray off: nothing of the tray is left named in the case.
      const cleared = withoutStandardTray(OPEN_HOST, withoutMedication(draft, whole(draft), 'fixture-drug', OPEN_HOST.library));
      expect(cleared).toEqual(withoutStandardTray(OPEN_HOST, trayed));
      expect(standsOn(OPEN_HOST, cleared, scenario).errors).toEqual([]);
      // Back on: the library's shelves whole, by hand, as on a case never touched.
      const back = standsOn(OPEN_HOST, withStandardTray(OPEN_HOST, off), scenario);
      expect(back.errors).toEqual([]);
      expect(back.file!.shelves.filter((s) => s.id !== 'made-up-shelf')).toEqual(whole(trayed).shelves);
      expect([...back.view!.drugs, ...back.view!.fluids].filter((t) => t.presets.length > 0)).toEqual([]);
    }
  });

  it('amounts an author writes in the case file are kept by every edit here, and offered only off the standard shelves', () => {
    const { draft } = add(trayed, syringe);
    // Written by hand in the case file, as the card says: amounts one tap away, and the drug on the standard shelf.
    const medications = draft.medications as Record<string, { syringe: Record<string, unknown> }>;
    const amounts: Draft = { ...draft, medications: { 'fixture-drug': { ...medications['fixture-drug'], syringe: { ...medications['fixture-drug'].syringe, presets: [2, 4] } } } };
    const handWritten = withShelved(amounts, whole(amounts), 'fixture-drug', 'standard');
    const oneTap = (d: Draft) => standsOn(OPEN_HOST, d, scenario).view!.drugs.find((t) => t.id === 'fixture-drug')!.presets;
    expect(whole(handWritten).shelves.find((s) => s.id === 'standard')).toMatchObject({ manualOnly: true });
    expect(oneTap(handWritten)).toEqual([]);
    const sourced = withSource(handWritten, 'fixture-drug', 'made-up/another source');
    expect(sourced.shelves).toEqual(handWritten.shelves);
    expect(oneTap(sourced)).toEqual([]);
    const moved = withShelved(sourced, whole(sourced), 'fixture-drug', 'made-up-shelf', 'Made-up shelf');
    expect(oneTap(moved)).toEqual([2, 4]);
    expect((moved.medications as Record<string, { syringe: unknown }>)['fixture-drug'].syringe).toEqual({ perMl: 3, presets: [2, 4], step: 1, color: '#123abc' });
    // Taken out of a shelf written by hand, it leaves that shelf as the author wrote the rest of it.
    const out = withoutMedication(handWritten, whole(handWritten), 'fixture-drug', OPEN_HOST.library);
    expect((out.shelves as { id: string; items: string[] }[]).find((s) => s.id === 'standard')!.items).toEqual(whole(trayed).shelves.find((s) => s.id === 'standard')!.items);
    expect(standsOn(OPEN_HOST, out, scenario).errors).toEqual([]);
  });

  it('written in place of a library drug and taken out again, the library’s is back on its shelf, by hand', () => {
    // By hand in the case file: the case's own word for a drug of the standard tray.
    const override: Draft = { ...trayed, medications: { phenylephrine: medicationFrom('phenylephrine', { ...syringe, label: 'Fixture override' })! } };
    expect(whole(override).medications.phenylephrine.label).toBe('Fixture override');
    expect(libraryMedication('phenylephrine', OPEN_HOST.library)).toBe(whole(trayed).medications.phenylephrine.label);
    expect(libraryMedication('fixture-drug', OPEN_HOST.library)).toBeUndefined();
    const out = withoutMedication(override, whole(override), 'phenylephrine', OPEN_HOST.library);
    // Exactly the case as it was before: no shelf written, the library's drug where it stood.
    expect(out).toEqual(trayed);
    const stands = standsOn(OPEN_HOST, out, scenario);
    expect(stands.errors).toEqual([]);
    expect(stands.file!.shelves).toEqual(whole(trayed).shelves);
    expect(stands.view!.drugs.find((d) => d.id === 'phenylephrine')!.presets).toEqual([]);
    // With the tray off the library's does not come back, and the override goes like any drug of the case's own.
    const off = withoutStandardTray(OPEN_HOST, override);
    const gone = withoutMedication(off, whole(off), 'phenylephrine', OPEN_HOST.library);
    expect(gone).toEqual(withoutStandardTray(OPEN_HOST, trayed));
  });

  it('as an editor holds a draft, without the names a case takes from its scenario, an override still gives way with the shelves left alone', () => {
    // The editor keeps a case's id, version, scenario and patient apart: what it edits is not a case whole.
    const apart = ({ id: _id, version: _version, scenario: _scenario, patient: _patient, ...rest }: Draft): Draft => rest;
    const override: Draft = { ...trayed, medications: { phenylephrine: medicationFrom('phenylephrine', { ...syringe, label: 'Fixture override' })! } };
    expect(broughtIn(apart(override), 'phenylephrine', OPEN_HOST.library)).toBe(true);
    expect(broughtIn(apart(override), 'fixture-drug', OPEN_HOST.library)).toBe(false);
    expect(broughtIn(apart(withoutStandardTray(OPEN_HOST, override)), 'phenylephrine', OPEN_HOST.library)).toBe(false);
    // With the case whole beside it, and with none: no shelf is written, and the case is as it was before the override.
    for (const file of [whole(override), undefined]) {
      const out = withoutMedication(apart(override), file, 'phenylephrine', OPEN_HOST.library);
      expect(out).toEqual(apart(trayed));
      expect(out).not.toHaveProperty('shelves');
      const stands = standsOn(OPEN_HOST, { ...blank, ...out }, scenario);
      expect(stands.errors).toEqual([]);
      expect(stands.file!.shelves).toEqual(whole(trayed).shelves);
      expect(stands.view!.drugs.find((d) => d.id === 'phenylephrine')!.presets).toEqual([]);
    }
    // A rule for a class only the override has is still said before removal, though the library's drug returns:
    // the library's is of another class, and the rule then has nothing to wait for.
    const classed: Draft = {
      ...override,
      medications: { phenylephrine: { ...(override.medications as Record<string, object>).phenylephrine, class: 'fixture-only' } },
      actions: { 'administer-vasopressor': { done: { giveClass: 'fixture-only' } } },
    };
    expect(standsOn(OPEN_HOST, classed, scenario).errors).toEqual([]);
    expect(namedInRules(apart(classed), 'phenylephrine', whole(classed))).toBe(true);
    expect(broughtIn(apart(classed), 'phenylephrine', OPEN_HOST.library)).toBe(true);
    const unclassed = withoutMedication(apart(classed), whole(classed), 'phenylephrine', OPEN_HOST.library);
    expect(unclassed).not.toHaveProperty('shelves');
    expect(standsOn(OPEN_HOST, { ...blank, ...unclassed }, scenario).errors.join(' ')).toContain('fixture-only');
    // The tray off, the case unreadable (a shelf over-full by hand) and the drug one the library also has:
    // nothing of the library's stands in this case, so it comes off the case's own shelf with the rest.
    const off = apart(withoutStandardTray(OPEN_HOST, override));
    const broken: Draft = { ...off, shelves: [{ id: 'made-up-shelf', label: 'Made-up shelf', items: ['phenylephrine'] }] };
    const mended = withoutMedication(broken, undefined, 'phenylephrine', OPEN_HOST.library);
    expect(mended).not.toHaveProperty('shelves');
    expect(mended).not.toHaveProperty('medications');
    // A drug of the case's own, in the same editor's draft, goes with its place on its shelf as before.
    const { draft: added } = add(trayed, syringe, { id: 'made-up-shelf', label: 'Made-up shelf' });
    expect(withoutMedication(apart(added), whole(added), 'fixture-drug', OPEN_HOST.library)).toEqual(apart(trayed));
  });

  it('a fact a rule reads of a drug keeps its name from a new one, and is said before it is taken out', () => {
    const first = add(trayed, { ...syringe, label: 'Fixture α' });
    const ruled: Draft = { ...first.draft, actions: { 'administer-vasopressor': { done: { fact: 'fixture.totalMg', gte: 2 } } } };
    expect(namedInRules(ruled, 'fixture', whole(first.draft))).toBe(true);
    // A fact of another name, or one that only begins the same, is not this drug's.
    expect(namedInRules({ ...first.draft, actions: { 'administer-vasopressor': { done: { fact: 'fixture-other.totalMg', gte: 2 } } } }, 'fixture', whole(first.draft))).toBe(false);
    const removed = withoutMedication(ruled, whole(first.draft), 'fixture', OPEN_HOST.library);
    const second = add(removed, { ...syringe, label: 'Fixture β', unit: 'mcg' });
    expect(second.id).toBe('fixture-2');
    expect(second.draft.actions).toEqual(ruled.actions);
  });

  it('is taken out with its place on its shelf, and a rule that waits for it is said first', () => {
    const { draft } = add(trayed, syringe, { id: 'made-up-shelf', label: 'Made-up shelf' });
    const out = withoutMedication(draft, whole(draft), 'fixture-drug', OPEN_HOST.library);
    // The shelf made for it goes with it: the case is as it was.
    expect(out).toEqual(trayed);
    expect(standsOn(OPEN_HOST, out, scenario).errors).toEqual([]);
    // One of two on that shelf: the other stays as written, on it.
    const two = add(draft, { ...syringe, label: 'Fixture two' }, { id: 'made-up-shelf' });
    const one = withoutMedication(two.draft, whole(two.draft), 'fixture-drug', OPEN_HOST.library);
    expect(Object.keys(one.medications as object)).toEqual(['fixture-two']);
    expect(one.shelves).toEqual([{ id: 'made-up-shelf', label: 'Made-up shelf', items: ['fixture-two'] }]);
    // Not the case's own: nothing changes.
    expect(withoutMedication(draft, whole(draft), 'phenylephrine', OPEN_HOST.library)).toBe(draft);
    // A rule of the case's waits for it: said before, and the check says so after.
    const ruled: Draft = { ...draft, actions: { 'administer-vasopressor': { done: { give: 'fixture-drug' } } } };
    expect(namedInRules(draft, 'fixture-drug')).toBe(false);
    expect(namedInRules(ruled, 'fixture-drug')).toBe(true);
    expect(standsOn(OPEN_HOST, ruled, scenario).errors).toEqual([]);
    expect(standsOn(OPEN_HOST, withoutMedication(ruled, whole(ruled), 'fixture-drug', OPEN_HOST.library), scenario).errors.length).toBeGreaterThan(0);
  });

  it('reads whatever a draft holds without throwing', () => {
    for (const medications of [undefined, null, 'text', [1], { a: null, b: 7, c: { label: 9, syringe: {}, bag: {} } }]) {
      const draft: Draft = { ...blank, medications };
      expect(() => ownMedications(draft)).not.toThrow();
      expect(() => withSource(draft, 'c', 'x')).not.toThrow();
      expect(() => withoutMedication(draft, undefined, 'c', {})).not.toThrow();
      expect(() => namedInRules(draft, 'c')).not.toThrow();
    }
    // In two containers at once is in none the form can name.
    expect(ownMedications({ medications: { c: { label: 'C', unit: 'mg', syringe: {}, bag: {} } } })[0]).toMatchObject({ kind: undefined, sourced: false });
    // With no file to read, a drug is still taken out of what the case writes.
    expect(withoutMedication({ ...blank, medications: { c: {} } }, undefined, 'c', {})).not.toHaveProperty('medications');
    expect(standing(blank, scenario, {}).file).toBeDefined();
  });
});
