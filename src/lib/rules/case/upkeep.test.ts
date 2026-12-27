import { describe as group, expect, it } from 'vitest';
import type { Scenario } from '../../engine';
import scenarioJson from '../../../scenarios/induction-hypotension.json';
import { removeAction, removeEvent, removePhase, setActionLabel, setEventLabel, setPhaseLabel } from '../../scenarios/progression';
import { compileRulesFor } from '../builtin';
import { authoredRule, dropped, explain, renamed, standing, type Draft } from './author';

/**
 * EVERYTHING THE RULES BELOW SAY IS MADE UP FOR THE TEST, NOT TEACHING
 * CONTENT. They exist to name the scenario's events, expected actions and
 * phases in every place the case format can name one, so that a rename or
 * a removal in the editor can be followed through all of them. No time,
 * line or criterion in them is one anyone should teach or learn from.
 *
 * The scenario is the app's own induction-hypotension scenario, unmodified.
 *
 * Simulation only — not for clinical use.
 */
const bundled = scenarioJson as unknown as Scenario;

const TIMED = 'post-induction-hypotension';
const BY_HAND = 'surgical-incision';
const OTHER = 'vitals-stabilize';
const ACTION = 'verify-iv';
const PHASE_FROM = 'induction';
const PHASE_TO = 'post_induction';

/** Rules that name the scenario in every place the format has for it. */
const rules = (): Draft => ({
  named: { 'made-up-late': { atItsTime: TIMED } },
  cast: { made_up_voice: 'Made-up voice' },
  phases: [
    { from: PHASE_FROM, to: PHASE_TO, when: 'made-up-late' },
    { from: 'preinduction', to: PHASE_FROM, when: { calledForHelp: true } },
  ],
  actions: {
    preoxygenate: { done: { calledForHelp: true } },
    [ACTION]: {
      done: { calledForHelp: true },
      opens: { all: [{ atItsTime: TIMED }] },
      deadline: { any: [{ not: { atItsTime: TIMED } }, { atScenarioEnd: true }] },
      hints: [{ tier: 1, afterSec: 7, say: 'Made-up prompt, not teaching content.', when: { atItsTime: TIMED } }],
    },
    'reassess-response': { done: { calledForHelp: true } },
  },
  events: [
    { id: authoredRule(TIMED), fire: TIMED, when: { atItsTime: TIMED } },
    { fire: BY_HAND, when: { calledForHelp: true }, then: { phase: PHASE_TO } },
    { id: 'made-up-line', fire: OTHER, on: { calledForHelp: true }, tell: 'Made-up line, not teaching content.', speaker: 'made_up_voice', log: `Made up: {label:${TIMED}}` },
  ],
  copies: [{ id: 'made-up-copy', of: BY_HAND }],
  ends: [{ outcome: 'time', when: { any: [{ atScenarioEnd: true }, { atItsTime: TIMED }, { not: { happened: TIMED } }] } }],
});

const withRules = (): Scenario => ({ ...(JSON.parse(JSON.stringify(bundled)) as Scenario), rules: rules() });
const apply = (s: Scenario, patch: Partial<Scenario>): Scenario => ({ ...s, ...patch });
const runs = (s: Scenario) => {
  const compiled = compileRulesFor(s);
  return compiled.ok ? [] : compiled.errors;
};
const index = (list: readonly { id: string }[], id: string) => list.findIndex((x) => x.id === id);
const text = (value: unknown) => JSON.stringify(value);

group('the made-up rules', () => {
  it('run on the scenario as it is bundled', () => {
    expect(runs(withRules())).toEqual([]);
  });
});

