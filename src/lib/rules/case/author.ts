import type { Scenario } from '../../engine';
import { lintPack, listed, SCRIPTED_PATIENT } from '../session';
import { assembleCase, compileCase, type CompileOptions } from './compile';
import { learnerView, type STATEMENT_KINDS } from './layout';
import { lineOf, lineRule, linesToldTwice, scriptLines, withScriptLines } from './lines';
import { loadCase } from './load';
import { libraryItemSchema, type CaseFile, type Criterion, type EventEntry, type LibraryItem } from './schema';
import { TRAY_LIMITS, type LearnerView } from './view';

/**
 * What an authoring page needs of a case file and the library, with no
 * screen in it: what a library item brings, a criterion in plain words,
 * the simple criteria a case offers, the edits an author makes, and whether
 * the case still stands after each one.
 *
 * Everything here works on the case file as it is written (what an author
 * saves) and on the file whole (`assembleCase`: what they see). Nothing
 * here knows where a case is kept, and no library is kept here: the
 * library is the host's, passed in to each function that reads it.
 */

/** A case file as an author holds it: any JSON, checked when it is used. */
export type Draft = Record<string, unknown>;

/**
 * What the host offers a case besides its library: its own kinds of patient
 * and the paces a case can name (`CompileOptions`). With none, a case can
 * only be on the scripted patient.
 */
export type AuthorOptions = Omit<CompileOptions, 'library'>;

const KINDS = ['problems', 'medications', 'pumps', 'shelves', 'machine', 'steps', 'findings'] as const;
export type ItemKind = (typeof KINDS)[number];

const KIND_LABEL: Record<ItemKind, string> = {
  problems: 'Problems',
  medications: 'Medications and fluids',
  pumps: 'Infusions',
  shelves: 'Shelves',
  machine: 'Machine',
  steps: 'Steps',
  findings: 'Findings',
};

export interface CatalogItem {
  /** Its id in the library: what a case names in `use`. */
  id: string;
  kind: ItemKind;
  kindLabel: string;
  label: string;
  note?: string;
  /** What it lays down in a case, by part, in words. */
  brings: { part: string; what: string[] }[];
  /** The items it uses itself, which come with it. */
  uses: string[];
  /** Why it cannot go in this scenario's case, when it cannot. */
  unfit?: string;
}

/** A blank case on a scenario: the scripted patient, and the scenario's own
 *  timed events at their own times, which is how the scenario runs by itself. */
export function blankCase(scenario: Scenario, id = `custom-${scenario.id}`): Draft {
  return {
    id,
    version: '0.1.0',
    scenario: scenario.id,
    patient: SCRIPTED_PATIENT.id,
    use: [],
    events: scenario.events.filter((e) => e.autoAtSec !== undefined).map((e) => ({ fire: e.id, when: { atItsTime: e.id } })),
    ends: [{ outcome: 'time', when: { atScenarioEnd: true } }],
  };
}

/**
 * Why an item cannot go in a case of this scenario and this kind of
 * patient, tried by itself in an otherwise empty case: it names something
 * the scenario does not have, or a fact the patient does not supply. The
 * kinds of patient it can be tried against are the scripted one and the
 * ones the host passes in.
 */
function fits(itemId: string, scenario: Scenario, library: Record<string, unknown>, like: Draft, options: AuthorOptions): string | undefined {
  const alone = {
    ...blankCase(scenario),
    events: [],
    use: [itemId],
    patient: typeof like.patient === 'string' ? like.patient : SCRIPTED_PATIENT.id,
    ...(like.physiology === undefined ? {} : { physiology: {} }),
  };
  const compiled = compileCase(alone, scenario, { ...options, library });
  if (!compiled.ok) {
    const elsewhere = compiled.errors.find((e) => /the scenario has no|gives .* no time of its own|there is no event/.test(e));
    return elsewhere ? `Written for another scenario (${elsewhere})` : compiled.errors[0];
  }
  const loaded = loadCase(compiled.case, options.kinds);
  if (loaded.ok) return undefined;
  const fact = loaded.errors.find((e) => /a rule tests/.test(e));
  return fact ? `Needs another kind of patient (${fact})` : loaded.errors[0];
}

/**
 * The kind an item is browsed under. A library's ids are its host's: where
 * an id starts with a kind (`medications/…`, as the app's own library names
 * its items) that is its kind. Any other item is told by what it holds.
 */
