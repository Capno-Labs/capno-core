import { FLOW_MARKS, flowAt, flowLevel } from '../flowScale';

/**
 * How a learner station's graded controls are drawn: where a value sits
 * along a tube, a dial or a syringe barrel, which value a touch along one
 * means, and where the marks go. No React and no browser API in here.
 *
 * Every number on a scale is the case's own: the range and the step of a
 * control, the strength, step and size of a syringe. Nothing here adds a
 * figure to a case. The one scale with marks of its own is a flowmeter's,
 * and those are the marks the monitor already draws its fresh gas tubes
 * with (`src/lib/flowScale.ts`).
 */

/** A control's range and the size of one stop along it. */
export interface Range {
  min: number;
  max: number;
  step: number;
}

/** One mark on a scale: a tick, longer and numbered where `text` is set. */
export interface Mark {
  value: number;
  /** Along the scale, 0 at its start and 1 at its end. */
  at: number;
  /** A longer tick. */
  major: boolean;
  /** The number beside it, where there is room for one. */
  text?: string;
}

/** A value to a place along a scale and back. */
export interface Scale {
  /** Along the scale, 0..1. */
  level(value: number): number;
  /** The value at a place along the scale, before it is brought to a stop. */
  value(level: number): number;
}

/** No floating-point tails: 0.1 + 0.2 reads 0.3. */
const tidy = (value: number): number => Number(value.toFixed(2));
const within = (level: number) => Math.min(1, Math.max(0, level));

/** How many steps a range is from one end to the other. */
export const stops = ({ min, max, step }: Range): number => Math.max(1, Math.round((max - min) / step));

/** The stop of a range nearest a value, counted from the range's lowest. */
export function nearestStop(range: Range, value: number): number {
  const along = Math.round((value - range.min) / range.step) * range.step;
  return tidy(Math.min(range.max, Math.max(range.min, range.min + along)));
}

/** A scale with every stop the same distance apart: a dial, a barrel. */
export const evenScale = ({ min, max }: Range): Scale => ({
  level: (value) => within((value - min) / (max - min)),
  value: (level) => min + within(level) * (max - min),
});

/** A flowmeter tube's scale: the low flows spread out, as the monitor draws them. */
export const flowScale = ({ min, max }: Range): Scale => ({
  level: (value) => flowLevel(value, max, min),
  value: (level) => flowAt(level, max, min),
});

/** Whether `value` is a whole number of `of`. */
const multiple = (value: number, of: number) => Math.abs(value / of - Math.round(value / of)) < 1e-6;

/**
 * The marks of an even scale `lengthPx` long. A tick at every stop where
 * stops are far enough apart to tell, otherwise at every second, fifth or
 * tenth. A number at round values, as many as fit `labelPx` apart: the
 * smallest of 1, 2, 5, 10 … (or of the step and its multiples) that leaves
 * room.
 */
export function evenMarks(range: Range, lengthPx: number, labelPx: number, text: (value: number) => string = String): Mark[] {
  const count = stops(range);
  const span = range.max - range.min;
  const perStop = lengthPx / count;
  const sparse = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
  const tickEvery = sparse.find((n) => n * perStop >= 4) ?? count;
  const room = Math.max(2, Math.floor(lengthPx / labelPx));
  const round: number[] = [];
  for (let power = -2; power <= 5; power++) for (const m of [1, 2, 5]) round.push(tidy(m * 10 ** power));
  const candidates = [...round.filter((n) => n >= range.step && multiple(n, range.step)), ...sparse.map((n) => tidy(n * range.step))].sort(
    (a, b) => a - b,
  );
  const numberEvery = candidates.find((n) => span / n <= room) ?? span;
  const scale = evenScale(range);
  const marks: Mark[] = [];
  for (let i = 0; i <= count; i++) {
    const value = tidy(range.min + i * range.step);
    const major = multiple(value, numberEvery);
    if (!major && i % tickEvery !== 0) continue;
    marks.push({ value, at: scale.level(value), major, ...(major ? { text: text(value) } : {}) });
  }
  return marks;
}

/**
 * The marks of a flowmeter tube `lengthPx` tall: the bottom of the range
 * and the monitor's marks that fall inside it, with a short tick at the
 * stops between that are far enough from their neighbours to tell apart.
 * A mark is numbered where there is room: the two ends first, then from
 * the top down, so on a short tube it is the crowded low marks that go
 * without.
 */
export function flowMarks(range: Range, lengthPx: number, labelPx = 13): Mark[] {
  const scale = flowScale(range);
  const px = (value: number) => scale.level(value) * lengthPx;
  const long = [range.min, ...FLOW_MARKS.filter((flow) => flow > range.min && flow <= range.max)];
  const numbered = [long[0], long[long.length - 1]];
  for (const flow of long.slice(1, -1).reverse()) {
    if (numbered.every((kept) => Math.abs(px(kept) - px(flow)) >= labelPx)) numbered.push(flow);
  }
  const marks: Mark[] = [];
  let lastTick = -Infinity;
  for (let i = 0; i <= stops(range); i++) {
    const value = tidy(range.min + i * range.step);
    const at = scale.level(value);
    if (long.includes(value)) {
      marks.push({ value, at, major: true, ...(numbered.includes(value) ? { text: String(value) } : {}) });
    } else if (px(value) - lastTick >= 5 && !long.some((flow) => Math.abs(px(flow) - px(value)) < 5)) {
      marks.push({ value, at, major: false });
      lastTick = px(value);
    }
  }
  return marks;
}

/** What of a syringe the barrel is drawn from. */
export interface Drawable {
  perMl: number;
  step: number;
  presets: readonly number[];
  sizeMl?: number;
}

/** How many stops long a barrel is drawn for a syringe whose case gives it no size. */
export const BARREL_STOPS = 20;

/**
 * How much the barrel on the screen holds, in the drug's own unit. The
 * size the case gives the syringe; without one, `BARREL_STOPS` stops, or
 * the largest amount the case offers if that is more. It is a drawing, not
 * a limit: an amount that does not fit is drawn in as many barrels as it
 * takes.
 */
export function barrel(drug: Drawable, amount: number | null): number {
  const one = drug.sizeMl !== undefined ? drug.sizeMl * drug.perMl : Math.max(BARREL_STOPS * drug.step, ...drug.presets);
  if (amount === null || amount <= one) return tidy(one);
  return tidy(Math.ceil(amount / one - 1e-9) * one);
}

/** The barrel as a range in mL, the unit a syringe is graded in. */
export const barrelMl = (drug: Drawable, amount: number | null): Range => ({
  min: 0,
  max: barrel(drug, amount) / drug.perMl,
  step: drug.step / drug.perMl,
});
