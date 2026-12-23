import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Scenario } from '../engine/types';
import { caseFor, shippedRulesFor } from '../rules/builtin';
import { learnerViewSchema } from '../rules/case/view';
import { BUILT_IN_SCENARIOS } from '../scenarios/registry';
import { hostMessageSchema, STATION_OUT_TYPES, type HostMessage, type StationMessage } from '../station/wire';
import type { SyncChannel } from '../sync/types';

/**
 * A learner station and the faculty controller that hosts its session,
 * stood at the wire: the station's line and the display's transport are
 * recorders, and the real store, the real session and the shipped case run
 * on top of them. What is checked is what a station is sent, and that what
 * it sends is taken once.
 */

const display = vi.hoisted(() => ({ sent: [] as unknown[] }));
const line = vi.hoisted(() => ({
  sent: [] as unknown[],
  handlers: new Set<(m: unknown) => void>(),
  opened: [] as { code: string; secret: string }[],
  closed: 0,
}));

vi.mock('../sync/broadcast', () => ({
  createBroadcastChannel: (): SyncChannel => ({
    kind: 'broadcast',
    send: (m) => void display.sent.push(JSON.parse(JSON.stringify(m))),
    onMessage: () => () => {},
    onStatus: () => () => {},
    getHealth: () => [{ kind: 'broadcast', state: 'connected' }],
    close: () => {},
  }),
}));

vi.mock('../station/line', async (original) => ({
  ...(await original<typeof import('../station/line')>()),
  hostEnd: (code: string, secret: string) => {
    line.opened.push({ code, secret });
    // Each run's line has a key of its own: what is sent to one is not heard on the last.
    line.handlers.clear();
    const mine = new Set<(m: unknown) => void>();
    return {
      // What a transport does: serialise. Anything not in the JSON is not sent.
      send: (m: unknown) => void line.sent.push(JSON.parse(JSON.stringify(m))),
      onMessage: (h: (m: unknown) => void) => {
        const own = (m: unknown) => h(m);
        line.handlers.add(own);
        mine.add(own);
        return () => line.handlers.delete(own);
      },
      close: () => {
        line.closed += 1;
        mine.forEach((own) => line.handlers.delete(own));
      },
    };
  },
}));

vi.mock('./sessionArchive', () => ({ archiveSession: () => ({ ok: true }) }));

import { isStationSecret } from '../station/line';
import { useControllerStore } from './controllerStore';

const scenario: Scenario = BUILT_IN_SCENARIOS.find((s) => s.id === 'induction-hypotension')!;
const shipped = caseFor(scenario)!;
const store = () => useControllerStore.getState();
const pass = (sec: number) => vi.advanceTimersByTime(sec * 1000);
const sent = () => line.sent as HostMessage[];
const of = <T extends HostMessage['t']>(t: T) => sent().filter((m): m is Extract<HostMessage, { t: T }> => m.t === t);
/** Hand the controller a message, as the line would after parsing it. */
const fromStation = (message: StationMessage) => {
  for (const h of [...line.handlers]) h(message);
};
const input = (seq: number, ...actions: unknown[]): StationMessage => ({ t: 'input', device: 'station-a', seq, actions });
const propofol = { type: 'give', item: 'propofol', amount: 100, unit: 'mg', route: 'iv' };

function open(level: 'automatic' | 'suggest' | 'manual' = 'automatic') {
  store().loadScenario(scenario, undefined, { ...shipped, level });
}

beforeEach(() => {
  vi.useFakeTimers();
  line.sent.length = 0;
  line.opened.length = 0;
  line.closed = 0;
  display.sent.length = 0;
});

afterEach(() => {
  store().teardown();
  vi.useRealTimers();
});

