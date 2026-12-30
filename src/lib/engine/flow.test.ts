import { describe, expect, it } from 'vitest';
import {
  adhocEventId,
  asPrinted,
  drawnAs,
  inScriptOrder,
  eventHand,
  fireWay,
  NO_STANDING,
  notYours,
  withRefused,
  type EventStanding,
  flowCardState,
  flowProgressPhaseIndex,
  nextPhase,
  nextUnfiredEvent,
  finalEventId,
  inFiringOrder,
  optionalConflicts,
  optionalEventIds,
  nowView,
  paceAgainst,
  phaseHintLabel,
  phasePace,
  sessionBudgetSec,
  sessionPace,
} from './flow';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import type { Phase, Scenario, ScenarioEvent } from './types';

const ev = (id: string): ScenarioEvent => ({ id, label: id, category: 'other', effects: [] });
const events = [ev('a'), ev('b'), ev('c')];

describe('nextUnfiredEvent', () => {
  it('returns the first event in author order when nothing has fired', () => {
    expect(nextUnfiredEvent(events, new Set(), 'c')?.id).toBe('a');
  });

  it('skips fired events regardless of firing order', () => {
    expect(nextUnfiredEvent(events, new Set(['a']), 'c')?.id).toBe('b');
    // Firing out of order still points at the earliest unfired one.
    expect(nextUnfiredEvent(events, new Set(['b']), 'c')?.id).toBe('a');
  });

  it('returns undefined once every event has fired', () => {
    expect(nextUnfiredEvent(events, ['a', 'b', 'c'], 'c')).toBeUndefined();
    expect(nextUnfiredEvent([], new Set(), undefined)).toBeUndefined();
  });

  it('a pinned unfired event wins over author order', () => {
    expect(nextUnfiredEvent(events, new Set(), 'c', 'c')?.id).toBe('c');
    expect(nextUnfiredEvent(events, new Set(['a']), 'c', 'c')?.id).toBe('c');
  });

  it('a pin on a fired event is inert — author order resumes', () => {
    expect(nextUnfiredEvent(events, new Set(['b']), 'c', 'b')?.id).toBe('a');
  });

  it('a null or unknown pin preserves the unpinned behavior', () => {
    expect(nextUnfiredEvent(events, new Set(), 'c', null)?.id).toBe('a');
    expect(nextUnfiredEvent(events, new Set(), 'c', 'nope')?.id).toBe('a');
  });

  it('offers nothing once the last event has fired, whatever was passed over', () => {
    expect(nextUnfiredEvent(events, ['a', 'c'], 'c')).toBeUndefined();
    expect(nextUnfiredEvent(events, ['c'], 'c', null)).toBeUndefined();
    // Nor does one added live and not made next: the last is the author's last.
    expect(nextUnfiredEvent([...events, ev('adhoc-1')], ['a', 'c'], 'c')).toBeUndefined();
    // Before it, one added live is next in its turn, and is not the last.
    expect(nextUnfiredEvent([...events, ev('adhoc-1')], ['adhoc-1'], 'c')?.id).toBe('a');
  });

  it('after the last event one made next is next, and once fired nothing is', () => {
    expect(nextUnfiredEvent(events, ['a', 'c'], 'c', 'b')?.id).toBe('b');
    expect(nextUnfiredEvent([...events, ev('d')], ['a', 'b', 'c'], 'c', 'b')).toBeUndefined();
  });
});

describe('adhocEventId', () => {
  it('returns adhoc-1 when no ad-hoc ids are taken', () => {
    expect(adhocEventId(events)).toBe('adhoc-1');
    expect(adhocEventId([])).toBe('adhoc-1');
  });

  it('returns the smallest unused adhoc-N', () => {
    expect(adhocEventId([...events, ev('adhoc-1')])).toBe('adhoc-2');
    expect(adhocEventId([ev('adhoc-1'), ev('adhoc-2')])).toBe('adhoc-3');
    // A gap is reused — ids only need to be unique, not sequential.
    expect(adhocEventId([ev('adhoc-2')])).toBe('adhoc-1');
  });
});

