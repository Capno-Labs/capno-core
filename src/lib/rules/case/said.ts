import type { Draft } from './author';
import { assembleCase } from './compile';
import { questionId } from './findings';
import { STATEMENT_KINDS } from './layout';
import type { CaseFile } from './schema';

/**
 * The steps a learner reports with one press, and the things a learner can
 * say that the case looks for (its call-outs), as an authoring form holds
 * them: what one case has of each, and the edits a form makes. Every edit
 * is a function from one draft to the next and changes nothing else in it.
 * Nothing here writes a step, a heading or a thing to say: every word of
 * each is the author's.
 *
 * A draft is read as it is written, so something half written is still
 * shown. What is written in a way these functions do not read (a list
 * where a record belongs, an entry that is not words) is said to be so and
 * left exactly as it is: no edit here writes over it.
 */

const record = <T>(value: unknown): Record<string, T> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, T>) : {};
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (of: object, key: string) => Object.prototype.hasOwnProperty.call(of, key);
/** A part of a draft that is a record, or is not written at all. */
const recordOrNone = (value: unknown) => value === undefined || isRecord(value);

/** The longest a step, or a thing to say, can be (the format's `words`). */
export const MOST_SAID_WORDS = 400;
/** The longest a heading can be. */
export const MOST_HEADING = 40;
/** The most things to say under one heading. */
export const MOST_UNDER_HEADING = 64;
/** The most headings one case file writes. */
export const MOST_HEADINGS = 4;

/** A kind of thing said, in the protocol's words. */
export type SaidKind = (typeof STATEMENT_KINDS)[number];
export const SAID_KINDS: readonly SaidKind[] = STATEMENT_KINDS;
const isKind = (value: unknown): value is SaidKind => typeof value === 'string' && (SAID_KINDS as readonly string[]).includes(value);

/**
 * What a case's library items bring it of steps and of things to say,
 * without anything the case writes itself. It depends on the items the
 * case names and on nothing else in the draft, so it is known while a step
 * is half written and the case whole cannot be read.
 */
export interface BroughtSaid {
  steps: CaseFile['steps'];
  topics: CaseFile['topics'];
  statements: CaseFile['statements'];
}

/**
 * What the library items a draft names bring, or undefined when they cannot
 * be put together (an item the library does not have, a draft with no id).
 * `whole` is the draft with the names a case takes from its scenario.
 */
export function broughtSaid(whole: Draft, library: Record<string, unknown>): BroughtSaid | undefined {
  const { id, version, scenario, patient, use } = whole;
  const only = assembleCase({ id, version, scenario, patient, ...(use === undefined ? {} : { use }) }, library);
  return only.ok ? { steps: only.file.steps, topics: only.file.topics, statements: only.file.statements } : undefined;
}

/** Whether anything in `value` waits on what `is` picks out: a criterion, anywhere inside it. */
function waits(value: unknown, is: (criterion: Record<string, unknown>) => boolean): boolean {
  if (value === null || typeof value !== 'object') return false;
  if (!Array.isArray(value) && is(value as Record<string, unknown>)) return true;
  return Object.values(value).some((inner) => waits(inner, is));
}

// ── Steps ──────────────────────────────────────────────────────────────────

/** One step a learner reports with one press, as a form shows it. */
export interface Step {
  id: string;
  /** The step, as its button reads on the station. */
  label: string;
  /** Written in this case; false for one a library item brought. */
  mine: boolean;
  /** One of the case's own that is not words: shown as written in the case file, and left alone. */
  written?: true;
  /** For one of the case's own with the id of one a library item brings:
   *  that one's words. The case's stands in place of it. */
  inPlaceOf?: string;
}

/**
 * The steps of a case in the order the station shows them: those its
 * library items bring with the case's own laid over them, as the case
 * whole is put together. `readable` is false where the draft's steps are
 * not a record: then only what the library brings is listed, and no edit
 * here changes the draft.
 */
