import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { lintScenario } from '@/lib/engine/lint';
import { parseScenario, validateScenario } from '@/lib/engine/schema';
import type { Scenario } from '@/lib/engine/types';
import { BUILT_IN_LIBRARY, caseFileFor, caseFor } from '@/lib/rules/builtin';
import { setOffBy, standing, type Draft } from '@/lib/rules/case';
import { firedEvents } from '@/lib/rules/director';
import { duplicateEvent, setEventLabel } from '@/lib/scenarios/progression';
import { BUILT_IN_SCENARIOS } from '@/lib/scenarios/registry';
import { EventFields } from './EventFields';
import { LearnerStationForm } from './LearnerStationForm';
import { readinessItems } from './readiness';

/** "Only when I choose it" in the editor: where it is offered, and what is said of a case that has it and a trigger both. */
const NPPE = 'nppe-complication';
const builtIn = (id: string) => structuredClone(BUILT_IN_SCENARIOS.find((s) => s.id === id)!) as Scenario;
const larynx = builtIn('laryngospasm-lma');
const index = larynx.events.findIndex((e) => e.id === NPPE);
const change = (over: Partial<Scenario['events'][number]>, s = larynx): Scenario => ({ ...s, events: s.events.map((e) => (e.id === NPPE ? { ...e, ...over } : e)) });
const phaseStart = (s: Scenario): Scenario => ({ ...s, phases: s.phases.map((p, i) => (i === 2 ? { ...p, onEnter: NPPE } : p)) });
const byRule: ReadonlySet<string> = new Set([NPPE]);

const form = (s: Scenario, ruleFired?: ReadonlySet<string>) =>
  renderToStaticMarkup(
    createElement(EventFields, {
      event: s.events[index],
      phases: s.phases,
      actions: s.expectedActions,
      ruleFired,
      onChange: () => {},
      onLabel: () => {},
      onSetAuto: () => {},
    }),
  );
const hasSwitch = (html: string) => /<input type="checkbox"[^>]*\/>Only when I choose it/.test(html);
const isOn = (html: string) => /<input type="checkbox"[^>]*checked=""[^>]*\/>Only when I choose it/.test(html);
const items = (s: Scenario, ruleFired?: ReadonlySet<string>) =>
  readinessItems(s, validateScenario(s).errors, lintScenario(s, ruleFired)).filter((i) => i.path === `events.${index}.optional`);

describe('the switch on an event’s form', () => {
  it('is there for an event faculty fire, on or off as the case has it', () => {
    // The case's one marked event, so that nothing below looks at an event that is not there.
    expect(larynx.events.filter((e) => e.optional).map((e) => e.id)).toEqual([NPPE]);
    expect(isOn(form(larynx))).toBe(true);
    const off = form(change({ optional: undefined }));
    expect(hasSwitch(off)).toBe(true);
    expect(isOn(off)).toBe(false);
  });

  it('says that linked actions still count, only while it is on', () => {
    const said = 'still count when you leave it out';
    expect(form(change({ actionIds: ['monitor-nppe'] }))).toContain(said);
    expect(form(change({ actionIds: undefined }))).not.toContain(said);
    expect(form(change({ actionIds: ['monitor-nppe'], optional: undefined }))).not.toContain(said);
  });

  const alone = [
    ['a timer', (s: Scenario) => change({ autoAtSec: 60 }, s), undefined],
    ['a phase that starts with it', phaseStart, undefined],
    ['a rule', (s: Scenario) => s, byRule],
  ] as const;

  it.each(alone)('is absent with %s, and a mark already there can be taken off', (_what, make, rules) => {
    const marked = form(make(larynx), rules);
    expect(hasSwitch(marked)).toBe(false);
    expect(marked).toContain('data-not-optional');
    const plain = form(make(change({ optional: undefined })), rules);
    expect(hasSwitch(plain)).toBe(false);
    expect(plain).not.toContain('data-not-optional');
  });

  it('stays when only the first phase names it: that never fires it', () => {
    const first = { ...larynx, phases: larynx.phases.map((p, i) => (i === 0 ? { ...p, onEnter: NPPE } : p)) };
    expect(isOn(form(first))).toBe(true);
    expect(items(first).some((i) => i.fix !== undefined)).toBe(false);
  });

  it.each(alone)('is told on the checklist with %s, never as a must-fix, with a fix that settles it', (_what, make, rules) => {
    const s = make(larynx);
    const [item, ...rest] = items(s, rules);
    expect(rest).toEqual([]);
    expect(item).toMatchObject({ level: 'look', section: 'progression', anchorId: `event-${NPPE}` });
    expect(item!.message).toMatch(rules ? /can fire it by themselves when they are on/ : /fires by itself/);
    expect(item!.message).not.toMatch(/\boptional\b/);
    const fixed = { ...s, ...item!.fix!.patch };
    expect(fixed.events[index]).not.toHaveProperty('optional');
    expect(fixed.events.filter((_, i) => i !== index)).toEqual(s.events.filter((_, i) => i !== index));
    expect(items(fixed, rules)).toEqual([]);
  });

  it('has no fix to offer on the note about linked actions: that is the author’s to judge', () => {
    const [item] = items(larynx);
    expect(item!.message).toContain('Still counted when this event is left out');
    expect(item!.where).toContain('Only when I choose it');
    expect(item).not.toHaveProperty('fix');
  });
});

