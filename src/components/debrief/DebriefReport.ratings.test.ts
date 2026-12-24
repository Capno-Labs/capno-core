import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ArchivedSession, Scenario } from '@/lib/engine/types';
import { SimulationEngine } from '@/lib/engine/engine';
import { scoreSession } from '@/lib/engine/scoring';
import hypoxemia from '@/scenarios/hypoxemia.json';
import { DebriefReport } from './DebriefReport';

const base = hypoxemia as unknown as Scenario;
const scale: Scenario['assessment'] = {
  title: 'Crisis skills',
  subject: 'team',
  levels: [
    { id: 'no', label: 'Not seen' },
    { id: 'yes', label: 'Seen' },
  ],
  rows: [{ id: 'calls', label: 'Calls for help' }],
};

const session = (assessment?: Scenario['assessment']): ArchivedSession => {
  const scenario = { ...base, ...(assessment ? { assessment } : {}) };
  const engine = new SimulationEngine(scenario, 'AB12');
  engine.start();
  engine.end();
  const snapshot = engine.snapshot();
  return { sessionId: 'AB12', scenario, snapshot, endedAtIso: '2026-01-01T00:00:00.000Z', score: scoreSession(scenario, snapshot.actions) };
};
const page = (of: ArchivedSession, ratings?: 'here' | 'here-only' | 'not-in-archive') =>
  renderToStaticMarkup(createElement(DebriefReport, { session: of, ...(ratings ? { ratings } : {}) }));

describe('the ratings of a debrief', () => {
  it('are not counted as none where the copy is from an archive that has none to give', () => {
    const html = page(session(scale), 'not-in-archive');
    expect(html).toContain('Crisis skills');
    expect(html).toContain('does not store ratings');
    expect(html).not.toMatch(/of 1 rated|Calls for help|No learners named/);
  });

  it('are counted on the device that ran the session, which says where else they are not', () => {
    const only = page(session(scale), 'here-only');
    expect(only).toContain('0 of 1 rated');
    expect(only).toContain('kept on this device only');
    const alone = page(session(scale));
    expect(alone).toContain('0 of 1 rated');
    expect(alone).not.toMatch(/institution archive/);
  });

  it('are not mentioned for a case with no rating scale', () => {
    for (const ratings of ['here', 'here-only', 'not-in-archive'] as const) expect(page(session(), ratings)).not.toContain('data-ratings');
  });
});
