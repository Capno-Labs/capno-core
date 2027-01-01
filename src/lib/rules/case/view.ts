import { z } from 'zod';

const id = z.string().min(1).max(64);

/**
 * How long a case's opening may be: so many lines, each no longer than
 * the case format lets any written words be. Held here, where a station
 * parses what it is sent, and used by the case format and the layout, so
 * that what compiles is what arrives.
 */
export const OPENING_LIMITS = { lines: 12, length: 400 } as const;

/**
 * How far a tray goes: so many shelves, each with a name short enough to
 * be a tab on a narrow screen and so many things on it, and a strength
 * (a bag's, or that of something counted one at a time) short enough to
 * be read on its tile. Held here for the reason the opening's limits are.
 */
export const TRAY_LIMITS = { shelves: 8, label: 24, items: 32, strength: 32 } as const;

/**
 * The markings a syringe's label can carry besides its colour: diagonal
 * white `stripes` across the colour, which is how a drug that reverses or
 * opposes another is told from it at a glance, and a black `bar` behind
 * the name. A drawing and nothing else: no rule reads a marking and it is
 * in no log. Held here for the reason the limits above are.
 */
export const SYRINGE_MARKINGS = ['stripes', 'bar'] as const;
export type SyringeMarking = (typeof SYRINGE_MARKINGS)[number];

/**
 * A marking as a station reads one: one of the two it draws, or none. A
 * station page may be older than the host that sends it a view, so a
 * marking it has no drawing for is not a reason to refuse the whole view.
 * (A case is held to the list when it is compiled: `schema.ts`.)
 */
const knownMarking = z.enum(SYRINGE_MARKINGS).optional().catch(undefined);

/**
 * What a learner station is sent so it can draw itself: names, units and
 * ranges, and nothing of the rules, the marks or the vitals. Plain JSON.
 * CLAUDE.md, invariant 3, lists what it holds, and a key added here is
 * added there.
 *
 * One thing in it is written to be read and not pressed: the case's
 * `opening`, the few lines learners are told before the start. It is
 * absent for a case that has none.
 *
 * `shelves` says how the tray is laid out, for a case that names any: each
 * shelf's name and the ids of what is on it, which are ids this view
 * already holds. It adds nothing to what is offered. A shelf's own id is
 * the case author's word for it, nothing on a station reads it, and it is
 * not sent.
 *
 * A drug's `marking` says how its syringe's label is drawn besides its
 * colour (`SYRINGE_MARKINGS`), for a case that gives it one. It is absent
 * for a syringe that has none, and a marking this page does not know is
 * read as none: the label is then drawn plain, and the rest of the view
 * stands.
 *
 * `counted` holds what is given one container at a time, for a case that
 * has any: a tablet, a vial as it comes, a unit of blood. Each has its
 * name, the unit it is counted in (a mass or units, never a volume), what
 * one container holds (`step`: one press of + or − is one of them), the
 * amounts one tap away where the case offers any, and a few words for
 * what one container is where the case gives them. It is absent for a
 * case with nothing counted. A station page older than this key drops it,
 * as it drops any key it does not list: it draws the rest of the tray as
 * it always did and shows nothing counted until it is reloaded. That is
 * why nothing counted is ever sent among the `drugs` or the `fluids`: an
 * older page would print a strength per mL on a drug that has none, and
 * it refuses a fluid in a unit that is not a volume, and the whole view
 * with it.
 *
 * A key that is not listed here is dropped when a view is parsed, so a
 * host that parses what it is about to send cannot send more than this.
 */
