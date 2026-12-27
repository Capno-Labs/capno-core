/**
 * The director's rule format: plain JSON, zod-validated, no expression
 * strings. It is what lets a case run with nobody driving it — it watches
 * the facts the physiology produces and the actions the learner takes, and
 * marks the scenario's expected actions the way a faculty member would.
 */
import { z } from 'zod';

const scalar = z.union([z.number(), z.string(), z.boolean()]);
export type Scalar = z.infer<typeof scalar>;

const comparison = z
  .object({
    eq: scalar.optional(),
    gt: z.number().optional(),
    gte: z.number().optional(),
    lt: z.number().optional(),
    lte: z.number().optional(),
  })
  .strict();
export type Comparison = z.infer<typeof comparison>;

/** A field of an action: a literal to equal, or a numeric comparison. */
const whereClause = z.union([scalar, comparison]);

export type Condition =
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition }
  | ({ fact: string; forSec?: number } & Comparison)
  | { event: string }
  | { action: string; where?: Record<string, Scalar | Comparison>; count?: number; distinct?: string };

export const conditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.object({ all: z.array(conditionSchema).min(1) }).strict(),
    z.object({ any: z.array(conditionSchema).min(1) }).strict(),
    z.object({ not: conditionSchema }).strict(),
    comparison.extend({ fact: z.string().min(1), forSec: z.number().positive().optional() }).strict(),
    /** A scenario event has fired in this session: by an instructor, at
     *  its own time, or by a rule. It holds from then on. */
    z.object({ event: z.string().min(1) }).strict(),
    z
      .object({
        action: z.string().min(1),
        where: z.record(z.string(), whereClause).optional(),
        count: z.number().int().positive().optional(),
        /** Count only actions that differ in this field (three different
         *  causes named, not one cause three times). */
        distinct: z.string().min(1).optional(),
      })
      .strict(),
  ]),
);

/** One kind of learner action, for a reaction to answer. */
const actionMatch = z
  .object({ action: z.string().min(1), where: z.record(z.string(), whereClause).optional() })
  .strict();
export type ActionMatch = z.infer<typeof actionMatch>;

const actionStatus = z.enum(['done', 'delayed', 'missed', 'incorrect']);

const hintSchema = z
  .object({
    tier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    /** Seconds the detector has been open, unresolved, before the hint fires.
     *  With `when`: seconds it has been open with `when` holding without a
     *  break. */
    afterSec: z.number().min(0),
    /** The situation the hint is for (absent: any). It is not shown while
     *  this does not hold, and its wait starts again each time it comes to
     *  hold: "withdraw the tube" is for a tube that is still in. */
    when: conditionSchema.optional(),
    say: z.string().min(1).optional(),
    highlight: z.string().min(1).optional(),
  })
  .strict();

/**
 * Watches for one expected action.
 *
 *   opens          when the action becomes expected (absent: from the start)
 *   done           what counts as doing it
 *   onTimeSec      done within this long of opening is `done`; later is `delayed`
 *   lateSec        still undone this long after opening is `missed`
 *   deadline       a moment that closes the window whatever the clock says
 *
 * A window that `opens` on a condition judges only what comes after what
 * opened it. Opened by something the learner did, that is everything after
 * that action in the order the actions were posted, the ones posted on the
 * same step included; opened by the facts, everything from the next step on.
 *
 * A spoken action counts from when the learner began to say it. So that a
 * slow recogniser cannot turn something said in time into `missed`, a window
 * is not closed (by `lateSec` or a deadline) while speech that began before
 * the cut-off is still being worked out.
 *
 *   onDeadline     the status the deadline gives (default `missed`)
 *   incorrectWhen  doing it wrongly, while the window is open
 *   ifNeverOpened  credit for an action the case never called for
 */
export const detectorSchema = z
  .object({
    actionId: z.string().min(1),
    opens: conditionSchema.optional(),
    /** A scenario event to fire as the window opens, so the debrief can show
     *  what the learner was facing. */
    openEventId: z.string().min(1).optional(),
    done: conditionSchema,
    onTimeSec: z.number().positive().optional(),
    lateSec: z.number().positive().optional(),
    deadline: conditionSchema.optional(),
    onDeadline: actionStatus.optional(),
    incorrectWhen: conditionSchema.optional(),
    ifNeverOpened: z.literal('done').optional(),
    hints: z.array(hintSchema).optional(),
  })
  .strict();
export type Detector = z.infer<typeof detectorSchema>;

const ruleEffect = z.union([
  z.object({ fireEvent: z.string().min(1) }).strict(),
  /** One line in the session log, for the debrief timeline. */
  z.object({ log: z.string().min(1) }).strict(),
  z.object({ setPhase: z.string().min(1) }).strict(),
  z.object({ coach: hintSchema.omit({ afterSec: true, when: true }) }).strict(),
  /** Something the learner is told because of what they did or asked (a
   *  finding, a result). Authored text; it goes in the session log.
   *  `speaker` gives the line to one of the pack's cast (the surgeon, the
   *  circulating nurse): an id from the pack's list. */
  z.object({ tell: z.string().min(1), speaker: z.string().min(1).optional() }).strict(),
  /**
   * Something the rules tell the patient has happened, by a name the
   * patient's kind knows (the incision, bleeding controlled). What it does
   * is the patient's: the rules hold no physiology. `value` is for a kind
   * that takes one with it. A kind that takes no signals, like the scripted
   * patient, may not be sent one. It writes nothing in the log: a rule that
   * wants a line there adds `log`.
   */
  z.object({ signal: z.string().min(1), value: z.number().finite().optional() }).strict(),
]);
export type RuleEffect = z.infer<typeof ruleEffect>;

export const directorSchema = z
  .object({
    transitions: z
      .array(z.object({ from: z.string().min(1), to: z.string().min(1), when: conditionSchema }).strict())
      .default([]),
    detectors: z.array(detectorSchema).default([]),
    rules: z
      .array(
        z
          .object({
            id: z.string().min(1),
            /** Fire only the first time the condition becomes true (default). */
            once: z.boolean().default(true),
            modes: z.array(z.enum(['guided', 'practice', 'exam'])).optional(),
            when: conditionSchema,
            do: z.array(ruleEffect).min(1),
          })
          .strict(),
      )
      .default([]),
    /**
     * What the case does in answer to one action, every time it happens: the
     * learner gives a vasopressor, the scenario's authored response fires. A
     * rule fires when its condition first becomes true and cannot tell a
     * second dose from the first; a reaction runs once for each action.
     */
    reactions: z
      .array(
        z
          .object({
            id: z.string().min(1),
            on: actionMatch,
            /** A further condition, tested as the action is seen. */
            when: conditionSchema.optional(),
            modes: z.array(z.enum(['guided', 'practice', 'exam'])).optional(),
            do: z.array(ruleEffect).min(1),
          })
          .strict(),
      )
      .default([]),
    end: z.array(z.object({ outcome: z.string().min(1), when: conditionSchema }).strict()).default([]),
  })
  .strict();
export type DirectorSpec = z.infer<typeof directorSchema>;
