import type { Scenario } from '../../engine/types';
import type { Draft } from './author';
import { assembleCase } from './compile';
import type { CaseFile, Criterion } from './schema';

/**
 * What a learner can ask for at the station and what they are told, as an
 * authoring form holds it: the questions of one case, who answers each, and
 * the edits a form makes to them. Every edit is a function from one draft
 * to the next and changes nothing else in it. Nothing here writes an
 * answer: every question and every word of an answer is the author's.
 */

const record = <T>(value: unknown): Record<string, T> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, T>) : {};
const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const own = (of: object, key: string) => Object.prototype.hasOwnProperty.call(of, key);

/** The most answers a question can have besides its own (`instead`, in the format). */
export const MOST_OTHER_ANSWERS = 8;

/** One answer told instead of a question's own while something is so. */
export interface OtherAnswer {
  /** Undefined where the draft's is not one the form can read. */
  when: Criterion | undefined;
  tell: string;
  speaker?: string;
}

/**
 * What a case's library items bring it of questions and of people who can
 * answer, without anything the case writes itself. It depends on the items
 * the case names and on nothing else in the draft, so it is known while a
 * question is half written and the case whole cannot be read.
 */
export interface Brought {
  findings: CaseFile['findings'];
  cast: CaseFile['cast'];
}

/**
 * What the library items a draft names bring, or undefined when they cannot
 * be put together (an item the library does not have, a draft with no id).
 * `whole` is the draft with the names a case takes from its scenario.
 */
export function broughtBy(whole: Draft, library: Record<string, unknown>): Brought | undefined {
  const { id, version, scenario, patient, use } = whole;
  const only = assembleCase({ id, version, scenario, patient, ...(use === undefined ? {} : { use }) }, library);
  return only.ok ? { findings: only.file.findings, cast: only.file.cast } : undefined;
}

/** One question a learner can ask, as a form shows it. */
export interface Question {
  id: string;
  /** The question, as its button reads on the station. */
  label: string;
  /** What the learner is told. */
  tell: string;
  /** Who says it: one of the case's cast, by id. With none it is shown as an answer and nobody's line. */
  speaker?: string;
  /** What is told instead while something is so, first that holds. */
  instead: OtherAnswer[];
  /** Written in this case; false for one a library item brought. */
  mine: boolean;
  /** For one of the case's own with the id of one a library item brings:
   *  that one's words. The case's stands in place of it, and it is not asked. */
  inPlaceOf?: string;
}

/**
 * The questions of a case in the order the station shows them: those its
 * library items bring, then its own, read from the draft as it is written
 * (so a question half written is still shown). A question of the case's
 * own with the id of an item's stands in place of it, and says so.
 */
export function questions(draft: Draft, brought: Brought | undefined): Question[] {
  const mine = record<unknown>(draft.findings);
  const out: Question[] = [];
  // The order is the case whole's, which is put together the same way: the
  // items' questions with the case's own laid over them. One of the case's
  // own that stands in place of an item's keeps that one's place, and an id
  // that is a whole number goes before every other, as it does on the station.
  const order = Object.keys(Object.assign({}, brought?.findings ?? {}, mine));
  for (const id of order) {
    if (own(mine, id)) {
      out.push(written(id, mine[id], brought));
      continue;
    }
    const f = (brought?.findings ?? {})[id];
    out.push({
      id,
      label: f.label,
      tell: f.tell,
      ...(f.speaker !== undefined ? { speaker: f.speaker } : {}),
      instead: (f.instead ?? []).map((o) => ({ when: o.when, tell: o.tell, ...(o.speaker !== undefined ? { speaker: o.speaker } : {}) })),
      mine: false,
    });
  }
  return out;
}