describe('a run that takes learner stations', () => {
  it('is joined by a secret made for the run, not by the session code', () => {
    open();
    const secret = store().stationSecret;
    expect(isStationSecret(secret)).toBe(true);
    expect(line.opened).toEqual([{ code: store().sessionCode, secret }]);
    open();
    expect(store().stationSecret).not.toBe(secret);
    expect(line.closed).toBe(1);
  });

  it('takes none without rules, or with a case that lays nothing out', () => {
    store().loadScenario(scenario);
    expect(store().stationSecret).toBeNull();
    store().loadScenario(scenario, undefined, { pack: shipped.pack, level: 'automatic' });
    expect(store().stationSecret).toBeNull();
    expect(line.opened).toEqual([]);
  });

  it('answers a station that opens with how to draw itself and the clock', () => {
    open();
    line.sent.length = 0;
    fromStation({ t: 'hello', device: 'station-a' });
    expect(sent().map((m) => m.t)).toEqual(['view', 'tick']);
    expect(of('view')[0].view).toEqual(learnerViewSchema.parse(shipped.view));
    expect(of('tick')[0]).toEqual({ t: 'tick', elapsedSec: 0, state: 'waiting' });
  });

  it('acknowledges what a station sends before the start, and does not count it', () => {
    open();
    fromStation(input(1, propofol));
    expect(of('ack')).toEqual([{ t: 'ack', device: 'station-a', seq: 1 }]);
    store().start();
    pass(1);
    expect(store().snapshot?.firedEventIds).not.toContain('propofol-induction');
  });

  it('hands the session what a learner did, and the case answers by its rules', () => {
    open();
    store().start();
    pass(1);
    fromStation(input(1, propofol));
    pass(0.3);
    expect(of('ack')).toEqual([{ t: 'ack', device: 'station-a', seq: 1 }]);
    expect(store().snapshot?.firedEventIds).toContain('propofol-induction');
    expect(store().snapshot?.phaseId).toBe('induction');
    // In the record as the learner's, with where it came from.
    expect(store().engine!.getFullLog().map((l) => l.label)).not.toContain('Instructor override');
  });

  it('takes a message once however often it arrives, and says so each time', () => {
    open();
    store().start();
    pass(1);
    const half = { type: 'give', item: 'crystalloid', amount: 125, unit: 'mL', route: 'iv' };
    const bolus = () => store().snapshot?.actions.find((a) => a.actionId === 'give-fluid-bolus')?.status;
    fromStation(input(1, half));
    fromStation(input(1, half));
    pass(0.3);
    expect(of('ack')).toHaveLength(2);
    // Twice 125 mL would be the scenario's 250 mL, and the action done.
    expect(bolus()).toBe('pending');
    fromStation(input(2, half));
    pass(0.3);
    expect(bolus()).toBe('done');
  });

  it('keeps each station’s count apart', () => {
    open();
    store().start();
    pass(1);
    fromStation({ t: 'input', device: 'station-a', seq: 1, actions: [{ type: 'perform', what: 'preox' }] });
    fromStation({ t: 'input', device: 'station-b', seq: 1, actions: [{ type: 'perform', what: 'verify_iv' }] });
    pass(0.3);
    const done = (id: string) => store().snapshot?.actions.find((a) => a.actionId === id)?.status;
    expect(done('preoxygenate')).toBe('done');
    expect(done('verify-iv')).toBe('done');
  });

  it('tells a station what it asked to be told, and why a press came to nothing', () => {
    open();
    store().start();
    pass(1);
    line.sent.length = 0;
    fromStation(input(1, { type: 'ask', what: 'allergies' }, { type: 'give', item: 'no-such-drug', amount: 1, unit: 'mg' }));
    pass(0.3);
    const outs = of('out').flatMap((m) => m.outs);
    expect(outs).toHaveLength(2);
    expect(outs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'told', say: `Allergies: ${scenario.patient.allergies.join(', ')}.` }),
        expect.objectContaining({ type: 'refused' }),
      ]),
    );
  });

  it('sends a station nothing but its view, the clock, acknowledgements and what a learner may see', () => {
    open('suggest');
    store().start();
    fromStation({ t: 'hello', device: 'station-a' });
    pass(2);
    fromStation(input(1, { type: 'perform', what: 'verify_iv' }, propofol, { type: 'ask', what: 'history' }));
    pass(2);
    store().markAction('preoxygenate', 'missed');
    store().setVital('hr', 99);
    store().addNote('A note for the record');
    pass(2);
    store().endAndArchive();
    expect(sent().length).toBeGreaterThan(6);
    const whole = JSON.stringify(sent());
    for (const message of sent()) {
      expect(hostMessageSchema.safeParse(message).success, JSON.stringify(message)).toBe(true);
      if (message.t === 'out') {
        for (const out of message.outs) expect(STATION_OUT_TYPES).toContain(out.type);
      }
    }
    // None of what the controller knows: the marks, the vitals, the log,
    // the notes, the rules' suggestions, the scenario's name for the case.
    for (const kept of ['actions', 'vitals', 'firedEventIds', 'Instructor override', 'A note for the record', 'suggest', 'points', scenario.title, 'expectedActions', 'director', 'detectors']) {
      expect(whole, kept).not.toContain(kept);
    }
    expect(of('tick').at(-1)).toMatchObject({ state: 'ended' });
  });

  it('sends a station nothing more when a mark is cleared or the patient is taken back to its start values', () => {
    /** One run, with the clearings and the return or without them. */
    const wire = (steer: boolean) => {
      store().teardown();
      line.sent.length = 0;
      open();
      store().start();
      fromStation({ t: 'hello', device: 'station-a' });
      pass(2);
      // The rules mark this one; the instructor marks another.
      fromStation(input(1, { type: 'perform', what: 'verify_iv' }, { type: 'ask', what: 'history' }));
      pass(2);
      store().markAction('preoxygenate', 'done');
      pass(2);
      if (steer) {
        store().markAction('verify-iv', 'pending');
        store().markAction('preoxygenate', 'pending');
        store().returnToStart(3);
      }
      pass(5);
      if (steer) {
        const status = (id: string) => store().snapshot?.actions.find((a) => a.actionId === id)?.status;
        expect(status('verify-iv')).toBe('pending');
        expect(status('preoxygenate')).toBe('pending');
        expect(store().engine!.getFullLog().map((l) => l.label)).toContain('Returned to start values');
      }
      store().endAndArchive();
      return JSON.parse(JSON.stringify(sent())) as HostMessage[];
    };
    const plain = wire(false);
    const steered = wire(true);
    // Message for message what a station is sent without them.
    expect(steered).toEqual(plain);
    for (const message of steered) {
      expect(hostMessageSchema.safeParse(message).success, JSON.stringify(message)).toBe(true);
      if (message.t === 'out') for (const out of message.outs) expect(STATION_OUT_TYPES).toContain(out.type);
    }
    const whole = JSON.stringify(steered);
    for (const word of ['mark', 'pending', 'cleared', 'Returned to start values', 'Instructor override', 'actions', 'vitals']) {
      expect(whole, word).not.toContain(word);
    }
  });

  it('tells stations the clock each second, and when it is held', () => {
    open();
    fromStation({ t: 'hello', device: 'station-a' });
    store().start();
    pass(3.05);
    store().pause();
    pass(2);
    const ticks = of('tick').map((m) => `${m.state}:${Math.floor(m.elapsedSec)}`);
    // Once when the run is set up, once more for the station that opened.
    expect(ticks).toEqual(['waiting:0', 'waiting:0', 'running:0', 'running:1', 'running:2', 'running:3', 'paused:3']);
  });

  it('runs a case from its start to its own end with nobody at the controls', () => {
    // What the room screen does: host the run with the rules automatic,
    // start it, and leave it. Everything else comes from the station.
    open('automatic');
    store().start();
    const send = (() => {
      let seq = 0;
      return (...actions: unknown[]) => fromStation(input((seq += 1), ...actions));
    })();
    pass(5);
    send({ type: 'perform', what: 'preox' }, { type: 'perform', what: 'verify_iv' });
    pass(15);
    send(propofol);
    pass(20);
    send({ type: 'set', target: 'volatile', value: 2, change: 'on' });
    // The scenario's fall comes at its own time; wait until the pressure is low.
    pass(200);
    send({ type: 'state', kind: 'recognise', topic: 'hypotension' });
    send({ type: 'give', item: 'phenylephrine', amount: 100, unit: 'mcg' });
    send({ type: 'give', item: 'crystalloid', amount: 250, unit: 'mL' });
    send({ type: 'set', target: 'volatile', value: 1, change: 'down' });
    pass(1);
    expect(store().snapshot?.firedEventIds).toEqual(
      expect.arrayContaining(['propofol-induction', 'start-sevoflurane', 'post-induction-hypotension', 'phenylephrine-effect', 'vitals-stabilize']),
    );
    // Nothing was done on the controller, and nothing is waiting for it.
    expect(store().engine!.getFullLog().map((l) => l.label)).not.toContain('Instructor override');
    expect(store().rules?.suggestions).toEqual([]);
    // It ends by itself at the scenario's length, and the stations are told.
    pass(scenario.estimatedMinutes * 60);
    expect(store().snapshot?.status).toBe('ended');
    expect(store().rules?.endedBy).toBe('time');
    expect(of('tick').at(-1)).toMatchObject({ state: 'ended' });
    const done = store().snapshot!.actions.filter((a) => a.status === 'done').map((a) => a.actionId);
    expect(done).toEqual(expect.arrayContaining(['preoxygenate', 'verify-iv', 'recognize-hypotension', 'administer-vasopressor', 'give-fluid-bolus']));
  });

  it('stops taking messages past the run’s bound', async () => {
    const { MAX_STATION_MESSAGES } = await import('./rulesRun');
    open('manual');
    store().start();
    pass(1);
    for (let seq = 1; seq <= MAX_STATION_MESSAGES; seq++) fromStation(input(seq, { type: 'perform', what: 'mask_ventilate' }));
    fromStation(input(MAX_STATION_MESSAGES + 1, { type: 'perform', what: 'verify_iv' }));
    pass(0.5);
    expect(of('ack').at(-1)).toEqual({ t: 'ack', device: 'station-a', seq: MAX_STATION_MESSAGES + 1 });
    expect(store().engine!.getFullLog().some((l) => /IV patency/.test(l.label))).toBe(false);
  });
});

