import type { LintWarning } from '@/lib/engine/lint';
import type { NumericVitals, Scenario } from '@/lib/engine/types';
import { explain, unsourced, type Draft, type Standing } from '@/lib/rules/case';
import { idFromLabel, notOptional } from '@/lib/scenarios/progression';
import { FIELD_LABELS, GROUP_LABELS, VITAL_NAMES } from './fieldLabels';
import { sectionOfPath, type SectionId } from './sections';
import { startingText } from './startingText';

/**
 * The readiness checklist: every schema error and authoring note about a
 * case, said in the editor's own words.
 *
 * `validateScenario` and `lintScenario` report a dot path into the JSON
 * ("events.3.effects.0.vitals.hr"). Faculty never see the JSON, so each path
 * is turned into where the field is on screen ("Event “Hypotension”, Heart
 * rate") and each schema message into a plain sentence. `anchorId` and
 * `field` say where "Show me" should land: the card's DOM id, and the label
 * of the field inside it (or inside the section).
 */

export interface ReadinessItem {
  /** 'fix' blocks saving; 'look' is advice and never blocks anything. */
  level: 'fix' | 'look';
  /** The rail section the field is on; null when the path names none. */
  section: SectionId | null;
  /** Where it is, as the editor names it. */
  where: string;
  /** What is wrong, as a sentence. */
  message: string;
  /** The original dot path, kept for filtering and tests. */
  path: string;
  /** DOM id of the card that holds the field (an event, phase or action). */
  anchorId?: string;
  /** Visible label of the field to focus. */
  field?: string;
  /** Where "Show me" lands when the place is a row and not a labelled
   *  field: a CSS selector for it, on the item's section. */
  selector?: string;
  /** A fix the checklist can make by itself, for a fault no field of the
   *  form reaches: the button's words, and the change. */
  fix?: { label: string; patch: Partial<Scenario> };
}

interface Place {
  where: string;
  anchorId?: string;
  field?: string;
}

const isIndex = (seg: string | undefined): seg is string => seg !== undefined && /^\d+$/.test(seg);
const quoted = (label: string | undefined, fallback: string) => (label?.trim() ? `“${label.trim()}”` : fallback);

function placeInEvent(rest: string[], s: Scenario, index: number): Place {
  const event = s.events[index];
  const name = event?.label.trim() ? `Event ${quoted(event.label, '')}` : 'An unnamed event';
  const anchorId = event ? `event-${event.id}` : undefined;
  const at = (field?: string): Place => ({ where: field ? `${name}, ${field}` : name, anchorId, field });
  const [key, i, sub, subKey] = rest;
  switch (key) {
    case 'label':
      return at('What happens');
    case 'description':
      return at('Notes for faculty');
    case 'autoAtSec':
      return at('At');
    case 'phaseHint':
      return at('Phase');
    case 'category':
      return at('Category');
    case 'optional':
      return at('Only when I choose it');
    case 'actionIds':
      return at('Learner actions this goes with');
    case 'id':
      return { where: `${name}, ID`, anchorId };
    case 'effects': {
      if (!isIndex(i)) return at();
      const many = (event?.effects.length ?? 0) > 1 ? ` (change ${Number(i) + 1})` : '';
      const field =
        sub === 'vitals' && subKey && subKey in VITAL_NAMES
          ? VITAL_NAMES[subKey as keyof NumericVitals]
          : sub === 'overSec'
            ? 'Takes'
            : sub === 'afterSec'
              ? 'Starts after'
              : sub === 'rhythm'
                ? 'Rhythm'
                : undefined;
      return { where: `${name}, ${field ?? 'what it changes'}${many}`, anchorId, field };
    }
    default:
      return at();
  }
}