function kindOf(id: string, item: LibraryItem): ItemKind {
  const named = id.split('/')[0] as ItemKind;
  if (KINDS.includes(named)) return named;
  const holds = (part: object) => Object.keys(part).length > 0;
  const rules = [item.topics, item.statements, item.named, item.phases, item.actions, item.events, item.copies, item.ends];
  if (rules.some(holds)) return 'problems';
  // Shelves that bring what they lay out are still shelves.
  if (holds(item.shelves)) return 'shelves';
  if (holds(item.use)) return 'problems';
  if (holds(item.medications)) return 'medications';
  if (holds(item.machine)) return 'machine';
  if (holds(item.steps)) return 'steps';
  if (holds(item.findings)) return 'findings';
  return 'problems';
}

/**
 * The library as an author browses it, for one scenario. `like` is the
 * draft being written: an item is tried against its kind of patient.
 * Something in the library that is not an item is left out.
 */
export function catalog(library: Record<string, unknown>, scenario: Scenario, like: Draft = {}, options: AuthorOptions = {}): CatalogItem[] {
  const out: CatalogItem[] = [];
  for (const [id, raw] of Object.entries(library)) {
    const parsed = libraryItemSchema.safeParse(raw);
    if (!parsed.success) continue;
    const item = parsed.data;
    const kind = kindOf(id, item);
    const brings: CatalogItem['brings'] = [];
    const add = (part: string, what: string[]) => what.length > 0 && brings.push({ part, what });
    add('Medications', Object.values(item.medications).map((m) => m.label));
    add('Controls', Object.values(item.machine).map((c) => c.label));
    add('Shelves', item.shelves.map((shelf) => shelf.label));
    add('Steps', Object.values(item.steps));
    add('Findings', Object.values(item.findings).map((f) => f.label));
    add('Statements', item.statements.map((s) => s.heading));
    add(
      'Expected actions',
      Object.keys(item.actions).map((actionId) => scenario.expectedActions.find((a) => a.id === actionId)?.label ?? actionId),
    );
    add('Phases', item.phases.map((p) => `${p.from} to ${p.to}`));
    const unfit = fits(id, scenario, library, like, options);
    out.push({
      id,
      kind,
      kindLabel: KIND_LABEL[kind],
      label: item.label ?? id,
      ...(item.note === undefined ? {} : { note: item.note }),
      brings,
      uses: item.use,
      ...(unfit === undefined ? {} : { unfit }),
    });
  }
  return out.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.label.localeCompare(b.label));
}

// ── A criterion in plain words ─────────────────────────────────────────────

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;
const bounds = (b: { eq?: unknown; gt?: number; gte?: number; lt?: number; lte?: number }, unit = ''): string => {
  const u = unit ? ` ${unit}` : '';
  if (b.eq !== undefined) return `is ${String(b.eq)}${u}`;
  if (b.gte !== undefined && b.lte !== undefined) return `between ${b.gte} and ${b.lte}${u}`;
  if (b.gt !== undefined && b.lt !== undefined) return `above ${b.gt} and below ${b.lt}${u}`;
  if (b.gte !== undefined) return `at least ${b.gte}${u}`;
  if (b.gt !== undefined) return `more than ${b.gt}${u}`;
  if (b.lte !== undefined) return `at most ${b.lte}${u}`;
  if (b.lt !== undefined) return `less than ${b.lt}${u}`;
  return 'any amount';
};
const TURNED = { on: 'turned on', off: 'turned off', up: 'turned up', down: 'turned down' } as const;
const SAID: Record<(typeof STATEMENT_KINDS)[number], string> = {
  recognise: 'recognised',
  differential: 'considered',
  plan: 'planned',
  reassess: 'reassessed',
};

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
/** "11th", "21st", "22nd", "23rd". */
const nth = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;

/**
 * One of the scenario's events by its label, in quotes. Two events can
 * carry one label: each is then told from the other by its place among
 * them in the scenario's order ("the second “…”"), so a list of them never
 * offers the same words twice and a saved criterion says which it means.
 * An id the scenario does not have is shown as written.
 */
export function eventName(scenario: Pick<Scenario, 'events'>, eventId: string): string {
  const event = scenario.events.find((e) => e.id === eventId);
  if (!event) return `“${eventId}”`;
  const alike = scenario.events.filter((e) => e.label === event.label);
  if (alike.length < 2) return `“${event.label}”`;
  const at = alike.indexOf(event);
  return `the ${ORDINALS[at] ?? nth(at + 1)} “${event.label}”`;
}

/**
 * A criterion as a sentence, with the case's own names for things. `file`
 * is the case whole; a name the case does not have is shown as written.
 */
