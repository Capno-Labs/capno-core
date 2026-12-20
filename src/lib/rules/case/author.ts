import type { Scenario } from '../../engine';
import { lintPack, listed, SCRIPTED_PATIENT } from '../session';
import { assembleCase, compileCase, type CompileOptions } from './compile';
import { learnerView, type STATEMENT_KINDS } from './layout';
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
  const put = (shelf: Shelf) => {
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