export const learnerViewSchema = z.object({
  /** Who the patient is, in one line. */
  patient: z.string(),
  drugs: z.array(
    z.object({
      id,
      label: z.string(),
      unit: z.enum(['mcg', 'mg', 'g', 'units']),
      perMl: z.number().positive(),
      /** What `perMl` is the amount in, when it is not a mL: a puff. */
      per: z.enum(['puff']).optional(),
      presets: z.array(z.number().positive()),
      step: z.number().positive(),
      /** How many mL the syringe holds, where the case says. */
      sizeMl: z.number().positive().optional(),
      color: z.string(),
      /** How the label is drawn besides its colour, where the case says. */
      marking: knownMarking,
    }),
  ),
  fluids: z.array(
    z.object({
      id,
      label: z.string(),
      unit: z.enum(['mL', 'L']),
      /** The amounts one tap away. None, where the case offers none: the
       *  stepper is then the only way, as for a syringe. */
      presets: z.array(z.number().positive()),
      step: z.number().positive(),
      /** How strong what is in the bag is, as its label reads, where the
       *  case says. Read on the tile in place of "bag". */
      strength: z.string().min(1).max(TRAY_LIMITS.strength).optional(),
    }),
  ),
  /**
   * What is counted one container at a time, where the case has any. A
   * list of its own: see above for why none of it is a drug or a fluid
   * here. `presets` may be empty, as a bag's may.
   */
  counted: z
    .array(
      z.object({
        id,
        label: z.string(),
        unit: z.enum(['mcg', 'mg', 'g', 'units']),
        /** The amounts one tap away. None, where the case offers none. */
        presets: z.array(z.number().positive()),
        /** What one container holds: one press of + or − is one of them. */
        step: z.number().positive(),
        /** What one container is, as its label reads, where the case
         *  says. Read on the tile. */
        strength: z.string().min(1).max(TRAY_LIMITS.strength).optional(),
      }),
    )
    .optional(),
  controls: z.array(
    z.object({
      id,
      label: z.string(),
      unit: z.string().optional(),
      min: z.number(),
      max: z.number(),
      step: z.number().positive(),
      initial: z.number().nullable(),
      dot: z.string().optional(),
    }),
  ),
  steps: z.array(z.object({ id, label: z.string() })),
  /**
   * What can be put on the patient and taken off again, where the case
   * has any, in the order drawn: each one's name, how its two states read
   * and what the two requests are called. Words only. Which state each is
   * in is not here: it changes, and comes on the line (`devices`).
   */
  devices: z
    .array(
      z.object({
        id,
        label: z.string().min(1).max(40),
        off: z.string().min(1).max(40),
        on: z.string().min(1).max(40),
        putOn: z.string().min(1).max(40),
        takeOff: z.string().min(1).max(40),
      }),
    )
    .max(6)
    .optional(),
  findings: z.array(z.object({ id, label: z.string() })),
  /** What can be said that the case looks for, by kind: `state` actions in
   *  the protocol's terms. */
  statements: z.array(
    z.object({
      kind: z.enum(['recognise', 'differential', 'plan', 'reassess']),
      heading: z.string(),
      topics: z.array(z.object({ id, label: z.string() })).min(1),
    }),
  ),
  /**
   * The case's opening for learners, in the order it is read: each line,
   * and the name of whoever says it when the case gives it to one of its
   * cast. Written words and nothing else: no rule, no criterion, no time.
   */
  opening: z
    .array(z.object({ say: z.string().min(1).max(OPENING_LIMITS.length), speaker: z.string().min(1).max(OPENING_LIMITS.length).optional() }))
    .max(OPENING_LIMITS.lines)
    .optional(),
  /**
   * The tray's shelves, in the order their tabs are shown: each one's name
   * and what is on it, by id. An id is one of this view's drugs or fluids,
   * something it counts, or one of its controls (an infusion is a control: a shelf that lists
   * one has its dial). Names and an arrangement, and nothing else: not the
   * shelf's own id, and not its note. Absent for a case that names no
   * shelves: the tray is then one list, as it always was.
   */
  shelves: z
    .array(z.object({ label: z.string().min(1).max(TRAY_LIMITS.label), items: z.array(id).min(1).max(TRAY_LIMITS.items) }))
    .max(TRAY_LIMITS.shelves)
    .optional(),
});
export type LearnerView = z.infer<typeof learnerViewSchema>;
/** One line of a case's opening, as a learner's screen is sent it. */
export type OpeningLine = NonNullable<LearnerView['opening']>[number];
