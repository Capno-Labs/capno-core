import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILT_IN_SCENARIOS } from '../../scenarios/registry';
import { counted, strength } from '../../station/tablet';
import { trayShelves } from '../../station/tray';
import { BUILT_IN_CASES, BUILT_IN_LIBRARY, caseFor } from '../builtin';
import { withShelved } from '../case/author';
import { assembleCase, compileCase, learnerView, learnerViewSchema, libraryItemSchema, loadCase, type LearnerView, type LibraryItem } from '../case';
import { lintPack } from '../session';
import { at, learner, runSession } from '../testkit';

/**
 * The standard tray: five shelves of library items a case can `use`.
 *
 * What is held here is what a clinician would check. Each shelf holds the
 * list the tray is meant to hold, in its order. Each tile reads the
 * strength its source gives, and each dial stops where its source stops.
 * What is counted one at a time (a tablet, a unit of blood) reads what
 * one of it is, and one press of its stepper is one of it.
 * Each item has the route and the class written here. No item the tray
 * added has a dose one tap away, and on its shelves nothing has one: each
 * shelf is marked `manualOnly`. Every note names where its number comes
 * from. And the one bundled case with rules is what it was.
 *
 * A number written in this file is the tray's own, copied here on
 * purpose: a strength, a size, a step, a route, a class or a dial's top
 * that changes in the library fails here until the change is looked at
 * and written here too. Where each comes from is in docs/curriculum.md
 * ("Clinical sources for the standard tray").
 */

const WHOLE_TRAY = ['shelves/standard', 'shelves/emergency', 'shelves/other', 'shelves/fluids', 'shelves/pumps'];

/** The shelves the tray is meant to hold, in order: each thing by its id. */
const SHELVES = [
  { id: 'standard', tab: 'Standard', items: ['midazolam', 'fentanyl', 'propofol', 'lidocaine', 'rocuronium', 'succinylcholine', 'phenylephrine', 'ephedrine'] },
  {
    id: 'emergency',
    tab: 'Emergency',
    // Epinephrine is two syringes; norepinephrine is an infusion only, a dial among the tiles.
    items: [
      'epinephrine_10',
      'epinephrine_100',
      'norepinephrine_infusion',
      'vasopressin',
      'atropine',
      'glycopyrrolate',
      'calcium_chloride',
      'sodium_bicarbonate',
      'amiodarone',
      'esmolol',
      'dantrolene',
      'lipid_emulsion',
      'sugammadex',
      'naloxone',
      'insulin_dextrose',
      'magnesium_sulfate',
      'albuterol',
      'hydrocortisone',
    ],
  },
  {
    id: 'other',
    tab: 'Other',
    // The last two are tablets, counted one at a time.
    items: ['ketamine', 'ipratropium', 'diphenhydramine', 'tranexamic_acid', 'oxytocin', 'methylergonovine', 'carboprost', 'ondansetron', 'neostigmine', 'flumazenil', 'adenosine', 'aspirin', 'misoprostol'],
  },
  {
    id: 'fluids',
    tab: 'Fluids',
    // The two bags of fluid, then blood, counted in units.
    items: ['crystalloid', 'saline', 'red_cells', 'plasma', 'platelets'],
  },
  { id: 'pumps', tab: 'Pumps', items: ['epinephrine_infusion', 'nitroglycerin_infusion', 'esmolol_infusion', 'lipid_infusion', 'propofol_infusion'] },
] as const;

/** What each tile reads under its name, and each dial's range: the numbers of the tray, in one place. */
const READS: Record<string, string> = {
  midazolam: '1 mg/mL',
  fentanyl: '50 mcg/mL',
  propofol: '10 mg/mL',
  lidocaine: '20 mg/mL',
  rocuronium: '10 mg/mL',
  succinylcholine: '20 mg/mL',
  phenylephrine: '100 mcg/mL',
  ephedrine: '5 mg/mL',
  epinephrine_10: '10 mcg/mL',
  epinephrine_100: '100 mcg/mL',
  norepinephrine_infusion: '0 to 12 mcg/min by 1',
  vasopressin: '1 unit/mL',
  atropine: '0.4 mg/mL',
  glycopyrrolate: '0.2 mg/mL',
  calcium_chloride: '100 mg/mL',
  sodium_bicarbonate: '50 mEq/50 mL (1 mEq/mL)',
  amiodarone: '50 mg/mL',
  esmolol: '10 mg/mL',
  dantrolene: '20 mg vial + 60 mL sterile water',
  lipid_emulsion: '500 mL bag',
  sugammadex: '100 mg/mL',
  naloxone: '400 mcg/mL',
  insulin_dextrose: '100 units/mL',
  magnesium_sulfate: '2 g/50 mL (40 mg/mL)',
  albuterol: '90 mcg/puff',
  hydrocortisone: '100 mg in 2 mL when mixed',
  ketamine: '10 mg/mL',
  ipratropium: '17 mcg/puff',
  diphenhydramine: '50 mg/mL',
  tranexamic_acid: '100 mg/mL',
  // No source of a kind the tray takes gives one strength for the bag: none is shown.
  oxytocin: 'bag',
  methylergonovine: '0.2 mg/mL',
  carboprost: '250 mcg/mL',
  ondansetron: '2 mg/mL',
  neostigmine: '1 mg/mL',
  flumazenil: '0.1 mg/mL',
  adenosine: '3 mg/mL',
  aspirin: '325 mg tablet',
  misoprostol: '200 mcg tablet',
  crystalloid: 'bag',
  saline: '1,000 mL bag',
  // No source of a kind the tray takes gives a unit of blood a volume or a strength: the tile reads what one press gives.
  red_cells: '1 unit',
  plasma: '1 unit',
  platelets: '1 unit',
  epinephrine_infusion: '0 to 10 mcg/min by 1',
  nitroglycerin_infusion: '0 to 640 mcg/min by 5',
  esmolol_infusion: '0 to 300 mcg/kg/min by 50',
  lipid_infusion: '0 to 0.25 mL/kg/min by 0.25',
  propofol_infusion: '0 to 200 mcg/kg/min by 25',
};

/** The barrel each syringe is drawn with, in mL. One that is not here has no size: no source gives one. */
const SIZES: Record<string, number> = {
  midazolam: 2,
  fentanyl: 5,
  propofol: 20,
  lidocaine: 5,
  rocuronium: 10,
  succinylcholine: 10,
  phenylephrine: 10,
  ephedrine: 10,
  epinephrine_100: 10,
  glycopyrrolate: 2,
  calcium_chloride: 10,
  amiodarone: 3,
  esmolol: 10,
  sugammadex: 2,
  naloxone: 1,
  ketamine: 10,
  diphenhydramine: 1,
  tranexamic_acid: 10,
  methylergonovine: 1,
  carboprost: 1,
  ondansetron: 2,
  neostigmine: 5,
  flumazenil: 10,
  adenosine: 4,
};

/**
 * How each drug, each bag and each thing counted one at a time is given:
 * its route (`none` where the library writes none), its class (what a
 * rule's `giveClass` matches), and what one press of its stepper adds, in
 * the unit it is counted in. A press is the tray's own and not a dose.
 */
