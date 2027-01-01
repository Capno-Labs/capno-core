import { describe, expect, it } from 'vitest';
import type { BrainOut, LearnerAction } from '../protocol';
import { BrainSession, parsePack, STEP_SEC, type Pack } from '../session';
import { replaySession, SCRIPTED_FIXTURE_PACK as FIXTURE, TEST_ENDED_AT } from './index';

/**
 * A case's devices (a face mask, an oral airway, a tracheal tube): the
 * session holds the one state of each and changes it once for each real
 * change, whoever asks, however often, and from however old a picture.
 */

const DEVICES = {
  mask: { label: 'Face mask', off: 'Off', on: 'On', putOn: 'Apply mask', takeOff: 'Remove mask' },
  oral_airway: { label: 'Oral airway', off: 'Out', on: 'In place', putOn: 'Insert oral airway', takeOff: 'Remove oral airway' },
  tube: { label: 'Tracheal tube', off: 'Out', on: 'In place', putOn: 'Place tube', takeOff: 'Remove tube' },
};

const raw = (devices: unknown = DEVICES, rules: unknown[] = []) => {
  const pack = JSON.parse(JSON.stringify(FIXTURE));
  if (devices !== null) pack.devices = devices;
  pack.director.rules = [...pack.director.rules, ...rules];
  return pack;
};

function load(packRaw: unknown): Pack {
  const parsed = parsePack(packRaw);
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.pack;
}

const ask = (device: string, to: 'on' | 'off', seen: number, utteranceId?: string): LearnerAction => ({
  type: 'device',
  device,
  to,
  seen,
  ...(utteranceId ? { utteranceId } : {}),
});

function begin(pack: Pack) {
  const session = new BrainSession(pack, { sessionId: 'TEST', mode: 'exam' });
  const outs: BrainOut[] = [];
  session.start();
  const step = (n = 1) => {
    for (let i = 0; i < n; i++) session.step(STEP_SEC);
    outs.push(...session.drain());
  };
  const lines = () => session.engine.getFullLog().map((l) => l.label);
  const refusals = () => outs.flatMap((o) => (o.type === 'refused' ? [o.reason] : []));
  const tube = () => session.devices().find((d) => d.id === 'tube')!;
  return { session, outs, step, lines, refusals, tube };
}

const TUBE_LINES = (lines: string[]) => lines.filter((l) => l.startsWith('Tracheal tube'));

describe('a case with devices', () => {
  const pack = load(raw());

  it('starts each device off, at revision 0, in the case’s order', () => {
    const { session } = begin(pack);
    expect(session.devices()).toEqual([
      { id: 'mask', on: false, rev: 0 },
      { id: 'oral_airway', on: false, rev: 0 },
      { id: 'tube', on: false, rev: 0 },
    ]);
    expect(session.facts()).toMatchObject({ 'device.mask': 0, 'device.oral_airway': 0, 'device.tube': 0 });
  });

  it('starts a device on where the case says so', () => {
    const { session } = begin(load(raw({ ...DEVICES, tube: { ...DEVICES.tube, start: 'on' } })));
    expect(session.devices().find((d) => d.id === 'tube')).toEqual({ id: 'tube', on: true, rev: 0 });
    expect(session.facts()['device.tube']).toBe(1);
  });

  it('places a tube once when it is asked for twice at once', () => {
    const run = begin(pack);
    run.session.post([ask('tube', 'on', 0), ask('tube', 'on', 0)], { via: 'touch', by: 'a' });
    run.step();
    expect(run.tube()).toEqual({ id: 'tube', on: true, rev: 1 });
    expect(TUBE_LINES(run.lines())).toEqual(['Tracheal tube: In place']);
    expect(run.refusals()).toHaveLength(1);
  });

  it('places a tube once when two stations ask, and when the first message is sent again', () => {
    const run = begin(pack);
    run.session.post([ask('tube', 'on', 0)], { via: 'touch', by: 'a' });
    run.session.post([ask('tube', 'on', 0)], { via: 'touch', by: 'b' });
    run.step();
    run.session.post([ask('tube', 'on', 0)], { via: 'touch', by: 'a' });
    run.step();
    expect(run.tube()).toEqual({ id: 'tube', on: true, rev: 1 });
    expect(TUBE_LINES(run.lines())).toEqual(['Tracheal tube: In place']);
    expect(run.refusals()).toHaveLength(2);
  });

  it('records exactly three changes for placed, removed and placed again, in order', () => {
    const run = begin(pack);
    run.session.post([ask('tube', 'on', 0)]);
    run.step(10);
    run.session.post([ask('tube', 'off', 1)]);
    run.step(10);
    run.session.post([ask('tube', 'on', 2)]);
    run.step(10);
    expect(TUBE_LINES(run.lines())).toEqual(['Tracheal tube: In place', 'Tracheal tube: Out', 'Tracheal tube: In place']);
    expect(run.tube()).toEqual({ id: 'tube', on: true, rev: 3 });
    expect(run.refusals()).toEqual([]);
  });

  it('leaves the tube out when the first placement arrives again after a removal', () => {
    const run = begin(pack);
    run.session.post([ask('tube', 'on', 0)]);
    run.step();
    run.session.post([ask('tube', 'off', 1)]);
    run.step();
    // The same words as the first request, from the picture it was made from.
    run.session.post([ask('tube', 'on', 0)]);
    run.step();
    expect(run.tube()).toEqual({ id: 'tube', on: false, rev: 2 });
    expect(TUBE_LINES(run.lines())).toEqual(['Tracheal tube: In place', 'Tracheal tube: Out']);
    expect(run.refusals()).toEqual(['Tracheal tube has changed since: it is out']);
  });

  it('turns away a request made before a device went in, out and in again', () => {
    // Back in the state the request saw, but not the device it saw: the
    // state alone would let this late removal through.
    const run = begin(pack);
    for (const [to, seen] of [['on', 0], ['off', 1], ['on', 2]] as const) {
      run.session.post([ask('tube', to, seen)]);
      run.step();
    }
    run.session.post([ask('tube', 'off', 1)]);
    run.step();
    expect(run.tube()).toEqual({ id: 'tube', on: true, rev: 3 });
    expect(run.refusals()).toEqual(['Tracheal tube has changed since: it is in place']);
  });

  it('changes one device and leaves the others as they were', () => {
    const run = begin(pack);
    run.session.post([ask('mask', 'on', 0)]);
    run.step();
    expect(run.session.devices()).toEqual([
      { id: 'mask', on: true, rev: 1 },
      { id: 'oral_airway', on: false, rev: 0 },
      { id: 'tube', on: false, rev: 0 },
    ]);
    expect(run.lines()).toContain('Face mask: On');
  });

  it('turns away a device the case does not have, and a name that is no device', () => {
    const run = begin(pack);
    run.session.post([ask('lma', 'on', 0), ask('constructor', 'on', 0)]);
    run.step();
    expect(run.refusals()).toEqual(['this case has no "lma"', 'this case has no "constructor"']);
    expect(run.session.devices().every((d) => d.rev === 0)).toBe(true);
  });

  it('drops a request that names no state, or toggles', () => {
    const { session } = begin(pack);
    expect(session.post([{ type: 'device', device: 'tube', seen: 0 }, { type: 'device', device: 'tube', to: 'toggle', seen: 0 }, { type: 'device', device: 'tube', to: 'on' }])).toBe(0);
  });

  it('waits while the clock is held, and is taken when it runs again', () => {
    const run = begin(pack);
    run.session.override([{ type: 'pause' }]);
    run.session.post([ask('tube', 'on', 0)]);
    run.step(5);
    expect(run.tube().on).toBe(false);
    run.session.override([{ type: 'resume' }]);
    run.step();
    expect(run.tube()).toEqual({ id: 'tube', on: true, rev: 1 });
  });

  it('replays to the same record and the same devices', () => {
    const run = begin(pack);
    run.session.post([ask('mask', 'on', 0)], { via: 'touch', by: 'a' });
    run.step(20);
    run.session.post([ask('tube', 'on', 0), ask('tube', 'on', 0)], { via: 'voice', by: 'faculty' });
    run.step(20);
    run.session.post([ask('tube', 'off', 1)]);
    run.session.post([ask('tube', 'on', 0)]);
    run.step(20);
    const totalSteps = run.session.stepCount;
    const inputLog = JSON.parse(JSON.stringify(run.session.inputs()));
    const devices = run.session.devices();
    const first = run.session.end(TEST_ENDED_AT);
    const again = replaySession({ pack, inputLog, totalSteps });
    expect(again.archive.snapshot.log).toEqual(first.snapshot.log);
    expect(again.archive.snapshot.actions).toEqual(first.snapshot.actions);
    expect(devices).toEqual([
      { id: 'mask', on: true, rev: 1 },
      { id: 'oral_airway', on: false, rev: 0 },
      { id: 'tube', on: false, rev: 2 },
    ]);
  });
});

