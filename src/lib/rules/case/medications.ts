import { GIVE_UNITS, type GiveUnit } from '../protocol';
import { withShelved, type Draft } from './author';
import { questionId } from './findings';
import type { CaseFile } from './schema';
import { TRAY_LIMITS } from './view';

/**
 * A drug or fluid of the author's own on a case's tray, as an authoring
 * form holds it: the ones a case writes itself, where each one's amounts
 * come from, and the edits a form makes to them. Every edit is a function
 * from one draft to the next and changes nothing else in it.
 *
 * Nothing here writes a name, a strength or an amount: each is the
 * author's. Where they come from is kept in the medication's own `note`,
 * which the format already has. It is the author's and faculty's to read:
 * a learner station is never sent it, and no rule reads it.
 */

const record = <T>(value: unknown): Record<string, T> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, T>) : {};
const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const own = (of: object, key: string) => Object.prototype.hasOwnProperty.call(of, key);

/** How a medication is held on the tray: it is in one of the three. */
export const MEDICATION_KINDS = ['syringe', 'bag', 'counted'] as const;
export type MedicationKind = (typeof MEDICATION_KINDS)[number];

const VOLUMES: readonly GiveUnit[] = ['mL', 'L'];

/** The units a medication of this kind can be given in: a bag holds a volume, and nothing else does. */
export function unitsFor(kind: MedicationKind): GiveUnit[] {
  return GIVE_UNITS.filter((unit) => VOLUMES.includes(unit) === (kind === 'bag'));
}

/** The longest a source note can be (the format's `note`). */
export const MOST_SOURCE = 2000;

/** One medication the case writes itself, as a form shows it. */
export interface OwnMedication {
  id: string;
  /** Its name, as the tile and the log read. */
  label: string;
  unit: string;
  /** Undefined where the draft's is in none of the three, or in more than one. */
  kind: MedicationKind | undefined;
  /** Where its amounts come from, as written. */
  source: string;
  /** Whether a source is written: one of only spaces is not. */
  sourced: boolean;
}

/**
 * The medications a case writes itself, in the order written. What its
 * library items bring is not here: those are the library's, with the
 * library's sources.
 */
export function ownMedications(draft: Draft): OwnMedication[] {
  return Object.entries(record<unknown>(draft.medications)).map(([id, written]) => {
    const m = record<unknown>(written);
    const kinds = MEDICATION_KINDS.filter((kind) => own(m, kind) && m[kind] !== undefined);
    const source = text(m.note);
    return { id, label: text(m.label), unit: text(m.unit), kind: kinds.length === 1 ? kinds[0] : undefined, source, sourced: source.trim() !== '' };
  });
}

/** The case's own medications with no source written: each is worth a look, and none stops a save. */
export function unsourced(draft: Draft): OwnMedication[] {
  return ownMedications(draft).filter((m) => !m.sourced);
}

/**
 * The names the host's whole library has for things on a tray, whether or
 * not this case uses the item that has them: every medication's and
 * control's id, and every medication's class.
 */
function libraryNames(library: Record<string, unknown>): string[] {
  const names: string[] = [];
  for (const item of Object.values(library)) {
    const { medications, machine } = record<unknown>(item);
    names.push(...Object.keys(record<unknown>(machine)));
    for (const [id, m] of Object.entries(record<unknown>(medications))) {
      names.push(id);
      const of = record<unknown>(m).class;
      if (typeof of === 'string') names.push(of);
    }
  }
  return names;
}

/** The parts of a rule that name a medication by its id, or by its class. */
const NAMES_A_MEDICATION = new Set(['give', 'total', 'fluid', 'limit', 'respond', 'giveClass']);

/**
 * The names the case's own rules and shelves wait for: every medication id
 * and class a rule the case writes names, and everything a shelf the case
 * writes lists, whether or not the case has such a thing now.
 */
function namedByCase(draft: Draft): string[] {
  const names: string[] = [];
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value !== null && typeof value === 'object') {
      for (const [key, inner] of Object.entries(value)) {
        if (NAMES_A_MEDICATION.has(key) && typeof inner === 'string') names.push(inner);
        // A fact a patient keeps of a medication is named `<id>.<what>` (its running total).
        else if (key === 'fact' && typeof inner === 'string' && inner.includes('.')) names.push(inner.slice(0, inner.lastIndexOf('.')));
        else walk(inner);
      }
    }
  };
  const { medications: _own, shelves, ...rules } = draft;
  walk(rules);
  for (const shelf of list<unknown>(shelves)) for (const item of list<unknown>(record<unknown>(shelf).items)) if (typeof item === 'string') names.push(item);
  return names;
}