export function steps(draft: Draft, brought: BroughtSaid | undefined): { readable: boolean; steps: Step[] } {
  const readable = recordOrNone(draft.steps);
  const mine = record<unknown>(draft.steps);
  const out: Step[] = [];
  for (const id of Object.keys(Object.assign({}, brought?.steps ?? {}, mine))) {
    if (!own(mine, id)) {
      out.push({ id, label: (brought?.steps ?? {})[id], mine: false });
      continue;
    }
    const raw = mine[id];
    out.push({
      id,
      label: typeof raw === 'string' ? raw : '',
      mine: true,
      ...(typeof raw === 'string' ? {} : { written: true as const }),
      ...(brought && own(brought.steps, id) ? { inPlaceOf: brought.steps[id] } : {}),
    });
  }
  return { readable, steps: out };
}

/**
 * The id a new step of the case's own takes: never one the case has, and
 * never one a library item brings, which it would stand in place of with
 * nothing said. Null while what the items bring is not known.
 */
export function newStepId(label: string, draft: Draft, brought: BroughtSaid | undefined): string | null {
  if (!brought) return null;
  return questionId(label, [...Object.keys(record<unknown>(draft.steps)), ...Object.keys(brought.steps)], 'step');
}

/**
 * Write a step into the case, or change the words of one of the case's
 * own. A new one goes last, which is where the station shows it. The draft
 * comes back as it was where its steps are not a record, or where the step
 * named is there and is not words.
 */
export function withStep(draft: Draft, id: string, label: string): Draft {
  if (!recordOrNone(draft.steps)) return draft;
  const had = record<unknown>(draft.steps);
  if (own(had, id) && typeof had[id] !== 'string') return draft;
  return { ...draft, steps: { ...had, [id]: label } };
}

/** Take one of the case's own steps out. With none left the case writes no steps at all. */
export function withoutStep(draft: Draft, id: string): Draft {
  if (!isRecord(draft.steps) || !own(draft.steps, id)) return draft;
  const { [id]: _gone, ...left } = draft.steps;
  const { steps: _had, ...rest } = draft;
  return Object.keys(left).length > 0 ? { ...rest, steps: left } : rest;
}

/**
 * Whether taking one of the case's own steps out would leave something the
 * case writes waiting for a step that is no longer there, which stops the
 * rules. Not so for one that stands in place of a library item's: taken
 * out, the item's is there again to be reported.
 */
export function stepWaitedFor(draft: Draft, id: string, brought: BroughtSaid | undefined): boolean {
  if (brought && own(brought.steps, id)) return false;
  const { steps: _own, ...rest } = draft;
  return waits(rest, (c) => c.step === id);
}

// ── Call-outs: what learners can say ───────────────────────────────────────

/** One thing a learner can say, as a form shows it. */
export interface Topic {
  id: string;
  /** How it reads on the station and in the log. Empty where the case has no words for it. */
  label: string;
  /** Its words are written in this case; false for one a library item brought, and for one nobody has words for. */
  mine: boolean;
  /** Its words are in the case or in what its library items bring. */
  known: boolean;
  /** One of the case's own that is not words: shown as written in the case file, and left alone. */
  written?: true;
  /** For one of the case's own with the id of one a library item brings: that one's words. */
  inPlaceOf?: string;
}

/** One heading on the station with the things to say under it. */
export interface Heading {
  /** Where it stands among the draft's own headings; undefined for one a library item brought. */
  at?: number;
  /** What kind of statement it is: what a rule that waits for one of them looks for. */
  kind?: SaidKind;
  /** The heading, read as the start of the sentence. */
  heading: string;
  topics: Topic[];
  mine: boolean;
  /** False for one of the case's own that is not written as a heading is: shown as written in the case file, and left alone. */
  readable: boolean;
}