group('a rename in the editor', () => {
  it('of an event is followed by every rule that names it', () => {
    const s = withRules();
    const next = apply(s, setEventLabel(s, index(s.events, TIMED), 'Made-up new name', true));
    const id = next.events[index(s.events, TIMED)].id;
    expect(id).toBe('made-up-new-name');
    expect(runs(next)).toEqual([]);
    expect(text(next.rules)).not.toContain(TIMED);
    expect(text(next.rules)).toContain(`{label:${id}}`);
    expect((next.rules!.events as { id?: string }[])[0].id).toBe(authoredRule(id));
    // The scenario's own scripts and scoring are followed as before.
    expect(next.events.some((e) => e.id === TIMED)).toBe(false);
    // Without the rules following, the same rename leaves them broken.
    expect(runs({ ...next, rules: s.rules }).length).toBeGreaterThan(0);
  });

  it('of an event fired by a rule and copied by another is followed too', () => {
    const s = withRules();
    const next = apply(s, setEventLabel(s, index(s.events, BY_HAND), 'Made-up cut', true));
    expect(runs(next)).toEqual([]);
    expect((next.rules!.copies as { of: string }[])[0].of).toBe('made-up-cut');
  });

  it('of an action keeps what counts as it, in its place', () => {
    const s = withRules();
    const next = apply(s, setActionLabel(s, index(s.expectedActions, ACTION), 'Made-up check', true));
    expect(runs(next)).toEqual([]);
    expect(Object.keys(next.rules!.actions as object)).toEqual(['preoxygenate', 'made-up-check', 'reassess-response']);
    expect((next.rules!.actions as Record<string, unknown>)['made-up-check']).toEqual((s.rules!.actions as Record<string, unknown>)[ACTION]);
    expect(runs({ ...next, rules: s.rules }).length).toBeGreaterThan(0);
  });

  it('of a phase is followed by the rules that move the case', () => {
    const s = withRules();
    const next = apply(s, setPhaseLabel(s, index(s.phases, PHASE_TO), 'Made-up phase', true));
    expect(runs(next)).toEqual([]);
    expect(text(next.rules)).not.toContain(PHASE_TO);
    expect(runs({ ...next, rules: s.rules }).length).toBeGreaterThan(0);
  });

  it('that keeps the id leaves the rules as they are, the same object', () => {
    const s = withRules();
    expect(setEventLabel(s, index(s.events, TIMED), 'New words', false)).not.toHaveProperty('rules');
    expect(setActionLabel(s, index(s.expectedActions, ACTION), 'New words', false)).not.toHaveProperty('rules');
  });

  it('of something the rules do not name leaves them the same object', () => {
    const draft = rules();
    expect(renamed(draft, 'event', 'ephedrine-effect', 'x')).toBe(draft);
    expect(renamed(draft, 'action', 'consider-causes', 'x')).toBe(draft);
    expect(renamed(draft, 'phase', 'maintenance', 'x')).toBe(draft);
    expect(renamed(draft, 'event', TIMED, TIMED)).toBe(draft);
  });

  it('of an event leaves alone a rule that means the case’s own event of the same id: a copy, a band', () => {
    // A copy written with an id a new scenario event is then given as its label is typed.
    const copied: Draft = { copies: [{ id: 'made-up-twin', of: BY_HAND }], events: [{ fire: 'made-up-twin', when: { calledForHelp: true } }] };
    expect(renamed(copied, 'event', 'made-up-twin', 'made-up-twin-two')).toBe(copied);
    const band = { id: 'made-up-band', label: 'Made up', description: 'Made up for the test.', share: 0.5 };
    const banded: Draft = {
      events: [
        { respond: 'made_up_drug', unit: 'mg', usual: { from: 1, to: 2 }, event: OTHER, from: TIMED, below: band, above: { ...band, id: 'made-up-over' }, overNote: 'Made up.' },
        { fire: 'made-up-band', when: { calledForHelp: true } },
      ],
    };
    expect(renamed(banded, 'event', 'made-up-band', 'x')).toBe(banded);
    expect(renamed(banded, 'event', 'made-up-over', 'x')).toBe(banded);
    // The scenario's own events in the same entry still follow, and the usual amounts are not ids.
    const next = renamed(banded, 'event', TIMED, 'made-up-new').events as Record<string, unknown>[];
    expect(next[0].from).toBe('made-up-new');
    expect(next[0].usual).toEqual({ from: 1, to: 2 });
  });

  it('of an action onto an id the rules still held for one long gone: the renamed action’s word stands', () => {
    const draft: Draft = { actions: { 'made-up-stale': { done: { atScenarioEnd: true } }, [ACTION]: { done: { calledForHelp: true } }, preoxygenate: { done: { calledForHelp: true } } } };
    const next = renamed(draft, 'action', ACTION, 'made-up-stale');
    expect(Object.keys(next.actions as object)).toEqual(['made-up-stale', 'preoxygenate']);
    expect((next.actions as Record<string, unknown>)['made-up-stale']).toEqual({ done: { calledForHelp: true } });
  });

  it('does nothing to a case with no rules', () => {
    const s = JSON.parse(JSON.stringify(bundled)) as Scenario;
    expect(setEventLabel(s, 0, 'Made-up name', true)).not.toHaveProperty('rules');
    expect(removeEvent(s, 0)).not.toHaveProperty('rules');
  });
});