export function describe(c: Criterion, file: CaseFile, scenario: Scenario): string {
  const say = (x: Criterion) => describe(x, file, scenario);
  if (typeof c === 'string') return c;
  if ('all' in c) return c.all.length === 1 ? say(c.all[0]) : `all of: ${c.all.map(say).join('; ')}`;
  if ('any' in c) return c.any.length === 1 ? say(c.any[0]) : `any of: ${c.any.map(say).join('; ')}`;
  if ('not' in c) return `not (${say(c.not)})`;
  const med = (id: string) => listed(file.medications, id)?.label ?? id;
  const dial = (id: string) => listed(file.machine, id)?.label ?? id;
  if ('give' in c) return `${med(c.give)} is given`;
  if ('giveClass' in c) return `a ${c.giveClass} is given`;
  if ('total' in c) return `${med(c.total)}: ${bounds(c, c.unit)} in all`;
  if ('fluid' in c) return `one bolus of at least ${c.atLeastMl} mL of ${med(c.fluid)}`;
  if ('turn' in c) return `${dial(c.turn)} is ${TURNED[c.change]}`;
  if ('set' in c) return `${dial(c.set)} reads ${bounds(c, listed(file.machine, c.set)?.unit)}`;
  if ('step' in c) return `“${listed(file.steps, c.step) ?? c.step}” is reported`;
  if ('ask' in c) return `“${listed(file.findings, c.ask)?.label ?? c.ask}” is asked`;
  if ('calledForHelp' in c) return 'help is called';
  if ('say' in c) {
    if (c.topic !== undefined) return `${listed(file.topics, c.topic) ?? c.topic} is ${SAID[c.say]}`;
    return `${c.count ?? 1} ${c.distinct ? 'different ' : ''}${c.count === 1 || c.count === undefined ? 'thing is' : 'things are'} ${SAID[c.say]}`;
  }
  if ('atItsTime' in c) {
    const event = scenario.events.find((e) => e.id === c.atItsTime);
    return event?.autoAtSec === undefined ? `the scenario's time for “${event?.label ?? c.atItsTime}”` : `at ${clock(event.autoAtSec)}, the scenario's time for it`;
  }
  if ('atScenarioEnd' in c) return `the scenario's ${scenario.estimatedMinutes} minutes have run`;
  if ('happened' in c) return `${eventName(scenario, c.happened)} has happened`;
  return `${c.fact} ${bounds(c)}${c.forSec === undefined ? '' : `, held for ${c.forSec} s`}`;
}

export interface Choice {
  /** The group it is offered under. */
  group: string;
  label: string;
  criterion: Criterion;
}

/**
 * The simple criteria a case offers an author: one thing a learner does
 * with what the case has. Anything else (amounts, combinations, facts) is
 * written in the case file itself.
 */
export function choices(file: CaseFile, scenario: Scenario): Choice[] {
  const out: Choice[] = [];
  const add = (group: string, criterion: Criterion) => out.push({ group, label: describe(criterion, file, scenario), criterion });
  for (const [id, m] of Object.entries(file.medications)) {
    add('Given', { give: id });
    const first = m.bag?.presets[0];
    if (first !== undefined) add('Given', { total: id, unit: 'mL', gte: first });
  }
  for (const [id, control] of Object.entries(file.machine)) {
    // A control the session itself answers (the cuff's interval) is not
    // something to mark by its turning.
    if (control.effect !== undefined) continue;
    for (const change of ['on', 'up', 'down', 'off'] as const) add('Turned', { turn: id, change });
  }
  for (const id of Object.keys(file.steps)) add('Reported', { step: id });
  add('Reported', { calledForHelp: true });
  for (const group of file.statements) for (const topic of group.topics) add('Said', { say: group.kind, topic });
  for (const id of Object.keys(file.findings)) add('Asked', { ask: id });
  return out;
}

// ── What stands, and what does not ─────────────────────────────────────────

export interface Standing {
  /** The case whole, when its shape is sound. */
  file?: CaseFile;
  /** What stops it compiling or loading. Empty when it runs. */
  errors: string[];
  /** Expected actions nothing in the case marks: an instructor's to mark. */
  unmarked: string[];
  /** Scenario events nothing in the case sets off: an instructor's to fire. */
  unfired: string[];
  /** What a learner station would be sent, when the case runs. */
  view?: LearnerView;
}

/**
 * Check a draft against its scenario and the library, as far as it gets.
 * Never throws: a file that cannot be checked is one that does not stand.
 */
