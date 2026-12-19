import { describe, expect, it } from 'vitest';
import { learnerViewSchema, type LearnerView } from '../rules/case/view';
import { learnerActionSchema, type LearnerAction } from '../rules/protocol';
import { givable, startingAmount, stepAmount, StationTablet } from './tablet';
import { givables, OTHER_SHELF, pickedOn, shelfTab, shelvedControls, trayShelves } from './tray';

/**
 * A FIXTURE: a view as a controller sends one, made up for these tests and
 * parsed the way a station parses what arrives. Its drugs are not drugs
 * and its shelves' names say nothing of what is on them.
 */
const view = learnerViewSchema.parse({
  patient: 'Test Patient, 40 y, 70 kg',
  drugs: [
    { id: 'drug_a', label: 'Drug A', unit: 'mg', perMl: 10, presets: [50], step: 10, color: '#ffe36e' },
    { id: 'drug_b', label: 'Drug B', unit: 'mcg', perMl: 100, presets: [], step: 50, color: '#c8a2e8' },
    { id: 'drug_c', label: 'Drug C', unit: 'mg', perMl: 1, presets: [], step: 1, color: '#9fd4de' },
  ],
  fluids: [
    { id: 'fluid_a', label: 'Fluid A', unit: 'mL', presets: [250, 500], step: 250 },
    { id: 'fluid_b', label: 'Fluid B', unit: 'mL', presets: [], step: 10, strength: 'fixture strength' },
  ],
  controls: [
    { id: 'flow', label: 'Gas flow', unit: 'L/min', min: 0, max: 15, step: 0.5, initial: 0 },
    { id: 'pump', label: 'Fixture pump', unit: 'ticks', min: 0, max: 9, step: 1, initial: null },
  ],
  steps: [],
  findings: [],
  statements: [],
  shelves: [
    { label: 'Fixture shelf one', items: ['drug_b', 'drug_a'] },
    { label: 'Fixture shelf two', items: ['fluid_b', 'pump'] },
  ],
});
const shelvedAs = (shelves: LearnerView['shelves']) => ({ ...view, shelves });
const laid = (v: Parameters<typeof trayShelves>[0]) => (trayShelves(v) ?? []).map((shelf) => [shelf.id, shelf.label, shelf.items.map((item) => `${item.kind}:${item.id}`)]);