group('a removal in the editor', () => {
  it('of an action takes what counted as it', () => {
    const s = withRules();
    const next = apply(s, removeAction(s, index(s.expectedActions, ACTION)));
    expect(runs(next)).toEqual([]);
    expect(Object.keys(next.rules!.actions as object)).toEqual(['preoxygenate', 'reassess-response']);
    expect(runs({ ...next, rules: s.rules }).length).toBeGreaterThan(0);
  });

  it('of an event takes the rule that only fired it and the copy made of it', () => {
    const s = withRules();
    // Here the rule that fired it did nothing else.
    delete (s.rules!.events as Record<string, unknown>[])[1].then;
    const next = apply(s, removeEvent(s, index(s.events, BY_HAND)));
    expect(runs(next)).toEqual([]);
    expect((next.rules!.events as { fire?: string }[]).map((e) => e.fire)).toEqual([TIMED, OTHER]);
    expect(next.rules!.copies).toEqual([]);
    expect(runs({ ...next, rules: s.rules }).length).toBeGreaterThan(0);
  });

  it('of an event keeps a rule that also says a line, which goes on being said', () => {
    const s = withRules();
    const next = apply(s, removeEvent(s, index(s.events, OTHER)));
    expect(runs(next)).toEqual([]);
    const kept = (next.rules!.events as Record<string, unknown>[]).find((e) => e.id === 'made-up-line')!;
    expect(kept).not.toHaveProperty('fire');
    expect(kept.tell).toBe('Made-up line, not teaching content.');
  });

  it('of an event keeps a rule that also moved the case to a phase, and says it no longer stands by itself', () => {
    const s = withRules();
    const next = apply(s, removeEvent(s, index(s.events, BY_HAND)));
    // The made-up rules' second rule fired the event and moved the case.
    const kept = (next.rules!.events as Record<string, unknown>[]).find((e) => 'then' in e)!;
    expect(kept).toEqual({ when: { calledForHelp: true }, then: { phase: PHASE_TO } });
    const errors = runs(next);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.join(' ')).toContain('says nothing that happens');
  });

  it('of an event a criterion waits for leaves that criterion, and says where it is', () => {
    const s = withRules();
    const next = apply(s, removeEvent(s, index(s.events, TIMED)));
    // The rule that fired it at its own time is gone; what waited for its time is not decided for the author.
    expect((next.rules!.events as { fire?: string }[]).map((e) => e.fire)).toEqual([BY_HAND, OTHER]);
    const errors = runs(next);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.every((e) => e.includes(`"${TIMED}"`))).toBe(true);
  });

  it('of a phase takes the rules that moved the case into it or out of it, and keeps the rest of a rule that did more', () => {
    const s = withRules();
    const next = apply(s, removePhase(s, index(s.phases, PHASE_TO)));
    expect(runs(next)).toEqual([]);
    expect(next.rules!.phases).toEqual([{ from: 'preinduction', to: PHASE_FROM, when: { calledForHelp: true } }]);
    const fired = (next.rules!.events as Record<string, unknown>[]).find((e) => e.fire === BY_HAND)!;
    expect(fired).not.toHaveProperty('then');
    expect(runs({ ...next, rules: s.rules }).length).toBeGreaterThan(0);
  });

  it('of something the rules do not name leaves them the same object', () => {
    const draft = rules();
    expect(dropped(draft, 'event', 'ephedrine-effect')).toBe(draft);
    expect(dropped(draft, 'action', 'consider-causes')).toBe(draft);
    expect(dropped(draft, 'phase', 'maintenance')).toBe(draft);
  });
});

group('rules that are not a case file yet', () => {
  it('are left alone and not thrown on', () => {
    const odd: Draft = { actions: 'nonsense', events: [null, 7, 'x', { fire: TIMED }], phases: {}, copies: [null], named: [], findings: { f: null }, ends: 'no' };
    for (const kind of ['event', 'action', 'phase'] as const) {
      expect(() => renamed(odd, kind, TIMED, 'y')).not.toThrow();
      expect(() => dropped(odd, kind, TIMED)).not.toThrow();
    }
    expect((renamed(odd, 'event', TIMED, 'y').events as unknown[])[3]).toEqual({ fire: 'y' });
  });

  it('an id that is also a word every object has is only ever a key', () => {
    const draft: Draft = { actions: { preoxygenate: { done: { calledForHelp: true } } } };
    expect(renamed(draft, 'action', 'constructor', 'x')).toBe(draft);
    expect(dropped(draft, 'action', 'toString')).toBe(draft);
  });
});