export function standing(draft: Draft, scenario: Scenario, library: Record<string, unknown>, options: AuthorOptions = {}): Standing {
  try {
    return stands(draft, scenario, library, options);
  } catch (error) {
    return { errors: [`case: this file could not be checked (${error instanceof Error ? error.message : 'unknown error'})`], unmarked: [], unfired: [] };
  }
}

function stands(draft: Draft, scenario: Scenario, library: Record<string, unknown>, options: AuthorOptions): Standing {
  const whole = assembleCase(draft, library);
  if (!whole.ok) return { errors: whole.errors, unmarked: [], unfired: [] };
  const file = whole.file;
  const marked = new Set(Object.keys(file.actions));
  const fired = new Set(file.events.flatMap((e) => ('respond' in e ? [e.event, e.below.id, e.above.id] : 'fire' in e && e.fire !== undefined ? [e.fire] : [])));
  const rest = {
    file,
    unmarked: scenario.expectedActions.filter((a) => !marked.has(a.id)).map((a) => a.id),
    unfired: scenario.events.filter((e) => !fired.has(e.id)).map((e) => e.id),
  };
  const compiled = compileCase(draft, scenario, { ...options, library });
  if (!compiled.ok) return { ...rest, errors: compiled.errors };
  const loaded = loadCase(compiled.case, options.kinds);
  if (!loaded.ok) return { ...rest, errors: loaded.errors };
  const lint = lintPack(loaded.loaded.pack);
  return { ...rest, errors: lint.problems, view: learnerView(loaded.loaded.pack, loaded.loaded.layout) };
}

// ── The edits an author makes ──────────────────────────────────────────────

const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);
const record = <T>(value: unknown): Record<string, T> => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, T>) : {});

/** Drop a library item into the case, after what is already there. */
export function withItem(draft: Draft, itemId: string): Draft {
  const use = list<string>(draft.use);
  return use.includes(itemId) ? draft : { ...draft, use: [...use, itemId] };
}

/** Take a library item out again. What the case wrote about its parts stays. */
export function withoutItem(draft: Draft, itemId: string): Draft {
  return { ...draft, use: list<string>(draft.use).filter((id) => id !== itemId) };
}

/** A shelf of the tray, as a case file writes one. */
type Shelf = CaseFile['shelves'][number];

/**
 * Put one of the case's medications or controls on a shelf of the tray, in
 * the case itself. `file` is the case whole. A thing goes on one shelf, so
 * it is taken off whichever it was on; a shelf a library item brought is
 * written into the case with the change, and the case's own word then
 * stands over the item's, where the item's stood: its tab does not move.
 * A shelf the case does not have yet is made, named `label` (its id when
 * none is given), and goes last. With no shelf named the thing is only
 * taken off: on a tray that has shelves it is then drawn under "Other".
 *
 * A shelf left with nothing on it goes from the case. One a library item
 * brought cannot go that way, because the item's own stands again: the
 * case then says the thing is on two shelves, and does not compile.
 */
export function withShelved(draft: Draft, file: CaseFile, itemId: string, shelfId: string | undefined, label?: string): Draft {
  const on = file.shelves.filter((shelf) => shelf.items.includes(itemId));
  if (on.length === (shelfId === undefined ? 0 : 1) && on.every((shelf) => shelf.id === shelfId)) return draft;
  // The case's own shelves as written: a list, each entry read as it is found.
  let shelves = list<unknown>(draft.shelves);
  const is = (id: string) => (entry: unknown) => record<unknown>(entry).id === id;
  // A shelf's `manualOnly` is written only where the case wrote it. One a
  // library item brought is not copied in: assembly keeps it on the shelf
  // by its id, and a case kept without the word reads as it always did.
  const put = ({ manualOnly: _brought, ...rest }: Shelf) => {
    const shelf: Shelf = record<unknown>(shelves.find(is(rest.id))).manualOnly === true ? { ...rest, manualOnly: true } : rest;
    shelves = shelves.some(is(shelf.id)) ? shelves.map((entry) => (is(shelf.id)(entry) ? shelf : entry)) : [...shelves, shelf];
  };
  for (const shelf of on) {
    if (shelf.id === shelfId) continue;
    const items = shelf.items.filter((item) => item !== itemId);
    if (items.length > 0) put({ ...shelf, items });
    else shelves = shelves.filter((entry) => !is(shelf.id)(entry));
  }
  if (shelfId !== undefined) {
    const shelf: Shelf = file.shelves.find((entry) => entry.id === shelfId) ?? { id: shelfId, label: (label ?? shelfId).slice(0, TRAY_LIMITS.label), items: [] };
    put(shelf.items.includes(itemId) ? shelf : { ...shelf, items: [...shelf.items, itemId] });
  }
  return { ...draft, shelves };
}