describe('pacing', () => {
  const base: Scenario = BUILT_IN_SCENARIOS[0];
  const phases: Phase[] = [
    { id: 'a', label: 'A', targetDurationSec: 120 },
    { id: 'b', label: 'B' },
    { id: 'c', label: 'C', targetDurationSec: 60 },
  ];
  const scenario: Scenario = { ...base, phases, estimatedMinutes: 15, targetDurationSec: undefined };

  describe('paceAgainst', () => {
    it('counts down while inside the budget', () => {
      expect(paceAgainst(200, 600)).toEqual({ budgetSec: 600, remainingSec: 400, overBySec: 0, state: 'ok' });
    });

    it('flags the last tenth of the budget', () => {
      expect(paceAgainst(539, 600).state).toBe('ok');
      expect(paceAgainst(540, 600).state).toBe('low');
      expect(paceAgainst(600, 600)).toMatchObject({ remainingSec: 0, overBySec: 0, state: 'low' });
    });

    it('counts up once over', () => {
      expect(paceAgainst(680, 600)).toEqual({ budgetSec: 600, remainingSec: 0, overBySec: 80, state: 'over' });
    });
  });

  describe('sessionPace', () => {
    it('uses the library estimate when no lab-slot budget is authored', () => {
      expect(sessionBudgetSec(scenario)).toBe(900);
      expect(sessionPace(scenario, 300).remainingSec).toBe(600);
    });

    it('prefers the authored lab-slot budget', () => {
      const timed = { ...scenario, targetDurationSec: 480 };
      expect(sessionPace(timed, 500)).toMatchObject({ budgetSec: 480, overBySec: 20, state: 'over' });
    });
  });

  describe('phasePace', () => {
    it('measures time since the phase began, against its target', () => {
      const p = phasePace(scenario, { phaseId: 'c', phaseChangedAtSec: 300, elapsedSec: 345 });
      expect(p.phase?.id).toBe('c');
      expect(p.elapsedInPhaseSec).toBe(45);
      expect(p.pace).toMatchObject({ budgetSec: 60, remainingSec: 15, state: 'ok' });
    });

    it('has no pace for a phase without a target', () => {
      const p = phasePace(scenario, { phaseId: 'b', phaseChangedAtSec: 100, elapsedSec: 400 });
      expect(p.elapsedInPhaseSec).toBe(300);
      expect(p.pace).toBeUndefined();
    });

    it('treats a snapshot without a phase-change time as starting at zero', () => {
      const p = phasePace(scenario, { phaseId: 'a', elapsedSec: 130 });
      expect(p.elapsedInPhaseSec).toBe(130);
      expect(p.pace?.state).toBe('over');
    });

    it('copes with a phase id the scenario does not have', () => {
      const p = phasePace(scenario, { phaseId: 'zzz', phaseChangedAtSec: 0, elapsedSec: 10 });
      expect(p.phase).toBeUndefined();
      expect(p.pace).toBeUndefined();
    });
  });

  describe('nextPhase', () => {
    it('steps through the phases in author order and stops at the last', () => {
      expect(nextPhase(phases, 'a')?.id).toBe('b');
      expect(nextPhase(phases, 'b')?.id).toBe('c');
      expect(nextPhase(phases, 'c')).toBeUndefined();
      expect(nextPhase(phases, 'zzz')).toBeUndefined();
    });
  });
});

describe('flowCardState', () => {
  it('an unfired event is next or upcoming', () => {
    expect(flowCardState({ fired: false, isNext: true, pendingActions: 2 })).toBe('next');
    expect(flowCardState({ fired: false, isNext: false, pendingActions: 2 })).toBe('upcoming');
    expect(flowCardState({ fired: false, isNext: false, pendingActions: 0 })).toBe('upcoming');
  });

  it('a fired event is watched until its linked actions are marked', () => {
    expect(flowCardState({ fired: true, isNext: false, pendingActions: 1 })).toBe('watching');
    expect(flowCardState({ fired: true, isNext: false, pendingActions: 0 })).toBe('done');
  });
});

