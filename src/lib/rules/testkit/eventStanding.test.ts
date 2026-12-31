import { describe, expect, it } from 'vitest';
import { asPrinted, eventHand, fireWay, NO_STANDING, notYours, type EventHand } from '../../engine';
import { BrainSession, parsePack, STEP_SEC, type Pack, type Patient, type PatientKind } from '../session';
import { SCRIPTED_FIXTURE_PACK } from './fixture';
import { TEST_ENDED_AT } from './index';

/**
 * Whose each of a case's events is to start, as the running session says
 * it of itself (`BrainSession.eventStanding`): the patient's, the case's,
 * or the instructor's. It follows the rules' level, the coaching the run
 * has, and the rules that have used their one chance, and it is asked
 * again each time, never worked out once.
 *
 * The rules and the patient here are stand-ins made up for the tests: not
 * physiology, not teaching content.
 */

function parsed(raw: unknown, kinds: PatientKind[] = []): Pack {
  const result = parsePack(raw, kinds);
  if (!result.ok) throw new Error(result.errors.join('; '));
  return result.pack;
}

const drug = (agent: string) => ({ action: 'drug', where: { agent } });
const give = (item: string, amount: number, unit: string) => ({ type: 'give', item, amount, unit });
const EPHEDRINE = give('ephedrine', 5, 'mg');
const PHENYLEPHRINE = give('phenylephrine', 100, 'mcg');
const FLUID = give('crystalloid', 250, 'mL');

const RULES = {
  detectors: [
    // Its window opens at five seconds, and its opening is an event.
    { actionId: 'administer-vasopressor', opens: { fact: 'elapsedSec', gte: 5 }, openEventId: 'worsening-hypotension', done: { action: 'drug', where: { class: 'vasopressor' } } },
  ],
  rules: [
    { id: 'pressor', when: drug('ephedrine'), do: [{ fireEvent: 'ephedrine-effect' }] },
    { id: 'each-bolus', once: false, when: { action: 'fluid' }, do: [{ fireEvent: 'fluid-bolus-effect' }] },
    { id: 'for-guided', modes: ['guided'], when: { fact: 'elapsedSec', gte: 9999 }, do: [{ fireEvent: 'surgical-incision' }] },
  ],
  reactions: [{ id: 'pressor-answer', on: drug('phenylephrine'), do: [{ fireEvent: 'phenylephrine-effect' }] }],
  end: [{ outcome: 'time', when: { fact: 'elapsedSec', gte: 60 } }],
};

/** On the scripted patient, which takes every event. */
const SCRIPTED = parsed({
  ...SCRIPTED_FIXTURE_PACK,
  id: 'test-event-standing',
  autoEvents: false,
  formulary: { ...SCRIPTED_FIXTURE_PACK.formulary, crystalloid: { label: 'Crystalloid', class: 'fluid', unit: 'mL' } },
  director: RULES,
});

/** A stand-in for a patient that works the heart rate out for itself. */
const owning: PatientKind = {
  id: 'owning',
  ownedVitals: ['hr'],
  usesFormulary: false,
  parseSpec: (raw) => ({ ok: true, spec: raw }),
  signalNames: () => [],
  create: (): Patient => ({
    apply: () => ({}),
    step: () => undefined,
    project: () => ({ vitals: { hr: 60 } }),
    facts: () => ({}),
    traceSample: () => ({}),
    glotticExposure: () => 0,
  }),
};
const { formulary: _none, autoEvents: _off, ...FIXTURE } = SCRIPTED_FIXTURE_PACK;
/** On a patient that computes the heart rate: of the scenario's ten events
 *  only the two that set none of it are taken. One of those has a rule. */
const OWNING = parsed(
  {
    ...FIXTURE,
    id: 'test-event-standing-owning',
    patient: 'owning',
    director: {
      rules: [{ id: 'agent', when: { fact: 'elapsedSec', gte: 5 }, do: [{ fireEvent: 'start-sevoflurane' }] }],
      end: [{ outcome: 'time', when: { fact: 'elapsedSec', gte: 60 } }],
    },
  },
  [owning],
);
const TAKEN = ['start-sevoflurane', 'reduce-volatile-effect'];

