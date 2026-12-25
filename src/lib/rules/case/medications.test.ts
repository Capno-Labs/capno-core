import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../engine';
import scenarioJson from '../../../scenarios/induction-hypotension.json';
import { OPEN_HOST } from '../builtin';
import { standsOn, withoutStandardTray, withStandardTray } from '../host';
import { blankCase, choices, standing, withShelved, type Draft } from './author';
import {
  fieldsWith,
  medicationFrom,
  missingOf,
  namedInRules,
  newMedicationId,
  ownMedications,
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
const add = (draft: Draft, fields: MedicationFields, shelfId?: string) => {
  const file = whole(draft);
  const id = newMedicationId(fields.label, draft, file, OPEN_HOST.library)!;
  return { id, draft: withMedication(draft, file, id, medicationFrom(id, fields)!, shelfId) };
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
    expect(standsOn(OPEN_HOST, withoutMedication(ruled, whole(ruled), id), scenario).errors.length).toBeGreaterThan(0);
    // Written by hand into a class the tray has others of: the rule does not wait for this one.
    const medications = draft.medications as Record<string, Record<string, unknown>>;
    const joined: Draft = { ...draft, medications: { [id]: { ...medications[id], class: 'vasopressor' } }, actions: { 'administer-vasopressor': { done: { giveClass: 'vasopressor' } } } };
    expect(namedInRules(joined, id, whole(joined))).toBe(false);
    expect(standsOn(OPEN_HOST, withoutMedication(joined, whole(joined), id), scenario).errors).toEqual([]);
    // A rule for another class is not one that waits for it.
    expect(namedInRules({ ...draft, actions: { 'administer-vasopressor': { done: { giveClass: 'vasopressor' } } } }, id, whole(draft))).toBe(false);
  });

  it('goes on the shelf asked for: by hand on a standard shelf like everything there, and on no shelf otherwise', () => {
    const none = add(trayed, syringe);
    expect(none.draft.shelves).toBeUndefined();
    expect(whole(none.draft).shelves.some((s) => s.items.includes('fixture-drug'))).toBe(false);
    const on = add(trayed, syringe, 'standard');
    const file = whole(on.draft);
    const standard = file.shelves.find((s) => s.id === 'standard')!;
    expect(standard.items.at(-1)).toBe('fixture-drug');
    // The shelf is still the standard one: everything on it is set by hand, and nothing else on the tray moved.
    expect(standard.manualOnly).toBe(true);
    expect(file.shelves.map((s) => s.id)).toEqual(whole(trayed).shelves.map((s) => s.id));
    const stands = standsOn(OPEN_HOST, on.draft, scenario);
    expect(stands.errors).toEqual([]);
    expect([...stands.view!.drugs, ...stands.view!.fluids].filter((t) => t.presets.length > 0)).toEqual([]);
  });

  it('amounts an author writes in the case file are kept by every edit here, and offered only off the standard shelves', () => {
    const { draft } = add(trayed, syringe, 'standard');
    // Written by hand in the case file, as the card says: amounts one tap away.
    const medications = draft.medications as Record<string, { syringe: Record<string, unknown> }>;
    const handWritten: Draft = { ...draft, medications: { 'fixture-drug': { ...medications['fixture-drug'], syringe: { ...medications['fixture-drug'].syringe, presets: [2, 4] } } } };
    const oneTap = (d: Draft) => standsOn(OPEN_HOST, d, scenario).view!.drugs.find((t) => t.id === 'fixture-drug')!.presets;
    expect(oneTap(handWritten)).toEqual([]);
    const moved = withShelved(handWritten, whole(handWritten), 'fixture-drug', 'made-up-shelf', 'Made-up shelf');
    expect(oneTap(moved)).toEqual([2, 4]);
    const sourced = withSource(moved, 'fixture-drug', 'made-up/another source');
    expect(oneTap(sourced)).toEqual([2, 4]);
    expect((sourced.medications as Record<string, { syringe: unknown }>)['fixture-drug'].syringe).toEqual({ perMl: 3, presets: [2, 4], step: 1, color: '#123abc' });
  });

  it('is taken out with its place on its shelf, and a rule that waits for it is said first', () => {
    const { draft } = add(trayed, syringe, 'standard');
    const out = withoutMedication(draft, whole(draft), 'fixture-drug');
    expect(out).not.toHaveProperty('medications');
    expect(whole(out).shelves).toEqual(whole(trayed).shelves);
    expect(standsOn(OPEN_HOST, out, scenario).errors).toEqual([]);
    // One of two: the other stays as written.
    const two = add(draft, { ...syringe, label: 'Fixture two' });
    expect(Object.keys(withoutMedication(two.draft, whole(two.draft), 'fixture-drug').medications as object)).toEqual(['fixture-two']);
    // Not the case's own: nothing changes.
    expect(withoutMedication(draft, whole(draft), 'phenylephrine')).toBe(draft);
    // A rule of the case's waits for it: said before, and the check says so after.
    const ruled: Draft = { ...draft, actions: { 'administer-vasopressor': { done: { give: 'fixture-drug' } } } };
    expect(namedInRules(draft, 'fixture-drug')).toBe(false);
    expect(namedInRules(ruled, 'fixture-drug')).toBe(true);
    expect(standsOn(OPEN_HOST, ruled, scenario).errors).toEqual([]);
    expect(standsOn(OPEN_HOST, withoutMedication(ruled, whole(ruled), 'fixture-drug'), scenario).errors.length).toBeGreaterThan(0);
  });

  it('reads whatever a draft holds without throwing', () => {
    for (const medications of [undefined, null, 'text', [1], { a: null, b: 7, c: { label: 9, syringe: {}, bag: {} } }]) {
      const draft: Draft = { ...blank, medications };
      expect(() => ownMedications(draft)).not.toThrow();
      expect(() => withSource(draft, 'c', 'x')).not.toThrow();
      expect(() => withoutMedication(draft, undefined, 'c')).not.toThrow();
      expect(() => namedInRules(draft, 'c')).not.toThrow();
    }
    // In two containers at once is in none the form can name.
    expect(ownMedications({ medications: { c: { label: 'C', unit: 'mg', syringe: {}, bag: {} } } })[0]).toMatchObject({ kind: undefined, sourced: false });
    // With no file to read, a drug is still taken out of what the case writes.
    expect(withoutMedication({ ...blank, medications: { c: {} } }, undefined, 'c')).not.toHaveProperty('medications');
    expect(standing(blank, scenario, {}).file).toBeDefined();
  });
});