describe('phaseHintLabel', () => {
  const phases: Phase[] = [
    { id: 'induction', label: 'Induction' },
    { id: 'crisis', label: 'Crisis' },
  ];

  it('resolves a hint to its phase label', () => {
    expect(phaseHintLabel(phases, 'crisis')).toBe('Crisis');
  });

  it('falls back to the raw hint, and passes undefined through', () => {
    expect(phaseHintLabel(phases, 'after the block')).toBe('after the block');
    expect(phaseHintLabel(phases, undefined)).toBeUndefined();
  });

  it('resolves every bundled event hint', () => {
    for (const scenario of BUILT_IN_SCENARIOS) {
      const labels = new Set(scenario.phases.map((p) => p.label));
      for (const event of scenario.events) {
        if (event.phaseHint === undefined) continue;
        expect(labels.has(phaseHintLabel(scenario.phases, event.phaseHint)!)).toBe(true);
      }
    }
  });
});

describe('flowProgressPhaseIndex', () => {
  const phases: Phase[] = [
    { id: 'p0', label: 'P0' },
    { id: 'p1', label: 'P1' },
    { id: 'p2', label: 'P2' },
  ];
  const hinted = (id: string, phaseHint?: string): ScenarioEvent => ({ ...ev(id), phaseHint });
  const list = [hinted('a', 'p0'), hinted('b', 'p1'), hinted('c', 'p2'), hinted('d')];

  it('is the selected phase when nothing has fired and there is no next event', () => {
    expect(flowProgressPhaseIndex(phases, 'p1', list, [])).toBe(1);
  });

  it('runs ahead of a stepper the instructor has not pressed', () => {
    // Still "in" p0, but a p1 event has fired and a p2 event is next.
    expect(flowProgressPhaseIndex(phases, 'p0', list, ['b'])).toBe(1);
    expect(flowProgressPhaseIndex(phases, 'p0', list, ['a'], list[2])).toBe(2);
  });

  it('never moves back when the instructor selects a later phase', () => {
    expect(flowProgressPhaseIndex(phases, 'p2', list, ['a'], list[1])).toBe(2);
  });

  it('ignores events without a resolvable phase', () => {
    expect(flowProgressPhaseIndex(phases, 'p0', list, ['d'], hinted('e', 'nowhere'))).toBe(0);
    expect(flowProgressPhaseIndex(phases, 'gone', [], [])).toBe(-1);
  });
});