group('where a problem is, in the page’s words', () => {
  const whole = (s: Scenario): Draft => ({ id: 'made-up', version: '1', scenario: s.id, patient: 'scripted', ...s.rules });
  const problems = (s: Scenario) => {
    const stands = standing(whole(s), s, {});
    return stands.errors.map((error) => explain(error, stands.file, s));
  };

  it('names the action a broken criterion counts for', () => {
    const s = withRules();
    (s.rules!.actions as Record<string, unknown>)[ACTION] = { done: { step: 'made_up_step' } };
    const label = s.expectedActions.find((a) => a.id === ACTION)!.label;
    expect(problems(s)).toEqual([{ where: `What counts as “${label}”`, what: '"made_up_step" is not one of the case\'s steps', action: ACTION }]);
  });

  it('names the event a broken rule sets off, by the rule’s place in the case whole', () => {
    const s = withRules();
    (s.rules!.events as Record<string, unknown>[])[1].when = { give: 'made_up_drug' };
    const label = s.events.find((e) => e.id === BY_HAND)!.label;
    expect(problems(s)).toEqual([{ where: `What sets off “${label}”`, what: '"made_up_drug" is not one of the case\'s medications', event: BY_HAND }]);
  });

  it('names an action the scenario no longer has by what was written, with nothing to show', () => {
    const s = withRules();
    (s.rules!.actions as Record<string, unknown>)['made-up-gone'] = { done: { calledForHelp: true } };
    expect(problems(s)).toEqual([{ where: 'What counts as “made-up-gone”', what: 'the scenario has no such expected action' }]);
  });

  it('says where the rest are: the phases, a line, the library, the case', () => {
    const s = withRules();
    (s.rules!.phases as Record<string, unknown>[])[1].to = 'made-up-phase';
    (s.rules!.events as Record<string, unknown>[]).push({ id: 'made-up-said', tell: 'Made-up words.', speaker: 'made_up_nobody', when: { calledForHelp: true } });
    expect(problems(s).map((p) => p.where).sort()).toEqual(['The line “Made-up words.”', 'When the case moves on (rule 2)']);
    // An item the library does not have stops the case being read any further.
    s.rules!.use = ['made-up/item'];
    expect(problems(s)).toEqual([{ where: 'From the library', what: 'the library has no "made-up/item"' }]);
  });

  it('with library items in the case, a rule is still found by what it sets off, and one with no event to name is given no number', () => {
    const s = withRules();
    // A made-up item that brings two rules of its own, laid down before the case's.
    const library = { 'made-up/item': { events: [{ id: 'made-up-first', fire: OTHER, when: { atScenarioEnd: true } }, { id: 'made-up-second', fire: OTHER, on: { calledForHelp: true } }] } };
    s.rules!.use = ['made-up/item'];
    (s.rules!.events as Record<string, unknown>[])[1].when = { give: 'made_up_drug' };
    (s.rules!.events as Record<string, unknown>[]).push({ id: 'made-up-logged', log: 'Made up.', when: { step: 'made_up_step' } });
    const stands = standing(whole(s), s, library);
    const found = stands.errors.map((error) => explain(error, stands.file, s));
    expect(found.map((p) => [p.where, p.event])).toEqual([
      [`What sets off “${s.events.find((e) => e.id === BY_HAND)!.label}”`, BY_HAND],
      ['One of the event rules', undefined],
    ]);
  });

  it('a place an author never sees is the case, with the sentence as written', () => {
    const s = withRules();
    expect(explain('director.rules.0.when: Invalid input', undefined, s)).toEqual({ where: 'This case', what: 'Invalid input' });
    expect(explain('patient: "made-up" is not a patient this host runs', undefined, s)).toEqual({ where: 'The patient', what: '"made-up" is not a patient this host runs' });
    expect(explain('events: Too big: expected array to have <=200 items', undefined, s).where).toBe('What sets off the events');
  });

  it('a named criterion is placed by its name, which may be several words', () => {
    const s = withRules();
    // The name is made up for the test.
    expect(explain('named.the fall has come: the scenario gives "made-up" no time of its own', undefined, s)).toEqual({
      where: 'The named criterion “the fall has come”',
      what: 'the scenario gives "made-up" no time of its own',
    });
    expect(explain('named.low: Invalid input', undefined, s).where).toBe('The named criterion “low”');
    // Any other sentence with spaces before its colon is still left whole.
    expect(explain('a rule here: is wrong', undefined, s)).toEqual({ where: '', what: 'a rule here: is wrong' });
  });

  it('a file whose shape is wrong is placed by the draft’s own numbering, and a sentence with no place is left whole', () => {
    const s = withRules();
    (s.rules!.events as Record<string, unknown>[])[2].when = 7;
    const found = problems(s);
    expect(found.every((p) => p.where === 'Event rule 3')).toBe(true);
    expect(found.length).toBeGreaterThan(0);
    expect(explain('a rule looks for step "x", which is not in the pack\'s steps', undefined, s)).toEqual({ where: '', what: 'a rule looks for step "x", which is not in the pack\'s steps' });
    expect(explain('case: this file could not be checked (unknown error)', undefined, s)).toEqual({ where: 'This case', what: 'this file could not be checked (unknown error)' });
  });
});