function open(pack: Pack, mode: 'guided' | 'practice' | 'exam' = 'exam') {
  const session = new BrainSession(pack, { sessionId: 'TEST', mode });
  const to = (sec: number) => {
    if (session.snapshot().status === 'idle') session.start();
    while (session.stepCount < Math.round(sec / STEP_SEC) && session.stepOne());
  };
  const level = (to_: string) => void session.override([{ type: 'set_rules', level: to_ }]);
  const learner = (action: unknown) => void session.post([action]);
  const offer = (eventId: string) => session.suggestions().find((s) => s.what.kind === 'event' && s.what.eventId === eventId);
  const standing = () => session.eventStanding();
  const hands = (): Record<string, EventHand> => Object.fromEntries(session.engine.getEvents().map((e) => [e.id, eventHand(e.id, standing())]));
  return { session, to, level, learner, offer, standing, hands };
}

describe('on a case run by hand', () => {
  it('every event is the instructor’s: nothing is refused, fired or offered by a case', () => {
    expect(notYours(NO_STANDING).size).toBe(0);
    expect(eventHand('anything')).toBe('you');
    expect(eventHand('anything', NO_STANDING)).toBe('you');
  });
});

describe('while the rules decide by themselves', () => {
  it('an event a rule, a reaction or a window’s opening may still fire is the case’s; the rest are the instructor’s', () => {
    const run = open(SCRIPTED);
    run.to(1);
    expect(run.standing().does).toBe('fires');
    expect(run.standing().refused).toEqual([]);
    expect(run.standing().offered).toEqual([]);
    expect([...run.standing().byCase].sort()).toEqual(['ephedrine-effect', 'fluid-bolus-effect', 'phenylephrine-effect', 'worsening-hypotension']);
    expect(run.hands()).toMatchObject({
      'ephedrine-effect': 'case',
      'worsening-hypotension': 'case',
      'phenylephrine-effect': 'case',
      'fluid-bolus-effect': 'case',
      'propofol-induction': 'you',
      'vitals-stabilize': 'you',
    });
  });

  it('a rule for another coaching level than the run’s will not act in it: its event is the instructor’s', () => {
    expect(open(SCRIPTED, 'exam').hands()['surgical-incision']).toBe('you');
    expect(open(SCRIPTED, 'practice').hands()['surgical-incision']).toBe('you');
    expect(open(SCRIPTED, 'guided').hands()['surgical-incision']).toBe('case');
  });

  it('a rule that fires once and has is done with; one that fires each time is not; a reaction is not', () => {
    const run = open(SCRIPTED);
    run.to(1);
    run.learner(EPHEDRINE);
    run.learner(FLUID);
    run.learner(PHENYLEPHRINE);
    run.to(2);
    expect(run.session.snapshot().firedEventIds).toEqual(expect.arrayContaining(['ephedrine-effect', 'fluid-bolus-effect', 'phenylephrine-effect']));
    expect(run.standing().byCase).not.toContain('ephedrine-effect');
    expect(run.standing().byCase).toContain('fluid-bolus-effect');
    expect(run.standing().byCase).toContain('phenylephrine-effect');
  });

  it('a window’s opening event is the case’s until the window opens', () => {
    const run = open(SCRIPTED);
    run.to(4);
    expect(run.standing().byCase).toContain('worsening-hypotension');
    run.to(6);
    expect(run.session.snapshot().firedEventIds).toContain('worsening-hypotension');
    expect(run.standing().byCase).not.toContain('worsening-hypotension');
  });

  it('a window under an instructor’s mark fires no opening: that event is the instructor’s, and the case’s again if the mark is taken back', () => {
    const run = open(SCRIPTED);
    run.to(1);
    run.session.override([{ type: 'mark_action', actionId: 'administer-vasopressor', status: 'done' }]);
    run.to(2);
    expect(run.hands()['worsening-hypotension']).toBe('you');
    run.to(8);
    expect(run.session.snapshot().firedEventIds).not.toContain('worsening-hypotension');
  });

  it('once the rules have ended the case, nothing is the case’s', () => {
    const run = open(SCRIPTED);
    run.to(61);
    expect(run.session.endOutcome).toBe('time');
    expect(run.standing().byCase).toEqual([]);
  });
});