describe('nowView', () => {
  const act = (id: string, phase?: string) => ({ id, label: id, critical: false, points: 1, ...(phase ? { phase } : {}) });
  const phases: Phase[] = ['one', 'two', 'three', 'four'].map((id) => ({ id, label: id }));
  const at = (id: string, phaseHint: string, actionIds: string[] = []): ScenarioEvent => ({ ...ev(id), phaseHint, actionIds });
  const list = [
    at('begin', 'one'),
    at('trouble', 'two', ['notice']),
    at('worse', 'two'),
    at('better', 'three', ['treat']),
    at('done', 'four', ['hand-over']),
  ];
  const scenario = {
    phases,
    events: list,
    expectedActions: [
      act('check', 'one'),
      act('notice', 'two'),
      act('call', 'two'),
      act('treat', 'two'),
      act('also-treat', 'three'),
      act('hand-over', 'four'),
      act('any-time'),
    ],
  };
  const ids = (xs: readonly { id: string }[]) => xs.map((x) => x.id);
  const see = (fired: string[], selected = 'one', pinned?: string) => {
    const v = nowView(scenario, list, fired, selected, pinned);
    return { phase: v.phase?.id, latest: v.latest?.id, next: v.next?.id, soon: ids(v.soon), now: ids(v.now), earlier: ids(v.earlier), ahead: ids(v.ahead) };
  };

  it('opens on the first phase and the first event', () => {
    expect(see([])).toEqual({
      phase: 'one', latest: undefined, next: 'begin', soon: ['trouble', 'worse', 'better'], now: ['check', 'any-time'], earlier: [], ahead: ['notice', 'call', 'treat'],
    });
  });

  it('follows what has fired though the phase button was never pressed', () => {
    expect(see(['begin', 'trouble'])).toMatchObject({
      phase: 'two', latest: 'trouble', next: 'worse', now: ['notice', 'call', 'treat', 'any-time'], earlier: ['check'],
    });
  });

  it('shows what the next event answers to before it fires, first after the last event’s own', () => {
    expect(see(['begin', 'trouble', 'worse']).now.slice(0, 2)).toEqual(['treat', 'notice']);
    expect(see(['begin', 'trouble', 'worse']).now).toContain('also-treat');
  });

  it('an event fired out of order leads, and what was passed over is still to be fired and marked', () => {
    const v = see(['begin', 'better']);
    expect(v).toMatchObject({ phase: 'three', latest: 'better', next: 'trouble', soon: ['worse', 'done'] });
    expect(v.now.slice(0, 2)).toEqual(['treat', 'notice']);
    expect(v.earlier).toEqual(['check']);
  });

  it('a phase skipped with the button counts as reached; stepping back does not undo what fired', () => {
    expect(see(['begin'], 'three')).toMatchObject({ phase: 'three', next: 'trouble' });
    expect(see(['begin', 'trouble', 'worse', 'better'], 'one').phase).toBe('three');
  });

  it('with nothing left to fire there is no next, and every action is still in one list, once', () => {
    const v = see(['begin', 'trouble', 'worse', 'better', 'done'], 'four');
    expect(v).toMatchObject({ next: undefined, soon: [], now: ['hand-over', 'any-time'] });
    expect([...v.now, ...v.earlier].sort()).toEqual(ids(scenario.expectedActions).sort());
  });

  it('a pinned event is next, and the others keep the author’s order', () => {
    expect(see(['begin'], 'one', 'better')).toMatchObject({ next: 'better', soon: ['trouble', 'worse', 'done'] });
  });

  it('a case with no events, or an unknown phase, still lists what has no phase', () => {
    const v = nowView({ phases: [], events: [], expectedActions: [act('any-time')] }, [], [], 'gone');
    expect(v).toMatchObject({ phase: undefined, latest: undefined, next: undefined, soon: [], earlier: [] });
    expect(ids(v.now)).toEqual(['any-time']);
  });

  it('in a bundled crisis, its treatment is listed from the moment it starts, whatever may still go wrong first', () => {
    for (const [id, event, treatments] of [
      ['malignant-hyperthermia', 'fulminant-mh', ['give-dantrolene', 'discontinue-volatile', 'call-for-help']],
      ['last-nerve-block', 'cardiovascular-toxicity', ['lipid-bolus', 'cpr-if-pulseless']],
      ['myocardial-ischemia', 'ischemic-ectopy', ['oxygen-and-depth', 'rate-control', 'defend-perfusion-pressure', 'nitroglycerin-when-safe']],
      ['difficult-airway-cico', 'cico-mask-fail', ['perform-fona']],
      ['laryngospasm-lma', 'partial-laryngospasm', ['remove-stimulus-deepen', 'give-succinylcholine']],
    ] as const) {
      const s = BUILT_IN_SCENARIOS.find((x) => x.id === id)!;
      const fired = ids(s.events).slice(0, ids(s.events).indexOf(event) + 1);
      const v = nowView(s, s.events, fired, s.phases[0].id);
      expect(ids([...v.now, ...v.ahead]), id).toEqual(expect.arrayContaining([...treatments]));
    }
  });

  it('at every step of every bundled case, in order or with any one event passed over, the next thing to mark is listed', () => {
    for (const s of BUILT_IN_SCENARIOS) {
      const all = ids(s.events);
      for (let n = 0; n <= all.length; n++) {
        for (const skipped of [undefined, ...all.slice(0, n)]) {
          const fired = all.slice(0, n).filter((id) => id !== skipped);
          const v = nowView(s, s.events, fired, s.phases[0].id);
          const listed = new Set(ids([...v.now, ...v.ahead, ...v.earlier]));
          const left = s.expectedActions.filter((a) => !listed.has(a.id));
          const at = `${s.id} after ${fired.at(-1)}`;
          // What is not listed belongs to a later phase than what is offered as ahead.
          const order = (phase?: string) => s.phases.findIndex((p) => p.id === phase);
          if (left.length > 0) expect(v.ahead.length, at).toBeGreaterThan(0);
          for (const a of left) expect(order(a.phase), at).toBeGreaterThan(order(v.ahead[0].phase));
        }
      }
    }
  });

  it('in every bundled case, with any one event passed over, the last event leaves nothing next and nothing to fire in a tap', () => {
    for (const s of BUILT_IN_SCENARIOS) {
      const all = ids(s.events);
      for (const skipped of all.slice(0, -1)) {
        const fired = all.filter((id) => id !== skipped);
        const before = nowView(s, s.events, fired.slice(0, -1), s.phases[0].id);
        // One its author marked optional is passed over by itself, and in reach.
        if (optionalEventIds(s).has(skipped)) {
          expect([before.next?.id, ids(before.choices)]).toEqual([all.at(-1), [skipped]]);
        } else expect(before.next?.id, `${s.id} without ${skipped}`).toBe(skipped);
        const after = nowView(s, s.events, fired, s.phases[0].id);
        expect([after.next, after.soon], `${s.id} without ${skipped}`).toEqual([undefined, []]);
        const chosen = nowView(s, s.events, fired, s.phases[0].id, skipped);
        expect([chosen.next?.id, chosen.soon]).toEqual([skipped, []]);
      }
    }
  });

  it('has the script’s lines for the phase reached, and those of a new phase that come before the event that opens it', () => {
    const say = (id: string, kind: 'say' | 'sim' = 'say', eventId?: string) => ({ id, kind, text: id, ...(eventId ? { eventId } : {}) });
    const scripted = {
      ...scenario,
      anytime: [say('whenever')],
      phases: [
        { ...phases[0], script: [say('hello'), say('go', 'sim', 'begin')] },
        { ...phases[1], script: [say('before'), say('turn', 'sim', 'trouble'), say('after')] },
        phases[2],
        phases[3],
      ],
    };
    const lines = (fired: string[]) => ids(nowView(scripted, list, fired, 'one').lines);
    expect(lines([])).toEqual(['hello', 'whenever']);
    expect(lines(['begin'])).toEqual(['hello', 'before', 'whenever']);
    expect(lines(['begin', 'trouble'])).toEqual(['before', 'after', 'whenever']);
  });

  it('what fired last is last, though it had fired before', () => {
    const firings = (...ids: string[]) => ids.map((eventId) => ({ eventId }));
    const fired = ['begin', 'trouble'];
    expect(inFiringOrder(fired, firings('begin', 'trouble'))).toEqual(fired);
    expect(inFiringOrder(fired, firings('begin', 'trouble', 'begin'))).toEqual(['trouble', 'begin']);
    // One the list does not have yet leaves it as it was.
    expect(inFiringOrder(fired, firings('begin', 'trouble', 'begin', 'newer'))).toEqual(['trouble', 'begin']);
    expect(inFiringOrder([], [])).toEqual([]);
    expect(fired).toEqual(['begin', 'trouble']);
  });

  it('in every bundled case, no action is lost by the time every event has fired', () => {
    for (const s of BUILT_IN_SCENARIOS) {
      const v = nowView(s, s.events, ids(s.events), s.phases[0]?.id ?? '');
      expect(ids([...v.now, ...v.earlier]).sort(), s.id).toEqual(ids(s.expectedActions).sort());
    }
  });
});

