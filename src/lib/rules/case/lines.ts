import type { Cue, Scenario } from '../../engine/types';
import type { Draft } from './author';
import { criterionSchema, type Criterion } from './schema';

/**
 * A line of the scenario's script that the learners are also told at the
 * station: what the instructor (or one of the cast) says in the room, sent
 * to the station's screen when something is so.
 *
 * There is one copy of the line, the scenario's. A case's rules hold only
 * that it is told and when: an entry of its event rules written
 * `{ "line": "<the line's id>", "when": … }`, and nothing that happens.
 * The words, who says them and the name they say them under are put in
 * from the scenario each time the case file is made (`withScriptLines`),
 * which is also where the entry becomes an ordinary rule with an id
 * (`line-<the line's id>`) and a `tell`. So a line that is reworded in the
 * script is reworded at the station, and there is nothing to keep in step.
 *
 * `line` is the author's choice, and the only thing read as one. A script
 * line is faculty's until its author says otherwise, so nothing else is
 * ever taken to mean it: not a rule's id, and not a rule that other edits
 * have left with nothing that happens. The case format has no `line`, so
 * an entry that is not turned into a rule here (its line is gone, it is
 * written with anything this does not read) does not check out, and the
 * case's rules do not run until the author mends it.
 *
 * Only a line that is said can be told: a `say` or an `if` line. A line
 * with no words yet, or one that has been made something the instructor
 * does, is told to nobody: its rule is left out of the case file and kept
 * in the rules, so the line is told again as soon as it is said and has
 * words, and nothing the author wrote for it is lost on the way. A rule
 * whose line is not in the script at all is left exactly as written: it
 * says nothing that happens, the check says so, and taking it away is the
 * author's. The editor takes a line's rule away with the line.
 *
 * Every edit here is a function from one draft to the next and changes
 * nothing else in it. Nothing here writes a word or a criterion.
 */

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const listOrNone = (value: unknown): value is unknown[] | undefined => value === undefined || Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** The longest an id can be (the format's). */
const MOST_ID = 64;
/** The longest a told line can be (the format's `words`). */
export const MOST_LINE_WORDS = 400;

const PREFIX = 'line-';

/** The id the rule that tells a script line is given in the case file. */
export const lineRule = (cueId: string) => `${PREFIX}${cueId}`;

/** Every line of a scenario's script, in its phases and for any point. */
export function scriptLines(scenario: Pick<Scenario, 'phases' | 'anytime'>): Cue[] {
  return [...scenario.phases.flatMap((phase) => phase.script ?? []), ...(scenario.anytime ?? [])];
}

/** Whether a line is one that is said, and so one a station can be told. */
export const isSaid = (cue: Pick<Cue, 'kind'>) => cue.kind === 'say' || cue.kind === 'if';

/** Whether a line can have a rule written for it: it is said, and its id leaves room for the rule's. */
export const canBeTold = (cue: Pick<Cue, 'kind' | 'id'>) => isSaid(cue) && lineRule(cue.id).length <= MOST_ID;

/** Everything an entry that tells a script line may be written with. */
const LINE_WORDS = new Set(['line', 'when', 'note', 'speaker']);

/**
 * Whether an entry of a case's event rules is the author's choice to tell
 * a script line: it names the line (`line`), says when, and is written
 * with nothing else but a note or a speaker. Anything else is not read as
 * one, whatever its id.
 */
function isLineRule(entry: unknown): entry is Record<string, unknown> & { line: string } {
  if (!isRecord(entry) || typeof entry.line !== 'string' || entry.line === '' || !('when' in entry)) return false;
  return Object.keys(entry).every((key) => LINE_WORDS.has(key));
}

/** The id of the script line an entry tells, or undefined when it is not the author's choice to tell one. */
export function lineOf(entry: unknown): string | undefined {
  return isLineRule(entry) ? entry.line : undefined;
}

/** How a case tells one script line, as a form reads it. */
export interface Told {
  /** When it is told. Null where the "when" is not written as the format writes one: shown as such, and left alone. */
  when: Criterion | null;
  /** How many entries of the case file tell this line. More than one is a case file written by hand: none of them
   *  is made a rule, the case's rules do not run, and `when` and `speaker` here are the first entry's. */
  entries: number;
  /** The one of the case's cast the rule itself gives the line to, when it names one: it stands over who the script says. */
  speaker?: string;
}

/** How the case tells this line, or undefined when it does not. */
export function toldLine(draft: Draft, cueId: string): Told | undefined {
  const entries = list(draft.events).filter((e) => lineOf(e) === cueId);
  if (entries.length === 0) return undefined;
  const { when, speaker } = entries[0] as Record<string, unknown>;
  return { when: criterionSchema.safeParse(when).success ? (when as Criterion) : null, entries: entries.length, ...(typeof speaker === 'string' ? { speaker } : {}) };
}

/** Who a told line is shown as said by at the station, and where that comes from. */
export type ToldAs =
  /** Nobody is named: the line is shown by itself. */
  | { by: 'nobody' }
  /** The name the script speaks the line as. */
  | { by: 'script'; name: string }
  /** The rule names one of the cast itself. `name` is missing where the cast it is read from has no such member. */
  | { by: 'rule'; speaker: string; name?: string };

/**
 * Who the station shows a told line as said by: the member of the cast
 * its rule names where it names one, whatever the script says, and
 * otherwise the name the script speaks the line as. `cast` is the case's
 * cast, each id and its name: the case whole where it is known, so that a
 * member a library item brings is found too.
 */
export function toldAs(told: Told, cue: Pick<Cue, 'as'>, cast: unknown): ToldAs {
  if (told.speaker !== undefined) {
    const name = isRecord(cast) && Object.prototype.hasOwnProperty.call(cast, told.speaker) ? cast[told.speaker] : undefined;
    return { by: 'rule', speaker: told.speaker, ...(typeof name === 'string' && name.trim() !== '' ? { name } : {}) };
  }
  const role = cue.as?.trim() ?? '';
  return role === '' ? { by: 'nobody' } : { by: 'script', name: role };
}

/**
 * Tell a script line at the station when `when` holds: its rule is written
 * after the case's last, or its "when" is changed where it has one already
 * (whatever else is written with it, a note, stays). The draft is handed
 * back as it was where its event rules are not a list or the line's id
 * leaves no room for the rule's, or the case file tells the line in more
 * than one entry.
 */
export function withLineTold(draft: Draft, cueId: string, when: Criterion): Draft {
  if (!listOrNone(draft.events) || cueId === '' || lineRule(cueId).length > MOST_ID) return draft;
  const entries = list(draft.events);
  const at = entries.findIndex((e) => lineOf(e) === cueId);
  // Told by more than one entry, which of them is meant is the author's to say in the case file.
  if (entries.filter((e) => lineOf(e) === cueId).length > 1) return draft;
  if (at < 0) return { ...draft, events: [...entries, { line: cueId, when }] };
  return { ...draft, events: entries.map((entry, i) => (i === at ? { ...(entry as Record<string, unknown>), when } : entry)) };
}

/**
 * Stop telling a script line at the station: its rule goes (every entry
 * that tells it, where a case file has more than one), and nothing else. The draft itself is handed back when it has no such rule. With no
 * event rule left the case writes none.
 */
export function withoutLineTold(draft: Draft, cueId: string): Draft {
  const entries = list(draft.events);
  if (!entries.some((e) => lineOf(e) === cueId)) return draft;
  const left = entries.filter((e) => lineOf(e) !== cueId);
  if (left.length > 0) return { ...draft, events: left };
  const { events: _none, ...rest } = draft;
  return rest;
}

/** The lines a case file tells in more than one entry. */
export function linesToldTwice(draft: Draft): Set<string> {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const id of list(draft.events).flatMap((entry) => lineOf(entry) ?? [])) (seen.has(id) ? twice : seen).add(id);
  return twice;
}