describe('a case that carries an opening for learners', () => {
  /**
   * A FIXTURE: a copy of the bundled scenario with the rules the app ships
   * for it, a made-up cast member and a made-up opening. The lines say
   * nothing about a patient and are not something to teach from.
   */
  const LINES = ['Fixture opening line one: made up for the test.', 'Fixture opening line two: someone in the room says it.'];
  const opened: Scenario = {
    ...scenario,
    id: 'fixture-opening',
    rules: {
      ...shippedRulesFor(scenario.id)!,
      cast: { fixture_nurse: 'The fixture nurse' },
      opening: [{ tell: LINES[0] }, { tell: LINES[1], speaker: 'fixture_nurse' }],
    },
  };
  const own = caseFor(opened)!;
  const openOwn = () => store().loadScenario(opened, undefined, { ...own, level: 'automatic' });

  it('sends it to a station with the view, before the start, under the names the cast gives', () => {
    openOwn();
    line.sent.length = 0;
    fromStation({ t: 'hello', device: 'station-a' });
    expect(sent().map((m) => m.t)).toEqual(['view', 'tick']);
    expect(of('tick')[0]).toMatchObject({ state: 'waiting' });
    const { opening, ...rest } = of('view')[0].view;
    expect(opening).toEqual([{ say: LINES[0] }, { say: LINES[1], speaker: 'The fixture nurse' }]);
    // The rest of the view is what the bundled case is sent with no opening.
    expect(rest).toEqual(learnerViewSchema.parse(shipped.view));
    expect(hostMessageSchema.safeParse(of('view')[0]).success).toBe(true);
  });

  it('sends it nowhere else and writes it nowhere: not to a display, not in what the session says back, not in the log', () => {
    openOwn();
    fromStation({ t: 'hello', device: 'station-a' });
    store().start();
    pass(2);
    fromStation(input(1, { type: 'ask', what: 'allergies' }, { type: 'perform', what: 'verify_iv' }));
    pass(3);
    store().endAndArchive();
    // A student display is sent the monitor's fields, as ever.
    expect(display.sent.length).toBeGreaterThan(0);
    for (const fixture of ['Fixture', 'fixture_nurse', 'The fixture nurse']) expect(JSON.stringify(display.sent), fixture).not.toContain(fixture);
    // A station has it in its view and in nothing else it is sent.
    const others = sent().filter((m) => m.t !== 'view');
    expect(others.some((m) => m.t === 'out')).toBe(true);
    expect(JSON.stringify(others)).not.toContain('Fixture');
    // And the session's own log and snapshot never held it.
    expect(JSON.stringify(store().engine!.getFullLog())).not.toContain('Fixture');
    expect(JSON.stringify(store().snapshot)).not.toContain('Fixture');
  });

  it('leaves a case with none exactly as it was: the bundled case’s view has no opening', () => {
    open();
    line.sent.length = 0;
    fromStation({ t: 'hello', device: 'station-a' });
    expect('opening' in of('view')[0].view).toBe(false);
  });
});