function place(path: string, s: Scenario): Place {
  const segs = path.split('.');
  const [head, i, ...rest] = segs;

  if (head === 'events' && isIndex(i)) return placeInEvent(rest, s, Number(i));

  if (head === 'phases') {
    if (!isIndex(i)) return { where: 'Phases' };
    const phase = s.phases[Number(i)];
    const name = `Phase ${Number(i) + 1}${phase?.label.trim() ? ` ${quoted(phase.label, '')}` : ''}`;
    const anchorId = phase ? `phase-${phase.id}` : undefined;
    if (rest[0] === 'script' && isIndex(rest[1])) {
      const cue = phase?.script?.[Number(rest[1])];
      return { where: `${name}, script line ${Number(rest[1]) + 1}`, anchorId: cue ? `cue-${cue.id}` : anchorId };
    }
    const field = {
      description: 'What is going on',
      targetDurationSec: 'Should take',
      moveOn: 'Move on when',
      onEnter: 'When this phase starts',
    }[rest[0] ?? ''];
    const what = field ?? (rest[0] === 'label' ? 'name' : rest[0] === 'id' ? 'ID' : undefined);
    return { where: what ? `${name}, ${what}` : name, anchorId, field };
  }

  if (head === 'anytime') {
    if (!isIndex(i)) return { where: 'At any point' };
    const cue = s.anytime?.[Number(i)];
    return { where: `At any point, line ${Number(i) + 1}`, anchorId: cue ? `cue-${cue.id}` : undefined };
  }

  if (head === 'expectedActions') {
    if (!isIndex(i)) return { where: 'Learner actions' };
    const action = s.expectedActions[Number(i)];
    const name = action?.label.trim() ? `Action ${quoted(action.label, '')}` : 'An unnamed action';
    const anchorId = action ? `action-${action.id}` : undefined;
    const field = { points: 'Points', phase: 'Phase', description: 'Note' }[rest[0] ?? ''];
    const what = field ?? (rest[0] === 'id' ? 'ID' : undefined);
    return { where: what ? `${name}, ${what}` : name, anchorId, field };
  }

  if (head === 'rubric') {
    if (!isIndex(i)) return { where: 'Scoring' };
    const category = s.rubric[Number(i)];
    const name = `Scoring category ${quoted(category?.label, String(Number(i) + 1))}`;
    const field = rest[0] === 'label' ? 'Category name' : undefined;
    return { where: field ? `${name}, name` : name, anchorId: `rubric-${i}`, field };
  }

  if (head === 'baselineVitals' && i !== undefined && i in VITAL_NAMES) {
    const field = VITAL_NAMES[i as keyof NumericVitals];
    return { where: field, field };
  }

  // A plain field, with any list position dropped ("setup.2" is "Setup steps").
  const plain = segs.filter((seg) => !isIndex(seg)).join('.');
  const label = FIELD_LABELS[plain];
  if (label) return { where: label, field: label };
  const group = GROUP_LABELS.find(([prefix]) => plain.startsWith(prefix));
  if (group) return { where: group[1], field: group[1] };
  return { where: path };
}

const sentence = (text: string) => {
  const t = text.trim();
  const capped = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(capped) ? capped : `${capped}.`;
};

/**
 * A schema (zod) message as a sentence someone who has never seen the JSON
 * can act on. The patterns are zod 4's own English wording ("Too small:
 * expected number to be >=30"); readiness.test.ts checks each one against a
 * message zod really produces, so a zod release that rewords them fails
 * there and not in front of an instructor.
 */