/**
 * A run with rules: what the patient will not take, and what a rule of the
 * case will fire or offer, is never next by itself (`notYours`), and the
 * case's last event is worked out without it.
 */
describe('the next event on a run whose case acts for itself', () => {
  const scenario = { phases: [] as Phase[], events: [ev('a'), ev('b'), ev('c'), ev('d')], expectedActions: [] };
  const standing = (over: Partial<EventStanding>): EventStanding => ({ ...NO_STANDING, ...over });
  const next = (fired: string[], s: EventStanding, pinned?: string | null) => {
    return nextUnfiredEvent(scenario.events, fired, finalEventId(scenario, withRefused(new Set(), s)), pinned, notYours(s))?.id;
  };

  it('says whose each event is, by its id', () => {
    const s = standing({ refused: ['a'], does: 'fires', byCase: ['b'], offered: ['c'] });
    expect(['a', 'b', 'c', 'd'].map((id) => eventHand(id, s))).toEqual(['patient', 'case', 'suggests', 'you']);
    expect(eventHand('b', { ...s, does: 'offers' })).toBe('suggests');
    expect([...notYours(s)].sort()).toEqual(['a', 'b', 'c']);
  });

  it('passes over what is not the instructor’s, in the script’s order', () => {
    expect(next([], standing({ refused: ['a'] }))).toBe('b');
    expect(next([], standing({ refused: ['a'], does: 'fires', byCase: ['b'] }))).toBe('c');
    expect(next(['c'], standing({ refused: ['a'], does: 'fires', byCase: ['b'] }))).toBe('d');
  });

  it('does not wait for a last event that cannot be the instructor’s: once theirs have fired, nothing is next', () => {
    const s = standing({ refused: ['d'], does: 'fires', byCase: ['c'] });
    expect(next(['a'], s)).toBe('b');
    expect(next(['a', 'b'], s)).toBeUndefined();
  });

  it('once the case’s last event has fired, whoever fired it, nothing is next though one of the instructor’s was passed over', () => {
    const s = standing({ does: 'fires', byCase: ['d'] });
    expect(next(['a'], s)).toBe('b');
    expect(next(['a', 'd'], s)).toBeUndefined();
    // What the patient will not take is never the last: the one before it is.
    const t = standing({ refused: ['d'], does: 'fires', byCase: ['c'] });
    expect(next(['c'], t)).toBeUndefined();
  });

  it('with nothing of the instructor’s at all, nothing is next from the start', () => {
    expect(next([], standing({ refused: ['a', 'b'], does: 'fires', byCase: ['c', 'd'] }))).toBeUndefined();
  });

  it('gives an event back when the case no longer will fire it', () => {
    expect(next(['a'], standing({ does: 'fires', byCase: ['b'] }))).toBe('c');
    expect(next(['a'], standing({ does: 'nothing' }))).toBe('b');
  });

  it('the Now view offers none of them: not as next, not among the choices, not as coming soon', () => {
    const withChoice = { ...scenario, events: [ev('a'), { ...ev('b'), optional: true }, { ...ev('c'), optional: true }, ev('d'), ev('e')] };
    const s = standing({ refused: ['b'], does: 'fires', byCase: ['d'] });
    const v = nowView(withChoice, withChoice.events, [], 'none', null, optionalEventIds(withChoice), 3, s);
    expect(v.next?.id).toBe('a');
    expect(v.choices.map((e) => e.id)).toEqual(['c']);
    expect(v.soon.map((e) => e.id)).toEqual(['e']);
    // With no standing it is as it always was.
    const plain = nowView(withChoice, withChoice.events, [], 'none', null);
    expect(plain.choices.map((e) => e.id)).toEqual(['b', 'c']);
    expect(plain.soon.map((e) => e.id)).toEqual(['d', 'e']);
  });
});

