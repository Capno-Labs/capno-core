import { describe, expect, it } from 'vitest';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import { SimulationEngine } from './engine';
import { finalEventId, nextUnfiredEvent, nowView, optionalConflicts, optionalEventIds } from './flow';
import { lintScenario } from './lint';
import { parseScenario, validateScenario } from './schema';
import { scoreSession } from './scoring';
import type { Scenario, ScenarioEvent } from './types';

/**
 * Optional events: fired only when the instructor chooses them. What Fire,
 * the N key, Now and the event list offer all comes from the two functions
 * asked here, with the engine's own list of what is optional.
 */
const ids = (xs: readonly { id: string }[]) => xs.map((x) => x.id);
const larynx = BUILT_IN_SCENARIOS.find((s) => s.id === 'laryngospasm-lma')!;
const NPPE = 'nppe-complication';
const LAST = 'full-recovery';

const next = (e: SimulationEngine) =>
  nextUnfiredEvent(
    e.getEvents(),
    e.snapshot().firedEventIds,
    finalEventId(e.scenario, e.getOptionalEventIds()),
    e.getPinnedNextEventId(),
    e.getOptionalEventIds(),
  )?.id;
const now = (e: SimulationEngine) => {
  const s = e.snapshot();
  const v = nowView(e.scenario, e.getEvents(), s.firedEventIds, s.phaseId, e.getPinnedNextEventId(), e.getOptionalEventIds());
  // Now and the bar never disagree, at any step any test here looks at.
  expect(v.next?.id).toBe(next(e));
  return { next: v.next?.id, choices: ids(v.choices), soon: ids(v.soon) };
};
const run = (scenario: Scenario = larynx) => {
  const e = new SimulationEngine(scenario, 'test', { autoEvents: false });
  e.start();
  return e;
};
/** Fire what is offered until `until` is, or nothing is. */
const follow = (e: SimulationEngine, until?: string) => {
  const offered: string[] = [];
  for (let id = next(e); id !== undefined && id !== until; id = next(e)) {
    offered.push(id);
    e.triggerEvent(id);
    now(e);
    if (offered.length > 50) throw new Error('never ends');
  }
  return offered;
};
const fired = (e: SimulationEngine, id: string) => e.getFirings().filter((f) => f.eventId === id).length;
const marked = (change: (e: ScenarioEvent) => ScenarioEvent, scenario = larynx): Scenario => ({
  ...scenario,
  events: scenario.events.map(change),
});
const optional = (...which: string[]) => marked((e) => (which.includes(e.id) ? { ...e, optional: true } : e));

describe('a case with no optional event', () => {
  it('offers the same next event at every step as before, in every bundled case', () => {
    for (const s of BUILT_IN_SCENARIOS) {
      const plain = marked(({ optional: _dropped, ...e }) => e, s);
      expect(optionalEventIds(plain).size).toBe(0);
      const e = run(plain);
      for (const id of ids(plain.events)) {
        expect(next(e), s.id).toBe(id);
        expect(now(e).choices).toEqual([]);
        e.triggerEvent(id);
      }
      expect(next(e), s.id).toBeUndefined();
    }
  });
});