describe('the events a case’s rules can fire, as the editor knows them', () => {
  const check = (s: Scenario) => standing(caseFileFor(s) as Draft, s, BUILT_IN_LIBRARY);

  it('are the ones a run knows', () => {
    const s = builtIn('induction-hypotension');
    const run = firedEvents(caseFor(s)!.pack.director).filter((id) => s.events.some((e) => e.id === id));
    expect(run.length).toBeGreaterThan(0);
    expect([...setOffBy(check(s), s)].sort()).toEqual([...new Set(run)].sort());
  });

  it('are none with no rules, and none when the rules cannot be put together', () => {
    const s: Scenario = { ...builtIn('induction-hypotension'), rules: { use: ['no-such-item'] } };
    expect(check(s).errors.length).toBeGreaterThan(0);
    expect(setOffBy(check(s), s).size).toBe(0);
    expect(setOffBy(null, s).size).toBe(0);
  });

  it('are known while something else in the rules is still wrong', () => {
    const base = builtIn('induction-hypotension');
    const id = base.events[0].id;
    const s: Scenario = { ...base, rules: { actions: { [base.expectedActions[0].id]: { done: { step: 'made_up_step' } } }, events: [{ fire: id, when: { calledForHelp: true } }] } };
    expect(check(s).errors.length).toBeGreaterThan(0);
    expect([...setOffBy(check(s), s)]).toEqual([id]);
  });
});

describe('the learner station’s list of what sets each event off', () => {
  const s = builtIn('induction-hypotension');
  const none: Draft = { ...(caseFileFor(s) as Draft), events: [] };
  const id = s.events.find((e) => e.autoAtSec === undefined && !s.phases.some((p) => p.onEnter === e.id))!.id;
  const row = (over: Partial<Scenario['events'][number]>, phases = s.phases) => {
    const scenario = { ...s, phases, events: s.events.map((e) => (e.id === id ? { ...e, ...over } : e)) };
    const html = renderToStaticMarkup(createElement(LearnerStationForm, { scenario, host: { library: BUILT_IN_LIBRARY }, draft: none, onChange: () => {} }));
    const from = html.indexOf(`data-event="${id}"`);
    expect(from).toBeGreaterThan(0);
    return html.slice(from, html.indexOf('</li>', from));
  };
  const said = 'Fired only when the instructor chooses it';

  it('gives a marked event no rule to pick, and says why', () => {
    expect(row({ optional: true })).toContain(said);
    expect(row({ optional: true })).not.toContain('Fires when');
    expect(row({})).not.toContain(said);
    expect(row({})).toContain('Fires when');
  });

  it('does not say it of a marked event that fires by itself', () => {
    const starts = s.phases.map((p, i) => (i === 1 ? { ...p, onEnter: id } : p));
    for (const html of [row({ optional: true, autoAtSec: 60 }), row({ optional: true }, starts)]) {
      expect(html).not.toContain(said);
      expect(html).toContain('Fires when');
    }
  });
});

describe('the mark through the editor and a file', () => {
  it('is kept by a rename, a copy, and an export opened again', () => {
    const named = { ...larynx, ...setEventLabel(larynx, index, 'Renamed', true) } as Scenario;
    expect(named.events[index]).toMatchObject({ id: 'renamed', optional: true });
    const copied = duplicateEvent(larynx, index);
    expect(copied.patch.events![copied.index].optional).toBe(true);
    const again = parseScenario(JSON.parse(JSON.stringify(larynx, null, 2)));
    expect(again).toEqual(larynx);
  });

  it('leaves no trace once switched off', () => {
    const off = change({ optional: undefined });
    expect(JSON.stringify(off)).not.toContain('"optional"');
    expect(validateScenario(off).ok).toBe(true);
  });
});