export function plainMessage(message: string, path = ''): string {
  let m: RegExpExecArray | null;
  if ((m = /^Too small: expected string to have >=(\d+) characters/.exec(message))) {
    return m[1] === '1' ? 'This cannot be blank.' : `Must be at least ${m[1]} characters.`;
  }
  if ((m = /^Too big: expected string to have <=(\d+) characters/.exec(message))) {
    return `Must be ${m[1]} characters or fewer.`;
  }
  if ((m = /^Too small: expected array to have >=(\d+) items/.exec(message))) {
    if (path === 'tags.trainingLevels') return 'Pick at least one training level.';
    if (path === 'tags.topics') return 'Pick a curriculum area or add a topic.';
    return m[1] === '1' ? 'Add at least one.' : `Add at least ${m[1]}.`;
  }
  if ((m = /^Too big: expected array to have <=(\d+) items/.exec(message))) return `No more than ${m[1]} allowed.`;
  if ((m = /^Too small: expected number to be >=(-?[\d.]+)/.exec(message))) return `Must be ${m[1]} or more.`;
  if ((m = /^Too big: expected number to be <=(-?[\d.]+)/.exec(message))) return `Must be ${m[1]} or less.`;
  if ((m = /^Too small: expected number to be >(-?[\d.]+)/.exec(message))) return `Must be more than ${m[1]}.`;
  if ((m = /^Too big: expected number to be <(-?[\d.]+)/.exec(message))) return `Must be less than ${m[1]}.`;
  if (/^Invalid input: expected int, received number/.test(message)) return 'Must be a whole number.';
  if (/^Invalid input: expected \w+, received (NaN|undefined|null)/.test(message)) {
    return 'A value is needed here.';
  }
  if (/^Invalid input: expected number, received -?Infinity/.test(message)) return 'Must be a number.';
  // A bare "Invalid input" is what a union reports; every union in the schemas
  // is a short list of allowed values (Mallampati 1-4, ASA class).
  if (message === 'Invalid input' || /^Invalid option: expected one of /.test(message)) {
    return 'This is not one of the available choices. Pick one from the list.';
  }
  if (/^ids must be lowercase/.test(message)) {
    return 'Use only lowercase letters, numbers, dashes and underscores, starting with a letter or number.';
  }
  if ((m = /^pulse pressure must be at least (\d+) mmHg/.exec(message))) {
    return `Diastolic BP must be at least ${m[1]} mmHg below systolic BP.`;
  }
  if (/^rubric references unknown action/.test(message)) {
    return 'It includes an action that no longer exists. Open Scoring and unlink it.';
  }
  if (/^action references unknown phase/.test(message)) {
    return 'It is placed in a phase that no longer exists. Open its details and pick a phase.';
  }
  if ((m = /^duplicate event id "(.*)"/.exec(message))) {
    return `Another event has the same ID (“${m[1]}”), so the case cannot tell them apart.`;
  }
  if (/^event references unknown action/.test(message)) {
    return 'It is linked to an action that no longer exists.';
  }
  return sentence(message);
}

/**
 * The change that puts right a fault no field of the form reaches, for the
 * two the schema can report: two events with one id (an import or a pasted
 * case can bring that), and an event linked to an action that is gone.
 * Each is made to the one event the item is about and to nothing else.
 */
function fixFor(path: string, message: string, s: Scenario): ReadinessItem['fix'] {
  const [head, i, key] = path.split('.');
  if (head !== 'events' || !isIndex(i)) return undefined;
  const index = Number(i);
  const event = s.events[index];
  if (!event) return undefined;
  if (key === 'id' && /^duplicate event id /.test(message)) {
    const id = idFromLabel(event.label || event.id, s.events.map((e) => e.id), 'event');
    return { label: 'Give it its own ID', patch: { events: s.events.map((e, at) => (at === index ? { ...e, id } : e)) } };
  }
  if (key === 'actionIds' && /^event references unknown action/.test(message)) {
    const known = new Set(s.expectedActions.map((a) => a.id));
    const actionIds = (event.actionIds ?? []).filter((id) => known.has(id));
    // An empty link list is written as absent, never [].
    const { actionIds: _dropped, ...rest } = event;
    return { label: 'Remove the link', patch: { events: s.events.map((e, at) => (at !== index ? e : actionIds.length > 0 ? { ...e, actionIds } : rest)) } };
  }
  return undefined;
}