describe('rules on a device', () => {
  const seen = { id: 'mask-with-oxygen', when: { fact: 'device.mask', eq: 1 }, do: [{ log: 'Rule saw the mask on' }] };

  it('read a device as a fact: 1 while it is on', () => {
    const run = begin(load(raw(DEVICES, [seen])));
    run.step(5);
    expect(run.lines()).not.toContain('Rule saw the mask on');
    run.session.post([ask('mask', 'on', 0)]);
    run.step(5);
    expect(run.lines().filter((l) => l === 'Rule saw the mask on')).toHaveLength(1);
  });

  it('see each change as an action, once', () => {
    const placed = { id: 'tube-in', when: { action: 'device', where: { device: 'tube', to: 'on' } }, do: [{ log: 'Rule saw the tube placed' }] };
    const run = begin(load(raw(DEVICES, [placed])));
    run.session.post([ask('tube', 'on', 0), ask('tube', 'on', 0)]);
    run.step(5);
    expect(run.lines().filter((l) => l === 'Rule saw the tube placed')).toHaveLength(1);
  });

  it('may not name a device the case does not have', () => {
    const lost = { id: 'x', when: { action: 'device', where: { device: 'lma' } }, do: [{ log: 'x' }] };
    const parsed = parsePack(raw(DEVICES, [lost]));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.errors.join(' ')).toContain('device "lma"');
  });

  it('placing a tube says nothing of ventilation: no fact but its own changes', () => {
    const run = begin(load(raw()));
    const before = run.session.facts();
    run.session.post([ask('tube', 'on', 0)]);
    run.step();
    const after = run.session.facts();
    const changed = Object.keys(after).filter((k) => k !== 'elapsedSec' && after[k] !== before[k]);
    expect(changed).toEqual(['device.tube']);
  });
});

describe('a case with no devices', () => {
  it('is the pack it always was, and takes no device request', () => {
    const pack = load(raw(null));
    expect('devices' in pack).toBe(false);
    const run = begin(pack);
    expect(run.session.devices()).toEqual([]);
    expect(Object.keys(run.session.facts()).some((k) => k.startsWith('device.'))).toBe(false);
    run.session.post([ask('tube', 'on', 0)]);
    run.step();
    expect(run.refusals()).toEqual(['this case has no "tube"']);
  });

  it('refuses more devices than a station draws', () => {
    const many = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`d${i}`, DEVICES.mask]));
    expect(parsePack(raw(many)).ok).toBe(false);
  });
});
