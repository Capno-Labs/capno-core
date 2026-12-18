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
 * What a learner station is sent so it can draw itself: names, units and
 * ranges, and nothing of the rules, the marks or the vitals. Plain JSON.
 *
 * One thing in it is written to be read and not pressed: the case's
 * `opening`, the few lines learners are told before the start (CLAUDE.md,
 * invariant 3). It is absent for a case that has none.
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
    }),
  ),
  fluids: z.array(
    z.object({
      id,
      label: z.string(),
      unit: z.enum(['mL', 'L']),
      presets: z.array(z.number().positive()).min(1),
      step: z.number().positive(),
    }),
  ),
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
});
export type LearnerView = z.infer<typeof learnerViewSchema>;
/** One line of a case's opening, as a learner's screen is sent it. */
export type OpeningLine = NonNullable<LearnerView['opening']>[number];