describe('while the rules only suggest', () => {
  it('an event a rule may still act on is one the case offers; nothing is offered until its condition is met', () => {
    const run = open(SCRIPTED);
    run.level('suggest');
    run.to(1);
    expect(run.standing().does).toBe('offers');
    expect(run.standing().offered).toEqual([]);
    expect(run.hands()).toMatchObject({ 'ephedrine-effect': 'suggests', 'propofol-induction': 'you' });
  });

  it('an open offer is the case’s until it is answered; accepted, the event fires and the offer is gone', () => {
    const run = open(SCRIPTED);
    run.level('suggest');
    run.to(1);
    run.learner(EPHEDRINE);
    run.to(2);
    expect(run.standing().offered).toEqual(['ephedrine-effect']);
    expect(run.hands()['ephedrine-effect']).toBe('suggests');
    expect(notYours(run.standing()).has('ephedrine-effect')).toBe(true);
    expect(run.session.snapshot().firedEventIds).not.toContain('ephedrine-effect');
    run.session.override([{ type: 'accept_suggestion', id: run.offer('ephedrine-effect')!.id }]);
    run.to(3);
    expect(run.session.snapshot().firedEventIds).toContain('ephedrine-effect');
    expect(run.standing().offered).toEqual([]);
  });

  it('an offer passed over, from a rule that had one chance, leaves its event to the instructor', () => {
    const run = open(SCRIPTED);
    run.level('suggest');
    run.to(1);
    run.learner(EPHEDRINE);
    run.to(2);
    run.session.override([{ type: 'dismiss_suggestion', id: run.offer('ephedrine-effect')!.id }]);
    run.to(3);
    expect(run.standing().offered).toEqual([]);
    expect(run.hands()['ephedrine-effect']).toBe('you');
  });

  it('an offer still open stays the case’s when the level moves to Manual', () => {
    const run = open(SCRIPTED);
    run.level('suggest');
    run.to(1);
    run.learner(EPHEDRINE);
    run.to(2);
    run.level('manual');
    run.to(3);
    expect(run.standing().does).toBe('nothing');
    expect(run.standing().byCase).toEqual([]);
    expect(run.standing().offered).toEqual(['ephedrine-effect']);
    expect(run.hands()['ephedrine-effect']).toBe('suggests');
  });
});

describe('while the rules decide nothing', () => {
  it('every event the patient takes is the instructor’s', () => {
    const run = open(SCRIPTED);
    run.level('manual');
    run.to(1);
    expect(run.standing()).toEqual({ refused: [], does: 'nothing', byCase: [], offered: [], computed: [], copies: {} });
    expect(new Set(Object.values(run.hands()))).toEqual(new Set(['you']));
  });

  it('a rule whose one chance came then has used it: back at Automatic its event stays the instructor’s, and the others are the case’s again', () => {
    const run = open(SCRIPTED);
    run.level('manual');
    run.to(1);
    run.learner(EPHEDRINE);
    run.to(2);
    expect(run.session.snapshot().firedEventIds).not.toContain('ephedrine-effect');
    run.level('automatic');
    run.to(3);
    expect(run.hands()['ephedrine-effect']).toBe('you');
    expect(run.hands()['fluid-bolus-effect']).toBe('case');
    // And it does not fire later.
    run.learner(EPHEDRINE);
    run.to(5);
    expect(run.session.snapshot().firedEventIds).not.toContain('ephedrine-effect');
  });
});