describe('the laryngospasm case', () => {
  it('is the only bundled case with an optional event, and has the one', () => {
    expect(BUILT_IN_SCENARIOS.flatMap((s) => [...optionalEventIds(s)])).toEqual([NPPE]);
    const event = larynx.events.find((e) => e.id === NPPE)!;
    expect(event.actionIds).toEqual(['monitor-nppe']);
    expect(event.effects).toEqual([{ vitals: { spo2: 90, rr: 24, hr: 104, etco2: 32 }, overSec: 180 }]);
  });

  it('goes straight to recovery: the complication is never offered, and stays in reach throughout', () => {
    const e = run();
    expect(now(e).choices).toEqual([NPPE]);
    const offered = follow(e);
    expect(offered).toEqual(ids(larynx.events).filter((id) => id !== NPPE));
    expect(offered.at(-1)).toBe(LAST);
    expect(now(e)).toEqual({ next: undefined, choices: [NPPE], soon: [] });
    expect(fired(e, NPPE)).toBe(0);
  });

  it('chosen before the recovery it fires once, and the recovery is still next', () => {
    const e = run();
    follow(e, LAST);
    e.triggerEvent(NPPE);
    expect(now(e)).toEqual({ next: LAST, choices: [], soon: [] });
    expect(follow(e)).toEqual([LAST]);
    expect(fired(e, NPPE)).toBe(1);
  });

  it('made next it is next until it fires, and unpinned it is a choice again', () => {
    const e = run();
    follow(e, LAST);
    e.pinNextEvent(NPPE);
    expect(now(e)).toEqual({ next: NPPE, choices: [], soon: [LAST] });
    e.pinNextEvent(null);
    expect(now(e)).toEqual({ next: LAST, choices: [NPPE], soon: [] });
    e.pinNextEvent(NPPE);
    expect(follow(e)).toEqual([NPPE, LAST]);
    expect(fired(e, NPPE)).toBe(1);
  });

  it('returned to after the recovery it fires once, and nothing is next after it', () => {
    const e = run();
    follow(e);
    e.triggerEvent(NPPE);
    expect(now(e)).toEqual({ next: undefined, choices: [], soon: [] });
    expect(fired(e, NPPE)).toBe(1);
  });

  it('starts over after a Reset as a fresh run does, a Make next dropped', () => {
    const fresh = now(run());
    for (const chosen of [false, true]) {
      const e = run();
      follow(e, LAST);
      e.pinNextEvent(NPPE);
      if (chosen) follow(e);
      e.reset();
      expect(e.getPinnedNextEventId()).toBeNull();
      expect(now(e)).toEqual(fresh);
    }
  });

  it('gives the same marks the same score with the complication and without it', () => {
    const score = (withIt: boolean, monitored: boolean) => {
      const e = run();
      follow(e, LAST);
      if (withIt) e.triggerEvent(NPPE);
      e.markAction('cpap-jaw-thrust', 'done');
      if (monitored) e.markAction('monitor-nppe', 'done');
      follow(e);
      e.end();
      const snapshot = e.snapshot();
      expect(snapshot.actions.find((a) => a.actionId === 'monitor-nppe')?.status).toBe(monitored ? 'done' : 'missed');
      return scoreSession(larynx, snapshot.actions);
    };
    for (const monitored of [true, false]) expect(score(true, monitored)).toEqual(score(false, monitored));
    expect(score(false, true).earned - score(false, false).earned).toBe(10);
  });
});

describe('optional events anywhere in a case', () => {
  it('one never comes under what follows the next event, wherever it was written', () => {
    const e = run(optional('complete-laryngospasm', 'hypoxic-bradycardia'));
    const v = now(e);
    expect(v.choices).toEqual(['complete-laryngospasm', 'hypoxic-bradycardia', NPPE]);
    expect(v.soon).toEqual(ids(larynx.events).slice(1, 4));
    e.triggerEvent('hypoxic-bradycardia');
    expect(now(e)).toMatchObject({ next: v.next, choices: ['complete-laryngospasm', NPPE] });
  });

  it('written last, it does not keep the case from having a last event', () => {
    const e = run(optional(LAST));
    expect(follow(e).at(-1)).toBe('succinylcholine-reintubation');
    expect(now(e)).toEqual({ next: undefined, choices: [NPPE, LAST], soon: [] });
  });

  it('with nothing else in the case, nothing is offered, everything is in reach, and no event is the last', () => {
    const all = marked(({ autoAtSec: _timer, ...e }) => ({ ...e, optional: true }));
    const e = run(all);
    expect(now(e)).toEqual({ next: undefined, choices: ids(all.events), soon: [] });
    expect(finalEventId(all, e.getOptionalEventIds())).toBeUndefined();
    e.triggerEvent(LAST);
    expect(now(e).choices).toEqual(ids(all.events).slice(0, -1));
    e.pinNextEvent(NPPE);
    expect(next(e)).toBe(NPPE);
  });

  it('with nothing else in the case, one added during the run is in reach and not next unless made next', () => {
    const e = run(marked(({ autoAtSec: _timer, ...ev }) => ({ ...ev, optional: true })));
    expect(e.addEvent({ ...larynx.events[0], id: 'adhoc-1', label: 'Added now' })).toBe(true);
    expect(now(e)).toMatchObject({ next: undefined, soon: ['adhoc-1'] });
    e.pinNextEvent('adhoc-1');
    expect(next(e)).toBe('adhoc-1');
  });

  it('is never guessed from the words of a label', () => {
    const e = run(marked(({ optional: _dropped, ...ev }) => ev));
    expect(e.getOptionalEventIds().size).toBe(0);
    expect(follow(e, NPPE)).toHaveLength(larynx.events.length - 2);
    expect(next(e)).toBe(NPPE);
  });
});

