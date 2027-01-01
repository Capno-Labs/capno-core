import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../engine';
import scenarioJson from '../../../scenarios/induction-hypotension.json';
import type { LearnerAction } from '../protocol';
import { at, learner, runSession } from '../testkit';
import { describe as inWords } from './author';
import { assembleCase, compileCase, learnerView, learnerViewSchema, loadCase } from './index';

/**
 * MADE UP FOR THE TEST, NOT TEACHING CONTENT. The devices, the dial and
 * every number here are there to exercise the format: none is a criterion
 * anyone should teach from. The scenario is the app's own, unmodified.
 */
const scenario = scenarioJson as unknown as Scenario;

const LIBRARY = {
  'made-up/airway': {
    devices: {
      test_mask: { label: 'Test mask', off: 'Off', on: 'On', putOn: 'Apply test mask', takeOff: 'Remove test mask' },
      test_tube: { label: 'Test tube', off: 'Out', on: 'In place', putOn: 'Place test tube', takeOff: 'Remove test tube', start: 'on' },
    },
  },
  'made-up/machine': { machine: { test_flow: { label: 'Test flow', unit: 'L/min', min: 0, max: 9, step: 1, initial: 0 } } },
};

const CASE = {
  id: 'made-up-devices',
  version: '0.0.0',
  scenario: 'induction-hypotension',
  patient: 'scripted',
  offer: { name: 'Made-up devices', says: 'A case made up for the test.' },
  notice: 'A made-up test case. Simulation only, not for clinical use.',
  use: ['made-up/airway', 'made-up/machine'],
  actions: {
    // Both at once, in either order: the mask on while the dial reads above nothing.
    preoxygenate: { done: { all: [{ device: 'test_mask', is: 'on' }, { set: 'test_flow', gt: 0 }] } },
  },
  ends: [{ outcome: 'time', when: { fact: 'elapsedSec', gte: 60 } }],
};

const load = (raw: unknown = CASE, library: Record<string, unknown> = LIBRARY) => {
  const compiled = compileCase(raw, scenario, { library });
  if (!compiled.ok) throw new Error(compiled.errors.join('; '));
  const result = loadCase(compiled.case);
  if (!result.ok) throw new Error(result.errors.join('; '));
  return result.loaded;
};

const mask = (to: 'on' | 'off', seen: number): LearnerAction => ({ type: 'device', device: 'test_mask', to, seen });
const flow = (value: number): LearnerAction => ({ type: 'set', target: 'test_flow', value });
const preox = (...acts: ReturnType<typeof at>[]) => {
  const run = runSession({ pack: load().pack, learner: learner(...acts)(), maxSec: 70 });
  return run.archive.snapshot.actions.find((a) => a.actionId === 'preoxygenate')?.status;
};

describe('a case file with devices', () => {
  it('lays a library’s devices into the case, and compiles them into the pack', () => {
    const { pack } = load();
    expect(Object.keys(pack.devices ?? {})).toEqual(['test_mask', 'test_tube']);
    expect(pack.devices?.test_tube.start).toBe('on');
  });

  it('sends a station the words of each, and not the state it starts in', () => {
    const { pack, layout } = load();
    const view = learnerViewSchema.parse(JSON.parse(JSON.stringify(learnerView(pack, layout))));
    expect(view.devices).toEqual([
      { id: 'test_mask', label: 'Test mask', off: 'Off', on: 'On', putOn: 'Apply test mask', takeOff: 'Remove test mask' },
      { id: 'test_tube', label: 'Test tube', off: 'Out', on: 'In place', putOn: 'Place test tube', takeOff: 'Remove test tube' },
    ]);
  });

  it('refuses a criterion on a device the case does not have', () => {
    const compiled = compileCase({ ...CASE, actions: { preoxygenate: { done: { device: 'test_lma', is: 'on' } } } }, scenario, { library: LIBRARY });
    expect(compiled.ok ? '' : compiled.errors.join('\n')).toContain('"test_lma" is not one of the case\'s devices');
  });

  it('reads a device criterion in plain words', () => {
    const assembled = assembleCase(CASE, LIBRARY);
    if (!assembled.ok) throw new Error(assembled.errors.join('; '));
    expect(inWords({ device: 'test_tube', is: 'on' }, assembled.file, scenario)).toBe('Test tube is in place');
    expect(inWords({ device: 'test_mask', is: 'off' }, assembled.file, scenario)).toBe('Test mask is off');
  });
});

describe('a criterion on a device and a control together', () => {
  it('is met with the mask first and the flow after', () => {
    expect(preox(at(5, mask('on', 0)), at(10, flow(6)))).toBe('done');
  });

  it('is met with the flow first and the mask after', () => {
    expect(preox(at(5, flow(6)), at(10, mask('on', 0)))).toBe('done');
  });

  it('is not met by the mask alone, or by the flow alone', () => {
    expect(preox(at(5, mask('on', 0)))).not.toBe('done');
    expect(preox(at(5, flow(6)))).not.toBe('done');
  });

  it('is not met when the mask came off before the flow came on', () => {
    expect(preox(at(5, mask('on', 0)), at(8, mask('off', 1)), at(10, flow(6)))).not.toBe('done');
  });
});

describe('a case file with no devices', () => {
  const plain = { ...CASE, use: ['made-up/machine'], actions: {} };

  it('is assembled, compiled and sent as it always was: no key for them anywhere', () => {
    const assembled = assembleCase(plain, LIBRARY);
    if (!assembled.ok) throw new Error(assembled.errors.join('; '));
    expect('devices' in assembled.file).toBe(false);
    const { pack, layout } = load(plain);
    expect('devices' in pack).toBe(false);
    expect('devices' in learnerView(pack, layout)).toBe(false);
  });
});