describe('a tray with shelves', () => {
  it('is one list, as it always was, for a view that names none', () => {
    const { shelves: _shelves, ...flat } = view;
    expect(trayShelves(flat)).toBeNull();
    expect(trayShelves(shelvedAs([]))).toBeNull();
    expect(shelvedControls(null).size).toBe(0);
  });

  it('is a tab for each shelf in the order sent, with what is on it in its order, and a last tab for what is on none', () => {
    expect(laid(view)).toEqual([
      ['shelf-1', 'Fixture shelf one', ['drug:drug_b', 'drug:drug_a']],
      ['shelf-2', 'Fixture shelf two', ['fluid:fluid_b', 'control:pump']],
      ['other', 'Other', ['drug:drug_c', 'fluid:fluid_a']],
    ]);
    expect(OTHER_SHELF).toEqual({ id: 'other', label: 'Other' });
    // Everything the view offers to give has exactly one tile.
    const tiles = trayShelves(view)!.flatMap((shelf) => givables(shelf).map((item) => item.id));
    expect([...tiles].sort()).toEqual([...view.drugs, ...view.fluids].map((entry) => entry.id).sort());
  });

  it('has no last tab when everything is on a shelf', () => {
    const all = shelvedAs([...view.shelves!, { label: 'Fixture shelf three', items: ['drug_c', 'fluid_a'] }]);
    expect(laid(all).map(([id]) => id)).toEqual(['shelf-1', 'shelf-2', 'shelf-3']);
  });

  it('gives a tab an id of its own making, by where the shelf stands: a view holds no id for a shelf', () => {
    for (const shelf of trayShelves(view)!) expect(shelf.id).toMatch(/^[a-z0-9-]+$/);
    expect(shelfTab(1)).toBe('shelf-1');
    // A case's shelf named like the last tab is not the last tab.
    const named = shelvedAs([{ label: 'Other', items: ['drug_a'] }]);
    expect(laid(named).map(([id, label]) => [id, label])).toEqual([
      ['shelf-1', 'Other'],
      ['other', 'Other'],
    ]);
  });

  it('draws a control a shelf lists in that shelf’s tab, and the machine leaves it out', () => {
    const onShelf = shelvedControls(trayShelves(view));
    expect([...onShelf]).toEqual(['pump']);
    expect(view.controls.filter((c) => !onShelf.has(c.id)).map((c) => c.id)).toEqual(['flow']);
    // A control on no shelf stays with the machine: it is never under "Other".
    expect(laid(view).at(-1)![2]).not.toContain('control:flow');
  });

  it('does not trust a view to be tidy: what it lacks is left out, a thing has one tile, and an empty shelf is no tab', () => {
    const untidy = shelvedAs([
      { label: 'Fixture A', items: ['no_such_item', 'drug_a', 'drug_a'] },
      { label: 'Fixture B', items: ['drug_a', 'no_such_item'] },
      { label: 'Fixture A again', items: ['drug_a', 'pump', 'pump'] },
    ]);
    expect(laid(untidy)).toEqual([
      ['shelf-1', 'Fixture A', ['drug:drug_a']],
      ['shelf-2', 'Fixture A again', ['control:pump']],
      ['other', 'Other', ['drug:drug_b', 'drug:drug_c', 'fluid:fluid_a', 'fluid:fluid_b']],
    ]);
    // A view whose shelves hold nothing it has, and which has nothing to give, has no shelves.
    expect(trayShelves({ drugs: [], fluids: [], controls: [], shelves: [{ label: 'Fixture A', items: ['no_such_item'] }] })).toBeNull();
  });

  it('takes an id that is both something given and a control for what is given', () => {
    const both = { ...view, controls: [...view.controls, { ...view.controls[1], id: 'drug_a' }], shelves: [{ label: 'Fixture A', items: ['drug_a'] }] };
    expect(laid(both)[0]).toEqual(['shelf-1', 'Fixture A', ['drug:drug_a']]);
    expect(shelvedControls(trayShelves(both)).size).toBe(0);
  });
});

describe('the pick, on a tray with shelves', () => {
  const [first, second, other] = trayShelves(view)!;

  it('is only ever what the shelf in view holds: on any other shelf there is no pick', () => {
    expect(pickedOn(first, 'drug_a')?.label).toBe('Drug A');
    expect(pickedOn(second, 'drug_a')).toBeNull();
    expect(pickedOn(other, 'drug_a')).toBeNull();
    expect(pickedOn(first, null)).toBeNull();
    expect(pickedOn(first, 'no_such_item')).toBeNull();
  });

  it('is never a control: a control is set where it stands, not given', () => {
    expect(givables(second).map((item) => item.id)).toEqual(['fluid_b']);
    expect(pickedOn(second, 'pump')).toBeNull();
  });
});

describe('a bag with no amount one tap away', () => {
  const bag = view.fluids[1];

  it('is given by the stepper alone, from nothing, a step at a time', () => {
    expect(bag.presets).toEqual([]);
    expect(startingAmount(bag.presets)).toBeNull();
    const one = stepAmount(null, bag.step, 1);
    expect(one).toBe(10);
    expect(stepAmount(one, bag.step, 1)).toBe(20);
    expect(givable(one)).toBe(true);
  });

  it('sends a give the protocol takes, in the bag’s own unit', () => {
    const sent: LearnerAction[] = [];
    const timers: (() => void)[] = [];
    const tablet = new StationTablet({
      device: 'station-one',
      send: (actions) => void sent.push(...actions),
      setTimer: (run) => timers.push(run),
      clearTimer: () => undefined,
      changed: () => undefined,
    });
    expect(tablet.giveFluid(bag, stepAmount(stepAmount(null, bag.step, 1), bag.step, 1))).not.toBeNull();
    for (const run of timers) run();
    const give = sent.find((action) => action.type === 'give');
    expect(give).toMatchObject({ type: 'give', item: 'fluid_b', amount: 20, unit: 'mL' });
    for (const action of sent) expect(learnerActionSchema.safeParse(action).success).toBe(true);
    expect(tablet.entries.map((entry) => entry.text)).toEqual(['Fluid B 20 mL']);
    // Nothing is given from nothing.
    expect(tablet.giveFluid(bag, startingAmount(bag.presets))).toBeNull();
  });
});