/**
 * Say what counts as one of the scenario's expected actions, in the case
 * itself: it replaces what a library item says of the same action. With no
 * criterion, the case's own word is taken back (an item's stands again, or
 * the action is the instructor's to mark).
 */
export function withAction(draft: Draft, actionId: string, done: Criterion | undefined): Draft {
  const actions = { ...record<unknown>(draft.actions) };
  if (done === undefined) delete actions[actionId];
  else actions[actionId] = { ...record<unknown>(actions[actionId]), done };
  return { ...draft, actions };
}

/** The id of the rule an author's page writes for an event. */
export const authoredRule = (eventId: string) => `author-${eventId}`;

/**
 * Say what sets off one of the scenario's events, once, in the case itself.
 * It replaces what the page wrote before for that event (and a blank case's
 * own timing of it, which has no id), and leaves rules written any other
 * way alone. With no criterion, the page's rule goes.
 */
export function withTrigger(draft: Draft, eventId: string, when: Criterion | undefined): Draft {
  const mine = (e: unknown) => {
    const rule = record<unknown>(e);
    return rule.fire === eventId && 'when' in rule && !('on' in rule) && (rule.id === authoredRule(eventId) || rule.id === undefined);
  };
  const events = list<EventEntry>(draft.events).filter((e) => !mine(e));
  return { ...draft, events: when === undefined ? events : [...events, { id: authoredRule(eventId), fire: eventId, when }] };
}

/** The scenario's events a checked case can set off. None when it could not be put together. */
export function setOffBy(stands: Pick<Standing, 'file' | 'unfired'> | null, scenario: Pick<Scenario, 'events'>): ReadonlySet<string> {
  if (!stands?.file) return new Set();
  const left = new Set(stands.unfired);
  return new Set(scenario.events.map((e) => e.id).filter((id) => !left.has(id)));
}

/** What sets off each of the scenario's events in this case, in words. */
export function triggers(file: CaseFile, scenario: Scenario): Record<string, string[]> {
  // Kept by event in a map: an event's id is the case's, and a plain
  // lookup would find `constructor` on any object.
  const out = new Map<string, string[]>();
  const add = (eventId: string, words: string) => void out.set(eventId, [...(out.get(eventId) ?? []), words]);
  for (const e of file.events) {
    if ('limit' in e) continue;
    if ('respond' in e) {
      const med = listed(file.medications, e.respond)?.label ?? e.respond;
      add(e.event, `${med}: ${e.usual.from} to ${e.usual.to} ${e.unit} in all`);
      continue;
    }
    if (e.fire === undefined) continue;
    if ('on' in e) add(e.fire, `each time ${describe(e.on, file, scenario)}${e.when === undefined ? '' : `, while ${describe(e.when, file, scenario)}`}`);
    else add(e.fire, `once, when ${describe(e.when, file, scenario)}`);
  }
  return Object.fromEntries(out);
}

// ── Keeping up with the scenario ───────────────────────────────────────────

/** What of a scenario a case's rules name by id. */
export type Named = 'event' | 'action' | 'phase';

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Every criterion in a tree of them, rewritten by `each` from the leaves up. */
function criteria(c: unknown, each: (c: Record<string, unknown>) => Record<string, unknown>): unknown {
  if (!isObject(c)) return c;
  if (Array.isArray(c.all)) return { ...c, all: c.all.map((x) => criteria(x, each)) };
  if (Array.isArray(c.any)) return { ...c, any: c.any.map((x) => criteria(x, each)) };
  if ('not' in c) return { ...c, not: criteria(c.not, each) };
  return each(c);
}