/** What a case has to say, as a form shows it. */
export interface Said {
  /** False where the draft's headings are not a list, or its things to say not a record: no edit here changes the draft. */
  readable: boolean;
  /** The headings in the order the station shows them: the library items', then the case's own. */
  headings: Heading[];
  /** Things to say whose words the case writes and no heading of the case's or of its items offers. */
  loose: Topic[];
}

function topic(id: string, mine: Record<string, unknown>, brought: BroughtSaid | undefined): Topic {
  const theirs = brought && own(brought.topics, id) ? brought.topics[id] : undefined;
  if (own(mine, id)) {
    const raw = mine[id];
    return {
      id,
      label: typeof raw === 'string' ? raw : '',
      mine: true,
      known: true,
      ...(typeof raw === 'string' ? {} : { written: true as const }),
      ...(theirs !== undefined ? { inPlaceOf: theirs } : {}),
    };
  }
  return { id, label: theirs ?? '', mine: false, known: theirs !== undefined };
}

/** One of the draft's own headings, if it is written as one. */
function ownHeading(raw: unknown): { kind: SaidKind; heading: string; topics: string[] } | undefined {
  if (!isRecord(raw) || !isKind(raw.kind)) return undefined;
  if (raw.heading !== undefined && typeof raw.heading !== 'string') return undefined;
  if (raw.topics !== undefined && !(Array.isArray(raw.topics) && raw.topics.every((t) => typeof t === 'string'))) return undefined;
  if (Object.keys(raw).some((key) => key !== 'kind' && key !== 'heading' && key !== 'topics')) return undefined;
  return { kind: raw.kind, heading: (raw.heading as string | undefined) ?? '', topics: (raw.topics as string[] | undefined) ?? [] };
}

/** The draft's own headings and things to say, where both are written as the functions here read them. */
function parts(draft: Draft): { statements: unknown[]; topics: Record<string, unknown> } | undefined {
  if (draft.statements !== undefined && !Array.isArray(draft.statements)) return undefined;
  if (!recordOrNone(draft.topics)) return undefined;
  return { statements: (draft.statements as unknown[] | undefined) ?? [], topics: record<unknown>(draft.topics) };
}

/** What a case has to say: its headings, the library items' first, and what is under each. */
export function said(draft: Draft, brought: BroughtSaid | undefined): Said {
  const had = parts(draft);
  const mine = record<unknown>(draft.topics);
  const headings: Heading[] = (brought?.statements ?? []).map((group) => ({
    kind: group.kind,
    heading: group.heading,
    topics: group.topics.map((id) => topic(id, mine, brought)),
    mine: false,
    readable: true,
  }));
  const offered = new Set((brought?.statements ?? []).flatMap((group) => group.topics));
  for (const [at, raw] of (Array.isArray(draft.statements) ? (draft.statements as unknown[]) : []).entries()) {
    const group = had ? ownHeading(raw) : undefined;
    if (!group) {
      headings.push({ at, heading: isRecord(raw) && typeof raw.heading === 'string' ? raw.heading : '', topics: [], mine: true, readable: false });
      // What an unread heading lists is not called loose: it may well be offered.
      if (isRecord(raw) && Array.isArray(raw.topics)) for (const id of raw.topics) if (typeof id === 'string') offered.add(id);
      continue;
    }
    for (const id of group.topics) offered.add(id);
    headings.push({ at, kind: group.kind, heading: group.heading, topics: group.topics.map((id) => topic(id, mine, brought)), mine: true, readable: true });
  }
  const loose = Object.keys(mine)
    .filter((id) => !offered.has(id))
    .map((id) => topic(id, mine, brought));
  return { readable: had !== undefined, headings, loose };
}

/** The kinds no heading of the case's own or of its library items has: a kind has one heading on a station. */
export function kindsFree(draft: Draft, brought: BroughtSaid | undefined, but?: number): SaidKind[] {
  const taken = new Set<unknown>((brought?.statements ?? []).map((group) => group.kind));
  for (const [at, raw] of (Array.isArray(draft.statements) ? (draft.statements as unknown[]) : []).entries()) {
    if (at !== but && isRecord(raw)) taken.add(raw.kind);
  }
  return SAID_KINDS.filter((kind) => !taken.has(kind));
}

