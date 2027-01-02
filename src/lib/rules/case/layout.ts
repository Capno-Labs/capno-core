import { z } from 'zod';
import type { LearnerAction } from '../protocol';
import { listed, measures, type Pack } from '../session';
import { OPENING_LIMITS, SYRINGE_MARKINGS, TRAY_LIMITS, type LearnerView } from './view';

/**
 * How a case is laid out on a learner station. A pack says what a learner
 * can give, set and do; this says how each is offered on the screen: the
 * syringe a drug is drawn up in, the amounts one tap away, the range a
 * control's stepper covers.
 *
 * Presentation, but not neutral: the amounts offered are the ones most
 * often given. A case's layout is reviewed with its pack. Nothing here has
 * a default: every strength, amount and range is the case's own.
 */

const id = z.string().min(1).max(64);
/** Words a learner has to be able to read: not nothing, and not only spaces. */
const SOMETHING = /\S/;

/** A drug drawn up in a syringe. Amounts are in the unit the pack's
 *  formulary writes the drug in. */
const syringeSchema = z
  .object({
    /** How much of the drug one mL of the syringe holds. */
    perMl: z.number().positive(),
    /** For what is not drawn up in a syringe: what `perMl` is the amount
     *  in instead of a mL (a puff of an inhaler). */
    per: z.enum(['puff']).optional(),
    /** The amounts one tap away, smallest first. */
    presets: z.array(z.number().positive()).max(4),
    /** What one press of + or − changes the amount by. */
    step: z.number().positive(),
    /** How many mL the syringe holds: the length of the barrel on the
     *  screen. It is not a limit on what can be given. Left out, the
     *  station sizes a barrel itself. */
    sizeMl: z.number().positive().optional(),
    /** The label colour: a hex colour and nothing else. */
    color: z.string().regex(/^#[0-9a-fA-F]{3,8}$/),
    /** How the label is drawn besides its colour: striped, or with its
     *  name on a black bar. Nothing reads it but the screen. */
    marking: z.enum(SYRINGE_MARKINGS).optional(),
  })
  .strict();

/** A fluid hung in a bag: volumes in the unit the formulary writes it in. */
const bagSchema = z
  .object({
    /** The volumes one tap away, smallest first. None, where the case
     *  offers none: the stepper is then the only way, as for a syringe. */
    presets: z.array(z.number().positive()).max(4),
    step: z.number().positive(),
    /** How strong what is in the bag is, as its label reads: a few words
     *  the tile shows in place of "bag". Nothing reads it but the screen. */
    strength: z.string().max(TRAY_LIMITS.strength).regex(SOMETHING).optional(),
  })
  .strict();

/** Something counted one container at a time (a tablet, a vial, a unit of
 *  blood): amounts in the unit the formulary writes it in, which is a
 *  mass or units and never a volume. */
const countedSchema = z
  .object({
    /** The amounts one tap away, smallest first, each a whole number of
     *  what one container holds. None, where the case offers none. */
    presets: z.array(z.number().positive()).max(4),
    /** What one container holds: one press of + or − is one of them. */
    step: z.number().positive(),
    /** What one container is, as its label reads: a few words the tile
     *  shows. Nothing reads it but the screen. */
    strength: z.string().max(TRAY_LIMITS.strength).regex(SOMETHING).optional(),
  })
  .strict();

/** One shelf of the tray: its name, and what is on it, by id. */
const shelfSchema = z
  .object({
    id,
    label: z.string().max(TRAY_LIMITS.label).regex(SOMETHING),
    /** Syringes, bags, what is counted and controls of this layout, in
     *  the order shown. */
    items: z.array(id).min(1).max(TRAY_LIMITS.items),
  })
  .strict();

const controlSchema = z
  .object({
    min: z.number(),
    max: z.number(),
    step: z.number().positive(),
    /** What the control reads before anyone touches it. Null where the case
     *  does not say: the stepper then shows no value until one is set. */
    initial: z.number().nullable(),
    /** The marker beside the control (the gas colour on a flowmeter): a
     *  hex colour and nothing else. */
    dot: z
      .string()
      .regex(/^#[0-9a-fA-F]{3,8}$/)
      .optional(),
  })
  .strict();

type StatementKind = Extract<LearnerAction, { type: 'state' }>['kind'];

/** What a statement can be, in the protocol's words for a `state` action. */
export const STATEMENT_KINDS = ['recognise', 'differential', 'plan', 'reassess'] as const satisfies readonly StatementKind[];


/** The protocol's list, whole: a kind it gains fails the type check here. */
type Nothing<T extends never> = T;
export type StatementKindsLeftOut = Nothing<Exclude<StatementKind, (typeof STATEMENT_KINDS)[number]>>;

/** One group of things a learner can say: all of one kind, under a heading
 *  that reads as the start of the sentence. */
const statementsSchema = z
  .object({
    kind: z.enum(STATEMENT_KINDS),
    heading: z.string().min(1).max(40),
    /** The pack's topics, in the order shown. */
    topics: z.array(id).min(1),
  })
  .strict();

export const caseLayoutSchema = z
  .object({
    syringes: z.record(id, syringeSchema),
    bags: z.record(id, bagSchema).default({}),
    /**
     * What is counted one container at a time. Left out by a case that
     * has none, and never filled in: a layout with nothing counted is the
     * layout it was before a case could count anything.
     */
    counted: z.record(id, countedSchema).optional(),
    controls: z.record(id, controlSchema),
    /** The pack's procedures, in the order their buttons are shown. */
    steps: z.array(id),
    /** The pack's questions, in the order their buttons are shown. */
    findings: z.array(id).default([]),
    /** What can be said that the case looks for. A topic may be offered
     *  under more than one kind (as the problem, and as a cause considered). */
    statements: z.array(statementsSchema).default([]),
    /**
     * The case's opening for learners: the lines they are told before the
     * start, in order, each with the member of the pack's cast who says it
     * when one does. It is layout, like a label: a learner's screen draws
     * it, and the session never reads it, logs it or replays it. Left out
     * by a case that has none.
     */
    opening: z
      .array(z.object({ say: z.string().min(1).max(OPENING_LIMITS.length), speaker: id.optional() }).strict())
      .max(OPENING_LIMITS.lines)
      .optional(),
    /**
     * The tray's shelves, in the order their tabs are shown. What a shelf
     * holds is a syringe, a bag or something counted, or a control: a
     * control on a shelf is drawn in that shelf's tab and not with the
     * machine (an infusion is a control). What is given and is on no
     * shelf is drawn under a last tab, "Other". It is layout: the session
     * never reads it. Left out by a case that names no shelves, whose
     * tray is one list.
     */
    shelves: z.array(shelfSchema).max(TRAY_LIMITS.shelves).optional(),
  })
  .strict();
export type CaseLayout = z.infer<typeof caseLayoutSchema>;

/** A case as a session is given it: the pack, raw as authored, and its
 *  layout. What `compileCase` makes and `loadCase` reads. */
export interface RawCase {
  pack: unknown;
  layout: unknown;
  /** How a host tells this case from another of the same scenario: a few
   *  words for what it is, and a sentence on what differs. */
  offer?: { name: string; says: string };
  /** Something anyone reading the session afterwards has to know. A case
   *  may write it in its log, and a host may show it with the record. */
  notice?: string;
}

/**
 * Check a layout against its pack. A problem here is something a learner
 * would meet as a button that does nothing, or a drug the rules look for
 * that cannot be given.
 */
export function lintLayout(pack: Pack, layout: CaseLayout): string[] {
  const problems: string[] = [];
  const formulary = pack.formulary ?? {};
  const counted = layout.counted ?? {};
  const vessels = [
    ...Object.keys(layout.syringes).map((k) => [k, 'syringe'] as const),
    ...Object.keys(layout.bags).map((k) => [k, 'bag'] as const),
    ...Object.keys(counted).map((k) => [k, 'counted'] as const),
  ];
  for (const [item, kind] of vessels) {
    const entry = listed(formulary, item);
    if (!entry) {
      problems.push(`${kind} "${item}" is not in the pack's formulary`);
      continue;
    }
    const measured = measures(entry.unit);
    if (kind === 'bag' && measured !== 'volume') {
      problems.push(`bag "${item}" holds something given in ${entry.unit}: a bag holds a volume, and what is given one at a time is "counted"`);
    }
    if (kind === 'syringe' && measured === 'volume') problems.push(`syringe "${item}" holds something given by volume`);
    if (kind === 'counted' && measured === 'volume') problems.push(`counted "${item}" holds something given by volume`);
  }
  // A medication is in one container: a learner finds it in one place,
  // and its amounts are set one way.
  const held = new Set<string>();
  const twice = new Set<string>();
  for (const [item] of vessels) (held.has(item) ? twice : held).add(item);
  for (const item of twice) {
    problems.push(`"${item}" is in more than one container: a medication is drawn up in a syringe, hung in a bag or counted, and only one of these`);
  }
  // An amount one tap away is some whole number of containers: half a
  // tablet is not something the stepper could have set.
  for (const [item, one] of Object.entries(counted)) {
    if (one.presets.some((amount) => Math.abs(amount / one.step - Math.round(amount / one.step)) > 1e-9)) {
      problems.push(`counted "${item}" offers an amount that is not a whole number of what one holds`);
    }
  }
  for (const [item, syringe] of Object.entries(layout.syringes)) {
    if (syringe.sizeMl === undefined) continue;
    if (syringe.per !== undefined) problems.push(`syringe "${item}" has a size and is not drawn up in a syringe`);
    else if (syringe.presets.some((amount) => amount > syringe.sizeMl! * syringe.perMl + 1e-9)) {
      problems.push(`syringe "${item}" offers an amount it does not hold`);
    }
  }
  for (const item of Object.keys(formulary)) {
    if (!listed(layout.syringes, item) && !listed(layout.bags, item) && !listed(counted, item)) {
      problems.push(`"${item}" is in the formulary and nowhere on the learner's screen`);
    }
  }
  for (const [control, range] of Object.entries(layout.controls)) {
    if (!listed(pack.controls ?? {}, control)) problems.push(`control "${control}" is not in the pack's controls`);
    if (range.max <= range.min) problems.push(`control "${control}" has no range`);
    if (range.initial !== null && (range.initial < range.min || range.initial > range.max)) {
      problems.push(`control "${control}" starts outside its range`);
    }
  }
  for (const control of Object.keys(pack.controls ?? {})) {
    if (!listed(layout.controls, control)) problems.push(`control "${control}" is in the pack and nowhere on the learner's screen`);
  }
  const once = (ids: readonly string[], list: Record<string, unknown>, name: string, shown: string) => {
    const seen = new Set<string>();
    for (const entry of ids) {
      if (!listed(list, entry)) problems.push(`${shown} "${entry}" is not in the pack's ${name}`);
      if (seen.has(entry)) problems.push(`${shown} "${entry}" is shown twice`);
      seen.add(entry);
    }
    for (const entry of Object.keys(list)) {
      if (!seen.has(entry)) problems.push(`"${entry}" is in the pack's ${name} and nowhere on the learner's screen`);
    }
  };
  once(layout.steps, pack.procedures ?? {}, 'procedures', 'step');
  once(layout.findings, pack.questions ?? {}, 'questions', 'finding');

  const topics = pack.topics ?? {};
  const offered = new Set<string>();
  const kinds = new Set<string>();
  for (const group of layout.statements) {
    if (kinds.has(group.kind)) problems.push(`two groups of statements of kind "${group.kind}"`);
    kinds.add(group.kind);
    const inGroup = new Set<string>();
    for (const topic of group.topics) {
      if (!listed(topics, topic)) problems.push(`statement "${topic}" is not in the pack's topics`);
      if (inGroup.has(topic)) problems.push(`statement "${topic}" is shown twice under "${group.heading}"`);
      inGroup.add(topic);
      offered.add(topic);
    }
  }
  for (const topic of Object.keys(topics)) {
    if (!offered.has(topic)) problems.push(`"${topic}" is in the pack's topics and nowhere on the learner's screen`);
  }
  const shelves = new Set<string>();
  const shelved = new Map<string, string>();
  for (const shelf of layout.shelves ?? []) {
    if (shelves.has(shelf.id)) problems.push(`shelf "${shelf.id}" is laid out twice`);
    shelves.add(shelf.id);
    for (const item of shelf.items) {
      const given = listed(layout.syringes, item) !== undefined || listed(layout.bags, item) !== undefined || listed(counted, item) !== undefined;
      const turned = listed(layout.controls, item) !== undefined;
      if (!given && !turned) {
        problems.push(`shelf "${shelf.id}" holds "${item}", which is not a syringe, a bag, something counted or a control of this case`);
      }
      if (given && turned) problems.push(`shelf "${shelf.id}" holds "${item}", which is both something given and a control`);
      const on = shelved.get(item);
      if (on !== undefined) problems.push(on === shelf.id ? `shelf "${shelf.id}" holds "${item}" twice` : `"${item}" is on two shelves, "${on}" and "${shelf.id}"`);
      shelved.set(item, shelf.id);
    }
  }
  for (const [i, line] of (layout.opening ?? []).entries()) {
    if (line.speaker === undefined) continue;
    const who = listed(pack.cast ?? {}, line.speaker);
    if (!who) {
      problems.push(`opening line ${i + 1} is given to "${line.speaker}", who is not in the pack's cast`);
      continue;
    }
    // The name is sent with the line, and a station takes a name no longer
    // than a line. The case format holds a cast's names to that; a pack
    // written by hand does not, and its station would refuse the whole view.
    if (who.label.length > OPENING_LIMITS.length) {
      problems.push(`opening line ${i + 1} is given to "${line.speaker}", whose name is longer than ${OPENING_LIMITS.length} characters`);
    }
  }
  return problems;
}

/**
 * What a learner station is sent for a case: the names, units and ranges
 * of what the layout offers, in the layout's order, a syringe's label
 * (its colour, and its marking where the case gives one), what is counted
 * one container at a time when the case has any, the shelves they are
 * laid out on when the case names any, and the case's opening for
 * learners when it has one. Built from the lists a learner's actions
 * name things from and from nothing else of the pack: no rule, no
 * criterion, no expected action, no event, and not the scenario's title,
 * which names the problem the learners are there to find. Of the scenario
 * it takes the patient's name, age and weight and nothing more: not its
 * `scene`, which is what faculty read aloud and is never sent.
 */
export function learnerView(pack: Pack, layout: CaseLayout): LearnerView {
  const { patient } = pack.scenario;
  const formulary = pack.formulary ?? {};
  const label = (list: Record<string, { label: string }> | undefined, entry: string) => ({
    id: entry,
    label: listed(list ?? {}, entry)?.label ?? entry,
  });
  // Each line with the name the cast gives its speaker, as a told line is sent.
  const opening = (layout.opening ?? []).map((line) => {
    const speaker = line.speaker === undefined ? undefined : listed(pack.cast ?? {}, line.speaker)?.label;
    return { say: line.say, ...(speaker ? { speaker } : {}) };
  });
  const drugs: LearnerView['drugs'] = Object.entries(layout.syringes).flatMap(([item, syringe]) => {
    const entry = listed(formulary, item);
    if (!entry || entry.unit === 'mL' || entry.unit === 'L') return [];
    return [{ id: item, label: entry.label, unit: entry.unit, ...syringe }];
  });
  const fluids: LearnerView['fluids'] = Object.entries(layout.bags).flatMap(([item, bag]) => {
    const entry = listed(formulary, item);
    if (!entry || (entry.unit !== 'mL' && entry.unit !== 'L')) return [];
    return [{ id: item, label: entry.label, unit: entry.unit, ...bag }];
  });
  // What is counted goes in a list of its own and never among the drugs or
  // the fluids: a station page draws a drug with a strength per mL and
  // refuses a fluid in a unit that is not a volume (`view.ts`).
  const counted: NonNullable<LearnerView['counted']> = Object.entries(layout.counted ?? {}).flatMap(([item, one]) => {
    const entry = listed(formulary, item);
    if (!entry || entry.unit === 'mL' || entry.unit === 'L') return [];
    return [{ id: item, label: entry.label, unit: entry.unit, ...one }];
  });
  const controls: LearnerView['controls'] = Object.entries(layout.controls).flatMap(([control, range]) => {
    const entry = listed(pack.controls ?? {}, control);
    if (!entry) return [];
    return [{ id: control, label: entry.label, ...(entry.unit === undefined ? {} : { unit: entry.unit }), ...range }];
  });
  // A shelf is sent with what the view offers of it, and not sent empty.
  // Its name and what is on it, and not its own id: that is the author's
  // word for the shelf, and nothing on a station reads it.
  const offered = new Set([...drugs, ...fluids, ...counted, ...controls].map((entry) => entry.id));
  const shelves = (layout.shelves ?? []).flatMap((shelf) => {
    const items = shelf.items.filter((item) => offered.has(item));
    return items.length > 0 ? [{ label: shelf.label, items }] : [];
  });
  return {
    patient: `${patient.name}, ${patient.age} y, ${patient.weightKg} kg`,
    drugs,
    fluids,
    // Only when the case counts something, so that a case with nothing
    // counted is sent the keys it always was.
    ...(counted.length > 0 ? { counted } : {}),
    controls,
    steps: layout.steps.map((step) => label(pack.procedures, step)),
    // Only when the case has any, so that a case with none is sent the
    // keys it always was. The words, never the state each starts in.
    ...(Object.keys(pack.devices ?? {}).length > 0
      ? {
          devices: Object.entries(pack.devices ?? {}).map(([id, d]) => ({
            id,
            label: d.label,
            off: d.off,
            on: d.on,
            putOn: d.putOn,
            takeOff: d.takeOff,
          })),
        }
      : {}),
    findings: layout.findings.map((q) => label(pack.questions, q)),
    statements: layout.statements.map((group) => ({
      kind: group.kind,
      heading: group.heading,
      topics: group.topics.map((topic) => label(pack.topics, topic)),
    })),
    // Only when the case has one, so that a case with no opening is sent
    // what it always was.
    ...(opening.length > 0 ? { opening } : {}),
    // And only when the case names shelves: with none, the tray is one list.
    ...(shelves.length > 0 ? { shelves } : {}),
  };
}