/** A cast id made from a role: what the format takes as an id, and the same for the same role every time. */
function castId(role: string, taken: ReadonlySet<string>): string {
  const slug = role
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const base = `as-${slug === '' ? 'cast' : slug}`;
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/**
 * A case's rules with the words of each script line they tell put in from
 * the scenario: the line as `tell`, and, where the line is spoken as
 * somebody ("Surgeon"), that name in the case's cast and the line given to
 * it. A name the cast already has is used as it is. A rule that names a
 * speaker itself keeps the one it names.
 *
 * A rule whose line has no words yet, or is not one that is said, is left
 * out. A rule whose line is not in the script is left as written, and so
 * is every entry of a line told by more than one. The rules
 * themselves are handed back when they tell no script line, so a case with
 * none is the case file it always was.
 */
export function withScriptLines(rules: Record<string, unknown>, scenario: Pick<Scenario, 'phases' | 'anytime'>): Record<string, unknown> {
  if (!Array.isArray(rules.events) || !rules.events.some((e) => lineOf(e) !== undefined)) return rules;
  const cues = new Map(scriptLines(scenario).map((cue) => [cue.id, cue]));
  const written = isRecord(rules.cast) ? rules.cast : undefined;
  // A cast that is not written as a record is the author's to mend: no name is added to it.
  const cast: Record<string, unknown> = { ...(written ?? {}) };
  const speakerFor = (role: string): string | undefined => {
    if (rules.cast !== undefined && written === undefined) return undefined;
    const known = Object.keys(cast).find((id) => typeof cast[id] === 'string' && (cast[id] as string).trim() === role);
    if (known !== undefined) return known;
    const id = castId(role, new Set(Object.keys(cast)));
    cast[id] = role;
    return id;
  };
  // The rule's id, which a rule the author wrote under the same one keeps for itself.
  const ids = new Set(rules.events.flatMap((entry) => (isRecord(entry) && typeof entry.id === 'string' ? [entry.id] : [])));
  const ruleId = (cueId: string): string => {
    let id = lineRule(cueId);
    for (let n = 2; ids.has(id); n++) id = `${lineRule(cueId)}-${n}`;
    ids.add(id);
    return id;
  };
  // A line is told by one entry. Told by two, which "when" is meant is not
  // this function's to say, and the form shows only one: neither is made a
  // rule, so the case does not check out until the author keeps one.
  const twice = linesToldTwice(rules);
  const events = rules.events.flatMap((entry) => {
    const cueId = lineOf(entry);
    const cue = cueId === undefined || twice.has(cueId) ? undefined : cues.get(cueId);
    if (cue === undefined) return [entry];
    const tell = cue.text.trim();
    if (!isSaid(cue) || tell === '') return [];
    const { line: _line, ...rule } = entry as Record<string, unknown>;
    const role = cue.as?.trim() ?? '';
    const speaker = rule.speaker !== undefined || role === '' ? undefined : speakerFor(role);
    return [{ id: ruleId(cue.id), ...rule, tell, ...(speaker === undefined ? {} : { speaker }) }];
  });
  const added = Object.keys(cast).length > Object.keys(written ?? {}).length;
  return { ...rules, events, ...(added ? { cast } : {}) };
}

/**
 * A case's rules after a script line was removed: the rule that told it
 * goes with it. The draft itself is handed back when it told no such line.
 */
export const lineDropped = withoutLineTold;

/** The ids of the script lines a case's rules tell, whether or not the script still has them. */
export function linesTold(draft: Draft): string[] {
  return list(draft.events).flatMap((entry) => lineOf(entry) ?? []);
}