describe('what is counted one at a time, on the tray', () => {
  /** A FIXTURE: the made-up view with two made-up things that are counted, one of them on a shelf. */
  const counting = learnerViewSchema.parse({
    ...view,
    counted: [
      { id: 'counted_a', label: 'Counted A', unit: 'mg', presets: [], step: 7, strength: 'fixture words' },
      { id: 'counted_u', label: 'Counted U', unit: 'units', presets: [], step: 1 },
    ],
    shelves: [
      { label: 'Fixture shelf one', items: ['drug_b', 'counted_u', 'drug_a'] },
      { label: 'Fixture shelf two', items: ['fluid_b', 'pump'] },
    ],
  });

  it('is on its shelf in the order sent, or on none and under the last tab after the drugs and the fluids', () => {
    expect(laid(counting)).toEqual([
      ['shelf-1', 'Fixture shelf one', ['drug:drug_b', 'counted:counted_u', 'drug:drug_a']],
      ['shelf-2', 'Fixture shelf two', ['fluid:fluid_b', 'control:pump']],
      ['other', 'Other', ['drug:drug_c', 'fluid:fluid_a', 'counted:counted_a']],
    ]);
    // Everything the view offers to give has exactly one tile.
    const tiles = trayShelves(counting)!.flatMap((shelf) => givables(shelf).map((item) => item.id));
    expect([...tiles].sort()).toEqual([...counting.drugs, ...counting.fluids, ...counting.counted!].map((entry) => entry.id).sort());
  });

  it('is something a learner picks and gives, on the shelf that holds it and on no other', () => {
    const [first, second] = trayShelves(counting)!;
    expect(pickedOn(first, 'counted_u')).toMatchObject({ kind: 'counted', label: 'Counted U', unit: 'units', step: 1 });
    expect(pickedOn(second, 'counted_u')).toBeNull();
    expect(givables(first).map((item) => item.id)).toEqual(['drug_b', 'counted_u', 'drug_a']);
  });

  it('is a tray by itself: a view with nothing else to give has its shelf, and its last tab', () => {
    const only = { drugs: [], fluids: [], controls: [], counted: counting.counted, shelves: [{ label: 'Fixture A', items: ['counted_a'] }] };
    expect(laid(only)).toEqual([
      ['shelf-1', 'Fixture A', ['counted:counted_a']],
      ['other', 'Other', ['counted:counted_u']],
    ]);
  });

  it('leaves a drug or a fluid what it is: an id the view also counts has one tile, the drug’s or the fluid’s', () => {
    const twice = { ...counting, counted: [...counting.counted!, { ...counting.counted![0], id: 'drug_a' }, { ...counting.counted![0], id: 'fluid_a' }] };
    const tiles = (trayShelves(twice) ?? []).flatMap((shelf) => shelf.items.map((item) => `${item.kind}:${item.id}`));
    expect(tiles.filter((tile) => tile.endsWith(':drug_a'))).toEqual(['drug:drug_a']);
    expect(tiles.filter((tile) => tile.endsWith(':fluid_a'))).toEqual(['fluid:fluid_a']);
  });

  it('is not there for a view that counts nothing: a page sent no such list lays its tray out as it always did', () => {
    expect('counted' in view).toBe(false);
    expect(laid({ ...view, counted: [] })).toEqual(laid(view));
    expect(laid({ ...view, counted: undefined })).toEqual(laid(view));
  });
});
