import { parsePack, type Pack } from '../session';
import { SCRIPTED_FIXTURE_PACK } from './fixture';

/**
 * Cases whose rules end them, for the tests of what an ending does while
 * the rules only suggest or decide nothing.
 *
 * Test fixtures, not teaching content: the amounts and times are for the
 * tests.
 */
const drug = (agent: string) => ({ action: 'drug', where: { agent } });

function parsed(raw: unknown): Pack {
  const result = parsePack(raw);
  if (!result.ok) throw new Error(result.errors.join('; '));
  return result.pack;
}

const BASE = {
  ...SCRIPTED_FIXTURE_PACK,
  autoEvents: false,
  formulary: {
    ...SCRIPTED_FIXTURE_PACK.formulary,
    crystalloid: { label: 'Crystalloid', class: 'fluid', unit: 'mL' },
  },
};

/** Ends as treated on ephedrine, or as its time having run at 30 s. A fluid
 *  is marked, moves the case on and has the patient speak. */
export const ENDING_PACK = parsed({
  ...BASE,
  id: 'test-ending-carried',
  director: {
    transitions: [{ from: 'preinduction', to: 'induction', when: { action: 'fluid' } }],
    detectors: [{ actionId: 'give-fluid-bolus', done: { action: 'fluid' } }],
    rules: [{ id: 'line', when: { action: 'fluid' }, do: [{ tell: 'I feel that' }] }],
    end: [
      { outcome: 'treated', when: drug('ephedrine') },
      { outcome: 'time', when: { fact: 'elapsedSec', gte: 30 } },
    ],
  },
});

/** Two endings under one word, each after its own count: the first once
 *  two seconds have run for five more, the second once ten have for one. */
export const SAME_WORD_PACK = parsed({
  ...BASE,
  id: 'test-ending-same-word',
  director: {
    detectors: [{ actionId: 'give-fluid-bolus', done: { action: 'fluid' } }],
    end: [
      { outcome: 'stable', when: { fact: 'elapsedSec', gte: 2, forSec: 5 } },
      { outcome: 'stable', when: { fact: 'elapsedSec', gte: 10, forSec: 1 } },
    ],
  },
});

/** By the clock alone: its time has run at three seconds, and the case
 *  moves on at five. */
export const TIMED_PACK = parsed({
  ...BASE,
  id: 'test-ending-timed',
  director: {
    transitions: [{ from: 'preinduction', to: 'induction', when: { fact: 'elapsedSec', gte: 5 } }],
    detectors: [{ actionId: 'give-fluid-bolus', done: { action: 'fluid' } }],
    end: [{ outcome: 'time', when: { fact: 'elapsedSec', gte: 3 } }],
  },
});

export const give = (item: string, amount: number, unit: string) => ({ type: 'give', item, amount, unit });
export const FLUID = give('crystalloid', 250, 'mL');
export const EPHEDRINE = give('ephedrine', 5, 'mg');
