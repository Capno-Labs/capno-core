import { describe, expect, it } from 'vitest';
import type { Scenario } from '../engine';
import scenarioJson from '../../scenarios/induction-hypotension.json';
import { BUILT_IN_LIBRARY, caseFileFor, OPEN_HOST, shippedRulesFor } from './builtin';
import { blankCase, catalog, standing, type Draft } from './case';
import { cameWith, listedBy, namesOf, standsOn, type ListedItem, type RulesHost } from './host';

/**
 * EVERYTHING A HOST HOLDS BELOW IS MADE UP FOR THE TEST, NOT TEACHING
 * CONTENT: the second library's one item is not a medication, and its
 * numbers are arbitrary. The scenario is the app's own, unmodified.
 *
 * Simulation only — not for clinical use.
 */
const scenario = scenarioJson as unknown as Scenario;
const whole = caseFileFor({ ...scenario, rules: shippedRulesFor(scenario.id) }) as Draft;

const MADE_UP = 'Made up for the test, not teaching content.';
const OTHER_LIBRARY: Record<string, unknown> = {
  'extra/test-tonic': {
    label: 'Test tonic',
    note: MADE_UP,
    medications: {
      test_tonic: { label: 'Test tonic', class: 'test_tonic_class', unit: 'mcg', route: 'iv', syringe: { perMl: 3, presets: [], step: 1, color: '#123abc' } },
    },
  },
};

const item = (id: string, uses: string[] = []): ListedItem => ({ id, kindLabel: 'Things', label: id, brings: [], uses });

describe('the app’s own host', () => {
  it('is the built-in library, checked as the editor always checked it', () => {
    expect(OPEN_HOST.library).toBe(BUILT_IN_LIBRARY);
    expect(listedBy(OPEN_HOST, scenario, whole)).toEqual(catalog(BUILT_IN_LIBRARY, scenario, whole));
    expect(standsOn(OPEN_HOST, whole, scenario)).toEqual(standing(whole, scenario, BUILT_IN_LIBRARY));
    expect(standsOn(OPEN_HOST, whole, scenario).errors).toEqual([]);
  });
});

describe('a host with a library of its own', () => {
  const host: RulesHost = { library: OTHER_LIBRARY };

  it('lists its own items and none of the app’s', () => {
    expect(listedBy(host, scenario, blankCase(scenario)).map((i) => i.id)).toEqual(['extra/test-tonic']);
  });

  it('a case naming its item stands on it, and does not on the app’s host', () => {
    const draft = { ...blankCase(scenario), use: ['extra/test-tonic'] };
    const there = standsOn(host, draft, scenario);
    expect(there.errors).toEqual([]);
    expect(there.view?.drugs.map((d) => d.label)).toEqual(['Test tonic']);
    expect(standsOn(OPEN_HOST, draft, scenario).errors.length).toBeGreaterThan(0);
  });

  it('its own list and its own check are used when it gives them', () => {
    const listed = [item('more/made-up')];
    const own: RulesHost = {
      library: OTHER_LIBRARY,
      catalog: () => listed,
      standing: () => ({ errors: ['held to a check of its own'], unmarked: [], unfired: [] }),
    };
    expect(listedBy(own, scenario, {})).toBe(listed);
    expect(standsOn(own, blankCase(scenario), scenario).errors).toEqual(['held to a check of its own']);
  });

  it('a check of its own that throws is a case that does not stand', () => {
    const broken: RulesHost = {
      library: {},
      standing: () => {
        throw new Error('no such block');
      },
    };
    const stands = standsOn(broken, {}, scenario);
    expect(stands.errors).toEqual(['case: this file could not be checked (no such block)']);
    expect(stands.view).toBeUndefined();
  });
});

describe('what came with an item', () => {
  it('follows what an item uses all the way down, once', () => {
    const listed = [item('a', ['b']), item('b', ['c', 'a']), item('c'), item('d')];
    expect([...cameWith(listed, ['a'])].sort()).toEqual(['b', 'c']);
    expect([...cameWith(listed, ['a', 'c'])]).toEqual(['b']);
    expect([...cameWith(listed, ['d', 'not-listed'])]).toEqual([]);
  });

  it('on the app’s library: the shipped problem brings its tray', () => {
    const listed = listedBy(OPEN_HOST, scenario, whole);
    expect(cameWith(listed, ['problems/hypotension-after-induction']).has('medications/phenylephrine')).toBe(true);
  });

  it('on the app’s library: an item brings exactly what it names, as the editor always showed it', () => {
    // No item of the built-in library uses one that uses another. When one
    // does, the rows it brings read "Comes with another item" further down
    // than they did: this then fails, and that change is looked at.
    const listed = listedBy(OPEN_HOST, scenario, whole);
    expect(listed.length).toBe(Object.keys(BUILT_IN_LIBRARY).length);
    for (const one of listed) expect([...cameWith(listed, [one.id])].sort(), one.id).toEqual([...one.uses].sort());
  });
});

describe('the ids a case can name', () => {
  it('are the library in its own order, then what else the host lists', () => {
    const host: RulesHost = { library: { z: { label: 'Zed' }, a: {}, n: 7 } };
    expect(namesOf(host, [item('a'), item('extra')])).toEqual([{ id: 'z', label: 'Zed' }, { id: 'a' }, { id: 'n' }, { id: 'extra', label: 'extra' }]);
  });

  it('on the app’s host are exactly its library’s', () => {
    const names = namesOf(OPEN_HOST, listedBy(OPEN_HOST, scenario, whole));
    expect(names).toEqual(Object.entries(BUILT_IN_LIBRARY).map(([id, value]) => ({ id, label: (value as { label: string }).label })));
    expect(names.every((n) => typeof n.label === 'string' && n.label.length > 0)).toBe(true);
  });
});
