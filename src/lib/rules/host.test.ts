import { describe, expect, it } from 'vitest';
import type { Scenario } from '../engine';
import scenarioJson from '../../scenarios/induction-hypotension.json';
import { BUILT_IN_LIBRARY, caseFileFor, newRulesFor, OPEN_HOST, shippedRulesFor, STATION_TRAY, stationCaseFor } from './builtin';
import { blankCase, catalog, standing, withShelved, type Draft } from './case';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import { cameWith, listedBy, namesOf, standardTray, standsOn, withoutStandardTray, withStandardTray, type ListedItem, type RulesHost } from './host';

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

describe('the host’s standard tray', () => {
  // A tray of made-up item ids: nothing is looked up in a library here.
  const host: RulesHost = { library: {}, standardTray: ['made-up/shelf-a', 'made-up/shelf-b', 'made-up/shelf-c'] };
  const frozen = <T>(value: T): T => {
    if (value !== null && typeof value === 'object') Object.values(Object.freeze(value)).forEach(frozen);
    return value;
  };

  it('is said to be on, partly on, or off for a case, with what is missing in the tray’s order', () => {
    expect(standardTray(host, { use: ['x', 'made-up/shelf-a', 'made-up/shelf-b', 'made-up/shelf-c'] })).toEqual({ state: 'on', missing: [] });
    expect(standardTray(host, { use: ['made-up/shelf-c', 'x'] })).toEqual({ state: 'part', missing: ['made-up/shelf-a', 'made-up/shelf-b'] });
    expect(standardTray(host, { use: ['x'] })).toEqual({ state: 'off', missing: ['made-up/shelf-a', 'made-up/shelf-b', 'made-up/shelf-c'] });
    expect(standardTray(host, {})).toEqual({ state: 'off', missing: ['made-up/shelf-a', 'made-up/shelf-b', 'made-up/shelf-c'] });
    expect(standardTray(host, { use: 'made-up/shelf-a' })).toMatchObject({ state: 'off', missing: ['made-up/shelf-a', 'made-up/shelf-b', 'made-up/shelf-c'] });
  });

  it('is nothing to offer where the host has none', () => {
    for (const none of [{ library: {} }, { library: {}, standardTray: [] }] as RulesHost[]) {
      expect(standardTray(none, { use: ['x'] })).toBeNull();
      const draft = frozen<Draft>({ use: ['x'] });
      expect(withStandardTray(none, draft)).toBe(draft);
      expect(withoutStandardTray(none, draft)).toBe(draft);
    }
  });

  it('goes in whole and in its own order, last where the case names none of it', () => {
    const draft = frozen<Draft>({ use: ['x', 'y'], events: [] });
    expect(withStandardTray(host, draft)).toEqual({ use: ['x', 'y', 'made-up/shelf-a', 'made-up/shelf-b', 'made-up/shelf-c'], events: [] });
    expect(withStandardTray(host, {})).toEqual({ use: ['made-up/shelf-a', 'made-up/shelf-b', 'made-up/shelf-c'] });
  });

  it('is completed where the first of it stood, in the tray’s order, and nothing else moves', () => {
    expect(withStandardTray(host, frozen<Draft>({ use: ['x', 'made-up/shelf-c', 'y', 'made-up/shelf-a', 'z'] })).use).toEqual(['x', 'made-up/shelf-a', 'made-up/shelf-b', 'made-up/shelf-c', 'y', 'z']);
    const whole = frozen<Draft>({ use: ['x', 'made-up/shelf-a', 'made-up/shelf-b', 'made-up/shelf-c', 'y'] });
    expect(withStandardTray(host, whole)).toBe(whole);
  });

  it('a host that names an item of its tray twice has it once', () => {
    const twice: RulesHost = { library: {}, standardTray: ['made-up/shelf-a', 'made-up/shelf-a', 'made-up/shelf-b'] };
    expect(withStandardTray(twice, {}).use).toEqual(['made-up/shelf-a', 'made-up/shelf-b']);
    expect(standardTray(twice, {})).toEqual({ state: 'off', missing: ['made-up/shelf-a', 'made-up/shelf-b'] });
  });

  it('taken off and put back, it stands last: what else the case names keeps its order', () => {
    const draft = frozen<Draft>({ use: ['made-up/shelf-a', 'made-up/shelf-b', 'made-up/shelf-c', 'x'] });
    expect(withStandardTray(host, withoutStandardTray(host, draft)).use).toEqual(['x', 'made-up/shelf-a', 'made-up/shelf-b', 'made-up/shelf-c']);
  });

  it('what else an unfinished draft names is left exactly as it is written, whatever it is', () => {
    // Entries that are not ids at all: a draft being typed can hold them.
    const odd = [7, null, { not: 'an id' }, ['x'], '', 'x'];
    const draft = frozen<Draft>({ use: [odd[0], 'made-up/shelf-b', odd[1], odd[2], odd[3], odd[4], odd[5]] });
    const on = withStandardTray(host, draft);
    expect(on.use).toEqual([7, 'made-up/shelf-a', 'made-up/shelf-b', 'made-up/shelf-c', null, { not: 'an id' }, ['x'], '', 'x']);
    // The very same objects, not copies.
    expect((on.use as unknown[])[5]).toBe(odd[2]);
    expect((on.use as unknown[])[6]).toBe(odd[3]);
    const off = withoutStandardTray(host, on);
    expect(off.use).toEqual(odd);
    expect(withoutStandardTray(host, frozen<Draft>({ use: odd }))).toEqual({ use: odd });
    expect(standardTray(host, draft)).toEqual({ state: 'part', missing: ['made-up/shelf-a', 'made-up/shelf-c'] });
  });

  it('where what the case names is not a list, nothing is changed and the card is told so', () => {
    for (const use of ['made-up/shelf-a', 7, null, { 0: 'made-up/shelf-a' }]) {
      const draft = frozen<Draft>({ use, events: [] });
      expect(withStandardTray(host, draft), JSON.stringify(use)).toBe(draft);
      expect(withoutStandardTray(host, draft), JSON.stringify(use)).toBe(draft);
      expect(standardTray(host, draft), JSON.stringify(use)).toEqual({ state: 'off', missing: ['made-up/shelf-a', 'made-up/shelf-b', 'made-up/shelf-c'], unreadable: true });
    }
    // No `use` at all is an empty list, and takes the tray.
    expect(standardTray(host, {})?.unreadable).toBeUndefined();
    expect(withStandardTray(host, {}).use).toEqual(['made-up/shelf-a', 'made-up/shelf-b', 'made-up/shelf-c']);
  });

  it('comes out whole, and nothing else does', () => {
    const draft = frozen<Draft>({ use: ['x', 'made-up/shelf-b', 'y', 'made-up/shelf-a'], events: [] });
    expect(withoutStandardTray(host, draft)).toEqual({ use: ['x', 'y'], events: [] });
    const without = frozen<Draft>({ use: ['x'] });
    expect(withoutStandardTray(host, without)).toBe(without);
    expect(standardTray(host, withoutStandardTray(host, withStandardTray(host, draft)))?.state).toBe('off');
  });
});

