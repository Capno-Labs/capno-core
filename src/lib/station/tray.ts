import type { LearnerView } from '../rules/case/view';
import type { Control, Counted, Drug, Fluid } from './tablet';

/**
 * How a learner station lays its tray out in shelves, apart from drawing
 * them. No React and no browser API in here.
 *
 * A case can name shelves (`src/lib/rules/case/schema.ts`): the view then
 * says which of what it offers is on which. A view is something that
 * arrived, so nothing here trusts it to be tidy. Whatever it says, every
 * drug, every fluid and everything counted one at a time ends up on
 * exactly one shelf: one the view puts it on, or a last one called
 * "Other". A drug the tray had no tile for could not be given.
 */

/** Something on a shelf: a drug in its syringe, a fluid in its bag,
 *  something counted one container at a time (a tablet, a vial, a unit of
 *  blood), or a control the shelf lists (an infusion is a control). */
export type ShelfItem = ({ kind: 'drug' } & Drug) | ({ kind: 'fluid' } & Fluid) | ({ kind: 'counted' } & Counted) | ({ kind: 'control' } & Control);
/** What a learner picks and gives an amount of. */
export type Givable = Exclude<ShelfItem, { kind: 'control' }>;

export interface TrayShelf {
  /** The id of the shelf's tab: one of a kind on the tray, and made here,
   *  by where the shelf stands. (A case's own id for a shelf is not sent.) */
  id: string;
  /** The tab's text. */
  label: string;
  items: ShelfItem[];
}

/** The last shelf, for what the case put on none. */
export const OTHER_SHELF = { id: 'other', label: 'Other' } as const;

/** The id of the tab of the case's nth shelf that has something on it,
 *  counted from 1: `shelf-1`, `shelf-2`. Never the last shelf's. */
export const shelfTab = (n: number): string => `shelf-${n}`;

/**
 * The tray's shelves, in the order the view gives them, or null for a view
 * that names none: the tray is then one list, as it was before a case
 * could have shelves.
 *
 * An id a shelf lists is a drug, a fluid or something counted, in that
 * order, before it is a control. What the view does not have is left
 * out, a thing is drawn on the first shelf that lists it, and a shelf
 * with nothing to draw is not a tab.
 */
export function trayShelves(view: Pick<LearnerView, 'drugs' | 'fluids' | 'counted' | 'controls' | 'shelves'>): TrayShelf[] | null {
  if (!view.shelves || view.shelves.length === 0) return null;
  const given = new Map<string, Givable>();
  for (const drug of view.drugs) given.set(drug.id, { kind: 'drug', ...drug });
  for (const fluid of view.fluids) if (!given.has(fluid.id)) given.set(fluid.id, { kind: 'fluid', ...fluid });
  for (const item of view.counted ?? []) if (!given.has(item.id)) given.set(item.id, { kind: 'counted', ...item });
  const controls = new Map<string, ShelfItem>(view.controls.map((control) => [control.id, { kind: 'control', ...control }]));

  const shelves: TrayShelf[] = [];
  const placed = new Set<ShelfItem>();
  for (const shelf of view.shelves) {
    const items: ShelfItem[] = [];
    for (const itemId of shelf.items) {
      const item = given.get(itemId) ?? controls.get(itemId);
      if (!item || placed.has(item)) continue;
      placed.add(item);
      items.push(item);
    }
    if (items.length > 0) shelves.push({ id: shelfTab(shelves.length + 1), label: shelf.label, items });
  }
  const rest = [...given.values()].filter((item) => !placed.has(item));
  if (rest.length > 0) shelves.push({ ...OTHER_SHELF, items: rest });
  return shelves.length > 0 ? shelves : null;
}

/** The controls that are drawn on a shelf, by id: the machine's column
 *  leaves these out, so a control is on the screen once. */
export function shelvedControls(shelves: readonly TrayShelf[] | null): ReadonlySet<string> {
  return new Set((shelves ?? []).flatMap((shelf) => shelf.items.flatMap((item) => (item.kind === 'control' ? [item.id] : []))));
}

/** What a shelf has to give: its drugs, its fluids and what it counts, without its controls. */
export const givables = (shelf: TrayShelf): Givable[] => shelf.items.filter((item): item is Givable => item.kind !== 'control');

/**
 * The picked drug, fluid or counted thing, if this shelf holds it. A pick is only ever
 * read through here, so the dose panel cannot show something whose tile
 * is on another shelf, out of sight.
 */
export function pickedOn(shelf: TrayShelf, picked: string | null): Givable | null {
  if (picked === null) return null;
  return givables(shelf).find((item) => item.id === picked) ?? null;
}
