import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserContext } from '@playwright/test';

/**
 * A FIXTURE for what goes on the patient and comes off again: no bundled
 * case has any such device, so this is a copy of the bundled scenario under
 * another name, carrying the rules the app ships for it with three made-up
 * devices. Their words say nothing clinical, nothing is marked by them and
 * none of it is something to teach from. It is put in the browser the way
 * the case editor saves a case (`src/lib/scenarios/customStore.ts`), and
 * is in no build of the app.
 */
const CASE = 'induction-hypotension';
const scenario = JSON.parse(readFileSync(join(__dirname, '..', 'src', 'scenarios', `${CASE}.json`), 'utf8')) as Record<string, unknown>;
const shipped = JSON.parse(readFileSync(join(__dirname, '..', 'src', 'lib', 'rules', 'cases', `${CASE}.json`), 'utf8')) as Record<string, unknown>;
// A scenario's own rules are a case file less the names it takes from the scenario.
const rules = Object.fromEntries(Object.entries(shipped).filter(([key]) => !['id', 'version', 'scenario', 'patient'].includes(key)));

export const DEVICES = {
  fixture_mask: { label: 'Fixture mask', off: 'Off', on: 'On', putOn: 'Apply fixture mask', takeOff: 'Remove fixture mask' },
  fixture_airway: { label: 'Fixture airway', off: 'Out', on: 'In place', putOn: 'Insert fixture airway', takeOff: 'Remove fixture airway' },
  fixture_tube: { label: 'Fixture tube', off: 'Out', on: 'In place', putOn: 'Place fixture tube', takeOff: 'Remove fixture tube' },
} as const;

/** A made-up thing to give whose name takes more than a line: not a
 *  medication, and its figures are arbitrary. */
export const LONG_NAME = 'Fixture name that is long enough to need a second line and then some 100 units/mL';
const medications = { fixture_long: { label: LONG_NAME, class: 'fixture', unit: 'mL', bag: { presets: [], step: 10 } } };

/** The case with every device off at the start. */
export const withDevices = { ...scenario, id: 'fixture-devices', title: 'Fixture: a case with devices', rules: { ...rules, devices: DEVICES, medications } };

/** The same, beginning with the last device already on. */
export const tubeInPlace = {
  ...scenario,
  id: 'fixture-devices-on',
  title: 'Fixture: a case that begins with a device on',
  rules: { ...rules, devices: { ...DEVICES, fixture_tube: { ...DEVICES.fixture_tube, start: 'on' } }, medications },
};

/** The same devices with the app's standard tray: its five shelves, as
 *  the library has them (`src/lib/rules/cases/library.json`). */
export const fullTray = {
  ...scenario,
  id: 'fixture-devices-tray',
  title: 'Fixture: devices and the standard tray',
  rules: {
    use: ['shelves/standard', 'shelves/emergency', 'shelves/other', 'shelves/fluids', 'shelves/pumps'],
    steps: { fixture_step: 'A fixture step' },
    ends: [{ outcome: 'time', when: { atScenarioEnd: true } }],
    devices: DEVICES,
  },
};

const SAVED = JSON.stringify(
  [withDevices, tubeInPlace, fullTray].map((s) => ({ id: s.id, versions: [{ savedAtIso: '2026-01-01T00:00:00.000Z', scenario: s }] })),
);

/** Put the cases in every page this browser opens. */
export async function saveDeviceCases(context: BrowserContext): Promise<void> {
  await context.addInitScript((saved) => {
    // A new window is a blank page first, and a blank page has no storage.
    try {
      localStorage.setItem('capno:custom-scenarios:v1', saved);
    } catch {
      return;
    }
  }, SAVED);
}

/** The windows the layout is checked in: a tablet on its side at its
 *  shortest and at its usual height, a laptop, and a phone. */
/** Those of them where the panels stand side by side and keep their places. */
export const BENCHES = [
  { name: 'a tablet on its side, 1024 by 640', width: 1024, height: 640 },
  { name: 'a tablet on its side, 1024 by 768', width: 1024, height: 768 },
  { name: 'a laptop, 1366 by 768', width: 1366, height: 768 },
] as const;

export const WINDOWS = [
  { name: 'a tablet on its side, 1024 by 640', width: 1024, height: 640 },
  { name: 'a tablet on its side, 1024 by 768', width: 1024, height: 768 },
  { name: 'a laptop, 1366 by 768', width: 1366, height: 768 },
  { name: 'a phone, 390 by 844', width: 390, height: 844 },
] as const;
