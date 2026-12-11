/**
 * How a flowmeter tube is marked, for everything that draws one: the
 * monitor's fresh gas tubes and a learner station's flow controls. One
 * scale, so a flow set on a station sits at the same height on the monitor.
 */

/** Flows marked on a flowmeter tube, L/min. */
export const FLOW_MARKS: readonly number[] = [0.5, 1, 2, 5, 10, 15];

const within = (level: number) => Math.min(1, Math.max(0, level));

/** Height up the tube, 0..1, of a flow in a range. The square root gives
 *  the low flows — where the fresh gas usually sits — most of the tube, as
 *  a real flowmeter's expanded lower scale does. */
export const flowLevel = (flow: number, max: number, min = 0): number => Math.sqrt(within((flow - min) / (max - min)));

/** The flow at a height up the tube: `flowLevel` read the other way. */
export const flowAt = (level: number, max: number, min = 0): number => min + within(level) ** 2 * (max - min);