describe('the level changed during a run', () => {
  it('is followed each way, at once', () => {
    const run = open(SCRIPTED);
    run.to(1);
    const seen: string[] = [];
    for (const level of ['suggest', 'manual', 'automatic', 'manual', 'suggest', 'automatic']) {
      run.level(level);
      run.to(run.session.stepCount * STEP_SEC + 0.2);
      seen.push(`${level}:${run.standing().does}:${run.hands()['fluid-bolus-effect']}`);
    }
    expect(seen).toEqual(['suggest:offers:suggests', 'manual:nothing:you', 'automatic:fires:case', 'manual:nothing:you', 'suggest:offers:suggests', 'automatic:fires:case']);
  });
});

describe('on a patient that works a number out for itself', () => {
  it('an event that sets that number is the patient’s at every level, and the session refuses it as it says', () => {
    for (const level of ['automatic', 'suggest', 'manual']) {
      const run = open(OWNING);
      if (level !== 'automatic') run.level(level);
      run.to(1);
      const { refused } = run.standing();
      expect(refused).toHaveLength(8);
      expect(refused).not.toEqual(expect.arrayContaining(TAKEN));
      for (const id of refused) expect(run.hands()[id]).toBe('patient');
      // What it says is what it does: each is refused, and each of the others is taken.
      for (const event of run.session.engine.getEvents()) {
        run.session.drain();
        run.session.override([{ type: 'fire_event', eventId: event.id }]);
        // An instructor's input is taken at the session's next step.
        run.session.stepOne();
        const out = run.session.drain();
        expect(out.some((o) => o.type === 'override_refused')).toBe(refused.includes(event.id));
      }
    }
  });

  it('says which numbers the patient works out, and a screen prints none of them as what an event sets', () => {
    const run = open(OWNING);
    run.to(1);
    const standing = run.standing();
    expect(standing.computed).toEqual(['hr']);
    const events = run.session.engine.getEvents();
    // One the patient will not take prints nothing: it never happens.
    const refused = events.find((e) => e.id === 'propofol-induction')!;
    expect(asPrinted(refused, standing).effects).toEqual([]);
    // One it takes prints what it sets, which is none of the patient's own.
    const taken = events.find((e) => e.id === 'start-sevoflurane')!;
    expect(asPrinted(taken, standing)).toEqual(taken);
    // Every way to an event agrees with whose it is.
    expect(events.map((e) => fireWay(e.id, standing))).toEqual(events.map((e) => (TAKEN.includes(e.id) ? (e.id === 'start-sevoflurane' ? 'now' : 'fire') : 'none')));
  });

  it('the event its rule fires is the case’s, the other it takes is the instructor’s, and neither is among the refused', () => {
    const run = open(OWNING);
    run.to(1);
    expect(run.hands()).toMatchObject({ 'start-sevoflurane': 'case', 'reduce-volatile-effect': 'you' });
    expect(run.standing().byCase).toEqual(['start-sevoflurane']);
    run.to(6);
    expect(run.session.snapshot().firedEventIds).toContain('start-sevoflurane');
    expect(run.standing().byCase).toEqual([]);
  });
});

describe('asking changes nothing', () => {
  it('a run asked at every step gives the record of one never asked, and no input is added', () => {
    const play = (asking: boolean) => {
      const run = open(SCRIPTED);
      run.level('suggest');
      for (let sec = 1; sec <= 12; sec++) {
        if (sec === 2) run.learner(EPHEDRINE);
        if (sec === 4) run.session.override([{ type: 'accept_suggestion', id: run.offer('ephedrine-effect')!.id }]);
        if (sec === 5) run.level('automatic');
        if (sec === 6) run.learner(FLUID);
        run.to(sec);
        if (asking) run.standing();
      }
      const archive = run.session.end(TEST_ENDED_AT);
      const ended = run.session.drain().find((o) => o.type === 'ended');
      if (!ended || ended.type !== 'ended') throw new Error('the session did not say it ended');
      return { archive, inputLog: ended.inputLog };
    };
    const asked = play(true);
    const never = play(false);
    expect(asked.archive).toEqual(never.archive);
    expect(asked.inputLog).toEqual(never.inputLog);
  });
});
