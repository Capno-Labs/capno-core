import type { Scenario, ScenarioEvent } from '../../engine';
import type { Condition } from '../director';
import type { GiveUnit } from '../protocol';
import type { PatientKind } from '../session';
import { deviceFact } from '../session/patient';
import type { RawCase } from './layout';
import { paced, paceSchema, type Pace } from './pace';
import { caseFileSchema, libraryItemSchema, LIMITS, type CaseFile, type Criterion, type EventEntry, type LibraryItem } from './schema';
import { TRAY_LIMITS } from './view';

/**
 * Turn a case file into the pack a session runs and the layout a learner
 * station draws. Pure: the same file, scenario and library give the same
 * case. What comes out is raw, as a hand-written case is, and goes through
 * `loadCase` like one, so the rules runtime's own checks still have the
 * last word.
 *
 * The checks here are the author's: every id a case names must be something
 * the case, the library or its scenario has, said in the case's own words.
 * A case with a problem does not compile.
 *
 * Nothing a case is made of is kept here. The library of items a case can
 * `use`, the kinds of patient besides the scripted one and the paces a case
 * can name are all the host's, passed in.
 */

/** Where a total may sit a hair off a band's edge: amounts are sums of
 *  floating-point numbers, and two halves must count as the whole. In the
 *  base unit (mg, mL, units). */
const TOLERANCE = 1e-6;

/** What the engine's cuff cycles at when a scenario does not say
 *  (`MonitoringConfig.nibpIntervalSec`, `SimulationEngine`). Read only to
 *  pace it for a case that asks for `cuffAtPace`; a test holds this to
 *  the engine. */
export const ENGINE_CUFF_SEC = 180;

/** How many of its base unit (mg, mL, units) one of each written unit is,
 *  and the fact the patient keeps the total under. */
const UNIT: Record<GiveUnit, { toBase: (n: number) => number; total: string }> = {
  mcg: { toBase: (n) => n / 1000, total: 'totalMg' },
  mg: { toBase: (n) => n, total: 'totalMg' },
  g: { toBase: (n) => n * 1000, total: 'totalMg' },
  mL: { toBase: (n) => n, total: 'totalMl' },
  L: { toBase: (n) => n * 1000, total: 'totalMl' },
  units: { toBase: (n) => n, total: 'totalUnits' },
};

type Bounds = { gt?: number; gte?: number; lt?: number; lte?: number };
const only = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
const bounded = (b: Bounds, by: (n: number) => number = (n) => n): Bounds =>
  only({
    gt: b.gt === undefined ? undefined : by(b.gt),
    gte: b.gte === undefined ? undefined : by(b.gte),
    lt: b.lt === undefined ? undefined : by(b.lt),
    lte: b.lte === undefined ? undefined : by(b.lte),
  });
const has = (list: object, key: string) => Object.prototype.hasOwnProperty.call(list, key);

type Rule = { id: string; when: Condition; do: Record<string, unknown>[] };
type Reaction = { id: string; on: Condition; when?: Condition; do: Record<string, unknown>[] };

export interface CompileOptions {
  /** The library a case's `use` draws on: items by id, as read from
   *  wherever the host keeps them. None is built in. */
  library?: Record<string, unknown>;
  /** The kinds of patient the host runs besides the scripted one: a case
   *  on one of them may strip the numbers it computes from a copied event. */
  kinds?: readonly PatientKind[];
  /** The paces a case's `physiology.pace` can name. None is built in. */
  paces?: Record<string, Pace>;
}

export type Compiled = { ok: true; case: RawCase } | { ok: false; errors: string[] };

/**
 * Why a file is too deep or too large to be read as a case, if it is.
 * Looked at before anything else and without recursion, so that a file
 * made to be deep cannot run the reader out of stack.
 */
