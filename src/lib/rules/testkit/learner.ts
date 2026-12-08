import type { Facts } from '../director';
import type { LearnerAction } from '../protocol';

/** What a scripted learner can see and do at one moment. */
export interface LearnerContext {
  /** Simulated seconds since the start. */
  t: number;
  facts: Facts;
  post(action: LearnerAction): void;
}

/** A scripted learner: called before every simulation step. */
export type VirtualLearner = (ctx: LearnerContext) => void;

type When = (ctx: LearnerContext) => boolean;
type Act = LearnerAction | ((ctx: LearnerContext) => LearnerAction);
type Rule = (ctx: LearnerContext) => void;

const perform = (ctx: LearnerContext, acts: Act[]) => {
  for (const act of acts) ctx.post(typeof act === 'function' ? act(ctx) : act);
};

/** Do something the first time a condition is true. */
export function once(when: When, ...acts: Act[]): () => Rule {
  return () => {
    let done = false;
    return (ctx) => {
      if (done || !when(ctx)) return;
      done = true;
      perform(ctx, acts);
    };
  };
}

/** Do something at a given time. */
export function at(sec: number, ...acts: Act[]): () => Rule {
  return once((ctx) => ctx.t >= sec, ...acts);
}

/** Do something every `periodSec` for as long as a condition is true. */
export function every(periodSec: number, when: When, ...acts: Act[]): () => Rule {
  return () => {
    let last = Number.NEGATIVE_INFINITY;
    return (ctx) => {
      if (!when(ctx) || ctx.t - last < periodSec - 1e-9) return;
      last = ctx.t;
      perform(ctx, acts);
    };
  };
}

/**
 * Do something once a condition has held for `holdSec` (the time it takes a
 * person to notice and decide), and again every `repeatSec` while it still
 * holds. A stateful rule, so each run gets its own timers.
 */
export function sustained(holdSec: number, repeatSec: number, when: When, ...acts: Act[]): () => Rule {
  return () => {
    let since: number | null = null;
    let last = Number.NEGATIVE_INFINITY;
    return (ctx) => {
      if (!when(ctx)) {
        since = null;
        return;
      }
      since ??= ctx.t;
      if (ctx.t - since < holdSec - 1e-9 || ctx.t - last < repeatSec - 1e-9) return;
      last = ctx.t;
      perform(ctx, acts);
    };
  };
}

/** Build a learner from rules. Returns a factory: each run gets fresh state. */
export function learner(...rules: (() => Rule)[]): () => VirtualLearner {
  return () => {
    const live = rules.map((make) => make());
    return (ctx) => {
      for (const rule of live) rule(ctx);
    };
  };
}

/** A numeric fact, or a fallback while the model has not produced it yet. */
export function num(facts: Facts, name: string, fallback = Number.NaN): number {
  const value = facts[name];
  return typeof value === 'number' ? value : fallback;
}
