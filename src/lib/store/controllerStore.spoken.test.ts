import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parsePack, type Pack } from '../rules/session';
import { SCRIPTED_FIXTURE_PACK } from '../rules/testkit';
import type { SyncChannel } from '../sync/types';

/**
 * The lines a case gives its cast, as the instructor's screen has them. The
 * lines and the times are made up for the test.
 */

const wire = vi.hoisted(() => ({ sent: [] as unknown[] }));
vi.mock('../sync/broadcast', () => ({
  createBroadcastChannel: (): SyncChannel => ({
    kind: 'broadcast',
    send: (m) => void wire.sent.push(JSON.parse(JSON.stringify(m))),
    onMessage: () => () => {},
    onStatus: () => () => {},
    getHealth: () => [{ kind: 'broadcast', state: 'connected' }],
    close: () => {},
  }),
}));
vi.mock('./sessionArchive', () => ({ archiveSession: () => ({ ok: true }) }));

import { useControllerStore } from './controllerStore';
import { RulesRun } from './rulesRun';

const at = (sec: number, id: string, effect: object) => ({ id, when: { fact: 'elapsedSec', gte: sec }, do: [effect] });

function pack(): Pack {
  const parsed = parsePack({
    ...SCRIPTED_FIXTURE_PACK,
    id: 'test-store-spoken',
    autoEvents: false,
    cast: { surgeon: { label: 'The surgeon' }, nurse: { label: 'The nurse' } },
    director: {
      rules: [
        at(2, 'first', { tell: 'TEST LINE ONE', speaker: 'surgeon' }),
        at(3, 'finding', { tell: 'TEST FINDING' }),
        at(4, 'second', { tell: 'TEST LINE TWO', speaker: 'nurse' }),
      ],
      end: [{ outcome: 'time', when: { fact: 'elapsedSec', gte: 60 } }],
    },
  });
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.pack;
}

const store = () => useControllerStore.getState();
const lines = () => store().rules!.spoken.map((l) => [l.n, l.speaker, l.say]);

beforeEach(() => {
  vi.useFakeTimers();
  wire.sent.length = 0;
});
afterEach(() => {
  store().teardown();
  vi.useRealTimers();
});

describe('what the case gives its cast to say', () => {
  it('is on the instructor’s screen as it comes due, in order, by the case’s own names; a finding nobody says is not', () => {
    store().loadScenario(pack().scenario, undefined, { pack: pack(), level: 'automatic' });
    expect(lines()).toEqual([]);
    store().start();
    vi.advanceTimersByTime(3500);
    expect(lines()).toEqual([[1, 'The surgeon', 'TEST LINE ONE']]);
    vi.advanceTimersByTime(1500);
    expect(lines()).toEqual([
      [1, 'The surgeon', 'TEST LINE ONE'],
      [2, 'The nurse', 'TEST LINE TWO'],
    ]);
    expect(Math.round(store().rules!.spoken[1].atSec)).toBe(4);
  });

  it('is sent to no display', () => {
    store().loadScenario(pack().scenario, undefined, { pack: pack(), level: 'automatic' });
    store().start();
    vi.advanceTimersByTime(6000);
    expect(lines()).toHaveLength(2);
    expect(wire.sent.length).toBeGreaterThan(0);
    for (const word of ['TEST LINE', 'The surgeon', 'spoken']) expect(JSON.stringify(wire.sent), word).not.toContain(word);
  });

  it('is the same list, once each, when a run is brought back after a reload', () => {
    const run = new RulesRun(pack(), 'test', 'automatic', 'dr-test');
    run.send([{ type: 'start' }]);
    for (let i = 0; i < 60; i++) run.advance(0.1);
    expect(run.spoken()).toHaveLength(2);
    const again = new RulesRun(pack(), 'test', 'automatic', 'dr-test', null, run.place()!);
    expect(again.spoken()).toEqual(run.spoken());
  });
});