describe('a case whose tray is laid out in shelves', () => {
  /**
   * A FIXTURE: a copy of the bundled scenario with the rules the app ships
   * for it and made-up shelves over its own tray and machine. The shelves'
   * names say nothing of what is on them.
   */
  const SHELVES = [
    { id: 'fixture_one', label: 'Fixture shelf one', items: ['propofol', 'fentanyl', 'rocuronium'] },
    { id: 'fixture_two', label: 'Fixture shelf two', items: ['phenylephrine', 'ephedrine', 'crystalloid', 'cuff'] },
  ];
  const shelved: Scenario = {
    ...scenario,
    id: 'fixture-shelves',
    rules: {
      ...shippedRulesFor(scenario.id)!,
      shelves: SHELVES.map((shelf) => ({ ...shelf, note: 'Made up for the test.' })),
    },
  };
  const own = caseFor(shelved)!;
  const openOwn = () => store().loadScenario(shelved, undefined, { ...own, level: 'automatic' });

  it('sends the shelves to a station with the view, as names and ids, and the rest of the view is what it was', () => {
    openOwn();
    line.sent.length = 0;
    fromStation({ t: 'hello', device: 'station-a' });
    expect(sent().map((m) => m.t)).toEqual(['view', 'tick']);
    const { shelves, ...rest } = of('view')[0].view;
    expect(shelves).toStrictEqual(SHELVES.map(({ label, items }) => ({ label, items })));
    expect(rest).toEqual(learnerViewSchema.parse(shipped.view));
    expect(hostMessageSchema.safeParse(of('view')[0]).success).toBe(true);
    // A shelf's own id and its note are the author's, and no message to a station holds either.
    for (const authors of ['fixture_one', 'fixture_two', 'Made up for the test.']) expect(JSON.stringify(sent()), authors).not.toContain(authors);
  });

  it('takes what is given from a shelf as it takes anything given: a shelf is where a thing is drawn, and the action names the thing', () => {
    openOwn();
    fromStation({ t: 'hello', device: 'station-a' });
    store().start();
    pass(2);
    fromStation(input(1, { type: 'give', item: 'phenylephrine', amount: 100, unit: 'mcg', route: 'iv' }, { type: 'set', target: 'cuff', value: 60 }));
    pass(3);
    const log = store().engine!.getFullLog().map((l) => l.label);
    expect(log.some((label) => /Phenylephrine 100 mcg/.test(label))).toBe(true);
    expect(log.some((label) => /NIBP interval set to 60/.test(label))).toBe(true);
    store().endAndArchive();
    // The shelves go to a station's view and nowhere else: not to a display, not into the log or the snapshot.
    expect(display.sent.length).toBeGreaterThan(0);
    for (const shelf of ['Fixture shelf', 'fixture_one', 'fixture_two']) {
      expect(JSON.stringify(display.sent), shelf).not.toContain(shelf);
      expect(JSON.stringify(sent().filter((m) => m.t !== 'view')), shelf).not.toContain(shelf);
      expect(JSON.stringify(store().engine!.getFullLog()), shelf).not.toContain(shelf);
      expect(JSON.stringify(store().snapshot), shelf).not.toContain(shelf);
    }
  });

  it('leaves a case with none exactly as it was: the bundled case’s view has no shelves', () => {
    open();
    line.sent.length = 0;
    fromStation({ t: 'hello', device: 'station-a' });
    expect('shelves' in of('view')[0].view).toBe(false);
  });
});

