import { describe, expect, it } from 'vitest';
import { BUILT_IN_SCENARIOS } from '../../scenarios/registry';
import { caseFor } from '../builtin';
import { firedEvents } from '../director';
import { BrainSession } from '../session';

/** An event a case's rules fire is not optional on a run with them on, whatever its file says. */
describe('optional events on a run with a case’s rules', () => {
  const scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension')!;
  const byRule = new Set(firedEvents(caseFor(scenario)!.pack.director));
  const free = scenario.events.find((e) => !byRule.has(e.id) && e.autoAtSec === undefined && !scenario.phases.some((p) => p.onEnter === e.id))!;
  const ruled = scenario.events.find((e) => byRule.has(e.id) && e.autoAtSec === undefined)!;

  it('holds for one the rules fire and not for one they leave alone', () => {
    const marked = { ...scenario, events: scenario.events.map((e) => (e.id === free.id || e.id === ruled.id ? { ...e, optional: true } : e)) };
    const { pack } = caseFor(scenario)!;
    const session = new BrainSession({ ...pack, scenario: { ...pack.scenario, events: pack.scenario.events.map((e) => marked.events.find((m) => m.id === e.id) ?? e) } }, { sessionId: 'TEST', mode: 'exam' });
    expect(session.engine.getRuleFiredEventIds()).toEqual(byRule);
    expect([...session.engine.getOptionalEventIds()]).toEqual([free.id]);
  });
});
