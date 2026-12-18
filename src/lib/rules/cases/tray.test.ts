import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILT_IN_SCENARIOS } from '../../scenarios/registry';
import { strength } from '../../station/tablet';
import { trayShelves } from '../../station/tray';
import { BUILT_IN_CASES, BUILT_IN_LIBRARY, caseFor } from '../builtin';
import { assembleCase, compileCase, learnerView, learnerViewSchema, libraryItemSchema, loadCase, type LearnerView, type LibraryItem } from '../case';
import { lintPack } from '../session';
import { at, learner, runSession } from '../testkit';

/**
 * The standard tray: five shelves of library items a case can `use`.
 *
 * What is held here is what a clinician would check. Each shelf holds the
 * list the tray is meant to hold, in its order. Each tile reads the
 * strength its source gives, and each dial stops where its source stops.
 * Each item has the route and the class written here. No item the tray
 * added has a dose one tap away. Every note names where its number comes
 * from. And the one bundled case with rules is what it was.
 *
 * A number written in this file is the tray's own, copied here on
 * purpose: a strength, a size, a step, a route, a class or a dial's top
 * that changes in the library fails here until the change is looked at
 * and written here too. Where each comes from is in docs/curriculum.md
 * ("Clinical sources for the standard tray").
 */

const WHOLE_TRAY = ['shelves/standard', 'shelves/emergency', 'shelves/other', 'shelves/fluids', 'shelves/pumps'];

/** The shelves the tray is meant to hold, in order: each thing by its id, and what was left out of each. */
const SHELVES = [
  { id: 'standard', tab: 'Standard', items: ['midazolam', 'fentanyl', 'propofol', 'lidocaine', 'rocuronium', 'succinylcholine', 'phenylephrine', 'ephedrine'], leftOut: [] },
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
    leftOut: [],
  },
  {
    id: 'other',
    tab: 'Other',
    items: ['ketamine', 'ipratropium', 'diphenhydramine', 'tranexamic_acid', 'oxytocin', 'methylergonovine', 'carboprost', 'ondansetron', 'neostigmine', 'flumazenil', 'adenosine'],
    // Tablets: the case format has no container that would not misstate one.
    leftOut: ['aspirin', 'misoprostol'],
  },
  {
    id: 'fluids',
    tab: 'Fluids',
    items: ['crystalloid', 'saline'],
    // Blood counted in units: a bag is counted in mL or L.
    leftOut: ['red cells', 'plasma', 'platelets'],
  },
  { id: 'pumps', tab: 'Pumps', items: ['epinephrine_infusion', 'nitroglycerin_infusion', 'esmolol_infusion', 'lipid_infusion', 'propofol_infusion'], leftOut: [] },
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
  crystalloid: 'bag',
  saline: '1,000 mL bag',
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
 * How each drug and each bag is given: its route, its class (what a rule's
 * `giveClass` matches), and what one press of its stepper adds, in the
 * unit it is counted in. A press is the tray's own and not a dose.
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
  dantrolene: ['iv', 'dantrolene', '60 mL'],
  lipid_emulsion: ['iv', 'lipid', '10 mL'],
  sugammadex: ['iv', 'relaxant-reversal', '10 mg'],
  naloxone: ['iv', 'opioid-antagonist', '20 mcg'],
  insulin_dextrose: ['iv', 'insulin', '1 units'],
  magnesium_sulfate: ['iv', 'magnesium', '50 mL'],
  albuterol: ['inhaled', 'beta-agonist', '90 mcg'],
  hydrocortisone: ['iv', 'corticosteroid', '2 mL'],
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
  crystalloid: ['iv', 'crystalloid', '250 mL'],
  saline: ['iv', 'crystalloid', '250 mL'],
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
    ...view.controls.map((control) => [control.id, `${control.min} to ${control.max} ${control.unit} by ${control.step}`]),
  ]);