describe('how a screen lets an event be started, and what it prints of it', () => {
  const s: EventStanding = { ...NO_STANDING, refused: ['a'], does: 'offers', byCase: ['b'], offered: ['c'], computed: ['hr', 'sbp'] };

  it('one way for each kind: the instructor’s by its own control, the case’s early on purpose, an open offer where it is offered, the patient’s not at all', () => {
    expect(['a', 'b', 'c', 'd'].map((id) => fireWay(id, s))).toEqual(['none', 'now', 'offer', 'fire']);
    expect(fireWay('b', { ...s, does: 'fires' })).toBe('now');
    expect(fireWay('anything')).toBe('fire');
  });

  it('prints nothing of an event the patient will not take, and no number the patient works out', () => {
    const sets = (id: string): ScenarioEvent => ({ id, label: id, category: 'other', effects: [{ vitals: { hr: 90, sbp: 80, etco2: 30 }, overSec: 30 }, { capnoShape: 'bronchospasm' }] });
    expect(asPrinted(sets('a'), s).effects).toEqual([]);
    expect(asPrinted(sets('d'), s).effects).toEqual([{ vitals: { etco2: 30 }, overSec: 30 }, { capnoShape: 'bronchospasm' }]);
    // On a case run by hand, and on a patient that computes nothing, it is the event as written.
    expect(asPrinted(sets('d'))).toEqual(sets('d'));
    expect(asPrinted(sets('d'), { ...s, refused: [], computed: [] })).toEqual(sets('d'));
  });
});