const GIVEN: Record<string, readonly [route: string, drugClass: string, press: string]> = {
  midazolam: ['iv', 'benzodiazepine', '0.5 mg'],
  fentanyl: ['iv', 'opioid', '25 mcg'],
  propofol: ['iv', 'induction', '10 mg'],
  lidocaine: ['iv', 'local-anesthetic', '10 mg'],
  rocuronium: ['iv', 'relaxant', '10 mg'],
  succinylcholine: ['iv', 'relaxant', '20 mg'],
  phenylephrine: ['iv', 'vasopressor', '50 mcg'],
  ephedrine: ['iv', 'vasopressor', '5 mg'],
  epinephrine_10: ['iv', 'vasopressor', '10 mcg'],
  epinephrine_100: ['iv', 'vasopressor', '50 mcg'],
  vasopressin: ['iv', 'vasopressor', '1 units'],
  atropine: ['iv', 'anticholinergic', '0.1 mg'],
  glycopyrrolate: ['iv', 'anticholinergic', '0.1 mg'],
  calcium_chloride: ['iv', 'calcium', '100 mg'],
  sodium_bicarbonate: ['iv', 'buffer', '50 mL'],
  amiodarone: ['iv', 'antiarrhythmic', '50 mg'],
  esmolol: ['iv', 'beta-blocker', '10 mg'],
  // One vial of the powder, by what the vial holds.
  dantrolene: ['iv', 'dantrolene', '20 mg'],
  lipid_emulsion: ['iv', 'lipid', '10 mL'],
  sugammadex: ['iv', 'relaxant-reversal', '10 mg'],
  naloxone: ['iv', 'opioid-antagonist', '20 mcg'],
  insulin_dextrose: ['iv', 'insulin', '1 units'],
  // The premixed bag, given whole, by what it holds.
  magnesium_sulfate: ['iv', 'magnesium', '2 g'],
  albuterol: ['inhaled', 'beta-agonist', '90 mcg'],
  hydrocortisone: ['iv', 'corticosteroid', '100 mg'],
  ketamine: ['iv', 'induction', '10 mg'],
  ipratropium: ['inhaled', 'inhaled-anticholinergic', '17 mcg'],
  diphenhydramine: ['iv', 'antihistamine', '5 mg'],
  tranexamic_acid: ['iv', 'antifibrinolytic', '100 mg'],
  oxytocin: ['iv', 'oxytocic', '250 mL'],
  methylergonovine: ['im', 'ergot-alkaloid', '0.2 mg'],
  carboprost: ['im', 'prostaglandin', '250 mcg'],
  ondansetron: ['iv', 'antiemetic', '1 mg'],
  neostigmine: ['iv', 'relaxant-reversal', '0.5 mg'],
  flumazenil: ['iv', 'benzodiazepine-antagonist', '0.1 mg'],
  adenosine: ['iv', 'antiarrhythmic', '3 mg'],
  // A tablet is taken by mouth, a route the case format does not have.
  aspirin: ['other', 'antiplatelet', '325 mg'],
  misoprostol: ['other', 'misoprostol', '200 mcg'],
  crystalloid: ['iv', 'crystalloid', '250 mL'],
  saline: ['iv', 'crystalloid', '250 mL'],
  // The bundled scenario names no route for blood in a word the format has.
  red_cells: ['none', 'blood-product', '1 units'],
  plasma: ['none', 'blood-product', '1 units'],
  platelets: ['none', 'blood-product', '1 units'],
};

/** What is counted one container at a time, and never drawn up or hung: its id and what one container holds. */
const COUNTED: Record<string, string> = {
  dantrolene: '20 mg',
  magnesium_sulfate: '2 g',
  hydrocortisone: '100 mg',
  aspirin: '325 mg',
  misoprostol: '200 mcg',
  red_cells: '1 unit',
  plasma: '1 unit',
  platelets: '1 unit',
};

/** The marker colour of each dial that has one: its drug's class colour. A dial that is not here has none. */
const MARKERS: Record<string, string> = { norepinephrine_infusion: '#cfa9ea', epinephrine_infusion: '#cfa9ea', propofol_infusion: '#ffe24a' };

/**
 * The six medications the library had before the tray, each as it was:
 * every number, the amounts one tap away included. They are the bundled
 * induction case's, and that case must compile to what it did.
 */
const AS_THEY_WERE = {
  'medications/propofol': { propofol: { label: 'Propofol', class: 'induction', unit: 'mg', route: 'iv', syringe: { perMl: 10, presets: [], step: 10, sizeMl: 20, color: '#ffe24a' } } },
  'medications/fentanyl': { fentanyl: { label: 'Fentanyl', class: 'opioid', unit: 'mcg', route: 'iv', syringe: { perMl: 50, presets: [], step: 25, sizeMl: 5, color: '#7cc0f2' } } },
  'medications/rocuronium': { rocuronium: { label: 'Rocuronium', class: 'relaxant', unit: 'mg', route: 'iv', syringe: { perMl: 10, presets: [], step: 10, sizeMl: 10, color: '#ff7466' } } },
  'medications/phenylephrine': { phenylephrine: { label: 'Phenylephrine', class: 'vasopressor', unit: 'mcg', route: 'iv', syringe: { perMl: 100, presets: [100], step: 50, sizeMl: 10, color: '#cfa9ea' } } },
  'medications/ephedrine': { ephedrine: { label: 'Ephedrine', class: 'vasopressor', unit: 'mg', route: 'iv', syringe: { perMl: 5, presets: [5, 10], step: 5, sizeMl: 10, color: '#cfa9ea' } } },
  'medications/crystalloid': { crystalloid: { label: "Lactated Ringer's", class: 'crystalloid', unit: 'mL', route: 'iv', bag: { presets: [250, 500], step: 250 } } },
} as const;

/**
 * Each of those six notes as it read before the tray, by its sha256. A
 * note of theirs may gain a citation of its label after what it said, and
 * nothing in what it said may change.
 */
const NOTES_AS_THEY_WERE: Record<keyof typeof AS_THEY_WERE, string> = {
  'medications/propofol': '1feda6b712e446e83a02c7f240cc91585be06278bd5b674498493406f20b1f94',
  'medications/fentanyl': '80740ca407da79b814e360cdadca33983e15f669afb2bf584b3bbe427fdf4a71',
  'medications/rocuronium': '99880676d5bbbe471a391b147110a1aa48bf177c526282e33bb60f95a9eb8706',
  'medications/phenylephrine': '221fe8cc3bc7342aae0eb0e9e5d5b131ecae0ec1cd249b6c6d0e7a759c3ee9bd',
  'medications/ephedrine': '8ecfc58b5d2790c40766e44a94c6ee0ced4f9db0da33f39efd87efbe00bde261',
  'medications/crystalloid': '576ba17b276a3da34ec447688c7321a91e6f9f839de0e9cfed1e7fdadcb263d3',
};

/** The screen colour of each class that has one. A class that is not here is drawn white. */
const CLASS_COLOUR: Record<string, string> = {
  benzodiazepine: '#ffa64d',
  'benzodiazepine-antagonist': '#ffa64d',
  induction: '#ffe24a',
  relaxant: '#ff7466',
  'relaxant-reversal': '#ff7466',
  opioid: '#7cc0f2',
  'opioid-antagonist': '#7cc0f2',
  vasopressor: '#cfa9ea',
  anticholinergic: '#a3d977',
  'local-anesthetic': '#b8b3a9',
  antiemetic: '#f4c08b',
};
const WHITE = '#ffffff';
/** The classes whose labels are striped: what reverses or opposes another class. */
const STRIPED = ['relaxant-reversal', 'opioid-antagonist', 'benzodiazepine-antagonist'];
/** The two drugs whose names stand on a black bar. */
const BARRED = ['succinylcholine', 'epinephrine_10', 'epinephrine_100'];

