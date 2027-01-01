import { z } from 'zod';
import { GIVE_UNITS, ROUTES } from '../protocol';
import { devicesSchema } from '../session/patient';
import { STATEMENT_KINDS } from './layout';
import { OPENING_LIMITS, SYRINGE_MARKINGS, TRAY_LIMITS } from './view';

/**
 * A case as data.
 *
 * A case file says, in the words a case author uses, what a pack and its
 * layout say in the rules runtime's: what is on the tray and the machine,
 * the steps and findings a learner can report and ask for, what counts as
 * each of the scenario's expected actions, and what sets off each of its
 * events. `compileCase` turns it into the pack a session runs and the
 * layout a learner station draws. There is no code in a case.
 *
 * The scenario is the app's own, named by id and never changed: a case adds
 * to it only events that are copies or scaled versions of its own.
 *
 * Every object is strict: a key the compiler does not know is an error, so
 * a misspelt criterion cannot be silently ignored. `note` is the one free
 * field, for where a number or a rule comes from; the compiler does not
 * read it.
 *
 * The format holds no clinical content and no defaults for any: every
 * strength, amount, range and criterion is the case's or the library
 * item's own, and is reviewed with it.
 */

const id = z.string().min(1).max(64);
const note = z.string().max(2000).optional();
/** Something shown or written in the log: a label, a line, an answer. */
const words = z.string().min(1).max(400);
/** A colour as a learner station draws it: a hex colour and nothing else,
 *  so a case cannot put anything but a colour in a style. */