describe('the standard tray, as the library holds it', () => {
  it('is five shelf items, each bringing one shelf under its tab’s name, with exactly the list it is meant to hold, in order', () => {
    expect(shelfItems).toEqual(WHOLE_TRAY);
    for (const [i, meant] of SHELVES.entries()) {
      const { shelves } = item(WHOLE_TRAY[i]);
      expect(shelves.map(({ id, label, items }) => ({ id, label, items }))).toEqual([{ id: meant.id, label: meant.tab, items: [...meant.items] }]);
    }
    // 8, 18, 11, 2 and 5: forty-four things, and five left out.
    expect(SHELVES.map((meant) => meant.items.length)).toEqual([8, 18, 11, 2, 5]);
    expect(SHELVES.flatMap((meant) => meant.leftOut)).toEqual(['aspirin', 'misoprostol', 'red cells', 'plasma', 'platelets']);
  });

  it('has every thing on a shelf in the library once, and on exactly one shelf', () => {
    const shelved = SHELVES.flatMap((meant) => meant.items as readonly string[]);
    expect(new Set(shelved).size).toBe(shelved.length);
    // Each is brought by one library item, and every medication and pump of the library is on a shelf.
    for (const thing of shelved) expect(bringer.get(thing), thing).toHaveLength(1);
    expect([...bringer.keys()].sort()).toEqual([...shelved].sort());
    // What was left out is nowhere in the library, under any name.
    for (const absent of ['aspirin', 'misoprostol', 'red_cells', 'plasma', 'platelets']) expect(JSON.stringify(BUILT_IN_LIBRARY)).not.toContain(`"${absent}"`);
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
      for (const medication of Object.values(item(id).medications)) expect((medication.syringe ?? medication.bag)!.presets, id).toEqual([]);
    }
    for (const id of [...newItems, ...shelfItems]) {
      const { topics, statements, named, phases, actions, events, copies, ends, steps, findings, cast } = item(id);
      for (const part of [topics, statements, named, phases, actions, events, copies, ends, steps, findings, cast]) expect(Object.keys(part), id).toEqual([]);
    }
    // Of the whole tray, the only amounts one tap away are the three the library already had.
    const offered = Object.fromEntries([...whole.view.drugs, ...whole.view.fluids].filter((entry) => entry.presets.length > 0).map((entry) => [entry.id, entry.presets]));
    expect(offered).toEqual({ phenylephrine: [100], ephedrine: [5, 10], crystalloid: [250, 500] });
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

  it('gives each drug and bag by the route, in the class and by the press written here', () => {
    const medications = Object.fromEntries(medicationItems.flatMap((id) => Object.entries(item(id).medications)));
    expect(Object.fromEntries(Object.entries(medications).map(([id, m]) => [id, [m.route, m.class, `${(m.syringe ?? m.bag)!.step} ${m.unit}`]]))).toEqual(GIVEN);
    // All but four are given into a vein: two into a muscle, and two inhaled.
    expect(Object.entries(GIVEN).flatMap(([id, [route]]) => (route === 'iv' ? [] : [`${id} ${route}`]))).toEqual(['albuterol inhaled', 'ipratropium inhaled', 'methylergonovine im', 'carboprost im']);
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
      'benzodiazepine',
      'benzodiazepine-antagonist',
      'beta-agonist',
      'beta-blocker',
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

describe('a case that uses the whole tray', () => {
  it.each(BUILT_IN_SCENARIOS.map((s) => s.id))('compiles and loads on %s, with nothing for the lint to say', (scenarioId) => {
    const { pack, view } = trayOn(scenarioId);
    expect(lintPack(pack).problems).toEqual([]);
    expect([view.drugs.length, view.fluids.length, view.controls.length]).toEqual([30, 8, 6]);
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
    const names = [...whole.view.drugs, ...whole.view.fluids, ...whole.view.controls].map((entry) => entry.label);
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
    const counted = [...whole.view.fluids.map((fluid) => fluid.id)].sort();
    expect(counted).toEqual(['crystalloid', 'dantrolene', 'hydrocortisone', 'lipid_emulsion', 'magnesium_sulfate', 'oxytocin', 'saline', 'sodium_bicarbonate']);
    const { pack } = withTray({
      events: [
        { id: 'fixture-as-drug', log: 'Fixture: seen as a drug.', on: { give: 'dantrolene' } },
        { id: 'fixture-as-class', log: 'Fixture: seen as its class.', on: { giveClass: 'dantrolene' } },
        { id: 'fixture-as-fluid', log: 'Fixture: seen as a fluid.', on: { fluid: 'dantrolene', atLeastMl: 60 } },
        { id: 'fixture-in-all', log: 'Fixture: seen in all.', when: { total: 'dantrolene', unit: 'mL', gte: 120 } },
      ],
    });
    // Two presses of the stepper: one vial as mixed, then another.
    const run = runSession({ pack, learner: learner(at(5, { type: 'give', item: 'dantrolene', amount: 60, unit: 'mL' }), at(10, { type: 'give', item: 'dantrolene', amount: 60, unit: 'mL' }))(), maxSec: 30 });
    const lines = run.archive.snapshot.log.map((line) => line.label);
    expect(run.outs.filter((out) => out.type === 'refused')).toEqual([]);
    expect(lines.filter((line) => line === 'Dantrolene 60 mL IV')).toHaveLength(2);
    expect(lines.filter((line) => line.startsWith('Fixture:')).sort()).toEqual(['Fixture: seen as a fluid.', 'Fixture: seen as a fluid.', 'Fixture: seen in all.']);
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
      if (control) expected.push([`${control.label} dial`, `${control.min} to ${control.max} ${control.unit}`]);
    }
    expect(rows).toEqual(expected);
    expect(rows).toHaveLength(62);
  });

  it('links every label a note of the tray cites, and no label the notes do not', () => {
    const cited = new Set(newItems.flatMap((id) => (item(id).note ?? '').match(DAILYMED) ?? []));
    const linked = new Set(section.match(DAILYMED) ?? []);
    expect([...linked].sort()).toEqual([...cited].sort());
    expect(cited.size).toBe(36);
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
      // A syringe's class is named by its colour, with "striped" where it is; what is drawn as a bag has no label.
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
    // What is left out of the tray is named, with the reason.
    for (const absent of ['Aspirin and misoprostol', 'Red cells, plasma and platelets']) expect(section).toContain(`**${absent}** are not on the tray`);
  });
});