/** A draft with every criterion in it rewritten: wherever the format has one. */
function withCriteria(draft: Draft, each: (c: Record<string, unknown>) => Record<string, unknown>): Draft {
  const at = (holder: unknown, keys: readonly string[]): unknown => {
    if (!isObject(holder)) return holder;
    const out = { ...holder };
    for (const key of keys) if (key in out) out[key] = criteria(out[key], each);
    return out;
  };
  const out: Draft = { ...draft };
  if (isObject(draft.named)) out.named = Object.fromEntries(Object.entries(draft.named).map(([k, c]) => [k, criteria(c, each)]));
  if (Array.isArray(draft.phases)) out.phases = draft.phases.map((p) => at(p, ['when']));
  if (Array.isArray(draft.ends)) out.ends = draft.ends.map((e) => at(e, ['when']));
  if (Array.isArray(draft.events)) out.events = draft.events.map((e) => at(e, ['when', 'on']));
  if (isObject(draft.actions)) {
    out.actions = Object.fromEntries(
      Object.entries(draft.actions).map(([k, a]) => {
        const action = at(a, ['done', 'opens', 'deadline', 'incorrect']);
        if (!isObject(action) || !Array.isArray(action.hints)) return [k, action];
        return [k, { ...action, hints: action.hints.map((h) => at(h, ['when'])) }];
      }),
    );
  }
  if (isObject(draft.findings)) {
    out.findings = Object.fromEntries(
      Object.entries(draft.findings).map(([k, f]) => (isObject(f) && Array.isArray(f.instead) ? [k, { ...f, instead: f.instead.map((i) => at(i, ['when'])) }] : [k, f])),
    );
  }
  return out;
}

/** The ids of the events a case adds itself: copies, and the bands of a response. */
function ownEvents(draft: Draft): Set<string> {
  const ids = new Set<string>();
  const add = (id: unknown) => typeof id === 'string' && ids.add(id);
  if (Array.isArray(draft.copies)) for (const c of draft.copies) if (isObject(c)) add(c.id);
  if (Array.isArray(draft.events)) {
    for (const e of draft.events) {
      if (!isObject(e)) continue;
      if (isObject(e.below)) add(e.below.id);
      if (isObject(e.above)) add(e.above.id);
    }
  }
  return ids;
}

/** The same value when nothing in it changed, so a caller can tell. */
const unchanged = (before: Draft, after: Draft): Draft => (JSON.stringify(before) === JSON.stringify(after) ? before : after);

/**
 * A case's rules after one of its scenario's events, expected actions or
 * phases took a new id: every place the rules name it by the old id names
 * it by the new one. For an event that is the rules that fire it or scale
 * it, an event copied from it, a criterion that waits for its time or for
 * it to have happened, a log
 * line that prints its label, and the id of the rule the authoring page
 * wrote for it. What a library item says is the library's and is not
 * rewritten: a rule of an item's that names the old id is said by
 * `standing`, as before. The draft itself is returned when it names
 * nothing by the old id.
 *
 * A name is all the rules hold, so a rule follows whatever had that id when
 * it was renamed: rules still naming an event that was removed follow a new
 * event that is given the removed one's id and then renamed. Until then
 * `standing` says such a rule names nothing.
 */
export function renamed(draft: Draft, kind: Named, from: string, to: string): Draft {
  if (from === to) return draft;
  const swap = (value: unknown) => (value === from ? to : value);
  if (kind === 'action') {
    if (!isObject(draft.actions) || !Object.prototype.hasOwnProperty.call(draft.actions, from)) return draft;
    // In place, so the order the actions are written in is kept. Something
    // left under the new id by an action long gone gives way to this one.
    const kept = Object.entries(draft.actions).filter(([k]) => k !== to);
    return { ...draft, actions: Object.fromEntries(kept.map(([k, v]) => [k === from ? to : k, v])) };
  }
  if (kind === 'phase') {
    const out: Draft = { ...draft };
    if (Array.isArray(draft.phases)) out.phases = draft.phases.map((p) => (isObject(p) ? { ...p, from: swap(p.from), to: swap(p.to) } : p));
    if (Array.isArray(draft.events)) out.events = draft.events.map((e) => (isObject(e) && isObject(e.then) ? { ...e, then: { ...e.then, phase: swap(e.then.phase) } } : e));
    return unchanged(draft, out);
  }
  // An event the case adds itself (a copy, a band of a response) can be
  // written with the same id. The rules then mean the case's own event by
  // that id, which has not been renamed: nothing follows.
  if (ownEvents(draft).has(from)) return draft;
  const printed = (text: unknown) => (typeof text === 'string' ? text.split(`{label:${from}}`).join(`{label:${to}}`) : text);
  const out = withCriteria(draft, (c) => ('atItsTime' in c ? { ...c, atItsTime: swap(c.atItsTime) } : 'happened' in c ? { ...c, happened: swap(c.happened) } : c));
  if (Array.isArray(out.events)) {
    out.events = out.events.map((e) => {
      if (!isObject(e)) return e;
      const next = { ...e };
      for (const key of ['fire', 'event', 'from'] as const) if (key in next) next[key] = swap(next[key]);
      if ('log' in next) next.log = printed(next.log);
      if (next.id === authoredRule(from)) next.id = authoredRule(to);
      return next;
    });
  }
  if (Array.isArray(out.copies)) out.copies = out.copies.map((c) => (isObject(c) ? { ...c, of: swap(c.of) } : c));
  return unchanged(draft, out);
}