/** An event marked optional that fires by itself: its form has no switch for it, so the mark is taken off here. */
function lookFix(w: LintWarning, s: Scenario): ReadinessItem['fix'] {
  const index = Number(/^events\.(\d+)\.optional$/.exec(w.path)?.[1] ?? NaN);
  if (w.severity !== 'warning' || s.events[index]?.optional !== true) return undefined;
  return {
    label: 'Take the mark off',
    patch: { events: s.events.map((e, at) => (at === index ? notOptional(e) : e)) },
  };
}

/** Split a `validateScenario` error ("dot.path: message") into its two parts. */
function splitIssue(issue: string): { path: string; message: string } {
  const colon = issue.indexOf(': ');
  if (colon <= 0 || /\s/.test(issue.slice(0, colon))) return { path: '', message: issue };
  return { path: issue.slice(0, colon), message: issue.slice(colon + 2) };
}

/**
 * Everything standing between this case and a session: schema errors first
 * (they block saving), then the authoring notes, each in rail order.
 */
export function readinessItems(scenario: Scenario, errors: string[], warnings: LintWarning[]): ReadinessItem[] {
  const fixes = errors.map((issue): ReadinessItem => {
    const { path, message } = splitIssue(issue);
    if (!path) return { level: 'fix', section: null, where: '', message: sentence(message), path };
    const fix = fixFor(path, message, scenario);
    // The button is named only where there is one: `plainMessage` is also
    // read where the checklist's own fixes are not offered.
    const said = plainMessage(message, path);
    return { level: 'fix', section: sectionOfPath(path), path, message: fix ? `${said} “${fix.label}” puts this one right.` : said, ...place(path, scenario), ...(fix ? { fix } : {}) };
  });
  const looks = warnings.map(
    (w): ReadinessItem => {
      const fix = lookFix(w, scenario);
      return {
        level: 'look',
        section: sectionOfPath(w.path),
        path: w.path,
        message: sentence(w.message),
        ...place(w.path, scenario),
        ...(fix ? { fix } : {}),
      };
    },
  );
  // Words a new case begins with, still standing: never a reason not to
  // save, and never what anyone meant to teach from.
  const starting = startingText(scenario).map(
    (found): ReadinessItem => ({
      level: 'look',
      section: sectionOfPath(found.path),
      path: found.path,
      message: `This is still the text a new case starts with (“${found.text}”). Write the case’s own.`,
      ...place(found.path, scenario),
    }),
  );
  return [...fixes, ...starting, ...looks];
}

/** How many of a case's rule problems the checklist lists one by one. */
const RULE_ITEMS = 12;

/**
 * What stops a case's rules running, one item each, said the way the
 * Learner station step shows a case: which action's criterion or which event's rule, then
 * what is wrong with it. "Show me" lands on that action's or event's row.
 * `stands` is the rules checked against the case (`standing`); none, or
 * one with no errors, is nothing to list.
 *
 * They are worth a look and never block saving: a case whose rules do not
 * run is still run by hand, and is offered no rules at the start of a run.
 */
export function ruleItems(scenario: Scenario, stands: Pick<Standing, 'errors' | 'file'> | null): ReadinessItem[] {
  const { problems, more } = ruleProblems(scenario, stands);
  const items = problems.map(
    ({ where, what, selector }): ReadinessItem => ({
      level: 'look',
      section: 'rules',
      path: 'rules',
      where: where || 'Learner station',
      message: `The rules do not run until this is put right. ${what}`,
      ...(selector ? { selector } : {}),
    }),
  );
  if (more > 0) items.push({ level: 'look', section: 'rules', path: 'rules', where: 'Learner station', message: `And ${more} more to put right in the rules.` });
  return items;
}

/**
 * A drug or fluid of the case's own with no source written, one item each,
 * with its row on the Learner station step to show. `rules` is the case's
 * rules as the scenario keeps them; none is nothing to list.
 *
 * Each is worth a look and never blocks saving: a draft is kept without a
 * source, and says so until one is written.
 */
