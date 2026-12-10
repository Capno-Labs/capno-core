import { describe, expect, it } from 'vitest';
import { FLOW_MARKS, flowAt, flowLevel } from '../flowScale';
import { barrel, BARREL_STOPS, barrelMl, evenMarks, evenScale, flowMarks, flowScale, nearestStop, stops } from './scale';

/**
 * Ranges and syringes made up for these tests: easy to tell apart, and
 * nothing anyone should set or draw up.
 */
const flow = { min: 0, max: 15, step: 0.5 };
const dial = { min: 0, max: 8, step: 0.5 };
const timer = { min: 30, max: 300, step: 30 };

describe('a stop on a control', () => {
  it('is the one nearest a touch, counted from the bottom of the range', () => {
    expect(stops(flow)).toBe(30);
    expect(nearestStop(flow, 6.2)).toBe(6);
    expect(nearestStop(flow, 6.26)).toBe(6.5);
    expect(nearestStop(timer, 100)).toBe(90);
    expect(nearestStop({ min: 1, max: 10, step: 3 }, 5.4)).toBe(4);
    expect(nearestStop({ min: 0, max: 8, step: 0.1 }, 0.1 + 0.2)).toBe(0.3);
  });

  it('never leaves the range', () => {
    expect(nearestStop(flow, -4)).toBe(0);
    expect(nearestStop(flow, 99)).toBe(15);
    expect(nearestStop(timer, 0)).toBe(30);
    // A range its step does not divide still ends at its end.
    expect(nearestStop({ min: 0, max: 8, step: 3 }, 8)).toBe(8);
  });
});

describe('an even scale', () => {
  it('puts a value along it and reads one back', () => {
    const scale = evenScale(dial);
    expect(scale.level(0)).toBe(0);
    expect(scale.level(2)).toBe(0.25);
    expect(scale.level(8)).toBe(1);
    expect(scale.value(0.5)).toBe(4);
    expect(scale.level(-3)).toBe(0);
    expect(scale.value(7)).toBe(8);
  });

  it('is ticked at every stop and numbered at round values, as many as fit', () => {
    const wide = evenMarks(dial, 320, 30);
    expect(wide).toHaveLength(17);
    expect(wide.filter((m) => m.text).map((m) => m.text)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8']);
    const narrow = evenMarks(dial, 140, 30);
    expect(narrow.filter((m) => m.text).map((m) => m.text)).toEqual(['0', '2', '4', '6', '8']);
    expect(narrow.find((m) => m.value === 2)).toEqual({ value: 2, at: 0.25, major: true, text: '2' });
    expect(narrow.find((m) => m.value === 0.5)).toEqual({ value: 0.5, at: 0.0625, major: false });
  });

  it('is numbered in the words it is given, at values the range can stop on', () => {
    const marks = evenMarks(timer, 240, 40, (sec) => `${sec / 60} min`);
    expect(marks).toHaveLength(10);
    expect(marks.filter((m) => m.text).map((m) => m.text)).toEqual(['1 min', '2 min', '3 min', '4 min', '5 min']);
    // The bottom of this range is not a round value: a tick, no number.
    expect(marks[0]).toEqual({ value: 30, at: 0, major: false });
  });

  it('drops ticks that would run together', () => {
    const fine = { min: 0, max: 10, step: 0.1 };
    const marks = evenMarks(fine, 200, 34);
    // A hundred stops in two hundred pixels: every second one is drawn.
    expect(marks.filter((m) => !m.major).every((m) => Math.round(m.value * 10) % 2 === 0)).toBe(true);
    expect(marks.length).toBeLessThanOrEqual(51);
    for (const mark of marks) expect(nearestStop(fine, mark.value)).toBe(mark.value);
  });
});

describe('a flowmeter’s scale', () => {
  it('is the monitor’s: the same height for the same flow', () => {
    const scale = flowScale(flow);
    for (const value of [0, 0.5, 1, 2, 5, 10, 15]) expect(scale.level(value)).toBe(flowLevel(value, 15));
    expect(scale.level(15)).toBe(1);
    expect(scale.level(0)).toBe(0);
    // The low flows have most of the tube.
    expect(scale.level(2)).toBeGreaterThan(1 / 3);
  });

  it('reads back the flow a height means', () => {
    const scale = flowScale(flow);
    for (let i = 0; i <= stops(flow); i++) {
      const value = flow.min + i * flow.step;
      expect(nearestStop(flow, scale.value(scale.level(value)))).toBe(value);
    }
    expect(flowAt(flowLevel(3, 10, 1), 10, 1)).toBeCloseTo(3, 9);
  });

  it('is numbered with the monitor’s marks and the bottom of the tube, and with nothing else', () => {
    const marks = flowMarks(flow, 176);
    expect(marks.filter((m) => m.major).map((m) => m.value)).toEqual([0, ...FLOW_MARKS]);
    expect(marks.filter((m) => m.text).map((m) => m.text)).toEqual(['0', '0.5', '1', '2', '5', '10', '15']);
    // Every mark is a stop of the control.
    for (const mark of marks) expect(nearestStop(flow, mark.value)).toBe(mark.value);
  });

  it('keeps a number only where there is room, and the monitor’s marks only inside the range', () => {
    // On a shorter tube the low marks crowd: the half litre keeps its tick and loses its number.
    const shorter = flowMarks(flow, 140);
    expect(shorter.filter((m) => m.major).map((m) => m.value)).toEqual([0, ...FLOW_MARKS]);
    expect(shorter.filter((m) => m.text).map((m) => m.text)).toEqual(['0', '1', '2', '5', '10', '15']);
    const short = flowMarks(flow, 80);
    expect(short.filter((m) => m.major).map((m) => m.value)).toEqual([0, ...FLOW_MARKS]);
    expect(short.filter((m) => m.text).map((m) => m.text)).toEqual(['0', '0.5', '2', '5', '10', '15']);
    const small = flowMarks({ min: 0, max: 4, step: 0.5 }, 176);
    expect(small.filter((m) => m.major).map((m) => m.value)).toEqual([0, 0.5, 1, 2]);
  });
});

describe('a syringe’s barrel', () => {
  const sized = { perMl: 50, step: 25, presets: [], sizeMl: 5 };
  const unsized = { perMl: 10, step: 10, presets: [] };

  it('is the size the case gives the syringe', () => {
    expect(barrel(sized, null)).toBe(250);
    expect(barrel(sized, 250)).toBe(250);
    expect(barrelMl(sized, null)).toEqual({ min: 0, max: 5, step: 0.5 });
    expect(evenMarks(barrelMl(sized, null), 240, 34).filter((m) => m.text).map((m) => m.text)).toEqual(['0', '1', '2', '3', '4', '5']);
  });

  it('without a size is a fixed number of stops, or the largest amount offered if that is more', () => {
    expect(barrel(unsized, null)).toBe(BARREL_STOPS * 10);
    expect(barrel({ perMl: 100, step: 10, presets: [10, 50, 1000] }, null)).toBe(1000);
    expect(barrel({ perMl: 100, step: 50, presets: [100] }, 50)).toBe(1000);
  });

  it('is drawn again, longer, for an amount it does not hold: it is not a limit', () => {
    expect(barrel(sized, 275)).toBe(500);
    expect(barrel(sized, 500)).toBe(500);
    expect(barrel(sized, 525)).toBe(750);
    expect(barrelMl(sized, 275).max).toBe(10);
    expect(barrel(unsized, 210)).toBe(400);
  });
});
