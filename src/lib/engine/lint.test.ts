import { describe, expect, it } from 'vitest';
import { DOMAINS, domainOf, lintScenario } from './lint';
import { parseScenario } from './schema';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';

import anaphylaxis from '@/scenarios/anaphylaxis.json';

const clone = () => parseScenario(JSON.parse(JSON.stringify(anaphylaxis)));

describe('lintScenario', () => {
  it('raises no warning-severity findings for any built-in scenario', () => {
    for (const s of BUILT_IN_SCENARIOS) {
      const warnings = lintScenario(s).filter((w) => w.severity === 'warning');
      expect(warnings, `${s.id}: ${warnings.map((w) => w.path).join(', ')}`).toEqual([]);
    }
  });

  it('flags a change set to fire when the first phase starts: it never would', () => {
    const s = clone();
    s.phases[0] = { ...s.phases[0], onEnter: s.events[0].id };
    const found = lintScenario(s).find((w) => w.path === 'phases.0.onEnter');
    expect(found?.severity).toBe('warning');
    // On a later phase it is what the field is for.
    const later = clone();
    later.phases[1] = { ...later.phases[1], onEnter: later.events[0].id };
    expect(lintScenario(later).filter((w) => w.path.endsWith('.onEnter') && w.severity === 'warning')).toEqual([]);
  });

  it('notes a change that a phase starts with and that also fires on the clock', () => {
    const s = clone();
    const timed = s.events.findIndex((e) => e.autoAtSec !== undefined);
    expect(timed).toBeGreaterThanOrEqual(0);
    s.phases[1] = { ...s.phases[1], onEnter: s.events[timed].id };
    expect(lintScenario(s).find((w) => w.path === 'phases.1.onEnter')?.severity).toBe('info');
  });

  it('flags a phase hint that matches no phase id', () => {
    const s = clone();
    s.events[1].phaseHint = 'no-such-phase';
    const found = lintScenario(s).find((w) => w.path === 'events.1.phaseHint');
    expect(found?.severity).toBe('warning');
    expect(found?.message).toContain('no-such-phase');
  });

  it('flags an auto event scheduled after the estimated run time', () => {
    const s = clone();
    const i = s.events.findIndex((e) => e.autoAtSec !== undefined);
    s.events[i].autoAtSec = s.estimatedMinutes * 60 + 1;
    const found = lintScenario(s).find((w) => w.path === `events.${i}.autoAtSec`);
    expect(found?.severity).toBe('warning');
  });

  it('notes marker events with no effects as info, not warning', () => {
    const s = clone();
    const i = s.events.findIndex((e) => e.effects.length === 0);
    expect(i).toBeGreaterThanOrEqual(0); // cefazolin-given is a marker event
    const found = lintScenario(s).find((w) => w.path === `events.${i}.effects`);
    expect(found?.severity).toBe('info');
  });

  it('notes an auto time of 0 (fires at scenario start) as info', () => {
    const s = clone();
    s.events[0].autoAtSec = 0;
    const found = lintScenario(s).find((w) => w.path === 'events.0.autoAtSec');
    expect(found?.severity).toBe('info');
  });

  it('notes automatic events listed out of time order, once per scenario', () => {
    const s = clone();
    const autos = s.events.filter((e) => e.autoAtSec !== undefined);
    expect(autos.length).toBeGreaterThanOrEqual(2);
    // Reverse the auto-fire times so every adjacent pair is out of order.
    const times = autos.map((e) => e.autoAtSec).reverse();
    autos.forEach((e, k) => {
      e.autoAtSec = times[k];
    });
    const found = lintScenario(s).filter((w) => w.message.includes('out of time order'));
    expect(found).toHaveLength(1);
    expect(found[0].severity).toBe('info');
  });

  it('resolves a curriculum domain for every built-in scenario, with no domain finding', () => {
    for (const s of BUILT_IN_SCENARIOS) {
      expect(domainOf(s), s.id).toBeDefined();
      expect(
        lintScenario(s).filter((w) => w.path === 'tags.topics'),
        s.id,
      ).toEqual([]);
    }
  });

  it('notes a patient under 18 left on the adult alarm limits, as info', () => {
    const s = clone();
    const finding = (sc: typeof s) => lintScenario(sc).find((w) => w.path === 'monitoring.alarmProfile');
    expect(finding(s)).toBeUndefined(); // an adult
    s.patient.age = 6;
    expect(finding(s)).toMatchObject({ severity: 'info' });
    // Choosing a profile, or setting limits by hand, is a decision: no note.
    expect(finding({ ...s, monitoring: { alarmProfile: 'pediatric' } })).toBeUndefined();
    expect(finding({ ...s, monitoring: { alarmProfile: 'adult' } })).toBeUndefined();
    expect(finding({ ...s, monitoring: { alarmLimits: { hr: { warnHigh: 150 } } } })).toBeUndefined();
  });

  it('notes topics without a curriculum domain as info', () => {
    const s = clone();
    s.tags.topics = ['general', 'my-custom-case'];
    expect(domainOf(s)).toBeUndefined();
    const found = lintScenario(s).find((w) => w.path === 'tags.topics');
    expect(found?.severity).toBe('info');
    expect(found?.message).toContain('Custom & drafts');
  });

  it('finds the domain regardless of tag position (ai-generated drafts)', () => {
    const s = clone();
    s.tags.topics = ['ai-generated', 'cardiac', 'myocardial ischemia'];
    expect(domainOf(s)).toBe('cardiac');
    expect(lintScenario(s).filter((w) => w.path === 'tags.topics')).toEqual([]);
  });

  it('exposes the 11-domain closed vocabulary', () => {
    expect(DOMAINS).toHaveLength(11);
    expect(DOMAINS).toContain('neuro');
    expect(DOMAINS).toContain('equipment');
  });

  it('returns nothing for a clean faculty-fired event with effects', () => {
    const s = clone();
    const i = s.events.findIndex(
      (e) => e.autoAtSec === undefined && e.effects.length > 0 && e.phaseHint !== undefined,
    );
    expect(i).toBeGreaterThanOrEqual(0);
    expect(lintScenario(s).filter((w) => w.path.startsWith(`events.${i}.`))).toEqual([]);
  });
});
