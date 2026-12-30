import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyRecord, evidence, rate } from '@/lib/assessment/rating';
import { SimulationEngine } from '@/lib/engine/engine';
import { scoreSession } from '@/lib/engine/scoring';
import type { ArchivedSession, Scenario } from '@/lib/engine/types';
import larynxFile from '@/scenarios/laryngospasm-lma.json';
import { DebriefReport } from './DebriefReport';

/** Whether an event is optional changes what is offered on the run screen, and nothing in the report. */
const NPPE = 'nppe-complication';
const larynx: Scenario = {
  ...(larynxFile as unknown as Scenario),
  assessment: {
    title: 'Crisis skills',
    subject: 'team',
    levels: [
      { id: 'no', label: 'Not seen' },
      { id: 'yes', label: 'Seen' },
    ],
    // One rating rests on the action only the optional event asks for.
    rows: [
      { id: 'watches', label: 'Watches for edema', actionIds: ['monitor-nppe'] },
      { id: 'calls', label: 'Calls for help' },
    ],
  },
};
const plain: Scenario = { ...larynx, events: larynx.events.map(({ optional: _dropped, ...e }) => e) };

function report(scenario: Scenario, used: boolean) {
  const engine = new SimulationEngine(scenario, 'AB12');
  engine.start();
  // A wrong id fires nothing and says nothing: hold that this one fired.
  if (used) expect(engine.triggerEvent(NPPE)?.id).toBe(NPPE);
  engine.markAction('monitor-nppe', 'done');
  engine.end();
  const snapshot = engine.snapshot();
  expect(snapshot.firedEventIds).toEqual(used ? [NPPE] : []);
  const assessment = rate(emptyRecord(), 'watches', undefined, { levelId: 'yes' });
  const session: ArchivedSession = {
    sessionId: 'AB12',
    scenario,
    snapshot,
    endedAtIso: '2026-01-01T00:00:00.000Z',
    score: scoreSession(scenario, snapshot.actions),
    assessment,
  };
  return {
    score: session.score,
    seen: evidence(scenario.assessment!.rows[0], snapshot.actions),
    html: renderToStaticMarkup(createElement(DebriefReport, { session, ratings: 'here' })),
  };
}

describe('the report of a case with an optional event', () => {
  // The report prints times of day: every run here has the same one.
  beforeEach(() => void vi.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') }));
  afterEach(() => void vi.useRealTimers());

  it('is compared with one where the event is marked and one where it is not', () => {
    expect(larynx.events.filter((e) => e.optional).map((e) => e.id)).toEqual([NPPE]);
    expect(plain.events.some((e) => e.optional)).toBe(false);
  });

  it.each([[false], [true]])('is the one it would have without the mark, event used: %s', (used) => {
    const marked = report(larynx, used);
    expect(marked.html).toContain('1 of 2 rated');
    expect(marked).toEqual(report(plain, used));
  });

  it('gives the same marks the same score and rating, event used or left out', () => {
    const [used, left] = [report(larynx, true), report(larynx, false)];
    expect(used.html).not.toBe(left.html);
    expect(used.score).toEqual(left.score);
    expect(used.score.earned).toBeGreaterThan(0);
    expect(used.seen).toEqual({ observed: 1, total: 1 });
    expect(left.seen).toEqual(used.seen);
    expect(left.html).toContain('1 of 2 rated');
  });
});