describe('a case with something counted one container at a time', () => {
  /**
   * A FIXTURE: a copy of the bundled scenario with the rules the app ships
   * for it and two made-up medications that are neither drawn up nor hung,
   * but counted. Their figures are arbitrary and say nothing of any drug.
   */
  const COUNTED = {
    fixture_counted: { label: 'Fixture', class: 'fixture_counted_class', unit: 'mg', counted: { presets: [], step: 7, strength: 'fixture words' }, note: 'Made up for the test.' },
    fixture_unit: { label: 'Fixture unit', class: 'fixture_unit_class', unit: 'units', counted: { presets: [], step: 1 } },
  };
  const counting: Scenario = { ...scenario, id: 'fixture-counted', rules: { ...shippedRulesFor(scenario.id)!, medications: COUNTED } };
  const own = caseFor(counting)!;
  const openOwn = () => store().loadScenario(counting, undefined, { ...own, level: 'automatic' });

  it('sends what is counted to a station with the view, as a list of its own, and the rest of the view is what it was', () => {
    openOwn();
    line.sent.length = 0;
    fromStation({ t: 'hello', device: 'station-a' });
    expect(sent().map((m) => m.t)).toEqual(['view', 'tick']);
    const { counted, ...rest } = of('view')[0].view;
    expect(counted).toStrictEqual([
      { id: 'fixture_counted', label: 'Fixture', unit: 'mg', presets: [], step: 7, strength: 'fixture words' },
      { id: 'fixture_unit', label: 'Fixture unit', unit: 'units', presets: [], step: 1 },
    ]);
    expect(rest).toEqual(learnerViewSchema.parse(shipped.view));
    expect(hostMessageSchema.safeParse(of('view')[0]).success).toBe(true);
    // Its class and its note are the author's, and no message to a station holds either.
    for (const authors of ['fixture_counted_class', 'fixture_unit_class', 'Made up for the test.']) expect(JSON.stringify(sent()), authors).not.toContain(authors);
  });

  it('takes a counted thing a station gives as it takes anything given: it is written in the session’s log in its own unit', () => {
    openOwn();
    fromStation({ t: 'hello', device: 'station-a' });
    store().start();
    pass(2);
    // What a station sends for it: the item, an amount and its unit, and no route.
    fromStation(input(1, { type: 'give', item: 'fixture_counted', amount: 14, unit: 'mg' }, { type: 'give', item: 'fixture_unit', amount: 1, unit: 'units' }));
    pass(3);
    expect(of('ack')).toEqual([{ t: 'ack', device: 'station-a', seq: 1 }]);
    const log = store().engine!.getFullLog().map((l) => l.label);
    expect(log).toEqual(expect.arrayContaining(['Fixture 14 mg', 'Fixture unit 1 unit']));
    // Nothing came back refused.
    expect(of('out').flatMap((m) => m.outs).filter((o) => o.type === 'refused')).toEqual([]);
    store().endAndArchive();
    // What a tile reads goes to a station's view and nowhere else: not to a display, not into the log or the snapshot.
    expect(display.sent.length).toBeGreaterThan(0);
    expect(JSON.stringify(display.sent)).not.toContain('fixture words');
    expect(JSON.stringify(sent().filter((m) => m.t !== 'view'))).not.toContain('fixture words');
    expect(JSON.stringify(store().snapshot)).not.toContain('fixture words');
  });

  it('leaves a case with none exactly as it was: the bundled case’s view counts nothing', () => {
    open();
    line.sent.length = 0;
    fromStation({ t: 'hello', device: 'station-a' });
    expect('counted' in of('view')[0].view).toBe(false);
    expect(of('view')[0].view).toEqual(learnerViewSchema.parse(shipped.view));
  });
});