const item = (id: string): LibraryItem => {
  const parsed = libraryItemSchema.safeParse(BUILT_IN_LIBRARY[id]);
  if (!parsed.success) throw new Error(`${id}: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
  return parsed.data;
};
const ids = Object.keys(BUILT_IN_LIBRARY);
const medicationItems = ids.filter((id) => id.startsWith('medications/'));
const pumpItems = ids.filter((id) => id.startsWith('pumps/'));
const shelfItems = ids.filter((id) => id.startsWith('shelves/'));
const newItems = [...medicationItems.filter((id) => !(id in AS_THEY_WERE)), ...pumpItems];
/** Which library item brings each medication and each control of a pump. */
const bringer = new Map<string, string[]>();
for (const id of [...medicationItems, ...pumpItems]) {
  for (const thing of [...Object.keys(item(id).medications), ...Object.keys(item(id).machine)]) bringer.set(thing, [...(bringer.get(thing) ?? []), id]);
}

const scenarios = join(__dirname, '..', '..', '..', 'scenarios');
const scenarioText = readdirSync(scenarios)
  .filter((name) => name.endsWith('.json'))
  .map((name) => JSON.stringify(JSON.parse(readFileSync(join(scenarios, name), 'utf8'))));
const sha256Of = (text: string) => createHash('sha256').update(text).digest('hex');
const DAILYMED = /https:\/\/dailymed\.nlm\.nih\.gov\/dailymed\/drugInfo\.cfm\?setid=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** A case that is the whole tray and nothing else, on a bundled scenario. */
const trayOn = (scenarioId: string, use: readonly string[] = WHOLE_TRAY) => {
  const scenario = BUILT_IN_SCENARIOS.find((s) => s.id === scenarioId);
  if (!scenario) throw new Error(`no bundled scenario "${scenarioId}"`);
  const compiled = compileCase({ id: 'tray-fixture', version: '0.0.1', scenario: scenario.id, patient: 'scripted', use }, scenario, { library: BUILT_IN_LIBRARY });
  if (!compiled.ok) throw new Error(compiled.errors.join('; '));
  const loaded = loadCase(compiled.case);
  if (!loaded.ok) throw new Error(loaded.errors.join('; '));
  // Parsed as it will be sent: a key the view does not list is dropped here.
  return { ...loaded.loaded, view: learnerViewSchema.parse(learnerView(loaded.loaded.pack, loaded.loaded.layout)) };
};
const whole = trayOn('induction-hypotension');
const reads = (view: LearnerView): Record<string, string> =>
  Object.fromEntries([
    ...view.drugs.map((drug) => [drug.id, strength(drug)]),
    ...view.fluids.map((fluid) => [fluid.id, fluid.strength ?? 'bag']),
    // What is counted reads its own words, or with none what one press gives.
    ...(view.counted ?? []).map((one) => [one.id, one.strength ?? counted(one.step, one.unit)]),
    ...view.controls.map((control) => [control.id, `${control.min} to ${control.max} ${control.unit} by ${control.step}`]),
  ]);

describe('the standard tray, as the library holds it', () => {
  it('is five shelf items, each bringing one shelf under its tab’s name, with exactly the list it is meant to hold, in order', () => {
    expect(shelfItems).toEqual(WHOLE_TRAY);
    for (const [i, meant] of SHELVES.entries()) {
      const { shelves } = item(WHOLE_TRAY[i]);
      expect(shelves.map(({ id, label, items }) => ({ id, label, items }))).toEqual([{ id: meant.id, label: meant.tab, items: [...meant.items] }]);
    }
    // 8, 18, 13, 5 and 5: forty-nine things.
    expect(SHELVES.map((meant) => meant.items.length)).toEqual([8, 18, 13, 5, 5]);
  });

  it('has every thing on a shelf in the library once, and on exactly one shelf', () => {
    const shelved = SHELVES.flatMap((meant) => meant.items as readonly string[]);
    expect(new Set(shelved).size).toBe(shelved.length);
    // Each is brought by one library item, and every medication and pump of the library is on a shelf.
    for (const thing of shelved) expect(bringer.get(thing), thing).toHaveLength(1);
    expect([...bringer.keys()].sort()).toEqual([...shelved].sort());
    // The two tablets end the Other shelf, and blood ends the Fluids shelf after the two bags.
    expect(SHELVES[2].items.slice(-2)).toEqual(['aspirin', 'misoprostol']);
    expect(SHELVES[3].items).toEqual(['crystalloid', 'saline', 'red_cells', 'plasma', 'platelets']);
  });

  it('has each shelf item use what is on its shelf and nothing else, so a shelf can be used by itself', () => {
    for (const [i, meant] of SHELVES.entries()) {
      const shelf = item(WHOLE_TRAY[i]);
      expect(shelf.use, WHOLE_TRAY[i]).toEqual(meant.items.map((thing) => bringer.get(thing)![0]));
      // A shelf item is a shelf and what it uses: it holds no medication, control or rule of its own.
      const { label: _label, note: _note, use: _use, shelves: _shelves, ...rest } = shelf;
      expect(Object.values(rest).every((part) => Object.keys(part as object).length === 0), WHOLE_TRAY[i]).toBe(true);
    }
    for (const [i, meant] of SHELVES.entries()) {
      const alone = trayOn('induction-hypotension', [WHOLE_TRAY[i]]);
      expect(alone.view.shelves).toStrictEqual([{ label: meant.tab, items: [...meant.items] }]);
    }
  });

  it('offers no dose one tap away on any item it adds, and no rule, event or mark on any item at all', () => {
    for (const id of newItems) {
      for (const medication of Object.values(item(id).medications)) expect((medication.syringe ?? medication.bag ?? medication.counted)!.presets, id).toEqual([]);
    }
    for (const id of [...newItems, ...shelfItems]) {
      const { topics, statements, named, phases, actions, events, copies, ends, steps, findings, cast } = item(id);
      for (const part of [topics, statements, named, phases, actions, events, copies, ends, steps, findings, cast]) expect(Object.keys(part), id).toEqual([]);
    }
    // On the whole tray nothing has an amount one tap away: every shelf of it is dosed by hand.
    expect(oneTap(whole.view)).toEqual({});
  });

  it('has each infusion as a dial and nothing more: off at the start, no effect on the engine, a marker only in its class’s colour', () => {
    // An infusion starts off, and its lowest setting is off.
    for (const control of whole.view.controls) expect([control.min, control.initial], control.id).toEqual([0, 0]);
    // A dial of the tray is a setting and nothing else: none works a part of the engine, as the cuff's interval does.
    const dials = pumpItems.flatMap((id) => Object.entries(item(id).machine));
    expect(dials).toHaveLength(6);
    for (const [id, dial] of dials) expect(dial.effect, id).toBeUndefined();
    // A dial's marker has its drug's class colour where the class has one that is not striped, and no marker where not.
    expect(Object.fromEntries(whole.view.controls.flatMap((control) => (control.dot === undefined ? [] : [[control.id, control.dot]])))).toEqual(MARKERS);
  });

  it('gives each drug, bag and counted thing by the route, in the class and by the press written here', () => {
    const medications = Object.fromEntries(medicationItems.flatMap((id) => Object.entries(item(id).medications)));
    expect(Object.fromEntries(Object.entries(medications).map(([id, m]) => [id, [m.route ?? 'none', m.class, `${(m.syringe ?? m.bag ?? m.counted)!.step} ${m.unit}`]]))).toEqual(GIVEN);
    // All but nine are given into a vein: two inhaled, two into a muscle, two tablets with no route the format has, and blood with none written.
    expect(Object.entries(GIVEN).flatMap(([id, [route]]) => (route === 'iv' ? [] : [`${id} ${route}`]))).toEqual([
      'albuterol inhaled',
      'ipratropium inhaled',
      'methylergonovine im',
      'carboprost im',
      'aspirin other',
      'misoprostol other',
      'red_cells none',
      'plasma none',
      'platelets none',
    ]);
    // A medication is in one container: a syringe, a bag, or counted one at a time.
    for (const [id, m] of Object.entries(medications)) expect([m.syringe, m.bag, m.counted].filter((held) => held !== undefined), id).toHaveLength(1);
    // What is counted is counted in a mass or in units, one container a press, and the view says the same.
    expect(Object.fromEntries(Object.entries(medications).flatMap(([id, m]) => (m.counted ? [[id, counted(m.counted.step, m.unit)]] : [])))).toEqual(COUNTED);
    expect(Object.fromEntries(whole.view.counted!.map((one) => [one.id, counted(one.step, one.unit)]))).toEqual(COUNTED);
    // A press is a share of a millilitre of the syringe that a learner can read on its barrel, or one puff.
    for (const drug of whole.view.drugs) {
      const perPress = drug.step / drug.perMl;
      expect([1, 0.5, 0.25, 0.1, 0.05, 0.01].some((share) => Math.abs(perPress - share) < 1e-9), `${drug.id}: ${perPress} ${drug.per ?? 'mL'} a press`).toBe(true);
      if (drug.per) expect(perPress, drug.id).toBe(1);
    }
  });

  it('keeps the six medications the library already had exactly as they were, under the ids they had', () => {
    for (const [id, medications] of Object.entries(AS_THEY_WERE)) expect(item(id).medications, id).toStrictEqual(medications);
    expect(ids.slice(0, 6)).toEqual(Object.keys(AS_THEY_WERE));
    // Each of their notes says what it said, to the letter, and then cites its label: once, and after everything else.
    for (const [id, was] of Object.entries(NOTES_AS_THEY_WERE)) {
      const [said, ...cited] = (item(id).note ?? '').split(' Label: ');
      expect(sha256Of(said), id).toBe(was);
      expect(cited, id).toHaveLength(1);
      expect(cited[0].match(DAILYMED), id).toHaveLength(1);
    }
  });

  it('names a source in every note: a label on DailyMed by its link, or a bundled scenario in its own words', () => {
    for (const id of newItems) {
      const note = item(id).note ?? '';
      const links = note.match(DAILYMED) ?? [];
      const quoted = [...note.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
      expect(links.length + quoted.length, `${id} names no source`).toBeGreaterThan(0);
      // Whatever a note quotes is a bundled scenario's own words, to the letter.
      for (const words of quoted) expect(scenarioText.some((text) => text.includes(JSON.stringify(words).slice(1, -1))), `${id} quotes "${words}"`).toBe(true);
      // And a note that says "DailyMed" gives the link with it.
      expect(note.split('DailyMed').length - 1, id).toBe(links.length);
    }
    // Each of the six older notes gained the link to its label.
    for (const id of Object.keys(AS_THEY_WERE)) expect((item(id).note ?? '').match(DAILYMED), id).toHaveLength(1);
    // A note says what its numbers are and are not: none of them is a dose.
    for (const id of newItems) expect(item(id).note, id).toMatch(/not a dose|not a recommended dose/);
  });

  it('colours a label by its drug’s class, stripes what reverses or opposes another class, and bars two names', () => {
    const syringes = medicationItems.flatMap((id) => Object.entries(item(id).medications)).flatMap(([id, m]) => (m.syringe ? [{ id, class: m.class, ...m.syringe }] : []));
    expect(syringes).toHaveLength(30);
    for (const s of syringes) {
      expect(s.color, s.id).toBe(CLASS_COLOUR[s.class] ?? WHITE);
      expect(s.marking, s.id).toBe(STRIPED.includes(s.class) ? 'stripes' : BARRED.includes(s.id) ? 'bar' : undefined);
    }
    expect(syringes.filter((s) => s.marking === 'stripes').map((s) => s.id)).toEqual(['sugammadex', 'naloxone', 'neostigmine', 'flumazenil']);
    expect(syringes.filter((s) => s.marking === 'bar').map((s) => s.id).sort()).toEqual([...BARRED].sort());
    // Nine screen colours in all: the eight classes' and white.
    expect(new Set(syringes.map((s) => s.color)).size).toBe(9);
    // One word, or a hyphenated pair, for each class: what a rule's `giveClass` can match.
    const classes = [...new Set(medicationItems.flatMap((id) => Object.values(item(id).medications).map((m) => m.class)))].sort();
    expect(classes).toEqual([
      'antiarrhythmic',
      'anticholinergic',
      'antiemetic',
      'antifibrinolytic',
      'antihistamine',
      'antiplatelet',
      'benzodiazepine',
      'benzodiazepine-antagonist',
      'beta-agonist',
      'beta-blocker',
      'blood-product',
      'buffer',
      'calcium',
      'corticosteroid',
      'crystalloid',
      'dantrolene',
      'ergot-alkaloid',
      'induction',
      'inhaled-anticholinergic',
      'insulin',
      'lipid',
      'local-anesthetic',
      'magnesium',
      'misoprostol',
      'opioid',
      'opioid-antagonist',
      'oxytocic',
      'prostaglandin',
      'relaxant',
      'relaxant-reversal',
      'vasopressor',
    ]);
  });
});

/** What a view offers one tap away: each thing that has any, with its amounts. */
const oneTap = (view: LearnerView): Record<string, number[]> =>
  Object.fromEntries([...view.drugs, ...view.fluids, ...(view.counted ?? [])].filter((entry) => entry.presets.length > 0).map((entry) => [entry.id, entry.presets]));

describe('the tray’s shelves, dosed by hand', () => {
  const scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension')!;
  const bundled = BUILT_IN_CASES[scenario.id] as { use: string[] };
  const THREE = { phenylephrine: [100], ephedrine: [5, 10], crystalloid: [250, 500] };
  /** A FIXTURE: a made-up case on a bundled scenario, compiled and read as a station is sent it. */
  const made = (own: Record<string, unknown>, library: Record<string, unknown> = BUILT_IN_LIBRARY) => {
    const raw = { id: 'tray-fixture', version: '0.0.1', scenario: scenario.id, patient: 'scripted', ...own };
    const compiled = compileCase(raw, scenario, { library });
    if (!compiled.ok) throw new Error(compiled.errors.join('; '));
    const loaded = loadCase(compiled.case);
    if (!loaded.ok) throw new Error(loaded.errors.join('; '));
    const assembled = assembleCase(raw, library);
    if (!assembled.ok) throw new Error(assembled.errors.join('; '));
    return { ...loaded.loaded, compiled: compiled.case, file: assembled.file, view: learnerViewSchema.parse(learnerView(loaded.loaded.pack, loaded.loaded.layout)) };
  };
  /** The library as it was before a shelf could be marked: the same items, no shelf marked. */
  const unmarked = Object.fromEntries(
    Object.entries(BUILT_IN_LIBRARY).map(([id, entry]) => {
      const shelves = (entry as { shelves?: Record<string, unknown>[] }).shelves;
      return [id, shelves ? { ...(entry as object), shelves: shelves.map(({ manualOnly: _manualOnly, ...shelf }) => shelf) } : entry];
    }),
  );

  it('marks each of the five shelves, and nothing else in the library', () => {
    for (const id of shelfItems) expect(item(id).shelves.map((shelf) => shelf.manualOnly), id).toEqual([true]);
    expect(ids.filter((id) => item(id).shelves.length > 0)).toEqual(shelfItems);
  });

  it('offers nothing one tap away whichever is named first, the shelves or the item that also brings the three', () => {
    const problem = 'problems/hypotension-after-induction';
    for (const use of [[...WHOLE_TRAY, problem], [problem, ...WHOLE_TRAY], ['shelves/fluids', problem, 'shelves/standard'], [...bundled.use, ...WHOLE_TRAY], [...WHOLE_TRAY, ...bundled.use]]) {
      expect(oneTap(made({ ...(use.some((id) => bundled.use.includes(id) && id !== problem) ? bundled : {}), id: 'tray-fixture', version: '0.0.1', use }).view), use.join(' ')).toEqual({});
    }
    // One shelf by itself decides for what is on it and for nothing else.
    expect(oneTap(made({ use: ['shelves/standard', problem] }).view)).toEqual({ crystalloid: [250, 500] });
    expect(oneTap(made({ use: [problem, 'shelves/fluids'] }).view)).toEqual({ phenylephrine: [100], ephedrine: [5, 10] });
  });

  it('leaves a case that uses none of the shelves what it was: the bundled case and the three taken one by one', () => {
    expect(oneTap(caseFor(scenario)!.view)).toEqual(THREE);
    expect(oneTap(made({ use: ['medications/phenylephrine', 'medications/ephedrine', 'medications/crystalloid'] }).view)).toEqual(THREE);
  });

  it('changes how the tray is drawn and nothing else: the medications as written, the rules, the pack and the shelves sent are the same with the mark and without', () => {
    for (const use of [WHOLE_TRAY, [...bundled.use, ...WHOLE_TRAY]]) {
      const own = use === WHOLE_TRAY ? { use } : { ...bundled, id: 'tray-fixture', version: '0.0.1', use };
      const now = made(own);
      const before = made(own, unmarked);
      // The medications of the case whole are word for word what the library wrote, the three with their amounts.
      expect(now.file.medications).toStrictEqual(before.file.medications);
      expect(now.file.medications.phenylephrine.syringe!.presets).toEqual([100]);
      expect(now.file.medications.crystalloid.bag!.presets).toEqual([250, 500]);
      // What a session runs from, marks by and replays against.
      expect(JSON.stringify(now.pack)).toBe(JSON.stringify(before.pack));
      // What a station is sent differs in the amounts one tap away and in nothing else: no word of the mark goes.
      expect(oneTap(before.view)).toEqual(THREE);
      const bare = (view: LearnerView) => JSON.stringify(view, (key, value) => (key === 'presets' ? [] : value));
      expect(bare(now.view)).toBe(bare(before.view));
      expect(JSON.stringify(now.view)).not.toMatch(/manual/i);
      expect(JSON.stringify(now.compiled)).not.toMatch(/manual/i);
    }
  });

  it('takes the same amounts as it did, the ones that were a tap away among them: the same inputs give the same record', () => {
    const own = { ...bundled, id: 'tray-fixture', version: '0.0.1', use: [...bundled.use, ...WHOLE_TRAY] };
    const give = learner(at(5, { type: 'give', item: 'phenylephrine', amount: 100, unit: 'mcg' }), at(10, { type: 'give', item: 'crystalloid', amount: 500, unit: 'mL' }));
    const now = runSession({ pack: made(own).pack, learner: give(), maxSec: 30 });
    const before = runSession({ pack: made(own, unmarked).pack, learner: give(), maxSec: 30 });
    expect(now.outs.filter((out) => out.type === 'refused')).toEqual([]);
    expect(JSON.stringify(now.archive)).toBe(JSON.stringify(before.archive));
  });

  it('keeps a tray of a case’s own as written: its shelves are not marked, and what is on them offers what the case wrote', () => {
    // MADE UP to show the shape: a drug that is no drug, with amounts that mean nothing.
    const own = { fixture_drug: { label: 'Fixture drug', class: 'fixture', unit: 'mg', syringe: { perMl: 1, presets: [2, 4], step: 1, color: '#123abc' } } };
    const custom = made({ use: ['medications/phenylephrine'], medications: own, shelves: [{ id: 'made-up-shelf', label: 'Made up', items: ['fixture_drug', 'phenylephrine'] }] });
    expect(oneTap(custom.view)).toEqual({ fixture_drug: [2, 4], phenylephrine: [100] });
    // Beside the standard tray too: a shelf of the case's own, under its own id, is the case's.
    const beside = made({ use: WHOLE_TRAY, medications: own, shelves: [{ id: 'made-up-shelf', label: 'Made up', items: ['fixture_drug'] }] });
    expect(oneTap(beside.view)).toEqual({ fixture_drug: [2, 4] });
    // And a case may mark a shelf of its own.
    const marked = made({ medications: own, shelves: [{ id: 'made-up-shelf', label: 'Made up', items: ['fixture_drug'], manualOnly: true }] });
    expect(oneTap(marked.view)).toEqual({});
    expect(marked.file.medications.fixture_drug.syringe!.presets).toEqual([2, 4]);
  });

  it('stays marked when a case restates one of the shelves: a saved case that added to a shelf or renamed it has no amounts back on it', () => {
    const standard = SHELVES[0];
    // As the editor wrote it before a shelf could be marked: the shelf whole, with no word of the mark.
    const restated = made({ use: [...WHOLE_TRAY, 'problems/hypotension-after-induction'], shelves: [{ id: standard.id, label: 'Renamed', items: [...standard.items] }] });
    expect(restated.view.shelves![0]).toEqual({ label: 'Renamed', items: [...standard.items] });
    expect(oneTap(restated.view)).toEqual({});
    // A drug of the case's own put on that shelf is dosed by hand there too, and keeps what it wrote off it.
    // MADE UP to show the shape: a drug that is no drug, with amounts that mean nothing.
    const own = { fixture_drug: { label: 'Fixture drug', class: 'fixture', unit: 'mg', syringe: { perMl: 1, presets: [2, 4], step: 1, color: '#123abc' } } };
    const added = made({ use: WHOLE_TRAY, medications: own, shelves: [{ id: standard.id, label: standard.tab, items: [...standard.items, 'fixture_drug'] }] });
    expect(oneTap(added.view)).toEqual({});
    expect(oneTap(made({ use: WHOLE_TRAY, medications: own }).view)).toEqual({ fixture_drug: [2, 4] });
  });

  it('is not copied into a case when the editor moves a thing onto one of the shelves, and still holds; a mark the case wrote is kept', () => {
    // MADE UP to show the shape, as above.
    const own = { fixture_drug: { label: 'Fixture drug', class: 'fixture', unit: 'mg', syringe: { perMl: 1, presets: [2, 4], step: 1, color: '#123abc' } } };
    const draft = { id: 'tray-fixture', version: '0.0.1', scenario: scenario.id, patient: 'scripted', use: WHOLE_TRAY, medications: own };
    const moved = withShelved(draft, made(draft).file, 'fixture_drug', 'standard');
    expect(JSON.stringify(moved)).not.toMatch(/manualOnly/);
    expect((moved.shelves as { id: string }[]).map((shelf) => shelf.id)).toEqual(['standard']);
    expect(oneTap(made(moved).view)).toEqual({});
    const mine = { ...draft, use: [], shelves: [{ id: 'made-up-shelf', label: 'Made up', items: ['fixture_drug'], manualOnly: true }], medications: { ...own, fixture_two: { ...own.fixture_drug, label: 'Fixture two' } } };
    const kept = withShelved(mine, made(mine).file, 'fixture_two', 'made-up-shelf');
    expect(kept.shelves).toEqual([{ id: 'made-up-shelf', label: 'Made up', items: ['fixture_drug', 'fixture_two'], manualOnly: true }]);
  });

  it('is written true or left out, and any other word is refused in words', () => {
    for (const word of [false, 'yes', 1, null]) {
      const parsed = libraryItemSchema.safeParse({ label: 'Made up', shelves: [{ id: 'made-up-shelf', label: 'Made up', items: ['fixture_drug'], manualOnly: word }] });
      expect(parsed.success ? [] : parsed.error.issues.map((issue) => issue.message), String(word)).toEqual(['a shelf\'s "manualOnly" is written true or left out']);
    }
  });
});

describe('a case that uses the whole tray', () => {
  it.each(BUILT_IN_SCENARIOS.map((s) => s.id))('compiles and loads on %s, with nothing for the lint to say', (scenarioId) => {
    const { pack, view } = trayOn(scenarioId);
    expect(lintPack(pack).problems).toEqual([]);
    expect([view.drugs.length, view.fluids.length, view.controls.length, view.counted!.length]).toEqual([30, 5, 6, 8]);
  });

  it('is sent to a learner station as five shelves, each with its tab’s name and its things in order, and neither a shelf’s id nor any note', () => {
    expect(whole.view.shelves).toStrictEqual(SHELVES.map((meant) => ({ label: meant.tab, items: [...meant.items] })));
    const sent = JSON.stringify(whole.view);
    expect(sent).not.toMatch(/"note"|DailyMed|dailymed|tray's own step|"use"|shelves\//);
    for (const meant of SHELVES) expect(sent).not.toContain(`"id":"${meant.id}"`);
    // It is drawn as five tabs, and no sixth for what is on no shelf: everything is on one.
    const tabs = trayShelves(whole.view)!;
    expect(tabs.map((tab) => [tab.id, tab.label, tab.items.map((thing) => thing.id)])).toEqual(SHELVES.map((meant, i) => [`shelf-${i + 1}`, meant.tab, [...meant.items]]));
    // Norepinephrine is a dial on the Emergency shelf, and every pump is a dial on its own.
    expect(tabs.flatMap((tab) => tab.items.filter((thing) => thing.kind === 'control').map((thing) => `${tab.label}: ${thing.id}`))).toEqual([
      'Emergency: norepinephrine_infusion',
      'Pumps: epinephrine_infusion',
      'Pumps: nitroglycerin_infusion',
      'Pumps: esmolol_infusion',
      'Pumps: lipid_infusion',
      'Pumps: propofol_infusion',
    ]);
  });

  it('reads on each tile the strength its source gives, and stops each dial where its source stops', () => {
    expect(reads(whole.view)).toEqual(READS);
    expect(Object.fromEntries(whole.view.drugs.flatMap((drug) => (drug.sizeMl === undefined ? [] : [[drug.id, drug.sizeMl]])))).toEqual(SIZES);
    // Something counted per puff has no barrel, and the four syringes no source sizes have none either.
    expect(whole.view.drugs.filter((drug) => drug.sizeMl === undefined).map((drug) => `${drug.id}${drug.per ? ` per ${drug.per}` : ''}`)).toEqual([
      'epinephrine_10',
      'vasopressin',
      'atropine',
      'insulin_dextrose',
      'albuterol per puff',
      'ipratropium per puff',
    ]);
    // A name is what a learner reads and what the log writes: no two are the same.
    const names = [...whole.view.drugs, ...whole.view.fluids, ...whole.view.counted!, ...whole.view.controls].map((entry) => entry.label);
    expect(new Set(names).size).toBe(names.length);
  });

  it('is sent each syringe’s marking with the rest of the syringe, and none where the library gives none', () => {
    const marked = Object.fromEntries(whole.view.drugs.flatMap((drug) => (drug.marking ? [[drug.id, drug.marking]] : [])));
    expect(marked).toEqual({ succinylcholine: 'bar', epinephrine_10: 'bar', epinephrine_100: 'bar', sugammadex: 'stripes', naloxone: 'stripes', neostigmine: 'stripes', flumazenil: 'stripes' });
    expect(whole.view.drugs.filter((drug) => 'marking' in drug)).toHaveLength(7);
  });

  it('sits beside a case’s own rules: the bundled case with the whole tray added still compiles and loads, its rules the same', () => {
    const scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension')!;
    const bundled = BUILT_IN_CASES[scenario.id] as { use: string[] };
    const both = compileCase({ ...bundled, use: [...bundled.use, ...WHOLE_TRAY] }, scenario, { library: BUILT_IN_LIBRARY });
    if (!both.ok) throw new Error(both.errors.join('; '));
    const loaded = loadCase(both.case);
    expect(loaded.ok ? [] : loaded.errors).toEqual([]);
    if (loaded.ok) expect(loaded.loaded.pack.director).toEqual(caseFor(scenario)!.pack.director);
  });
});

describe('what a case can say of the tray', () => {
  const scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension')!;
  /** A FIXTURE: the whole tray with a made-up case's own parts. Its rules mark nothing: each writes a made-up line in the log. */
  const withTray = (own: Record<string, unknown>) => {
    const compiled = compileCase({ id: 'tray-fixture', version: '0.0.1', scenario: scenario.id, patient: 'scripted', use: WHOLE_TRAY, ...own }, scenario, { library: BUILT_IN_LIBRARY });
    if (!compiled.ok) throw new Error(compiled.errors.join('; '));
    const loaded = loadCase(compiled.case);
    if (!loaded.ok) throw new Error(loaded.errors.join('; '));
    return { ...loaded.loaded, view: learnerViewSchema.parse(learnerView(loaded.loaded.pack, loaded.loaded.layout)) };
  };

  it('uses one drug or one infusion without its shelf: the drug is on the tray’s one list, the infusion with the machine', () => {
    const one = trayOn(scenario.id, ['medications/naloxone', 'pumps/propofol']);
    expect(one.view.drugs.map((drug) => drug.id)).toEqual(['naloxone']);
    expect(one.view.controls.map((control) => control.id)).toEqual(['propofol_infusion']);
    expect('shelves' in one.view).toBe(false);
  });

  it('finds what is counted in millilitres as a fluid, not as a drug given: a rule names it with `fluid` or `total`', () => {
    const inMl = [...whole.view.fluids.map((fluid) => fluid.id)].sort();
    expect(inMl).toEqual(['crystalloid', 'lipid_emulsion', 'oxytocin', 'saline', 'sodium_bicarbonate']);
    const { pack } = withTray({
      events: [
        { id: 'fixture-as-drug', log: 'Fixture: seen as a drug.', on: { give: 'sodium_bicarbonate' } },
        { id: 'fixture-as-class', log: 'Fixture: seen as its class.', on: { giveClass: 'buffer' } },
        { id: 'fixture-as-fluid', log: 'Fixture: seen as a fluid.', on: { fluid: 'sodium_bicarbonate', atLeastMl: 50 } },
        { id: 'fixture-in-all', log: 'Fixture: seen in all.', when: { total: 'sodium_bicarbonate', unit: 'mL', gte: 100 } },
      ],
    });
    // Two presses of the stepper: one container, then another.
    const run = runSession({ pack, learner: learner(at(5, { type: 'give', item: 'sodium_bicarbonate', amount: 50, unit: 'mL' }), at(10, { type: 'give', item: 'sodium_bicarbonate', amount: 50, unit: 'mL' }))(), maxSec: 30 });
    const lines = run.archive.snapshot.log.map((line) => line.label);
    expect(run.outs.filter((out) => out.type === 'refused')).toEqual([]);
    expect(lines.filter((line) => line === 'Sodium bicarbonate 8.4% 50 mL IV')).toHaveLength(2);
    expect(lines.filter((line) => line.startsWith('Fixture:')).sort()).toEqual(['Fixture: seen as a fluid.', 'Fixture: seen as a fluid.', 'Fixture: seen in all.']);
  });

  it('finds dantrolene, hydrocortisone and magnesium sulfate as drugs given, counted by mass: a rule that named one in millilitres no longer compiles', () => {
    const { pack } = withTray({
      events: [
        { id: 'fixture-as-drug', log: 'Fixture: seen as a drug.', on: { give: 'dantrolene' } },
        { id: 'fixture-as-class', log: 'Fixture: seen as its class.', on: { giveClass: 'dantrolene' } },
        { id: 'fixture-steroid', log: 'Fixture: a corticosteroid.', on: { giveClass: 'corticosteroid' } },
        { id: 'fixture-in-all', log: 'Fixture: two vials in all.', when: { total: 'dantrolene', unit: 'mg', gte: 40 } },
        { id: 'fixture-grams', log: 'Fixture: four grams in all.', when: { total: 'magnesium_sulfate', unit: 'g', gte: 4 } },
        // In another unit of its measure: 4 g is 4,000 mg.
        { id: 'fixture-grams-as-mg', log: 'Fixture: four thousand milligrams in all.', when: { total: 'magnesium_sulfate', unit: 'mg', gte: 4000 } },
      ],
    });
    const give = (sec: number, drug: string, amount: number, unit: 'mg' | 'g' | 'mL') => at(sec, { type: 'give', item: drug, amount, unit });
    // Two presses of each stepper: one vial or bag, then another. Amounts the tray can set, and nothing anyone should give.
    const run = runSession({
      pack,
      learner: learner(
        give(5, 'dantrolene', 20, 'mg'),
        give(10, 'dantrolene', 20, 'mg'),
        give(15, 'hydrocortisone', 100, 'mg'),
        give(20, 'magnesium_sulfate', 2, 'g'),
        give(25, 'magnesium_sulfate', 2, 'g'),
        // What a station page with an older view of the tray would send: the mixed solution, in millilitres.
        give(30, 'dantrolene', 60, 'mL'),
        give(35, 'hydrocortisone', 2, 'mL'),
        give(40, 'magnesium_sulfate', 50, 'mL'),
      )(),
      maxSec: 60,
    });
    const lines = run.archive.snapshot.log.map((line) => line.label);
    // The log reads in milligrams and grams, with the route.
    expect(lines.filter((line) => /^(Dantrolene|Hydrocortisone|Magnesium sulfate) /.test(line))).toEqual([
      'Dantrolene 20 mg IV',
      'Dantrolene 20 mg IV',
      'Hydrocortisone 100 mg IV',
      'Magnesium sulfate 2 g IV',
      'Magnesium sulfate 2 g IV',
    ]);
    const times = (line: string) => lines.filter((l) => l === line).length;
    expect(times('Fixture: seen as a drug.')).toBe(2);
    expect(times('Fixture: seen as its class.')).toBe(2);
    expect(times('Fixture: a corticosteroid.')).toBe(1);
    for (const once of ['Fixture: two vials in all.', 'Fixture: four grams in all.', 'Fixture: four thousand milligrams in all.']) expect(times(once), once).toBe(1);
    // A volume of one is refused in words, and nothing is written or counted for it.
    expect(run.outs.flatMap((out) => (out.type === 'refused' ? [out.reason] : []))).toEqual([
      'Dantrolene is given in mg, not mL',
      'Hydrocortisone is given in mg, not mL',
      'Magnesium sulfate is given in g, not mL',
    ]);
    // What a case wrote for them while they were counted in millilitres is refused where it is written, in plain words.
    const errors = (own: Record<string, unknown>) => {
      const compiled = compileCase({ id: 'tray-fixture', version: '0.0.1', scenario: scenario.id, patient: 'scripted', use: WHOLE_TRAY, ...own }, scenario, { library: BUILT_IN_LIBRARY });
      return compiled.ok ? [] : compiled.errors;
    };
    expect(errors({ events: [{ id: 'fixture-old-fluid', log: 'Fixture.', on: { fluid: 'dantrolene', atLeastMl: 60 } }] })).toEqual([
      'events.0: "dantrolene" is counted in mg, not given by volume: name it with "give", "giveClass" or "total"',
    ]);
    expect(errors({ events: [{ id: 'fixture-old-total', log: 'Fixture.', when: { total: 'dantrolene', unit: 'mL', gte: 120 } }] })).toEqual(['events.0: "dantrolene" is written in mg, which mL does not measure']);
    expect(errors({ events: [{ id: 'fixture-old-total', log: 'Fixture.', when: { total: 'magnesium_sulfate', unit: 'mL', gte: 50 } }] })).toEqual(['events.0: "magnesium_sulfate" is written in g, which mL does not measure']);
    expect(errors({ events: [{ limit: 'hydrocortisone', unit: 'mL', total: 4, overNote: 'Fixture.' }] })).toEqual(['events.0: "hydrocortisone" is written in mg, which mL does not measure']);
  });

  it('counts every drug of a class the tray brings for `giveClass`, and one drug for `give`', () => {
    const { pack } = withTray({
      events: [
        { id: 'fixture-class', log: 'Fixture: a vasopressor.', on: { giveClass: 'vasopressor' } },
        { id: 'fixture-one', log: 'Fixture: phenylephrine.', on: { give: 'phenylephrine' } },
      ],
    });
    const give = (sec: number, drug: string, amount: number, unit: 'mcg' | 'mg' | 'units') => at(sec, { type: 'give', item: drug, amount, unit });
    // A step or two of each stepper: amounts the tray can set, and nothing anyone should give.
    const run = runSession({
      pack,
      learner: learner(give(5, 'vasopressin', 2, 'units'), give(10, 'epinephrine_10', 10, 'mcg'), give(15, 'epinephrine_100', 50, 'mcg'), give(20, 'ephedrine', 5, 'mg'), give(25, 'phenylephrine', 50, 'mcg'), give(30, 'atropine', 0.1, 'mg'))(),
      maxSec: 45,
    });
    const lines = run.archive.snapshot.log.map((line) => line.label);
    expect(run.outs.filter((out) => out.type === 'refused')).toEqual([]);
    expect(lines.filter((line) => line === 'Fixture: a vasopressor.')).toHaveLength(5);
    expect(lines.filter((line) => line === 'Fixture: phenylephrine.')).toHaveLength(1);
    // The log names each by the name on its tile, with its route: the two epinephrine syringes are told apart.
    expect(lines).toEqual(expect.arrayContaining(['Vasopressin 2 units IV', 'Epinephrine 10 mcg/mL 10 mcg IV', 'Epinephrine 100 mcg/mL 50 mcg IV', 'Atropine 0.1 mg IV']));
  });

  it('writes a give in the log with the item’s own route: into a vein, into a muscle, or inhaled', () => {
    const give = (sec: number, drug: string, amount: number, unit: 'mcg' | 'mg') => at(sec, { type: 'give', item: drug, amount, unit });
    // One press of each stepper: amounts the tray can set, and nothing anyone should give.
    const run = runSession({
      pack: whole.pack,
      learner: learner(give(5, 'methylergonovine', 0.2, 'mg'), give(10, 'carboprost', 250, 'mcg'), give(15, 'albuterol', 90, 'mcg'), give(20, 'ipratropium', 17, 'mcg'), give(25, 'midazolam', 0.5, 'mg'))(),
      maxSec: 40,
    });
    expect(run.outs.filter((out) => out.type === 'refused')).toEqual([]);
    expect(run.archive.snapshot.log.map((line) => line.label)).toEqual(
      expect.arrayContaining(['Methylergonovine 0.2 mg IM', 'Carboprost 250 mcg IM', 'Albuterol inhaler 90 mcg inhaled', 'Ipratropium inhaler 17 mcg inhaled', 'Midazolam 0.5 mg IV']),
    );
  });

  it('finds what is counted one at a time as a drug given: a rule names it with `give`, `giveClass` or `total`, and never with `fluid`', () => {
    expect(whole.view.counted!.map((one) => one.id)).toEqual(Object.keys(COUNTED));
    const { pack } = withTray({
      events: [
        { id: 'fixture-tablet', log: 'Fixture: the tablet.', on: { give: 'aspirin' } },
        { id: 'fixture-blood', log: 'Fixture: blood.', on: { giveClass: 'blood-product' } },
        { id: 'fixture-prostaglandin', log: 'Fixture: a prostaglandin.', on: { giveClass: 'prostaglandin' } },
        { id: 'fixture-two-tablets', log: 'Fixture: two tablets in all.', when: { total: 'aspirin', unit: 'mg', gte: 650 } },
        { id: 'fixture-two-units', log: 'Fixture: two units in all.', when: { total: 'red_cells', unit: 'units', gte: 2 } },
        // In another unit of its measure: 400 mcg of misoprostol is 0.4 mg.
        { id: 'fixture-in-mg', log: 'Fixture: counted in milligrams.', when: { total: 'misoprostol', unit: 'mg', gte: 0.4 } },
      ],
    });
    const give = (sec: number, drug: string, amount: number, unit: 'mcg' | 'mg' | 'units') => at(sec, { type: 'give', item: drug, amount, unit });
    // One press of each stepper, and a second of three: amounts the tray can set, and nothing anyone should give.
    const run = runSession({
      pack,
      learner: learner(
        give(5, 'aspirin', 325, 'mg'),
        give(10, 'aspirin', 325, 'mg'),
        give(15, 'misoprostol', 200, 'mcg'),
        give(20, 'misoprostol', 200, 'mcg'),
        give(25, 'red_cells', 1, 'units'),
        give(30, 'red_cells', 1, 'units'),
        give(35, 'plasma', 1, 'units'),
        give(40, 'platelets', 2, 'units'),
        give(45, 'carboprost', 250, 'mcg'),
      )(),
      maxSec: 60,
    });
    const lines = run.archive.snapshot.log.map((line) => line.label);
    expect(run.outs.filter((out) => out.type === 'refused')).toEqual([]);
    // The log writes each in its own unit. A tablet has no route the format has and blood has none written, so no route follows.
    expect(lines.filter((line) => /^(Aspirin|Misoprostol|Red blood cells|Plasma|Platelets) /.test(line))).toEqual([
      'Aspirin 325 mg',
      'Aspirin 325 mg',
      'Misoprostol 200 mcg',
      'Misoprostol 200 mcg',
      'Red blood cells 1 unit',
      'Red blood cells 1 unit',
      'Plasma 1 unit',
      'Platelets 2 units',
    ]);
    const times = (line: string) => lines.filter((l) => l === line).length;
    expect(times('Fixture: the tablet.')).toBe(2);
    expect(times('Fixture: blood.')).toBe(4);
    // Misoprostol's class is its own: a rule on carboprost's class is met by carboprost alone.
    expect(times('Fixture: a prostaglandin.')).toBe(1);
    for (const once of ['Fixture: two tablets in all.', 'Fixture: two units in all.', 'Fixture: counted in milligrams.']) expect(times(once), once).toBe(1);
    // A bolus of something counted cannot happen: the rule is refused when the case is compiled.
    const refused = compileCase(
      { id: 'tray-fixture', version: '0.0.1', scenario: scenario.id, patient: 'scripted', use: WHOLE_TRAY, events: [{ id: 'fixture-bolus', log: 'Fixture.', on: { fluid: 'red_cells', atLeastMl: 250 } }] },
      scenario,
      { library: BUILT_IN_LIBRARY },
    );
    expect(refused.ok ? [] : refused.errors).toEqual(['events.0: "red_cells" is counted in units, not given by volume: name it with "give", "giveClass" or "total"']);
  });

  it('refuses a volume of something counted, in words, and writes nothing: a station page with an older view of it cannot give a wrong amount', () => {
    const run = runSession({
      pack: whole.pack,
      learner: learner(at(5, { type: 'give', item: 'red_cells', amount: 250, unit: 'mL' }), at(10, { type: 'give', item: 'aspirin', amount: 5, unit: 'mL' }))(),
      maxSec: 20,
    });
    expect(run.outs.flatMap((out) => (out.type === 'refused' ? [out.reason] : []))).toEqual(['Red blood cells is given in units, not mL', 'Aspirin is given in mg, not mL']);
    expect(run.archive.snapshot.log.map((line) => line.label).filter((line) => /Red blood cells|Aspirin/.test(line))).toEqual([]);
  });

  it('still writes one unit of a syringe’s drug as it always did: only what is counted reads "1 unit"', () => {
    const give = (sec: number, drug: string) => at(sec, { type: 'give', item: drug, amount: 1, unit: 'units' });
    const run = runSession({ pack: whole.pack, learner: learner(give(5, 'vasopressin'), give(10, 'insulin_dextrose'), give(15, 'platelets'))(), maxSec: 30 });
    expect(run.outs.filter((out) => out.type === 'refused')).toEqual([]);
    expect(run.archive.snapshot.log.map((line) => line.label).filter((line) => / 1 units?\b/.test(line))).toEqual(['Vasopressin 1 units IV', 'Insulin with dextrose 1 units IV', 'Platelets 1 unit']);
    // The flag that says so is on what is counted and on nothing else.
    const flagged = Object.entries(whole.pack.formulary ?? {}).flatMap(([id, entry]) => (entry.counted ? [id] : []));
    expect(flagged).toEqual(Object.keys(COUNTED));
    for (const [id, entry] of Object.entries(whole.pack.formulary ?? {})) expect('counted' in entry, id).toBe(id in COUNTED);
  });

  it('lets a case put a medication of its own on a shelf the tray brought, by the shelf’s id, without moving its tab', () => {
    const own = { fixture_drug: { label: 'Fixture drug', class: 'fixture', unit: 'mg', syringe: { perMl: 1, presets: [], step: 1, color: '#123abc' } } };
    const other = SHELVES[2];
    const restated = withTray({ medications: own, shelves: [{ id: other.id, label: other.tab, items: [...other.items, 'fixture_drug'] }] });
    expect(restated.view.shelves!.map((shelf) => shelf.label)).toEqual(SHELVES.map((meant) => meant.tab));
    expect(restated.view.shelves![2].items).toEqual([...other.items, 'fixture_drug']);
    // Left on no shelf it is still given: a station draws it under its own last tab, a second one named Other.
    const loose = withTray({ medications: own });
    expect(trayShelves(loose.view)!.map((tab) => tab.label)).toEqual([...SHELVES.map((meant) => meant.tab), 'Other']);
    expect(trayShelves(loose.view)![5].items.map((thing) => thing.id)).toEqual(['fixture_drug']);
  });
});

describe('the bundled case, with the tray in the library beside it', () => {
  const scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension')!;
  const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

  it('uses none of the tray’s shelves and none of its new items: its tray is its own six, in one list', () => {
    const assembled = assembleCase(BUILT_IN_CASES[scenario.id], BUILT_IN_LIBRARY);
    if (!assembled.ok) throw new Error(assembled.errors.join('; '));
    expect(assembled.file.shelves).toEqual([]);
    expect(Object.keys(assembled.file.medications).sort()).toEqual(Object.values(AS_THEY_WERE).flatMap((m) => Object.keys(m)).sort());
    expect(Object.keys(assembled.file.machine)).toEqual(['o2_flow', 'air_flow', 'volatile', 'cuff']);
  });

  it('compiles to the same bytes whether the tray is in the library or not, and to the bytes it always did', () => {
    // The library as it was before the tray: the items it had, their notes as they are now.
    const before = Object.fromEntries(Object.entries(BUILT_IN_LIBRARY).filter(([id]) => !newItems.includes(id) && !shelfItems.includes(id)));
    expect(Object.keys(before)).toHaveLength(11);
    const without = compileCase(BUILT_IN_CASES[scenario.id], scenario, { library: before });
    const withTray = compileCase(BUILT_IN_CASES[scenario.id], scenario, { library: BUILT_IN_LIBRARY });
    if (!without.ok || !withTray.ok) throw new Error('the bundled case does not compile');
    expect(JSON.stringify(withTray.case)).toBe(JSON.stringify(without.case));
    // The figures `cases.test.ts` holds the bundled case to, taken before a case could have shelves.
    expect(sha256(withTray.case)).toBe('84e4279adea32b3a8294d085ceb327b0389ae2184f311f3676db519ce746646a');
    expect(sha256(caseFor(scenario)!.view)).toBe('dc3ffacafe5a735c8a09a68c29efa03d03c11a8aaa1e7d505c4e3779b6debbcb');
    // A note is no part of what a case compiles to: the citations the six notes gained moved nothing.
    expect(JSON.stringify(withTray.case)).not.toMatch(/DailyMed|dailymed/);
  });
});

describe('the curriculum’s page on the standard tray', () => {
  const page = readFileSync(join(__dirname, '..', '..', '..', '..', 'docs', 'curriculum.md'), 'utf8');
  const from = page.indexOf('\n## Clinical sources for the standard tray\n');
  const section = page.slice(from, page.indexOf('\n## ', from + 1));
  /** The rows of the table under a heading row, each as its cells. */
  const table = (heading: string): string[][] => {
    const lines = section.split('\n');
    const top = lines.indexOf(heading);
    const body = lines.slice(top + 2);
    const end = body.findIndex((line) => !line.startsWith('| '));
    return (top < 0 ? [] : body.slice(0, end < 0 ? body.length : end)).map((line) => line.replace(/^\| /, '').replace(/ \|$/, '').split(' | '));
  };
  /** The table of numbers: what each row is of, and its number. */
  const rows = table('| Item | The number | Where it comes from |').map(([what, number]) => [what, number]);
  /** The table of classes: the class, what on the tray has it, and its label. */
  const classRows = table('| Class | On the tray | Its label |');
  /** What the page calls each screen colour. */
  const COLOUR_WORD: Record<string, string> = {
    '#ffa64d': 'orange',
    '#ffe24a': 'yellow',
    '#ff7466': 'warm red',
    '#7cc0f2': 'blue',
    '#cfa9ea': 'violet',
    '#a3d977': 'green',
    '#b8b3a9': 'grey',
    '#f4c08b': 'salmon',
    '#ffffff': 'white',
  };

  it('has a row for each strength, each size and each dial of what the tray adds, in the tray’s order, with the number the library has', () => {
    expect(from).toBeGreaterThan(0);
    const added = new Set(newItems.flatMap((id) => [...Object.keys(item(id).medications), ...Object.keys(item(id).machine)]));
    const expected: string[][] = [];
    for (const thing of SHELVES.flatMap((meant) => meant.items as readonly string[]).filter((id) => added.has(id))) {
      const drug = whole.view.drugs.find((entry) => entry.id === thing);
      const fluid = whole.view.fluids.find((entry) => entry.id === thing);
      const control = whole.view.controls.find((entry) => entry.id === thing);
      if (drug?.per) expected.push([drug.label, strength(drug)]);
      else if (drug) expected.push([`${drug.label} syringe`, strength(drug)], [`${drug.label} syringe size`, drug.sizeMl === undefined ? 'none' : `${drug.sizeMl} mL`]);
      if (thing === 'insulin_dextrose') expected.push(['Insulin with dextrose: the dextrose', '50%, 25 g in 50 mL']);
      if (fluid) expected.push([fluid.label, `${fluid.strength ?? 'none shown'}, counted in mL`]);
      // What is counted one at a time: what its tile reads, and what one press gives.
      const one = whole.view.counted!.find((entry) => entry.id === thing);
      if (one) expected.push([one.label, `${one.strength ?? 'none shown'}, ${counted(one.step, one.unit)} a press`]);
      if (control) expected.push([`${control.label} dial`, `${control.min} to ${control.max} ${control.unit}`]);
    }
    expect(rows).toEqual(expected);
    expect(rows).toHaveLength(67);
  });

  it('links every label a note of the tray cites, and no label the notes do not', () => {
    const cited = new Set(newItems.flatMap((id) => (item(id).note ?? '').match(DAILYMED) ?? []));
    const linked = new Set(section.match(DAILYMED) ?? []);
    expect([...linked].sort()).toEqual([...cited].sort());
    expect(cited.size).toBe(38);
    // What the page quotes of a scenario is that scenario's own words.
    const quoted = rows.length > 0 ? [...section.matchAll(/scenarios?[^|"\n]*: "([^"]+)"/g)].map((match) => match[1]) : [];
    expect(quoted.length).toBeGreaterThan(4);
    for (const words of quoted) expect(scenarioText.some((text) => text.includes(JSON.stringify(words).slice(1, -1))), words).toBe(true);
  });

  it('lists each class a rule can name with what on the tray has it, in the tray’s order, and the label that class is drawn with', () => {
    const medications = SHELVES.flatMap((meant) => meant.items as readonly string[]).flatMap((id) => {
      const from = bringer.get(id)![0];
      const medication = item(from).medications[id];
      return medication ? [{ id, ...medication }] : [];
    });
    const classes = [...new Set(medications.map((m) => m.class))];
    expect(classRows.map(([name]) => name)).toEqual(classes.map((name) => `\`${name}\``));
    for (const [i, name] of classes.entries()) {
      const [, has, label] = classRows[i];
      const members = medications.filter((m) => m.class === name);
      expect(has, name).toBe(members.map((m) => m.label).join(', '));
      // A syringe's class is named by its colour, with "striped" where it is; a bag and what is counted have no label.
      const colours = new Set(members.map((m) => (m.syringe ? COLOUR_WORD[m.syringe.color] : 'none')));
      expect(colours.size, name).toBe(1);
      expect(label.startsWith([...colours][0]), `${name}: ${label}`).toBe(true);
      expect(label.includes('striped'), name).toBe(members.some((m) => m.syringe?.marking === 'stripes'));
      expect(label.includes('black bar'), name).toBe(members.some((m) => m.syringe?.marking === 'bar'));
    }
    // The class a rule finds a drug by is the class this page gives it.
    expect(Object.fromEntries(medications.map((m) => [m.id, m.class]))).toEqual(Object.fromEntries(Object.entries(GIVEN).map(([id, [, drugClass]]) => [id, drugClass])));
  });

  it('says where a label’s colour comes from, and no longer says the colours are nobody’s but the screen’s', () => {
    expect(page).not.toContain('Syringe label colours are the interface');
    expect(section.replace(/\s+/g, ' ')).toContain("**The class is the table's; the colour on the screen is the app's own.**");
    expect(section).toContain('Syringe%20labelling%202022');
    // What is still left off is named, with the reason, and nothing that is now on the tray is said to be off it.
    for (const leftOff of ['A volume or a strength for a unit of blood.', 'An oral route.', 'A route for blood.']) expect(section).toContain(`**${leftOff}**`);
    expect(section).not.toContain('are not on the tray');
  });
});