export function sourceItems(rules: unknown): ReadinessItem[] {
  if (rules === null || typeof rules !== 'object' || Array.isArray(rules)) return [];
  return unsourced(rules as Draft).map(
    (drug): ReadinessItem => ({
      level: 'look',
      section: 'rules',
      path: 'rules',
      where: `Learner station, ${drug.label.trim() === '' ? 'a drug of this case’s own' : `“${drug.label.trim()}”`}`,
      message: 'This drug of the case’s own has no source yet. Write where its strength and amounts come from before learners use it.',
      // Only an id that can stand in a selector as it is.
      ...(/^[a-z0-9][a-z0-9_-]*$/.test(drug.id) ? { selector: `[data-own-drug="${drug.id}"]` } : {}),
    }),
  );
}

/**
 * What the rules checker said of a part, in the form's words. The schema's
 * own words for a part it cannot read name choices and types, and here
 * there is no list to pick from: a part with a name the rules do not know
 * is named, a size is said as a size, and the rest is said to be unreadable.
 */
function ruleWords(what: string): string {
  const unknown = /^Unrecognized keys?: (.+)$/.exec(what);
  if (unknown) {
    const names = [...unknown[1].matchAll(/"([^"]*)"/g)].map((m) => `“${m[1]}”`);
    if (names.length === 1) return `It has a part named ${names[0]}, which the rules do not know. Check the spelling, or take it out.`;
    if (names.length > 1) return `It has parts named ${names.join(', ')}, which the rules do not know. Check the spelling, or take them out.`;
  }
  if (/^Too (small|big)/.test(what)) {
    const sized = plainMessage(what);
    if (sized !== what) return sized;
  }
  if (/^Invalid input|^Invalid option|^Unrecognized key|^Too (small|big)/.test(what)) return 'This part is not written in a way the rules can read.';
  return plainMessage(what);
}

/** One thing that stops a case's rules running, as an author is told it. */
export interface RuleProblem {
  /** The place, as the form names it ("What counts as “Give oxygen”"); '' when it has none. */
  where: string;
  /** What is wrong, in plain words. */
  what: string;
  /** The row of the learner-station form it is on, when it is on one. */
  selector?: string;
}

/**
 * What stops a case's rules running, in plain words, for the checklist and
 * for the learner-station form's own card: the two say the same thing. At
 * most `RULE_ITEMS` of them, and how many more there are.
 */
export function ruleProblems(scenario: Scenario, stands: Pick<Standing, 'errors' | 'file'> | null): { problems: RuleProblem[]; more: number } {
  if (!stands || stands.errors.length === 0) return { problems: [], more: 0 };
  const problems = stands.errors.slice(0, RULE_ITEMS).map((error): RuleProblem => {
    const found = explain(error, stands.file, scenario);
    // Only an id that can stand in a selector as it is: a case being
    // written can hold one that is not an id at all.
    const row = (attribute: string, id: string | undefined) => (id !== undefined && /^[a-z0-9][a-z0-9_-]*$/.test(id) ? `[${attribute}="${id}"]` : undefined);
    const selector = row('data-action', found.action) ?? row('data-event', found.event);
    // The schema's own words for a part it cannot read name choices and
    // types; here there is no list to pick from.
    return { where: found.where, what: ruleWords(found.what), ...(selector ? { selector } : {}) };
  });
  // The checker can say one thing of one place several times over (once for
  // each part of it that is wrong): said once here. Two rows that share a
  // label are two places, each with its own row to show.
  const once = problems.filter(
    (p, i) => problems.findIndex((q) => q.where === p.where && q.what === p.what && q.selector === p.selector) === i,
  );
  return { problems: once, more: stands.errors.length - problems.length };
}

/** Items on one rail section. */
export function itemsFor(items: ReadinessItem[], section: SectionId): ReadinessItem[] {
  return items.filter((item) => item.section === section);
}