/** One of the case's own questions, read from the draft as it is written. */
function written(id: string, raw: unknown, brought: Brought | undefined): Question {
  const f = record<unknown>(raw);
  return {
      id,
      label: text(f.label),
      tell: text(f.tell),
      ...(typeof f.speaker === 'string' ? { speaker: f.speaker } : {}),
      instead: list<unknown>(f.instead).map((entry) => {
        const o = record<unknown>(entry);
        const when = o.when !== null && typeof o.when === 'object' && !Array.isArray(o.when) ? (o.when as Criterion) : undefined;
        return { when, tell: text(o.tell), ...(typeof o.speaker === 'string' ? { speaker: o.speaker } : {}) };
      }),
      mine: true,
      ...(brought && own(brought.findings, id) ? { inPlaceOf: brought.findings[id].label } : {}),
  };
}

/**
 * Whether taking one of the case's own questions out would leave something
 * the case writes waiting for a question that is no longer there, which
 * stops the rules. Not so for what the question's own answers wait on (they
 * go with it), nor for one that stands in place of a library item's: taken
 * out, the item's is there again to be asked.
 */
export function waitedFor(draft: Draft, id: string, brought: Brought | undefined): boolean {
  if (brought && own(brought.findings, id)) return false;
  const { findings: _own, ...rest } = draft;
  const asks = `"ask":${JSON.stringify(id)}`;
  const inOthers = Object.entries(record<unknown>(draft.findings)).some(
    ([other, f]) => other !== id && JSON.stringify(record<unknown>(f).instead ?? null).includes(asks),
  );
  return JSON.stringify(rest).includes(asks) || inOthers;
}

/**
 * An id from someone's words: lower case, hyphens, accents taken off, and
 * not one already taken. Words with nothing an id can hold give `word`.
 * Never a whole number: a list kept by id puts those before every other,
 * so a question named "123" would jump to the top of the station's list.
 */
export function questionId(label: string, taken: Iterable<string>, word = 'question'): string {
  const base =
    label
      .normalize('NFKD')
      .replace(/\p{M}+/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48)
      .replace(/-+$/, '') || word;
  return free(/^\d+$/.test(base) ? `${word}-${base}` : base, taken);
}

function free(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n += 1) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}

/**
 * The id a new question of the case's own takes: never one the case has,
 * and never one a library item brings, which it would stand in place of
 * with nothing said. Null while what the items bring is not known
 * (`broughtBy` gave nothing): no question is named blind.
 */
export function newQuestionId(label: string, draft: Draft, brought: Brought | undefined): string | null {
  if (!brought) return null;
  return questionId(label, [...Object.keys(record<unknown>(draft.findings)), ...Object.keys(brought.findings)]);
}

/**
 * Write a question into the case, or change one of the case's own: what it
 * reads, what is told, and who says it (`speaker: undefined` takes the
 * speaker off). Anything else the question has (other answers, its note)
 * stays. A new one goes last, which is where the station shows it. The id
 * is the caller's to choose (`newQuestionId`): given one a library item
 * brings, the case's question stands in place of the item's.
 */
export function withQuestion(draft: Draft, id: string, change: { label?: string; tell?: string; speaker?: string | undefined }): Draft {
  const findings = { ...record<unknown>(draft.findings) };
  const next: Record<string, unknown> = { ...record<unknown>(findings[id]) };
  if (change.label !== undefined) next.label = change.label;
  if (change.tell !== undefined) next.tell = change.tell;
  if (own(change, 'speaker')) {
    if (change.speaker === undefined) delete next.speaker;
    else next.speaker = change.speaker;
  }
  findings[id] = next;
  return { ...draft, findings };
}

/** Take one of the case's own questions out. With none left the case writes no questions at all. */
export function withoutQuestion(draft: Draft, id: string): Draft {
  const findings = { ...record<unknown>(draft.findings) };
  if (!own(findings, id)) return draft;
  delete findings[id];
  const { findings: _had, ...rest } = draft;
  return Object.keys(findings).length > 0 ? { ...rest, findings } : rest;
}