/**
 * A case's rules after one of its scenario's events, expected actions or
 * phases was removed: what the rules say only of it goes with it. For an
 * action that is what counts as it. For a phase, the rules that move the
 * case into it or out of it, and a rule that also moved the case there
 * keeps the rest of what it does. For an event, the rules that fire it and
 * do nothing else (one that also writes a line, tells the learners or moves
 * the case to a phase is kept, less the firing), the rules that scale it,
 * and an event copied from it.
 *
 * What cannot be taken out without deciding something for the author is
 * left, and `standing` then says it: a criterion that waits for the removed
 * event's time or for it to have happened, a log line that prints its label, a rule left with a line
 * to say and no id of its own. The draft itself is
 * returned when it names nothing of what was removed.
 */
export function dropped(draft: Draft, kind: Named, id: string): Draft {
  if (kind === 'action') {
    if (!isObject(draft.actions) || !Object.prototype.hasOwnProperty.call(draft.actions, id)) return draft;
    const { [id]: _gone, ...actions } = draft.actions;
    return { ...draft, actions };
  }
  const out: Draft = { ...draft };
  if (kind === 'phase') {
    if (Array.isArray(draft.phases)) out.phases = draft.phases.filter((p) => !(isObject(p) && (p.from === id || p.to === id)));
    if (Array.isArray(draft.events)) {
      out.events = draft.events.flatMap((e) => {
        if (!isObject(e) || !isObject(e.then) || e.then.phase !== id) return [e];
        const { then: _gone, ...rest } = e;
        return [rest];
      });
    }
    return unchanged(draft, out);
  }
  if (Array.isArray(draft.events)) {
    out.events = draft.events.flatMap((e) => {
      if (!isObject(e)) return [e];
      if ('respond' in e) return e.event === id || e.from === id ? [] : [e];
      if (e.fire !== id) return [e];
      const { fire: _gone, ...rest } = e;
      // A rule that does more keeps doing it. One that also moved the case
      // to a phase is kept too, though it no longer stands by itself:
      // `standing` says so, and whether the case still moves there is the
      // author's to say.
      const more = rest.signal !== undefined || rest.log !== undefined || rest.tell !== undefined || rest.then !== undefined;
      return more ? [rest] : [];
    });
  }
  if (Array.isArray(draft.copies)) out.copies = draft.copies.filter((c) => !(isObject(c) && c.of === id));
  return unchanged(draft, out);
}

// ── What is wrong, where an author would look for it ───────────────────────

export interface Problem {
  /** Where it is, in the page's words: "What counts as “Call for help”". Empty when the problem names no place. */
  where: string;
  /** What is wrong, as the check wrote it, less the place. */
  what: string;
  /** The scenario's expected action it is about, when it is about one the scenario has. */
  action?: string;
  /** The scenario's event it is about, when it is about one the scenario has. */
  event?: string;
}

const quote = (text: string) => `“${text}”`;

/**
 * One of `standing`'s errors, with its place said the way an authoring page
 * shows it and not as a path into the file. `file` is the case whole, when
 * its shape was sound (`Standing.file`): the compiler counts a case's rules
 * in the file whole, after what its library items bring, so that is where a
 * rule is looked up by its number. With no file the error is from the shape
 * check, whose numbers count the draft's own entries.
 */