describe('an event marked optional that fires by itself', () => {
  const phaseStart: Scenario = { ...larynx, phases: larynx.phases.map((p, i) => (i === 4 ? { ...p, onEnter: NPPE } : p)) };
  const timed = marked((e) => (e.id === NPPE ? { ...e, autoAtSec: 600 } : e));

  it.each([
    ['a timer', timed, 'timer', []],
    ['a phase start', phaseStart, 'phase', []],
    ['a rule', larynx, 'rule', [NPPE]],
  ] as const)('is not optional with %s, and is named with why', (_what, scenario, by, rules) => {
    const e = new SimulationEngine(scenario, 'test', { autoEvents: false, ruleFired: rules });
    e.start();
    expect(e.getOptionalEventIds().size).toBe(0);
    expect(optionalConflicts(scenario, e.getRuleFiredEventIds()).map((c) => [c.event.id, c.by])).toEqual([[NPPE, by]]);
    follow(e, NPPE);
    expect(now(e)).toEqual({ next: NPPE, choices: [], soon: [LAST] });
  });

  it('keeps its mark when only the first phase names it: a case begins there, so that never fires it', () => {
    const first: Scenario = { ...larynx, phases: larynx.phases.map((p, i) => (i === 0 ? { ...p, onEnter: NPPE } : p)) };
    const e = run(first);
    for (const p of first.phases) e.setPhase(p.id);
    expect(fired(e, NPPE)).toBe(0);
    expect([...e.getOptionalEventIds()]).toEqual([NPPE]);
    expect(optionalConflicts(first)).toEqual([]);
    expect(follow(e)).not.toContain(NPPE);
  });

  it('is told to its author, and the case still loads', () => {
    for (const s of [timed, phaseStart]) {
      expect(validateScenario(s).ok).toBe(true);
      const said = lintScenario(s).filter((w) => w.path.endsWith('.optional'));
      expect(said.map((w) => [w.severity, w.path])).toEqual([['warning', `events.${ids(s.events).indexOf(NPPE)}.optional`]]);
    }
  });
});

describe('what the author is told', () => {
  const said = (s: Scenario) => lintScenario(s).filter((w) => w.path.endsWith('.optional'));

  it('names the linked actions that count though the event is left out', () => {
    const [only, ...rest] = said(larynx);
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ severity: 'info' });
    expect(only!.message).toContain('Monitor for negative pressure pulmonary edema after the event” (10 points)');
  });

  it('says nothing of an action another event asks for too', () => {
    expect(said(marked((e) => (e.id === LAST ? { ...e, actionIds: ['monitor-nppe'] } : e)))).toEqual([]);
  });
});

describe('the field in a file', () => {
  it('is kept as written, may be left out, and is a yes or a no', () => {
    const kept = parseScenario(JSON.parse(JSON.stringify(larynx)));
    expect(kept.events.find((e) => e.id === NPPE)?.optional).toBe(true);
    expect(validateScenario(marked(({ optional: _dropped, ...e }) => e)).ok).toBe(true);
    expect(validateScenario(marked((e) => ({ ...e, optional: 'yes' as unknown as boolean }))).ok).toBe(false);
  });
});