export function tooMuch(raw: unknown): string | undefined {
  const stack: { value: unknown; depth: number }[] = [{ value: raw, depth: 1 }];
  let values = 0;
  while (stack.length > 0) {
    const { value, depth } = stack.pop()!;
    values += 1;
    if (values > LIMITS.values) return `a case holds at most ${LIMITS.values} values`;
    if (value === null || typeof value !== 'object') continue;
    if (depth > LIMITS.depth) return `a case nests at most ${LIMITS.depth} deep`;
    for (const inner of Array.isArray(value) ? value : Object.values(value)) stack.push({ value: inner, depth: depth + 1 });
  }
  return undefined;
}

const RECORDS = ['medications', 'machine', 'steps', 'findings', 'topics', 'cast', 'named', 'actions'] as const;
const LISTS = ['statements', 'phases', 'events', 'copies', 'ends'] as const;

/**
 * Shelves laid down, one list after another, into one. A list keeps its
 * order wherever a case is kept, which a record's keys do not; and a shelf
 * has an id, so a later shelf of an id already there replaces the earlier
 * one where it stood, as a later entry of a record does. That is how a
 * case restates a shelf it was given (its name, or what is on it) without
 * moving its tab. A case that wants one-tap amounts beside a shared shelf
 * puts those things on a shelf of its own, under another id.
 */
function laidShelves(lists: readonly CaseFile['shelves'][]): CaseFile['shelves'] {
  const stands = new Map<string, number>();
  const out: CaseFile['shelves'] = [];
  for (const shelf of lists.flat()) {
    const at = stands.get(shelf.id);
    if (at === undefined) stands.set(shelf.id, out.push(shelf) - 1);
    // The one thing a restated shelf does not undo: a shelf marked
    // `manualOnly` stays so under its id, so a case that adds to a shared
    // shelf, or renames it, does not bring one-tap amounts back onto it.
    else out[at] = out[at].manualOnly ? { ...shelf, manualOnly: true } : shelf;
  }
  return out;
}

/**
 * A case with everything it uses laid down under it: each library item
 * once, in the order named (an item's own `use` first), then the case's own
 * parts. A later entry of the same name replaces an earlier one where it
 * stood; lists run on. Shelves are a list of named entries and do both.
 */
function assemble(file: CaseFile, library: Record<string, unknown>, bad: (where: string, what: string) => void): CaseFile {
  const laid: LibraryItem[] = [];
  const seen = new Set<string>();
  const lay = (ids: readonly string[], from: string) => {
    for (const itemId of ids) {
      if (seen.has(itemId)) continue;
      seen.add(itemId);
      if (!has(library, itemId)) {
        bad(from, `the library has no "${itemId}"`);
        continue;
      }
      const parsed = libraryItemSchema.safeParse(library[itemId]);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) bad(`library "${itemId}"`, `${issue.path.join('.') || 'item'}: ${issue.message}`);
        continue;
      }
      lay(parsed.data.use, `library "${itemId}"`);
      laid.push(parsed.data);
    }
  };
  lay(file.use, 'use');
  const out = { ...file, use: [] } as Record<string, unknown>;
  for (const part of RECORDS) out[part] = Object.assign({}, ...laid.map((item) => item[part]), file[part]);
  for (const part of LISTS) out[part] = [...laid.flatMap((item) => item[part] as unknown[]), ...file[part]];
  out.shelves = laidShelves([...laid.map((item) => item.shelves), file.shelves]);
  // Only when something names a device, so that a case with none is
  // assembled into what it always was.
  const devices = Object.assign({}, ...laid.map((item) => item.devices ?? {}), file.devices ?? {});
  if (Object.keys(devices).length > 0) out.devices = devices;
  else delete out.devices;
  return out as CaseFile;
}

/**
 * A case file whole: everything it uses of the library written into it, as
 * if it had been written in one piece. What an editor shows, and what
 * `compileCase` works from.
 */