/** The id a new thing to say takes: never one the case has, and never one a library item brings. Null while that is not known. */
export function newTopicId(words: string, draft: Draft, brought: BroughtSaid | undefined): string | null {
  if (!brought) return null;
  return questionId(words, [...Object.keys(record<unknown>(draft.topics)), ...Object.keys(brought.topics)], 'topic');
}

/** The draft with its own headings and things to say put back, leaving out a part that is now empty. */
function put(draft: Draft, statements: unknown[], topics: Record<string, unknown>): Draft {
  const next: Draft = { ...draft, topics, statements };
  if (Object.keys(topics).length === 0) delete next.topics;
  if (statements.length === 0) delete next.statements;
  return next;
}

/** The readable heading at `at` among the draft's own, with the parts it stands in; undefined where there is none. */
function at(draft: Draft, index: number) {
  const had = parts(draft);
  if (!had || !Number.isInteger(index) || index < 0 || index >= had.statements.length) return undefined;
  const group = ownHeading(had.statements[index]);
  return group ? { ...had, group } : undefined;
}

/**
 * A new heading, of a kind no heading has yet, with the first thing to say
 * under it: a heading with nothing under it is not one the format takes,
 * so the two are written together. The draft comes back as it was while
 * what the library items bring is not known, where the kind is taken, the
 * case has its four, or any of the words are missing.
 */
export function withHeading(draft: Draft, brought: BroughtSaid | undefined, kind: SaidKind, heading: string, first: string): Draft {
  const had = parts(draft);
  const id = newTopicId(first, draft, brought);
  if (!had || id === null || had.statements.length >= MOST_HEADINGS) return draft;
  if (heading.trim() === '' || first.trim() === '' || !kindsFree(draft, brought).includes(kind)) return draft;
  return put(draft, [...had.statements, { kind, heading: heading.trim(), topics: [id] }], { ...had.topics, [id]: first.trim() });
}

/** Change the words of one of the case's own headings. What is under it stays. */
export function withHeadingWords(draft: Draft, index: number, heading: string): Draft {
  const found = at(draft, index);
  if (!found) return draft;
  const statements = [...found.statements];
  statements[index] = { ...(statements[index] as object), heading };
  return { ...draft, statements };
}

/** Change the kind of one of the case's own headings, to one no other heading has. */
export function withHeadingKind(draft: Draft, brought: BroughtSaid | undefined, index: number, kind: SaidKind): Draft {
  const found = at(draft, index);
  if (!found || !kindsFree(draft, brought, index).includes(kind)) return draft;
  const statements = [...found.statements];
  statements[index] = { ...(statements[index] as object), kind };
  return { ...draft, statements };
}

/** Whether one of the case's own headings, other than the one at `but`, lists this. */
const lists = (statements: unknown[], id: string, but: number) =>
  statements.some((raw, i) => i !== but && isRecord(raw) && Array.isArray(raw.topics) && raw.topics.includes(id));

/**
 * Whether the case's words for this are still read somewhere once the
 * headings in `statements` (less the one at `but`) are all the case has:
 * under another heading of the case's, or under a library item's, which
 * reads the case's words where the case writes them in place of its own.
 * While what the items bring is not known the words are taken to be read:
 * they are never taken out blind.
 */
const stillRead = (statements: unknown[], brought: BroughtSaid | undefined, id: string, but: number) =>
  lists(statements, id, but) || brought === undefined || brought.statements.some((group) => group.topics.includes(id));

/**
 * Take one of the case's own headings out, with the words of each thing
 * under it that the case wrote and nothing else reads: not another heading
 * of the case's, and not a library item's heading that offers the same
 * thing (the case's words are then in place of the item's, and stay).
 */
