import { z } from 'zod';

const id = z.string().min(1).max(64);

/**
 * What a learner station is sent so it can draw itself: names, units and
 * ranges, and nothing of the rules, the marks or the vitals. Plain JSON.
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
});
export type LearnerView = z.infer<typeof learnerViewSchema>;