export function assembleCase(raw: unknown, library: Record<string, unknown> = {}): { ok: true; file: CaseFile } | { ok: false; errors: string[] } {
  const much = tooMuch(raw);
  if (much) return { ok: false, errors: [`case: ${much}`] };
  const parsed = caseFileSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join('.') || 'case'}: ${i.message}`) };
  }
  const errors: string[] = [];
  const file = assemble(parsed.data, library, (where, what) => void errors.push(`${where}: ${what}`));
  return errors.length > 0 ? { ok: false, errors } : { ok: true, file };
}

export function compileCase(raw: unknown, scenario: Scenario, options: CompileOptions = {}): Compiled {
  const much = tooMuch(raw);
  if (much) return { ok: false, errors: [`case: ${much}`] };
  const parsed = caseFileSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join('.') || 'case'}: ${i.message}`) };
  }
  const errors: string[] = [];
  const bad = (where: string, what: string) => void errors.push(`${where}: ${what}`);
  const file = assemble(parsed.data, options.library ?? {}, bad);
  const kinds = options.kinds ?? [];
  const paces = options.paces ?? {};
  if (file.scenario !== scenario.id) bad('scenario', `this case is written for "${file.scenario}", not "${scenario.id}"`);

  const classes = new Set(Object.values(file.medications).map((m) => m.class));
  const scenarioEvent = (eventId: string) => scenario.events.find((e) => e.id === eventId);
  const computed: readonly string[] = kinds.find((k) => k.id === file.patient)?.ownedVitals ?? [];

  // ── The patient's own settings, for one that is not scripted ─────────────
  let pace: Pace | undefined;
  let physiology: Record<string, unknown> | undefined;
  if (file.physiology) {
    const { pace: named, ...rest } = file.physiology;
    if (typeof named === 'string') {
      if (!has(paces, named)) bad('physiology.pace', `there is no pace "${named}"`);
      else pace = paces[named];
    } else if (named !== undefined) {
      const written = paceSchema.safeParse(named);
      if (written.success) pace = written.data;
      else for (const issue of written.error.issues) bad('physiology.pace', `${issue.path.join('.') || 'pace'}: ${issue.message}`);
    }
    const of = <T extends { item?: string }>(list: Record<string, T>) =>
      Object.fromEntries(Object.entries(list).flatMap(([k, v]) => (v.item === undefined ? [] : [[k, v.item]])));
    physiology = only({ ...rest, gives: of(file.medications), turns: of(file.machine), pace });
  }
  if (file.monitoring?.cuffAtPace && !pace) bad('monitoring', 'the cuff can only keep a pace the patient has: give physiology.pace');

  // ── Events the case adds: scaled responses first, then copies ────────────
  const added: ScenarioEvent[] = [];
  const eventIds = new Set(scenario.events.map((e) => e.id));
  const add = (where: string, event: ScenarioEvent) => {
    if (eventIds.has(event.id)) return bad(where, `there is already an event "${event.id}"`);
    eventIds.add(event.id);
    added.push(event);
  };
  /** The response event with the change it makes from `from` scaled. Its
   *  timing and everything else are the scenario's. */
  const scaled = (of: ScenarioEvent, from: ScenarioEvent, band: { id: string; label: string; description: string; share: number }): ScenarioEvent => {
    const [effect] = of.effects;
    const start = (from.effects[0]?.vitals ?? {}) as Record<string, number | undefined>;
    const vitals = Object.fromEntries(
      Object.entries(effect?.vitals ?? {}).map(([key, to]) => {
        const at = start[key];
        return [key, at === undefined ? to : Math.round(at + ((to as number) - at) * band.share)];
      }),
    );
    return { ...of, id: band.id, label: band.label, description: band.description, effects: [{ ...effect, vitals }] };
  };
  for (const [i, entry] of file.events.entries()) {
    if (!('respond' in entry)) continue;
    const where = `events.${i}`;
    const usual = scenarioEvent(entry.event);
    const from = scenarioEvent(entry.from);
    if (!usual) bad(where, `the scenario has no event "${entry.event}"`);
    if (!from) bad(where, `the scenario has no event "${entry.from}"`);
    if (usual && usual.effects.length !== 1) bad(where, `"${entry.event}" must have exactly one effect to be scaled`);
    if (usual && from && usual.effects.length === 1) {
      add(where, scaled(usual, from, entry.below));
      add(where, scaled(usual, from, entry.above));
    }
  }
  for (const [i, copy] of file.copies.entries()) {
    const where = `copies.${i}`;
    const of = scenarioEvent(copy.of);
    if (!of) {
      bad(where, `the scenario has no event "${copy.of}"`);
      continue;
    }
    const without = copy.without === undefined ? [] : typeof copy.without === 'string' ? [copy.without] : copy.without;
    if (without.includes('computed') && computed.length === 0) bad(where, `a ${file.patient} patient computes no numbers to leave out`);
    add(
      where,
      only({
        ...of,
        id: copy.id,
        label: copy.label ?? of.label,
        description: copy.description ?? (copy.adds ? `${of.description} ${copy.adds}` : of.description),
        effects:
          without.length > 0
            ? of.effects.map(({ rhythm, ...effect }) =>
                only({
                  ...effect,
                  rhythm: without.includes('rhythm') ? undefined : rhythm,
                  vitals: without.includes('computed')
                    ? Object.fromEntries(Object.entries(effect.vitals ?? {}).filter(([key]) => !computed.includes(key)))
                    : effect.vitals,
                }),
              )
            : of.effects,
      }) as ScenarioEvent,
    );
  }
  const fired = new Set<string>();
  const fires = (where: string, eventId: string) => {
    fired.add(eventId);
    if (!eventIds.has(eventId)) bad(where, `there is no event "${eventId}"`);
    return { fireEvent: eventId };
  };

  // ── Criteria, in the case's words, to the rules runtime's conditions ─────
  const medication = (where: string, item: string) => {
    if (!has(file.medications, item)) bad(where, `"${item}" is not one of the case's medications`);
    return has(file.medications, item) ? file.medications[item] : undefined;
  };
  const control = (where: string, target: string) => {
    if (!has(file.machine, target)) bad(where, `"${target}" is not one of the machine's controls`);
  };
  const totalFact = (where: string, item: string, unit: GiveUnit) => {
    const listed = medication(where, item);
    if (listed && UNIT[listed.unit].total !== UNIT[unit].total) bad(where, `"${item}" is written in ${listed.unit}, which ${unit} does not measure`);
    return `${item}.${UNIT[unit].total}`;
  };
  const resolving = new Set<string>();
  const NEVER: Condition = { fact: 'elapsedSec', lt: 0 };
  // A named criterion is written out wherever it is used, so a few names
  // that use each other twice over can come to millions of criteria. The
  // rules of a case come to a few hundred.
  let written = 0;
  const condition = (where: string, c: Criterion): Condition => {
    written += 1;
    if (written > LIMITS.criteria) {
      if (written === LIMITS.criteria + 1) bad('case', `its criteria come to more than ${LIMITS.criteria} once the named ones are written out`);
      return NEVER;
    }
    if (typeof c === 'string') {
      if (!has(file.named, c)) {
        bad(where, `there is no named criterion "${c}"`);
        return NEVER;
      }
      if (resolving.has(c)) {
        bad(where, `the named criterion "${c}" refers to itself`);
        return NEVER;
      }
      resolving.add(c);
      const out = condition(`named.${c}`, file.named[c]);
      resolving.delete(c);
      return out;
    }
    if ('all' in c) return { all: c.all.map((x) => condition(where, x)) };
    if ('any' in c) return { any: c.any.map((x) => condition(where, x)) };
    if ('not' in c) return { not: condition(where, c.not) };
    if ('give' in c) {
      medication(where, c.give);
      return { action: 'drug', where: { agent: c.give } };
    }
    if ('giveClass' in c) {
      if (!classes.has(c.giveClass)) bad(where, `no medication of the case is of the class "${c.giveClass}"`);
      return { action: 'drug', where: { class: c.giveClass } };
    }
    if ('total' in c) {
      const { total, unit, ...b } = c;
      return { fact: totalFact(where, total, unit), ...bounded(b, UNIT[unit].toBase) };
    }
    if ('fluid' in c) {
      const listed = medication(where, c.fluid);
      // What is counted one at a time is never a volume, so a bolus of it
      // would be a criterion that compiles and is never true.
      if (listed?.counted) bad(where, `"${c.fluid}" is counted in ${listed.unit}, not given by volume: name it with "give", "giveClass" or "total"`);
      return { action: 'fluid', where: { item: c.fluid, volumeMl: { gte: c.atLeastMl } } };
    }
    if ('turn' in c) {
      control(where, c.turn);
      return { action: 'set', where: { target: c.turn, change: c.change } };
    }
    if ('set' in c) {
      const { set, ...b } = c;
      control(where, set);
      return { fact: `set.${set}.value`, ...bounded(b) };
    }
    if ('step' in c) {
      if (!has(file.steps, c.step)) bad(where, `"${c.step}" is not one of the case's steps`);
      return { action: 'perform', where: { what: c.step } };
    }
    if ('device' in c) {
      if (!has(file.devices ?? {}, c.device)) bad(where, `"${c.device}" is not one of the case's devices`);
      return { fact: deviceFact(c.device), eq: c.is === 'on' ? 1 : 0 };
    }
    if ('ask' in c) {
      if (!has(file.findings, c.ask)) bad(where, `"${c.ask}" is not one of the case's findings`);
      return { action: 'ask', where: { what: c.ask } };
    }
    if ('calledForHelp' in c) return { action: 'call_help' };
    if ('say' in c) {
      if (c.topic !== undefined && !has(file.topics, c.topic)) bad(where, `"${c.topic}" is not one of the case's topics`);
      return only({
        action: 'state',
        where: only({ kind: c.say, topic: c.topic }),
        count: c.count,
        distinct: c.distinct,
      }) as Condition;
    }
    if ('atItsTime' in c) {
      const at = scenarioEvent(c.atItsTime)?.autoAtSec;
      if (at === undefined) bad(where, `the scenario gives "${c.atItsTime}" no time of its own`);
      return { fact: 'elapsedSec', gte: at ?? 0 };
    }
    if ('atScenarioEnd' in c) return { fact: 'elapsedSec', gte: scenario.estimatedMinutes * 60 };
    if ('happened' in c) {
      if (!eventIds.has(c.happened)) bad(where, `there is no event "${c.happened}"`);
      return { event: c.happened };
    }
    return only(c) as Condition;
  };

  // ── What happens, and what sets it off ───────────────────────────────────
  const rules: Rule[] = [];
  const reactions: Reaction[] = [];
  const usedIds = new Set<string>();
  const named = (where: string, wanted: string | undefined) => {
    if (wanted === undefined) {
      bad(where, 'needs an id: it fires no event and sends no signal to be named after');
      return '';
    }
    if (usedIds.has(wanted)) bad(where, `two rules are called "${wanted}": give one an id of its own`);
    usedIds.add(wanted);
    return wanted;
  };
  /** A log line, with the case's notice or an event's label put in. */
  const line = (where: string, text: string) =>
    text
      .replace(/\{notice\}/g, () => {
        if (!file.notice) bad(where, 'the case has no notice to write');
        return file.notice ?? '';
      })
      .replace(/\{label:([^}]+)\}/g, (_, eventId: string) => {
        const event = scenarioEvent(eventId);
        if (!event) bad(where, `the scenario has no event "${eventId}"`);
        return event?.label ?? '';
      });
  /** A line the learners are told, given to one of the cast when it names
   *  one. With nobody named it is the line and nothing else, as it has
   *  always compiled. */
  const said = (where: string, tell: string, speaker: string | undefined) => {
    if (speaker !== undefined && !has(file.cast, speaker)) bad(where, `"${speaker}" is not one of the case's cast`);
    return { tell, ...(speaker === undefined ? {} : { speaker }) };
  };
  const happens = (where: string, e: { fire?: string; signal?: string; log?: string; tell?: string; speaker?: string; then?: { phase: string } }) => {
    if (e.then && !scenario.phases.some((p) => p.id === e.then?.phase)) bad(where, `the scenario has no phase "${e.then.phase}"`);
    return [
      ...(e.fire === undefined ? [] : [fires(where, e.fire)]),
      ...(e.signal === undefined ? [] : [{ signal: e.signal }]),
      ...(e.log === undefined ? [] : [{ log: line(where, e.log) }]),
      // The format refuses a speaker with no line, so one is only ever met here with its line.
      ...(e.tell === undefined ? [] : [said(where, e.tell, e.speaker)]),
      ...(e.then ? [{ setPhase: e.then.phase }] : []),
    ];
  };
  const overTotal = (where: string, item: string, unit: GiveUnit, total: number, overNote: string) => {
    const high = UNIT[unit].toBase(total) + TOLERANCE;
    rules.push({ id: named(where, `${item}-over-total`), when: { fact: totalFact(where, item, unit), gt: high }, do: [{ log: overNote }] });
    return high;
  };
  const entry = (i: number, e: EventEntry) => {
    const where = `events.${i}`;
    if ('limit' in e) {
      overTotal(where, e.limit, e.unit, e.total, e.overNote);
      return;
    }
    if ('respond' in e) {
      if (e.usual.from > e.usual.to) bad(where, 'the usual amounts are the wrong way round');
      const high = overTotal(where, e.respond, e.unit, e.usual.to, e.overNote);
      const fact = `${e.respond}.${UNIT[e.unit].total}`;
      const low = UNIT[e.unit].toBase(e.usual.from) - TOLERANCE;
      const on: Condition = { action: 'drug', where: { agent: e.respond } };
      reactions.push(
        { id: named(where, `${e.respond}-below`), on, when: { fact, lt: low }, do: [fires(where, e.below.id)] },
        { id: named(where, e.respond), on, when: { fact, gte: low, lte: high }, do: [fires(where, e.event)] },
        { id: named(where, `${e.respond}-above`), on, when: { fact, gt: high }, do: [fires(where, e.above.id)] },
      );
      return;
    }
    const id = named(where, e.id ?? e.fire ?? e.signal);
    if ('on' in e) {
      const on = condition(where, e.on);
      if (!('action' in on) || 'count' in on || 'distinct' in on) bad(where, '"on" must be one thing a learner does');
      reactions.push({ id, on, ...(e.when === undefined ? {} : { when: condition(where, e.when) }), do: happens(where, e) });
      return;
    }
    rules.push({ id, when: condition(where, e.when), do: happens(where, e) });
  };
  file.events.forEach((e, i) => entry(i, e));

  // What a learner is told when they ask, in the scenario's own words where
  // the finding quotes its patient, and from whoever the answer names.
  const patient = scenario.patient as unknown as Record<string, unknown>;
  for (const [what, finding] of Object.entries(file.findings)) {
    const where = `findings.${what}`;
    const told = (text: string) =>
      text.replace(/\{patient\.(\w+)\}/g, (_, field: string) => {
        const value = has(patient, field) ? patient[field] : undefined;
        if (!Array.isArray(value)) {
          bad(where, `the scenario's patient has no list "${field}"`);
          return '';
        }
        return value.join('; ');
      });
    const on: Condition = { action: 'ask', where: { what } };
    const id = finding.id ?? `finding-${what}`;
    // One answer at a time: each `instead` holds only when none before it
    // does, and the finding's own `tell` when none of them does.
    const earlier: Condition[] = [];
    for (const [i, other] of (finding.instead ?? []).entries()) {
      const at = `${where}.instead.${i}`;
      const when = condition(at, other.when);
      reactions.push({
        id: named(where, `${id}-instead-${i + 1}`),
        on,
        when: earlier.length === 0 ? when : { all: [when, { not: { any: [...earlier] } }] },
        do: [said(at, told(other.tell), other.speaker)],
      });
      earlier.push(when);
    }
    reactions.push({ id: named(where, id), on, ...(earlier.length === 0 ? {} : { when: { not: { any: earlier } } }), do: [said(where, told(finding.tell), finding.speaker)] });
  }

  // ── What counts as each expected action, and when the phases turn ────────
  const detectors = Object.entries(file.actions).map(([actionId, a]) => {
    const where = `actions.${actionId}`;
    if (!scenario.expectedActions.some((x) => x.id === actionId)) bad(where, 'the scenario has no such expected action');
    return only({
      actionId,
      opens: a.opens === undefined ? undefined : condition(where, a.opens),
      done: condition(where, a.done),
      deadline: a.deadline === undefined ? undefined : condition(where, a.deadline),
      incorrectWhen: a.incorrect === undefined ? undefined : condition(where, a.incorrect),
      hints: a.hints?.map((hint, i) => only({ ...hint, when: hint.when === undefined ? undefined : condition(`${where}.hints.${i}`, hint.when) })),
    });
  });
  const transitions = file.phases.map((p, i) => {
    for (const phase of [p.from, p.to]) {
      if (!scenario.phases.some((x) => x.id === phase)) bad(`phases.${i}`, `the scenario has no phase "${phase}"`);
    }
    return { from: p.from, to: p.to, when: condition(`phases.${i}`, p.when) };
  });
  const end = file.ends.map((e, i) => ({ outcome: e.outcome, when: condition(`ends.${i}`, e.when) }));

  // ── The opening: lines for learners, laid out and never run ──────────────
  const opening = (file.opening ?? []).map((entry, i) => {
    const { tell: say, ...who } = said(`opening.${i}`, entry.tell, entry.speaker);
    return { say, ...who };
  });

  // ── The tray and the machine ─────────────────────────────────────────────
  for (const [i, group] of file.statements.entries()) {
    for (const topic of group.topics) if (!has(file.topics, topic)) bad(`statements.${i}`, `"${topic}" is not one of the case's topics`);
  }
  // A shelf names what the case has, and a thing is on one shelf: a
  // learner looks for it in one place.
  const shelved = new Map<string, string>();
  if (file.shelves.length > TRAY_LIMITS.shelves) bad('shelves', `a tray has at most ${TRAY_LIMITS.shelves} shelves`);
  for (const shelf of file.shelves) {
    // Named by its id, the word its author wrote, and not by its place:
    // in the list as assembled, what the case uses comes first.
    const shelfId = shelf.id;
    const where = `shelves.${shelfId}`;
    for (const item of shelf.items) {
      const given = has(file.medications, item);
      const turned = has(file.machine, item);
      if (!given && !turned) bad(where, `"${item}" is not one of the case's medications or the machine's controls`);
      if (given && turned) bad(where, `"${item}" is both a medication and a control in this case, so a shelf cannot say which it holds`);
      const on = shelved.get(item);
      if (on === shelfId) bad(where, `"${item}" is on this shelf twice`);
      else if (on !== undefined) bad(where, `"${item}" is already on the shelf "${on}": a thing goes on one shelf`);
      shelved.set(item, shelfId);
    }
  }
  // The layout's shelves: the list as assembled, without the notes.
  const shelves = file.shelves.map(({ id, label, items }) => ({ id, label, items }));
  const labelled = (list: Record<string, string>) => Object.fromEntries(Object.entries(list).map(([k, label]) => [k, { label }]));

  if (errors.length > 0) return { ok: false, errors };

  // An event made from an optional one is optional too, unless a rule here
  // fires it: then the mark its author gave the other is not said of it.
  const made = added.map((event) => {
    const { optional: _mark, ...unmarked } = event;
    return fired.has(event.id) ? unmarked : event;
  });
  const cuffSec = scenario.monitoring?.nibpIntervalSec ?? ENGINE_CUFF_SEC;
  const pack = only({
    id: file.id,
    version: file.version,
    scenario: {
      ...scenario,
      events: [...scenario.events, ...made],
      ...(file.monitoring?.cuffAtPace ? { monitoring: { ...scenario.monitoring, nibpIntervalSec: paced(cuffSec, pace) } } : {}),
    },
    patient: file.patient,
    formulary: Object.fromEntries(
      // `counted` only on what is counted one at a time, so that every
      // other medication's entry is what it was.
      Object.entries(file.medications).map(([k, m]) => [k, only({ label: m.label, class: m.class, unit: m.unit, route: m.route, counted: m.counted ? true : undefined })]),
    ),
    physiology,
    controls: Object.fromEntries(Object.entries(file.machine).map(([k, c]) => [k, only({ label: c.label, unit: c.unit, effect: c.effect })])),
    procedures: labelled(file.steps),
    // Only when the case has any, so that a case with none compiles to
    // what it did.
    ...(Object.keys(file.devices ?? {}).length > 0 ? { devices: file.devices } : {}),
    topics: labelled(file.topics),
    // Only when the case has one, so that a case with nobody to speak
    // compiles to what it did.
    ...(Object.keys(file.cast).length > 0 ? { cast: labelled(file.cast) } : {}),
    questions: Object.fromEntries(Object.entries(file.findings).map(([k, f]) => [k, { label: f.label }])),
    // The author's link from each copy to the event it is a copy of, only
    // when the case has any: a case with none compiles to what it did.
    ...(file.copies.length > 0 ? { copies: Object.fromEntries(file.copies.map((copy) => [copy.id, copy.of])) } : {}),
    director: { transitions, detectors, rules, reactions, end },
  });
  // What is on a shelf marked `manualOnly` is laid out with no amount one
  // tap away. The shelf decides, as assembled: not which library item
  // brought the medication, and not the order things were laid down in.
  // Only the layout is cut. The medication's own entry stands as written.
  const byHand = new Set(file.shelves.flatMap((shelf) => (shelf.manualOnly ? shelf.items : [])));
  const drawn = <T extends { presets: number[] }>(medicationId: string, how: T | undefined): T | undefined =>
    how !== undefined && byHand.has(medicationId) && how.presets.length > 0 ? { ...how, presets: [] } : how;
  const laidOut = <T extends { presets: number[] }>(of: (m: CaseFile['medications'][string]) => T | undefined) =>
    Object.fromEntries(Object.entries(file.medications).flatMap(([k, m]) => (of(m) === undefined ? [] : [[k, drawn(k, of(m)) as T]])));
  const counted = laidOut((m) => m.counted);
  const layout = {
    syringes: laidOut((m) => m.syringe),
    bags: laidOut((m) => m.bag),
    // Only when the case counts something, so that a case with nothing
    // counted compiles to what it did.
    ...(Object.keys(counted).length > 0 ? { counted } : {}),
    controls: Object.fromEntries(
      Object.entries(file.machine).map(([k, c]) => [k, only({ min: c.min, max: c.max, step: c.step, initial: c.initial, dot: c.dot })]),
    ),
    steps: Object.keys(file.steps),
    findings: Object.keys(file.findings),
    statements: file.statements,
    // Only when the case has one, so that a case with no opening compiles
    // to what it did.
    ...(opening.length > 0 ? { opening } : {}),
    // And only when the case names shelves: with none, the tray is one list.
    ...(shelves.length > 0 ? { shelves } : {}),
  };
  return {
    ok: true,
    case: only({ pack, layout, offer: file.offer, notice: file.notice }) as RawCase,
  };
}

/** A case that must compile: one a host ships with, where a problem is a
 *  mistake in the build and not something to show an author. */
export function mustCompile(raw: unknown, scenario: Scenario, options: CompileOptions = {}): RawCase {
  const compiled = compileCase(raw, scenario, options);
  if (!compiled.ok) throw new Error(`the case does not compile: ${compiled.errors.join('; ')}`);
  return compiled.case;
}