export function withoutHeading(draft: Draft, brought: BroughtSaid | undefined, index: number): Draft {
  const found = at(draft, index);
  if (!found) return draft;
  const statements = found.statements.filter((_, i) => i !== index);
  const topics = { ...found.topics };
  for (const id of found.group.topics) if (!stillRead(found.statements, brought, id, index) && typeof topics[id] === 'string') delete topics[id];
  return put(draft, statements, topics);
}

/**
 * A new thing to say, written by the case, under one of its own headings.
 * It goes last, which is where the station shows it.
 */
export function withSaid(draft: Draft, brought: BroughtSaid | undefined, index: number, words: string): Draft {
  const found = at(draft, index);
  const id = newTopicId(words, draft, brought);
  if (!found || id === null || words.trim() === '' || found.group.topics.length >= MOST_UNDER_HEADING) return draft;
  const statements = [...found.statements];
  statements[index] = { ...(statements[index] as object), topics: [...found.group.topics, id] };
  return { ...draft, statements, topics: { ...found.topics, [id]: words.trim() } };
}

/** Offer under one of the case's own headings a thing to say the case already has words for: its own, or a library item's. */
export function withOffered(draft: Draft, brought: BroughtSaid | undefined, index: number, id: string): Draft {
  const found = at(draft, index);
  if (!found || found.group.topics.includes(id) || found.group.topics.length >= MOST_UNDER_HEADING) return draft;
  if (!own(found.topics, id) && !(brought && own(brought.topics, id))) return draft;
  const statements = [...found.statements];
  statements[index] = { ...(statements[index] as object), topics: [...found.group.topics, id] };
  return { ...draft, statements };
}

/** Change the words of a thing to say that the case wrote. It reads so under every heading that offers it. */
export function withSaidWords(draft: Draft, id: string, words: string): Draft {
  if (!isRecord(draft.topics) || typeof draft.topics[id] !== 'string') return draft;
  return { ...draft, topics: { ...draft.topics, [id]: words } };
}

/**
 * Take a thing to say off one of the case's own headings, and its words
 * out of the case where the case wrote them and nothing else reads them
 * (another heading of the case's, or a library item's heading that offers
 * the same thing). The last one under a heading stays: a heading with
 * nothing under it is not one the format takes, so the heading is taken
 * out instead (`withoutHeading`).
 */
export function withoutSaid(draft: Draft, brought: BroughtSaid | undefined, index: number, id: string): Draft {
  const found = at(draft, index);
  if (!found || !found.group.topics.includes(id) || found.group.topics.length <= 1) return draft;
  const statements = [...found.statements];
  statements[index] = { ...(statements[index] as object), topics: found.group.topics.filter((t) => t !== id) };
  const topics = { ...found.topics };
  if (!stillRead(statements, brought, id, -1) && typeof topics[id] === 'string') delete topics[id];
  return put(draft, statements, topics);
}

/** Take out the words of a thing to say that the case wrote and no heading reads: none of its own, and none of a library item's. */
export function withoutLoose(draft: Draft, brought: BroughtSaid | undefined, id: string): Draft {
  const had = parts(draft);
  if (!had || typeof had.topics[id] !== 'string' || stillRead(had.statements, brought, id, -1)) return draft;
  const { [id]: _gone, ...topics } = had.topics;
  return put(draft, had.statements, topics);
}

/**
 * Whether something the case writes waits for this to be said. Taken off
 * its last heading, a thing to say the case wrote goes out of the case
 * and the rules stop until what waits for it is changed; one a library
 * item brought stays in the case, and what waits for it under that kind
 * is then never met. `kind`, when given, asks only for what waits for it
 * as that kind of statement, or as any.
 */
export function saidWaitedFor(draft: Draft, id: string, kind?: SaidKind): boolean {
  const { topics: _t, statements: _s, ...rest } = draft;
  return waits(rest, (c) => c.topic === id && 'say' in c && (kind === undefined || c.say === kind));
}