/**
 * The id a new medication of the case's own takes: never one of the tray's
 * or the machine's, which it would stand in place of with nothing said,
 * and never the name of a class a medication has, because a new one is its
 * own class (`medicationFrom`) and must not join another's.
 *
 * The names kept from it are the case's as it stands and the whole of the
 * host's `library`, used by this case or not: an item put in later (the
 * standard tray put back on) must not find one of its drugs already
 * standing in the case under the author's, or one of its classes joined.
 * So the id is the same whichever was done first.
 *
 * Nor is it a name a rule or a shelf of the case still waits for
 * (`namedByCase`): with a drug taken out, the rule that marked it does not
 * run, and a new drug must not take the old one's name and be marked in
 * its place with nobody having said so. The rule stays as it is, and says
 * so, until its author changes it. Null while the case whole cannot be
 * read: no drug is named blind.
 *
 * This names only what the form adds. An id an author writes in the case
 * file is theirs, and one written there over a library drug's still stands
 * in its place, as the format says.
 */
export function newMedicationId(label: string, draft: Draft, file: CaseFile | undefined, library: Record<string, unknown>): string | null {
  if (!file) return null;
  return questionId(
    label,
    [
      ...Object.keys(record<unknown>(draft.medications)),
      ...Object.keys(file.medications),
      ...Object.keys(file.machine),
      ...Object.values(file.medications).map((m) => m.class),
      ...libraryNames(library),
      ...namedByCase(draft),
    ],
    'drug',
  );
}

/** What an author fills in for a medication of their own. Numbers are as typed. */
export interface MedicationFields {
  label: string;
  kind: MedicationKind;
  unit: string;
  /** A syringe: how much one mL holds, in `unit`. */
  perMl: string;
  /** What one press of − or + changes the amount by; for what is counted, what one container holds. */
  step: string;
  /** A syringe's label colour. */
  color: string;
  /** Where the amounts come from. May be empty: the draft is kept, and says so. */
  source: string;
}

/**
 * What a form holds after one of its fields is changed. A number means
 * what its unit and its kind say it does (so much in one mL, in this unit;
 * what one press changes, or what one container holds), so a change of
 * unit or of kind empties the numbers typed before it: none is carried
 * into a meaning it was not typed for. A unit the new kind cannot be given
 * in goes too. Changing to what is already there changes nothing.
 */
export function fieldsWith(fields: MedicationFields, change: Partial<MedicationFields>): MedicationFields {
  const next = { ...fields, ...change };
  if (next.kind === fields.kind && next.unit === fields.unit) return next;
  const unit = unitsFor(next.kind).includes(next.unit as GiveUnit) ? next.unit : '';
  return { ...next, unit, perMl: '', step: '' };
}