export function explain(error: string, file: CaseFile | undefined, scenario: Scenario): Problem {
  const colon = error.indexOf(': ');
  const place = colon > 0 ? error.slice(0, colon) : '';
  // A place is a path with no spaces in it, or a library item by name, or
  // a named criterion, whose name is the author's and may be several words.
  if (place === '' || (/\s/.test(place) && !/^library "/.test(place) && !/^named\./.test(place))) return { where: '', what: error };
  const what = error.slice(colon + 2);
  const [head, key, ...rest] = place.split('.');
  const nth = (word: string) => `${word} ${Number(key) + 1}`;
  const event = (id: unknown) => (typeof id === 'string' ? scenario.events.find((e) => e.id === id) : undefined);

  if (head === 'actions' && key !== undefined) {
    const id = [key, ...rest].join('.');
    const action = scenario.expectedActions.find((a) => a.id === id) ?? scenario.expectedActions.find((a) => a.id === key);
    return action ? { where: `What counts as ${quote(action.label)}`, what, action: action.id } : { where: `What counts as ${quote(id)}`, what };
  }
  if (head === 'events' && key !== undefined && /^\d+$/.test(key)) {
    // With the case whole, the number counts what its library items bring
    // too, and is not one an author can find a rule by.
    const entry = file?.events[Number(key)];
    // A rule that tells a line of the script. The shape check counts the
    // case's own rules as the case file has them: the scenario's rules
    // less any whose line is told to nobody yet.
    const filled = file === undefined && scenario.rules !== undefined ? withScriptLines(scenario.rules, scenario).events : undefined;
    const own: unknown = Array.isArray(filled) ? filled[Number(key)] : undefined;
    const gone = lineOf(own);
    if (gone !== undefined && scenario.rules !== undefined && linesToldTwice(scenario.rules).has(gone)) {
      const line = scriptLines(scenario).find((cue) => cue.id === gone);
      const words = line?.text.trim() ?? '';
      return {
        where: `The script line ${quote(words === '' ? gone : words.length > 48 ? `${words.slice(0, 48)}…` : words)}, told to the learner station`,
        what: `more than one entry of the case file tells this line (“line”: “${gone}”), and a line is told by one. Keep one of them; to tell it on either of two things, join them in one “when”`,
      };
    }
    if (gone !== undefined) {
      return {
        where: 'A script line told to the learner station',
        what: `the line it tells (“${gone}”) is no longer in the script. Take that entry out of the case file`,
      };
    }
    if (isObject(own) && typeof own.id === 'string' && typeof own.tell === 'string') {
      const told = own.id;
      const line = scriptLines(scenario).find((cue) => told.startsWith(lineRule(cue.id)));
      if (line !== undefined) return { where: `The script line ${quote(own.tell.length > 48 ? `${own.tell.slice(0, 48)}…` : own.tell)}, told to the learner station`, what };
    }
    if (entry === undefined) return { where: file ? 'One of the event rules' : nth('Event rule'), what };
    if ('limit' in entry) return { where: `The limit on ${listed(file?.medications ?? {}, entry.limit)?.label ?? entry.limit}`, what };
    if ('respond' in entry) {
      const found = event(entry.event);
      return { where: `The response to ${listed(file?.medications ?? {}, entry.respond)?.label ?? entry.respond}`, what, ...(found ? { event: found.id } : {}) };
    }
    const found = event(entry.fire);
    if (found) return { where: `What sets off ${quote(found.label)}`, what, event: found.id };
    if (entry.fire !== undefined) return { where: `What sets off ${quote(entry.fire)}`, what };
    if (entry.tell !== undefined) return { where: `The line ${quote(entry.tell.length > 48 ? `${entry.tell.slice(0, 48)}…` : entry.tell)}`, what };
    return { where: 'One of the event rules', what };
  }
  if (head === 'events') return { where: 'What sets off the events', what };
  if (head === 'actions') return { where: 'What counts', what };
  if (head === 'findings' && key !== undefined) return { where: `The finding ${quote(listed(file?.findings ?? {}, key)?.label ?? key)}`, what };
  if (head === 'shelves' && key !== undefined) return { where: `The shelf ${quote(file?.shelves.find((s) => s.id === key)?.label ?? key)}`, what };
  if (head === 'phases') return { where: key === undefined ? 'When the case moves on' : `When the case moves on (${nth('rule')})`, what };
  if (head === 'ends') return { where: 'When the case ends', what };
  if (head === 'statements') return { where: 'What learners can say', what };
  if (head === 'copies') return { where: key === undefined ? 'Copied events' : nth('Copied event'), what };
  if (head === 'named' && key !== undefined) return { where: `The named criterion ${quote(place.slice('named.'.length))}`, what };
  if (head === 'medications' && key !== undefined) return { where: `The medication ${quote(key)}`, what };
  if (head === 'machine' && key !== undefined) return { where: `The control ${quote(key)}`, what };
  if (head === 'opening') return { where: 'The opening for learners', what };
  if (head === 'physiology' || head === 'monitoring' || head === 'patient') return { where: 'The patient', what };
  if (head === 'formulary') return { where: 'The tray', what };
  if (head === 'layout') return { where: 'The learner station', what };
  if (head === 'use') return { where: 'From the library', what };
  const item = /^library "(.*)"$/.exec(place);
  if (item) return { where: `The library item ${quote(item[1])}`, what };
  if (place === 'case' || place === 'scenario') return { where: 'This case', what };
  // A place this does not know is a path into something an author never
  // sees: the case, and the sentence as it was written.
  return { where: 'This case', what };
}