/**
 * Give a question another answer, told instead of its own while `when`
 * holds; or change the one at `at`. A question takes `MOST_OTHER_ANSWERS`
 * and no more: past that the draft comes back as it was.
 */
export function withAnswer(
  draft: Draft,
  id: string,
  at: number | undefined,
  change: { when?: Criterion; tell?: string; speaker?: string | undefined },
): Draft {
  const findings = { ...record<unknown>(draft.findings) };
  if (!own(findings, id)) return draft;
  const finding = { ...record<unknown>(findings[id]) };
  const instead = [...list<unknown>(finding.instead)];
  if (at === undefined && instead.length >= MOST_OTHER_ANSWERS) return draft;
  if (at !== undefined && (at < 0 || at >= instead.length)) return draft;
  const next: Record<string, unknown> = at === undefined ? {} : { ...record<unknown>(instead[at]) };
  if (change.when !== undefined) next.when = change.when;
  if (change.tell !== undefined) next.tell = change.tell;
  if (own(change, 'speaker')) {
    if (change.speaker === undefined) delete next.speaker;
    else next.speaker = change.speaker;
  }
  if (at === undefined) instead.push(next);
  else instead[at] = next;
  findings[id] = { ...finding, instead };
  return { ...draft, findings };
}

/** Take the other answer at `at` off a question. With none left the question has only its own. */
export function withoutAnswer(draft: Draft, id: string, at: number): Draft {
  const findings = { ...record<unknown>(draft.findings) };
  if (!own(findings, id)) return draft;
  const { instead: had, ...finding } = record<unknown>(findings[id]);
  const instead = list<unknown>(had);
  if (at < 0 || at >= instead.length) return draft;
  const left = instead.filter((_, i) => i !== at);
  findings[id] = left.length > 0 ? { ...finding, instead: left } : finding;
  return { ...draft, findings };
}

/** Someone who can answer: one of the case's cast, or one of the scenario's the case has not named yet. */
export interface Speaker {
  /** The id an answer names them by. */
  id: string;
  /** The name shown beside what they say. */
  name: string;
  /** In the scenario's cast and not yet in the case's: naming them writes them into the case. */
  fromScene: boolean;
}

/**
 * Who can answer a question in this case: the case's cast (its own as the
 * draft writes it, then what its library items bring), then the people of
 * the scenario's cast that the case has not named, by their role. Those are
 * offered only while what the items bring is known: naming one writes them
 * into the case's cast under a new id, which must not be one an item's
 * cast has (`newQuestionId` says why).
 */
export function speakers(draft: Draft, brought: Brought | undefined, scenario: Scenario): Speaker[] {
  const out: Speaker[] = [];
  const seen = new Set<string>();
  const add = (id: string, name: string, fromScene: boolean) => {
    if (seen.has(id) || name.trim() === '') return;
    seen.add(id);
    out.push({ id, name, fromScene });
  };
  for (const [id, name] of Object.entries(record<unknown>(draft.cast))) add(id, text(name), false);
  for (const [id, name] of Object.entries(brought?.cast ?? {})) add(id, name, false);
  if (!brought) return out;
  const named = new Set(out.map((s) => s.name.trim().toLowerCase()));
  for (const member of scenario.cast ?? []) {
    const role = member.role.trim();
    if (role === '' || named.has(role.toLowerCase())) continue;
    named.add(role.toLowerCase());
    add(questionId(role, seen, 'person'), role.slice(0, 400), true);
  }
  return out;
}

/** Name someone in the case's cast, so that an answer can be theirs. One already there keeps their name. */
export function withSpeaker(draft: Draft, speaker: Pick<Speaker, 'id' | 'name'>): Draft {
  const cast = { ...record<unknown>(draft.cast) };
  if (own(cast, speaker.id)) return draft;
  cast[speaker.id] = speaker.name;
  return { ...draft, cast };
}