describe('the rules a new case starts with in this app', () => {
  it('have the app’s standard tray, which is the one a case with no rules is given', () => {
    expect(OPEN_HOST.standardTray).toEqual(STATION_TRAY);
    const rules = newRulesFor(scenario);
    expect(rules.use).toEqual([...STATION_TRAY]);
    expect(standardTray(OPEN_HOST, rules)).toEqual({ state: 'on', missing: [] });
    // The names a case file takes from its scenario are not written in its rules.
    expect(Object.keys(rules).sort()).toEqual(['ends', 'events', 'use']);
  });

  it('stand on every scenario the app has, with the same tray on the station each time and nothing chosen for one', () => {
    const trays = new Set<string>();
    for (const bundled of BUILT_IN_SCENARIOS) {
      const s = { ...bundled, rules: newRulesFor(bundled) } as Scenario;
      const stands = standsOn(OPEN_HOST, caseFileFor(s) as Draft, s);
      expect(stands.errors, bundled.id).toEqual([]);
      trays.add(JSON.stringify([stands.view!.drugs, stands.view!.fluids, stands.view!.counted ?? [], stands.view!.controls, stands.view!.shelves ?? []]));
      // No mark and no vital comes of the tray: nothing on it is the case's.
      expect(stands.unmarked, bundled.id).toEqual(bundled.expectedActions.map((a) => a.id));
    }
    expect(trays.size, 'one tray for all of them').toBe(1);
  });

  /** What a station is sent one tap away: each thing that has any, with its amounts. */
  const oneTap = (rules: Record<string, unknown>): Record<string, number[]> => {
    const s = { ...scenario, rules } as Scenario;
    const stands = standsOn(OPEN_HOST, caseFileFor(s) as Draft, s);
    expect(stands.errors).toEqual([]);
    const view = stands.view!;
    return Object.fromEntries([...view.drugs, ...view.fluids, ...(view.counted ?? [])].filter((entry) => entry.presets.length > 0).map((entry) => [entry.id, entry.presets]));
  };
  // MADE UP to show the shape: a drug that is no drug, with amounts that mean nothing.
  const own = { fixture_drug: { label: 'Fixture drug', class: 'fixture', unit: 'mg', syringe: { perMl: 1, presets: [2, 4], step: 1, color: '#123abc' } } };

  it('the note on the app’s tray is true of it: a station is sent no amount one tap away for anything on it', () => {
    // Held to the library: if a quick amount comes back onto the tray, the note is to be looked at again.
    expect(oneTap(newRulesFor(scenario))).toEqual({});
    expect(OPEN_HOST.standardTrayNote).toBe(
      'Learners set amounts with − and + on standard shelves, even if you rename a shelf or add a drug. To offer shortcuts, put the item only on a custom shelf. Grading choices stay the same.',
    );
    // The three that had amounts until the shelves were marked are not named as having any.
    for (const word of ['phenylephrine', 'ephedrine', 'crystalloid']) expect(OPEN_HOST.standardTrayNote).not.toContain(word);
  });

  it('the note is true of a shelf renamed or added to, and of a custom shelf: the first stays set by hand, and what is only on the second keeps its shortcuts', () => {
    const rules = newRulesFor(scenario);
    const standard = (BUILT_IN_LIBRARY['shelves/standard'] as { shelves: { id: string; label: string; items: string[] }[] }).shelves[0];
    // Renamed, and the case's own drug added to it: nothing on it has an amount, the case's own drug included.
    expect(oneTap({ ...rules, medications: own, shelves: [{ id: standard.id, label: 'Renamed', items: [...standard.items, 'fixture_drug'] }] })).toEqual({});
    // On a shelf of the case's own, the same drug keeps the amounts the case wrote.
    const mine = { ...rules, medications: own, shelves: [{ id: 'made-up-shelf', label: 'Made up', items: ['fixture_drug'] }] };
    expect(oneTap(mine)).toEqual({ fixture_drug: [2, 4] });
    // "Only" on a custom shelf: a thing goes on one shelf, so what a standard shelf holds cannot be laid on a second one to get its amounts back.
    const both = { ...scenario, rules: { ...mine, shelves: [{ id: 'made-up-shelf', label: 'Made up', items: ['fixture_drug', 'phenylephrine'] }] } } as Scenario;
    expect(standsOn(OPEN_HOST, caseFileFor(both) as Draft, both).errors).toEqual(['shelves.made-up-shelf: "phenylephrine" is already on the shelf "standard": a thing goes on one shelf']);
  });

  it('the note’s way to a shortcut works as the editor does it: an item moved off a standard shelf onto a custom one has its amounts there, and none again once moved back', () => {
    const s = (rules: Record<string, unknown>) => ({ ...scenario, rules }) as Scenario;
    const stood = (rules: Record<string, unknown>) => standsOn(OPEN_HOST, caseFileFor(s(rules)) as Draft, s(rules)).file!;
    const rules = newRulesFor(scenario);
    expect(oneTap(rules)).toEqual({});
    // Moved as the form's "Shelf" choice moves it: off the standard shelf, onto a shelf of the case's own.
    const moved = withShelved(rules, stood(rules), 'phenylephrine', 'made-up-shelf', 'Made up');
    expect(oneTap(moved)).toEqual({ phenylephrine: [100] });
    // Everything left on the standard shelf is still set by hand, ephedrine beside it included.
    expect(stood(moved).shelves.find((shelf) => shelf.id === 'standard')!.items).not.toContain('phenylephrine');
    // Moved back, it is set by hand again, and the case's own shelf is gone with its last item.
    const back = withShelved(moved, stood(moved), 'phenylephrine', 'standard');
    expect(oneTap(back)).toEqual({});
    expect(stood(back).shelves.map((shelf) => shelf.id)).toEqual(stood(rules).shelves.map((shelf) => shelf.id));
  });

  it('the note’s last sentence is true: the amounts a criterion is offered are the library’s, with or without the tray', () => {
    // The tray takes the one-tap amounts off a station and nothing off the case file, which is what a criterion is written from.
    const s = { ...scenario, rules: { ...newRulesFor(scenario), use: [...STATION_TRAY, 'problems/hypotension-after-induction'] } } as Scenario;
    const file = standsOn(OPEN_HOST, caseFileFor(s) as Draft, s).file!;
    expect(file.medications.phenylephrine.syringe!.presets).toEqual([100]);
    expect(file.medications.ephedrine.syringe!.presets).toEqual([5, 10]);
    expect(file.medications.crystalloid.bag!.presets).toEqual([250, 500]);
  });

  it('put the same things on the station as a case with no rules is given', () => {
    const plain = BUILT_IN_SCENARIOS.find((s) => stationCaseFor(s) !== null)!;
    const byHand = stationCaseFor(plain)!.view!;
    const s = { ...plain, rules: newRulesFor(plain) } as Scenario;
    const written = standsOn(OPEN_HOST, caseFileFor(s) as Draft, s).view!;
    expect(written.drugs).toEqual(byHand.drugs);
    expect(written.fluids).toEqual(byHand.fluids);
    expect(written.counted).toEqual(byHand.counted);
    expect(written.controls).toEqual(byHand.controls);
    expect(written.shelves).toEqual(byHand.shelves);
    expect(written.controls.length, 'the tray has its pumps').toBeGreaterThan(0);
    expect(written.counted?.length ?? 0, 'and what is counted one at a time').toBeGreaterThan(0);
  });
});