const colour = z.string().regex(/^#[0-9a-fA-F]{3,8}$/);
/** Words a learner has to be able to read: not nothing, and not only
 *  spaces, which would be a tab with no name or a tile that reads blank. */
const SOMETHING = /\S/;

/**
 * How large a case may be. A case is written by people and read by a
 * compiler that runs in other people's browsers: these keep a file,
 * however it was made, from costing more than a case can.
 */
export const LIMITS = {
  /** How deep a file's JSON may nest, criteria included. */
  depth: 24,
  /** How many values a file may hold in all. */
  values: 20000,
  /** How many criteria a case's rules may come to, with named ones written out. */
  criteria: 5000,
} as const;
const bounds = {
  eq: z.union([z.number(), z.string(), z.boolean()]).optional(),
  gt: z.number().optional(),
  gte: z.number().optional(),
  lt: z.number().optional(),
  lte: z.number().optional(),
};

/**
 * Something that is true or has happened. A string names one of the case's
 * own `named` criteria.
 *
 * - `give`: the medication was given, in any amount. `giveClass`: one of
 *   that class was.
 * - `total`: how much of a medication has been given in all, in `unit`.
 * - `fluid`: one bolus of the fluid of at least `atLeastMl`.
 * - `turn`: a control of the machine was turned (`on` from zero, `up`,
 *   `down`, `off` back to zero). `set`: what a control now reads.
 * - `step`: a step of the case was reported. `ask`: a finding was asked for.
 * - `calledForHelp`: the learner called for help.
 * - `say`: something was said that the case looks for, of this kind; about
 *   this topic, or `count` of them that differ in `distinct`.
 * - `atItsTime`: the scenario's own time for one of its events has come.
 *   `atScenarioEnd`: the scenario's own length has run.
 * - `happened`: one of the scenario's events (or one the case adds) has
 *   fired in this session, whether an instructor fired it, its own time
 *   did, or a rule did. It holds from then on.
 * - `fact`: any other fact the patient supplies, compared.
 * - `all`, `any`, `not`: of other criteria.
 */
export type Criterion =
  | string
  | { all: Criterion[] }
  | { any: Criterion[] }
  | { not: Criterion }
  | { give: string }
  | { giveClass: string }
  | { total: string; unit: (typeof GIVE_UNITS)[number]; gt?: number; gte?: number; lt?: number; lte?: number }
  | { fluid: string; atLeastMl: number }
  | { turn: string; change: 'on' | 'off' | 'up' | 'down' }
  | { set: string; gt?: number; gte?: number; lt?: number; lte?: number }
  | { step: string }
  | { device: string; is: 'on' | 'off' }
  | { ask: string }
  | { calledForHelp: true }
  | { say: (typeof STATEMENT_KINDS)[number]; topic?: string; count?: number; distinct?: 'topic' }
  | { atItsTime: string }
  | { atScenarioEnd: true }
  | { happened: string }
  | { fact: string; forSec?: number; eq?: number | string | boolean; gt?: number; gte?: number; lt?: number; lte?: number };

const numeric = { gt: bounds.gt, gte: bounds.gte, lt: bounds.lt, lte: bounds.lte };

export const criterionSchema: z.ZodType<Criterion> = z.lazy(() =>
  z.union([
    id,
    z.object({ all: z.array(criterionSchema).min(1).max(32) }).strict(),
    z.object({ any: z.array(criterionSchema).min(1).max(32) }).strict(),
    z.object({ not: criterionSchema }).strict(),
    z.object({ give: id }).strict(),
    z.object({ giveClass: id }).strict(),
    z.object({ total: id, unit: z.enum(GIVE_UNITS), ...numeric }).strict(),
    z.object({ fluid: id, atLeastMl: z.number().positive() }).strict(),
    z.object({ turn: id, change: z.enum(['on', 'off', 'up', 'down']) }).strict(),
    z.object({ set: id, ...numeric }).strict(),
    z.object({ step: id }).strict(),
    z.object({ device: id, is: z.enum(['on', 'off']) }).strict(),
    z.object({ ask: id }).strict(),
    z.object({ calledForHelp: z.literal(true) }).strict(),
    z
      .object({
        say: z.enum(STATEMENT_KINDS),
        topic: id.optional(),
        count: z.number().int().positive().optional(),
        distinct: z.literal('topic').optional(),
      })
      .strict(),
    z.object({ atItsTime: id }).strict(),
    z.object({ atScenarioEnd: z.literal(true) }).strict(),
    z.object({ happened: id }).strict(),
    z.object({ fact: z.string().min(1), forSec: z.number().positive().optional(), ...bounds }).strict(),
  ]),
);

/** A medication or fluid on the tray: how the log names it, the class a
 *  criterion can match on, the unit its amounts are written in, and how it
 *  is drawn up (a syringe), hung (a bag) or counted one container at a
 *  time (`counted`). It is in one of the three. */
const medicationSchema = z
  .object({
    label: words,
    class: id,
    unit: z.enum(GIVE_UNITS),
    route: z.enum(ROUTES).optional(),
    syringe: z
      .object({
        perMl: z.number().positive(),
        /** What `perMl` is the amount in when it is not a mL of a
         *  syringe: a puff of an inhaler. */
        per: z.enum(['puff']).optional(),
        /** The amounts one tap away. None, when no source gives a fixed
         *  amount (a dose per kilogram): the stepper is then the only way. */
        presets: z.array(z.number().positive()).max(4),
        step: z.number().positive(),
        /** How many mL the syringe holds: the length of the barrel a
         *  learner station draws. Left out, the station sizes one itself. */
        sizeMl: z.number().positive().optional(),
        color: colour,
        /** How the label is drawn besides its colour: diagonal white
         *  `stripes` across it (a drug that reverses or opposes another,
         *  told from it at a glance), or the name on a black `bar`. A
         *  drawing on a learner station and nothing else: no rule reads
         *  it and it is in no log. Left out, the label is plain. */
        marking: z
          .enum(SYRINGE_MARKINGS, `a syringe's marking is one of: ${SYRINGE_MARKINGS.join(', ')}; leave it out for a plain label`)
          .optional(),
      })
      .strict()
      .optional(),
    bag: z
      .object({
        /** The volumes one tap away. None, when no source gives a fixed
         *  volume: the stepper is then the only way, as for a syringe. */
        presets: z.array(z.number().positive()).max(4),
        step: z.number().positive(),
        /** How strong what is in the bag is, as its label reads: a few
         *  words a learner station shows on the tile in place of "bag".
         *  Nothing computes from it: amounts are still volumes, and
         *  `fluid` and `total` criteria count them as before. */
        strength: z
          .string()
          .max(TRAY_LIMITS.strength, `a bag's strength is at most ${TRAY_LIMITS.strength} characters`)
          .regex(SOMETHING, 'a strength needs some words: write them, or leave it out')
          .optional(),
      })
      .strict()
      .optional(),
    /** Counted one container at a time: a tablet, a vial as it comes, a
     *  unit of blood, a premixed bag given whole. Its amounts are in the
     *  medication's own unit, which is a mass (mcg, mg, g) or units and
     *  never a volume. To a case's rules it is a drug given: `give`,
     *  `giveClass` and `total` find it, and `fluid` does not. */
    counted: z
      .object({
        /** The amounts one tap away. None, when no source gives a fixed
         *  amount: the stepper is then the only way, as for a syringe. */
        presets: z.array(z.number().positive()).max(4),
        /** What one container holds, in the medication's unit: one press
         *  of + or − is one of them. */
        step: z.number().positive(),
        /** What one container is, as its label reads: a few words a
         *  learner station shows on the tile. Nothing computes from it.
         *  Left out, the tile reads what one press gives. */
        strength: z
          .string()
          .max(TRAY_LIMITS.strength, `a counted medication's strength is at most ${TRAY_LIMITS.strength} characters`)
          .regex(SOMETHING, 'a strength needs some words: write them, or leave it out')
          .optional(),
      })
      .strict()
      .optional(),
    /** What a host's own kind of patient knows it by, for a patient that
     *  computes what a medication does: handed to that kind as
     *  `physiology.gives`. A scripted patient has no use for it. */
    item: id.optional(),
    note,
  })
  .strict();

/** A control of the machine a learner turns: its name, and its stepper. */
const controlSchema = z
  .object({
    label: words,
    unit: z.string().min(1).max(24).optional(),
    /** What the session itself does with it (the cuff's interval). */
    effect: z.enum(['nibp_interval']).optional(),
    min: z.number(),
    max: z.number(),
    step: z.number().positive(),
    initial: z.number().nullable(),
    dot: colour.optional(),
    /** What a host's own kind of patient knows it by, as for a medication:
     *  handed to that kind as `physiology.turns`. */
    item: id.optional(),
    note,
  })
  .strict();

/**
 * One shelf of the tray: a short name, which is its tab on a learner
 * station, and what is on it. An item is the id of one of the case's
 * medications, or of one of the machine's controls: a control on a shelf
 * is drawn in that shelf's tab and not with the machine, which is how an
 * infusion (a control, in this format) is put with the drugs. An item goes
 * on one shelf. Where a thing is on the tray is all a shelf says: it is
 * no rule, and nothing of how a session runs.
 *
 * A shelf may be `manualOnly`. That too is only how the tray is drawn: a
 * medication on such a shelf is laid out with no amount one tap away, and
 * a learner sets every amount with the stepper. The medication's own entry
 * is not changed, so everything else that reads it reads what it did.
 *
 * Its `id` is the word the case knows it by: what a message about what it
 * holds names, and what lets a case restate a shelf a library item
 * brought. It is never shown and never sent to a learner's screen.
 */
const A_SHELF_IS = 'a shelf is written with its "id", "label" and "items"';
const shelfSchema = z
  .object(
    {
      id: z.string('a shelf needs an id').min(1, 'a shelf needs an id').max(64, "a shelf's id is at most 64 characters"),
      label: z
        .string('a shelf needs a name')
        .max(TRAY_LIMITS.label, `a shelf's name is at most ${TRAY_LIMITS.label} characters`)
        .regex(SOMETHING, 'a shelf needs a name'),
      items: z
        .array(id, 'a shelf holds at least one thing')
        .min(1, 'a shelf holds at least one thing')
        .max(TRAY_LIMITS.items, `a shelf holds at most ${TRAY_LIMITS.items} things`),
      /** Written `true` on a shelf whose things are dosed by hand: no
       *  medication on it offers an amount one tap away, whatever the
       *  medication's own entry gives and whichever was laid down first.
       *  Left out, each thing offers what its own entry gives. */
      manualOnly: z.literal(true, 'a shelf\'s "manualOnly" is written true or left out').optional(),
      note,
    },
    A_SHELF_IS,
  )
  .strict();

/**
 * The tray's shelves: a list, in the order their tabs are shown.
 *
 * A list, and not a record by id, because the order is what shelves are
 * for and a list is what every store keeps in order. A case is kept as
 * JSON in more places than a file: a scenario saved to the cloud is in a
 * `jsonb` column (`db/schema.sql`), and PostgreSQL's `jsonb` does not
 * keep the order of an object's keys (it puts the shorter key first,
 * then sorts by bytes). A record would come back with its tabs in
 * another order. A list comes back as written.
 *
 * A shelf is written once in a list: two of one id in the same file are
 * refused, so that a slip does not quietly lose a shelf.
 */
const SHELVES_ARE_A_LIST = 'a tray\'s shelves are a list, in the order their tabs are shown, each with its "id", "label" and "items"';
const shelvesSchema = z.array(shelfSchema, SHELVES_ARE_A_LIST).superRefine((shelves, ctx) => {
  const written = new Set<string>();
  for (const [i, shelf] of shelves.entries()) {
    if (written.has(shelf.id)) ctx.addIssue({ code: 'custom', path: [i, 'id'], message: `there is already a shelf "${shelf.id}" in this list: a shelf is written once` });
    written.add(shelf.id);
  }
});

/**
 * A finding a learner can ask for, and what they are told. `{patient.x}`
 * in `tell` is that list of the scenario's patient, joined with "; ". A
 * finding that changes with the patient says what is told `instead`.
 *
 * `speaker` says who gives an answer: one of the case's `cast` (the
 * surgeon answers what the surgeon is asked). It is then logged and shown
 * as that person's line, as a told line with a speaker is. Each answer
 * says its own: an `instead` does not take the finding's, so one finding
 * can be answered by different people as the case changes, or by nobody.
 */
const findingSchema = z
  .object({
    id: id.optional(),
    label: words,
    tell: words,
    speaker: id.optional(),
    /** What they are told instead while something is so: the first of
     *  these whose `when` holds, and `tell` when none does. */
    instead: z
      .array(z.object({ when: criterionSchema, tell: words, speaker: id.optional(), note }).strict())
      .min(1)
      .max(8)
      .optional(),
    note,
  })
  .strict();

/**
 * A hint: what the case says while it waits for an action, after it has
 * waited `afterSec`. `when` makes it a hint for one situation ("withdraw
 * the tube" is for a tube that is still in): it is not said while `when`
 * does not hold, and `afterSec` is then how long the case has waited in
 * that situation, counted afresh each time it comes to hold.
 */
const hintSchema = z
  .object({ tier: z.union([z.literal(1), z.literal(2), z.literal(3)]), afterSec: z.number().nonnegative(), say: words, when: criterionSchema.optional() })
  .strict();

/** What counts as one of the scenario's expected actions. */
const actionSchema = z
  .object({
    /** It is done when this is so. */
    done: criterionSchema,
    /** Looked for only from when this is so (absent: throughout). */
    opens: criterionSchema.optional(),
    /** No longer possible once this is so. */
    deadline: criterionSchema.optional(),
    /** Marked incorrect when this is so. */
    incorrect: criterionSchema.optional(),
    /** What the case says while it waits, by how long it has waited, each
     *  one in any situation or in one of its own. */
    hints: z.array(hintSchema).max(12).optional(),
    note,
  })
  .strict();

/**
 * What happens: one of the scenario's events fires, the patient is told
 * something by one of the names its kind takes, a line is written in the
 * log, the learners are told a line, the case moves to a phase. At least
 * one of the first four. In a log line, `{notice}` is the case's notice
 * and `{label:<event id>}` the label of one of the scenario's events.
 *
 * `tell` is a line the learners are told when it happens, without having
 * asked: what someone in the room says ("Insufflating now"). `speaker`
 * gives it to one of the case's `cast`. It is written content, like a
 * finding's answer, and it goes in the session log.
 */
const happens = {
  id: id.optional(),
  fire: id.optional(),
  signal: id.optional(),
  log: words.optional(),
  tell: words.optional(),
  speaker: id.optional(),
  note,
};
type Happening = { fire?: string; signal?: string; log?: string; tell?: string; speaker?: string };
const something = (e: Happening) => e.fire !== undefined || e.signal !== undefined || e.log !== undefined || e.tell !== undefined;
const NOTHING = 'says nothing that happens: give it "fire", "signal", "log" or "tell"';
const spoken = (e: Happening) => e.speaker === undefined || e.tell !== undefined;
const NOBODY_SPEAKS = 'names a speaker and no line: give it "tell"';

/** Once, when a criterion is met. */
const startsSchema = z
  .object({
    ...happens,
    when: criterionSchema,
    /** And the case moves to this phase. */
    then: z.object({ phase: id }).strict().optional(),
  })
  .strict()
  .refine(something, NOTHING)
  .refine(spoken, NOBODY_SPEAKS);

/** Every time a learner does something, when `when` holds. */
const answersSchema = z
  .object({ ...happens, on: criterionSchema, when: criterionSchema.optional() })
  .strict()
  .refine(something, NOTHING)
  .refine(spoken, NOBODY_SPEAKS);

/** A line in the log, once, when more than `total` of a medication has
 *  been given in all. */
const limitSchema = z
  .object({ limit: id, unit: z.enum(GIVE_UNITS), total: z.number().positive(), overNote: words, note })
  .strict();

const bandSchema = z
  .object({
    /** The id and wording of the event added for this band. */
    id,
    label: words,
    description: z.string().min(1).max(2000),
    /** How much of the usual response's change it makes. */
    share: z.number().positive(),
  })
  .strict();

/**
 * A medication answered by how much has been given in all. Within `usual`
 * the scenario's own response event fires. Below it and above it, an event
 * is added that makes `share` of that response's change, measured from the
 * state the `from` event leaves the patient in. Past `usual.to`, `overNote`
 * is written in the log once.
 */
const respondSchema = z
  .object({
    respond: id,
    unit: z.enum(GIVE_UNITS),
    usual: z.object({ from: z.number().positive(), to: z.number().positive() }).strict(),
    event: id,
    from: id,
    below: bandSchema,
    above: bandSchema,
    overNote: words,
    note,
  })
  .strict();

const eventEntrySchema = z.union([respondSchema, limitSchema, startsSchema, answersSchema]);
export type EventEntry = z.infer<typeof eventEntrySchema>;

/**
 * An event added as one of the scenario's own under another name. With
 * `without: "computed"` it is that event less the numbers the case's
 * patient computes: what is left is everything else the event writes.
 * `without: ["computed", "rhythm"]` leaves out the rhythm too, for a
 * patient whose heart rate is its own: the engine moves the heart rate
 * when it is given some rhythms, and writes that in the log. The label is
 * the original's unless given; `adds` is put after the original's
 * description.
 */
const copySchema = z
  .object({
    id,
    of: id,
    label: words.optional(),
    description: z.string().min(1).max(2000).optional(),
    adds: z.string().min(1).max(2000).optional(),
    without: z.union([z.literal('computed'), z.array(z.enum(['computed', 'rhythm'])).min(1)]).optional(),
    note,
  })
  .strict();

/**
 * The parts of a case that can be shared: what a library item holds, and
 * what a case holds besides its own name. A case and a library item both
 * `use` other items by id; what they bring is laid down first, in the
 * order named, and the file's own parts go on top.
 */
const parts = {
  /** Library items this file builds on, by the ids the host's library
   *  gives them. */
  use: z.array(z.string().min(1).max(120)).max(64).default([]),
  /** The tray, in the order shown. */
  medications: z.record(id, medicationSchema).default({}),
  /** The machine's controls, in the order shown. */
  machine: z.record(id, controlSchema).default({}),
  /** The tray's shelves, a list in the order their tabs are shown. With
   *  none the tray is one list, as it always was; with some, a medication
   *  on no shelf is drawn under a last tab, "Other". What a file uses
   *  lays its shelves down first; a shelf of the file's own with the id
   *  of one already there stands where that one stood. */
  shelves: shelvesSchema.default([]),
  /** The steps a learner reports with one press, in the order shown. */
  steps: z.record(id, words).default({}),
  /** What a learner can put on the patient and take off again (a face
   *  mask, an oral airway, a tracheal tube), in the order shown: each one's
   *  name, how its two states read, what the two requests are called, and
   *  the state the case begins in. Absent where a case has none, so that
   *  such a case is written, kept and compiled as it always was. */
  devices: devicesSchema.optional(),
  /** What a learner can ask for, in the order shown. */
  findings: z.record(id, findingSchema).default({}),
  /** What can be said that the case looks for: each topic and how the log
   *  names it. */
  topics: z.record(id, words).default({}),
  /** Who can say a line to the learners (the surgeon, the circulating
   *  nurse): each one's id and the name shown beside what they say. */
  cast: z.record(id, words).default({}),
  /** How the topics are offered, by kind of statement. */
  statements: z
    .array(z.object({ kind: z.enum(STATEMENT_KINDS), heading: z.string().min(1).max(40), topics: z.array(id).min(1).max(64) }).strict())
    .max(4)
    .default([]),

  /** Criteria used more than once, by name. */
  named: z.record(id, criterionSchema).default({}),
  /** When the case moves from one of the scenario's phases to the next. */
  phases: z.array(z.object({ from: id, to: id, when: criterionSchema, note }).strict()).max(64).default([]),
  /** What counts as each of the scenario's expected actions, by its id. */
  actions: z.record(id, actionSchema).default({}),
  /** What sets off the scenario's events, in the order the rules are tried. */
  events: z.array(eventEntrySchema).max(200).default([]),
  /** Events added as one of the scenario's own under another name. */
  copies: z.array(copySchema).max(64).default([]),
  /** When the case ends by itself, and how that is recorded. */
  ends: z.array(z.object({ outcome: id, when: criterionSchema }).strict()).max(16).default([]),
};

/**
 * Something a case can be built from: a medication, the machine, a set of
 * steps or findings, a pump, a problem with what counts as managing it.
 * One shape for all of them: an item is told from another by what it
 * holds. The library itself is the host's. None is kept here.
 */
export const libraryItemSchema = z.object({ label: words.optional(), note, ...parts }).strict();
export type LibraryItem = z.infer<typeof libraryItemSchema>;

export const caseFileSchema = z
  .object({
    id,
    version: z.string().min(1).max(40),
    /** The scenario this case runs, by id. */
    scenario: id,
    /** The kind of patient: `scripted`, or one the host offers. */
    patient: id,
    offer: z.object({ name: z.string().min(1).max(80), says: words }).strict().optional(),
    notice: words.optional(),
    note,
    /**
     * The opening: what the learners are told before the case starts
     * (where they are, what they are handed). A short list of lines, read
     * in order; `speaker` gives a line to one of the case's `cast`.
     *
     * It is written for learners and it is sent to them: a learner station
     * has it before the start, with the names of what it offers (CLAUDE.md,
     * invariant 3), and can open it again during the run. So it is the one
     * part of a case file that must not say what faculty alone should
     * know. It is not the scenario's `scene`, which is what faculty read
     * aloud and is never sent to a learner's screen.
     *
     * It is shown as it is written: nothing is put into it (`{patient.x}`
     * is not read here), and nothing decides when a line is said. It goes
     * into the layout and into no rule, so the session never reads it or
     * logs it, and a record replays the same with it or without. A line
     * that should be in the log is an event's `tell`.
     */
    opening: z
      .array(z.object({ tell: words, speaker: id.optional(), note }).strict())
      .max(OPENING_LIMITS.lines)
      .optional(),
    /**
     * For a patient that is not scripted: its own settings, as its kind
     * reads them. The compiler adds `gives` and `turns` (each medication's
     * and control's `item`, by id). `pace` may name one of the paces the
     * host offers, or be one written out.
     */
    physiology: z.record(z.string(), z.unknown()).optional(),
    /** `cuffAtPace`: the cuff cycles at the patient's pace, not the
     *  scenario's own interval. */
    monitoring: z.object({ cuffAtPace: z.literal(true) }).strict().optional(),
    ...parts,
  })
  .strict();
export type CaseFile = z.infer<typeof caseFileSchema>;