const positive = (typed: string): number | undefined => {
  const n = typed.trim() === '' ? NaN : Number(typed);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

/** What is still missing of a medication before it can be written, in a form's words. Empty when it can. */
export function missingOf(fields: MedicationFields): string[] {
  const missing: string[] = [];
  if (fields.label.trim() === '') missing.push('its name');
  if (!unitsFor(fields.kind).includes(fields.unit as GiveUnit)) missing.push('its unit');
  if (fields.kind === 'syringe' && positive(fields.perMl) === undefined) missing.push('how much one mL holds');
  if (positive(fields.step) === undefined) missing.push(fields.kind === 'counted' ? 'what one holds' : 'what one press changes');
  if (fields.kind === 'syringe' && !/^#[0-9a-fA-F]{6}$/.test(fields.color)) missing.push('its label colour');
  return missing;
}

/**
 * A medication as a case file writes one, from what an author filled in,
 * or null while something is missing (`missingOf`). `id` is the id it will
 * go under (`newMedicationId`), and is also its class: a drug of the
 * author's own is of no class but its own, so no criterion written for a
 * class of the library's ever counts it without the author saying so.
 *
 * It offers no amount one tap away: learners set every amount with − and
 * +. An author who wants amounts offered writes them in the case file,
 * with the source they come from.
 */
export function medicationFrom(id: string, fields: MedicationFields): Record<string, unknown> | null {
  if (missingOf(fields).length > 0) return null;
  const step = positive(fields.step)!;
  const held =
    fields.kind === 'syringe'
      ? { syringe: { perMl: positive(fields.perMl)!, presets: [], step, color: fields.color } }
      : fields.kind === 'bag'
        ? { bag: { presets: [], step } }
        : { counted: { presets: [], step } };
  const source = fields.source.trim();
  return { label: fields.label.trim(), class: id, unit: fields.unit, ...held, ...(source === '' ? {} : { note: source }) };
}

/** The ids of every shelf the host's whole library has, used by a case or not. */
function libraryShelves(library: Record<string, unknown>): Set<string> {
  const ids = new Set<string>();
  for (const item of Object.values(library)) {
    for (const shelf of list<unknown>(record<unknown>(item).shelves)) {
      const id = record<unknown>(shelf).id;
      if (typeof id === 'string') ids.add(id);
    }
  }
  return ids;
}

/** The name the library gives the medication with this id, in any of its items, if it has one. */
export function libraryMedication(id: string, library: Record<string, unknown>): string | undefined {
  for (const item of Object.values(library)) {
    const medications = record<unknown>(record<unknown>(item).medications);
    if (own(medications, id)) return text(record<unknown>(medications[id]).label) || id;
  }
  return undefined;
}

/**
 * Whether a library item this draft uses (by name, or through another
 * item's own `use`) has a medication or a machine control of this id: what
 * would stand under the id were the case to write none of its own. Read
 * from the draft's `use` alone, so it can be asked of a draft that is not a
 * case whole.
 */
export function broughtIn(draft: Draft, id: string, library: Record<string, unknown>): boolean {
  const seen = new Set<string>();
  const has = (ids: unknown): boolean =>
    list<unknown>(ids).some((itemId) => {
      if (typeof itemId !== 'string' || seen.has(itemId) || !own(library, itemId)) return false;
      seen.add(itemId);
      const item = record<unknown>(library[itemId]);
      return own(record<unknown>(item.medications), id) || own(record<unknown>(item.machine), id) || has(item.use);
    });
  return has(draft.use);
}

/**
 * The shelves a form can put a drug of the author's own on: the ones the
 * case writes itself whose id no shelf of the library has. A shelf the
 * library brings is not one of them, used by this case or not. To add to
 * such a shelf the case has to write the whole shelf out again, naming
 * everything the library put on it; the case would then name those things
 * still when the library item is taken out (the standard tray taken off),
 * and would not run. A form never writes that. An author who wants it
 * writes it in the case file, where it is theirs to keep right.
 *
 * `full` is a shelf that holds as much as a shelf can: it is shown, and
 * nothing more is put on it (`withMedication` refuses as well).
 */
export function shelvesFor(draft: Draft, library: Record<string, unknown>): { id: string; label: string; full: boolean }[] {
  const brought = libraryShelves(library);
  return list<unknown>(draft.shelves).flatMap((entry) => {
    const { id, label, items } = record<unknown>(entry);
    if (typeof id !== 'string' || id === '' || brought.has(id)) return [];
    // A shelf with as much on it as one holds takes no more; one whose list cannot be read is not added to either.
    return [{ id, label: text(label) || id, full: !Array.isArray(items) || items.length >= TRAY_LIMITS.items }];
  });
}

/** Whether the case's tray has room for one more shelf. */
export const roomForShelf = (file: CaseFile | undefined): boolean => file !== undefined && file.shelves.length < TRAY_LIMITS.shelves;

/**
 * The id a new shelf of the case's own takes, from its name: never one the
 * case has, and never one any shelf of the library has, which it would
 * stand in place of. Null while the case whole cannot be read.
 */
export function newShelfId(name: string, draft: Draft, file: CaseFile | undefined, library: Record<string, unknown>): string | null {
  if (!file) return null;
  const mine = list<unknown>(draft.shelves).flatMap((entry) => (typeof record<unknown>(entry).id === 'string' ? [record<unknown>(entry).id as string] : []));
  return questionId(name, [...mine, ...file.shelves.map((s) => s.id), ...libraryShelves(library)], 'shelf');
}

/**
 * Write a medication into the case under `id`, last on its tray. With
 * `shelf` it goes on that shelf: one of the case's own (`shelvesFor`), or
 * a new one (`newShelfId`), made with `label` as its name. With none it is
 * on no shelf, and a tray that has shelves draws it under a last tab,
 * "Other". `file` is the case whole.
 *
 * Nothing is written, and the draft comes back as it was given, when the
 * shelf holds as much as a shelf can or the tray has no room for a new
 * one: the case would not be one that can be read, and the drug could not
 * be found on it to take out again.
 */
export function withMedication(draft: Draft, file: CaseFile, id: string, medication: Record<string, unknown>, shelf?: { id: string; label?: string }): Draft {
  if (shelf !== undefined) {
    const there = file.shelves.find((s) => s.id === shelf.id);
    if (there ? there.items.length >= TRAY_LIMITS.items : file.shelves.length >= TRAY_LIMITS.shelves) return draft;
  }
  const next: Draft = { ...draft, medications: { ...record<unknown>(draft.medications), [id]: medication } };
  return shelf === undefined ? next : withShelved(next, file, id, shelf.id, shelf.label?.trim().slice(0, TRAY_LIMITS.label));
}

/**
 * Take one of the case's own medications out. With none left the case
 * writes no medications at all. A rule the case writes that names it is
 * left as written: the check says so, and the author decides what the rule
 * should then wait for.
 *
 * It comes off whichever shelf it was on, unless the case still has a
 * medication of that id once the case's own is gone: one written in place
 * of a library item's. The library's then stands again, on the shelf it
 * was on, and the shelves are left exactly as they are. `file` is the case
 * whole and `library` the host's. A case that cannot be read whole still
 * lets it go, shelf and all, so that taking out what broke it mends it.
 */
export function withoutMedication(draft: Draft, file: CaseFile | undefined, id: string, library: Record<string, unknown>): Draft {
  const medications = { ...record<unknown>(draft.medications) };
  if (!own(medications, id)) return draft;
  delete medications[id];
  const { medications: _had, ...others } = draft;
  const without: Draft = Object.keys(medications).length > 0 ? { ...others, medications } : others;
  // The library's stands again where an item this case uses has one of this id (a drug, or a
  // control of the machine's): the shelves are then the library's to say, and are left as written.
  // It is asked of what the draft names and not of the case put together, because a draft need
  // not be a case whole (an editor keeps a case's names apart), and need not be readable at all.
  if (broughtIn(without, id, library)) return without;
  if (!file) {
    // The case whole could not be read: the id comes off the shelves the case writes itself,
    // and a shelf left empty goes.
    if (!Array.isArray(draft.shelves)) return without;
    const shelves = draft.shelves.flatMap((entry: unknown) => {
      const items = record<unknown>(entry).items;
      if (!Array.isArray(items) || !items.includes(id)) return [entry];
      const left = items.filter((item) => item !== id);
      return left.length > 0 ? [{ ...record<unknown>(entry), items: left }] : [];
    });
    if (shelves.length > 0) return { ...without, shelves };
    const { shelves: _none, ...bare } = without;
    return bare;
  }
  const off = withShelved(without, file, id, undefined);
  // A shelf that held nothing else went with it: a case left with none writes no list of them.
  if (off === without || list<unknown>(off.shelves).length > 0) return off;
  const { shelves: _none, ...bare } = off;
  return bare;
}

/**
 * Write where one of the case's own medications' amounts come from, or
 * take the note off when nothing is left of it. Everything else the
 * medication has stays as written.
 */
export function withSource(draft: Draft, id: string, source: string): Draft {
  const medications = { ...record<unknown>(draft.medications) };
  if (!own(medications, id)) return draft;
  const { note: _had, ...rest } = record<unknown>(medications[id]);
  medications[id] = source.trim() === '' ? rest : { ...rest, note: source.slice(0, MOST_SOURCE) };
  return { ...draft, medications };
}

/**
 * Whether something the case writes waits for this medication (a rule that
 * waits for it to be given), so that taking it out stops the rules: one
 * that names it, or one that names its class when nothing else of the case
 * is of that class. `file` is the case whole; with none, a rule for its
 * class is taken to wait for it.
 */
export function namedInRules(draft: Draft, id: string, file?: CaseFile): boolean {
  const { medications, shelves: _shelves, ...rest } = draft;
  const written = JSON.stringify(rest);
  const quoted = JSON.stringify(id);
  if (['give', 'total', 'fluid', 'limit', 'respond'].some((key) => written.includes(`"${key}":${quoted}`))) return true;
  if (written.includes(`"fact":${quoted.slice(0, -1)}.`)) return true;
  const of = record<unknown>(record<unknown>(medications)[id]).class;
  if (typeof of !== 'string' || !written.includes(`"giveClass":${JSON.stringify(of)}`)) return false;
  return !file || !Object.entries(file.medications).some(([other, m]) => other !== id && m.class === of);
}