/**
 * The Now view on a run whose case acts for itself: what the learners
 * should be doing follows the case's own course. The instructor's next
 * event (the one under Fire) can lie phases ahead, and decides nothing
 * about the lists. The bundled induction case, whose rules fire every
 * event but "worsening-hypotension".
 */
describe('the Now view follows the case’s course, not what is under Fire', () => {
  const s = BUILT_IN_SCENARIOS.find((x) => x.id === 'induction-hypotension')!;
  const THEIRS = 'worsening-hypotension';
  const byCase = s.events.filter((e) => e.id !== THEIRS).map((e) => e.id);
  const fires: EventStanding = { ...NO_STANDING, does: 'fires', byCase };
  const ids = (list: readonly { id: string }[]) => list.map((a) => a.id);
  const view = (fired: string[], standing: EventStanding, phaseId = s.phases[0].id) =>
    nowView(s, s.events, fired, phaseId, null, optionalEventIds(s), 3, standing);

  it('at the start: Fire holds the instructor’s one event, and the learners’ list is the one a case run by hand has', () => {
    const auto = view([], fires);
    const byHand = nowView(s, s.events, [], s.phases[0].id);
    expect(auto.next?.id).toBe(THEIRS);
    expect(auto.awaited?.id).toBe('propofol-induction');
    expect(ids(auto.now)).toEqual(['preoxygenate', 'verify-iv', 'titrate-induction-dose']);
    expect(ids(auto.now)).toEqual(ids(byHand.now));
    expect(ids(auto.ahead)).toEqual(ids(byHand.ahead));
    // The interventions for the hypotension are what they may go on to, not what they should be doing.
    expect(ids(auto.ahead)).toEqual(['recognize-hypotension', 'administer-vasopressor', 'give-fluid-bolus', 'reduce-volatile-agent', 'recheck-bp-cycle']);
    expect(byHand.awaited).toBeUndefined();
  });

  it('moves into induction and then the hypotension as the case’s own events fire, as a case run by hand does', () => {
    for (const fired of [['propofol-induction'], ['propofol-induction', 'start-sevoflurane'], ['propofol-induction', 'start-sevoflurane', 'post-induction-hypotension']]) {
      const auto = view(fired, fires);
      const byHand = nowView(s, s.events, fired, s.phases[0].id);
      expect(ids(auto.now)).toEqual(ids(byHand.now));
      expect(ids(auto.earlier)).toEqual(ids(byHand.earlier));
      expect(ids(auto.ahead)).toEqual(ids(byHand.ahead));
      expect(auto.next?.id).toBe(THEIRS);
    }
    // Once the pressure has fallen the interventions are current.
    expect(ids(view(['propofol-induction', 'start-sevoflurane', 'post-induction-hypotension'], fires).now)).toContain('administer-vasopressor');
  });

  it('says what the case’s course comes to next only while that is the case’s to start', () => {
    // Once the instructor's own event is next in the course, nothing is awaited.
    const upTo = ['propofol-induction', 'start-sevoflurane', 'post-induction-hypotension'];
    expect(view(upTo, fires).awaited).toBeUndefined();
    expect(view(upTo, fires).next?.id).toBe(THEIRS);
    expect(view([...upTo, THEIRS], fires).awaited?.id).toBe('phenylephrine-effect');
    // While the rules only suggest it is the same event, offered or not.
    expect(view([], { ...fires, does: 'offers' }).awaited?.id).toBe('propofol-induction');
    expect(view([], { ...NO_STANDING, does: 'offers', offered: ['propofol-induction'] }).awaited?.id).toBe('propofol-induction');
  });

  it('follows the rules’ level each way: at Manual it is the view of a case run by hand', () => {
    const manual = view([], { ...NO_STANDING, does: 'nothing' });
    const byHand = nowView(s, s.events, [], s.phases[0].id);
    expect(manual).toEqual(byHand);
    expect(manual.next?.id).toBe('propofol-induction');
    expect(view([], fires).next?.id).toBe(THEIRS);
    expect(view([], { ...NO_STANDING, does: 'nothing' })).toEqual(manual);
  });

  it('does not wait on what the patient will not take: the course goes on to the next event that can happen', () => {
    const standing: EventStanding = { ...NO_STANDING, refused: ['propofol-induction'], does: 'fires', byCase: ['start-sevoflurane'], computed: ['hr'] };
    expect(view([], standing).awaited?.id).toBe('start-sevoflurane');
  });
});

describe('an event drawn as one with the case’s own version of it', () => {
  const list = [ev('fall'), ev('rise'), ev('fall-here'), ev('rise-here'), ev('other')];
  const linked: EventStanding = { ...NO_STANDING, refused: ['fall'], copies: { 'fall-here': 'fall', 'rise-here': 'rise' } };

  it('is one the patient will not take that the case has a version of, by the author’s link', () => {
    expect([...drawnAs(list, linked)]).toEqual([['fall', 'fall-here']]);
  });

  it('is never one the patient takes: it and its version can both happen', () => {
    expect(drawnAs(list, { ...linked, refused: [] }).size).toBe(0);
    expect(drawnAs(list, linked).has('rise')).toBe(false);
  });

  it('is never found by a name: two events under one label with no link are two', () => {
    const named = [{ ...ev('fall'), label: 'The fall' }, { ...ev('fall-here'), label: 'The fall' }];
    expect(drawnAs(named, { ...NO_STANDING, refused: ['fall'] }).size).toBe(0);
  });

  it('needs both to be in the run’s list, and a version the patient takes', () => {
    expect(drawnAs([ev('fall')], linked).size).toBe(0);
    expect(drawnAs([ev('fall-here')], linked).size).toBe(0);
    expect(drawnAs(list, { ...linked, refused: ['fall', 'fall-here'] }).size).toBe(0);
  });

  it('with two versions of one event, is the first in the list, and the other keeps its own place', () => {
    const two = [ev('fall'), ev('fall-b'), ev('fall-a')];
    expect([...drawnAs(two, { ...NO_STANDING, refused: ['fall'], copies: { 'fall-a': 'fall', 'fall-b': 'fall' } })]).toEqual([['fall', 'fall-b']]);
  });

  it('is nothing on a case run by hand, and on one compiled before the link was kept', () => {
    expect(drawnAs(list).size).toBe(0);
    expect(drawnAs(list, { ...NO_STANDING, refused: ['fall'] }).size).toBe(0);
  });
});

describe('the order an instructor’s screen goes through the events', () => {
  const e = (id: string) => ({ id });
  const linked: EventStanding = { ...NO_STANDING, refused: ['a'], copies: { a2: 'a' } };
  it('has the case’s version right after the event it stands for, and nowhere else', () => {
    expect(inScriptOrder([e('a'), e('b'), e('a2')], linked).map((x) => x.id)).toEqual(['a', 'a2', 'b']);
  });
  it('is the list itself where nothing is drawn as one: no link, or a patient that takes the event', () => {
    const list = [e('a'), e('b'), e('a2')];
    expect(inScriptOrder(list, NO_STANDING)).toBe(list);
    expect(inScriptOrder(list, { ...linked, refused: [] })).toBe(list);
  });
  it('leaves out nothing and adds nothing, with what was added during the run where it was', () => {
    const list = [e('a'), e('b'), e('a2'), e('added')];
    expect([...inScriptOrder(list, linked)].map((x) => x.id).sort()).toEqual(['a', 'a2', 'added', 'b']);
    expect(inScriptOrder(list, linked).at(-1)?.id).toBe('added');
  });
});
