import type { Scenario } from '../engine';
import { blankCase, compileCase, learnerView, learnerViewSchema, loadCase, withScriptLines, type LearnerView } from './case';
import inductionHypotension from './cases/induction-hypotension.json';
import library from './cases/library.json';
import { withStandardTray, type RulesHost } from './host';
import type { Pack } from './session';

/**
 * A scenario's rules, ready to run: what the faculty controller offers to
 * turn on before a run. They are the scenario's own (`scenario.rules`,
 * written in the editor) or, for a bundled scenario, the ones the app
 * ships for it. Either way a case is data (a case file and the library
 * items it uses, in `cases/`), compiled when it is first asked for.
 *
 * Every clinical number in `cases/` is the scenario's own or a published
 * source's, listed in docs/curriculum.md. A number no source gives is not
 * written here: the behaviour is left out and stays the instructor's.
 */
export const BUILT_IN_LIBRARY: Record<string, unknown> = library;

/** What a learner station is given on a case with no rules: the whole
 *  standard tray, every item of it recorded and nothing more. It is also
 *  the tray a new case's rules start with in the editor (`OPEN_HOST`). */
export const STATION_TRAY = ['shelves/standard', 'shelves/emergency', 'shelves/other', 'shelves/fluids', 'shelves/pumps'] as const;

/**
 * What an author is told of that tray on its card. Each of its shelves is
 * marked as dosed by hand in the library (`manualOnly`, `compile.ts`), and
 * the mark stays on a shelf a case restates; a shelf of a case's own is
 * not marked unless the case marks it. What a criterion can be written
 * from is the case file's, which the mark does not touch.
 */
export const STATION_TRAY_NOTE =
  'Learners set amounts with − and + on standard shelves, even if you rename a shelf or add a drug. To offer shortcuts, put the item only on a custom shelf. Grading choices stay the same.';

/** The app's own host for the editor's learner-station form (`host.ts`):
 *  its built-in library, on the scripted patient, with the standard tray. */
export const OPEN_HOST: RulesHost = { library: BUILT_IN_LIBRARY, standardTray: STATION_TRAY, standardTrayNote: STATION_TRAY_NOTE };

/** Each shipped case file, by the id of the scenario it is written for. */
export const BUILT_IN_CASES: Record<string, unknown> = {
  'induction-hypotension': inductionHypotension,
};

/** A case ready to run: its pack, and what a learner station is sent to
 *  draw itself (names, units and ranges, the strength of a bag or of
 *  something counted one at a time, a syringe's marking and the tray's
 *  shelves where the case has them, and the case's opening for learners
 *  when it has one). */
export interface BuiltInCase {
  pack: Pack;
  view: LearnerView;
}

/** The names a scenario's own rules take from the scenario. */
const namesFrom = (scenario: Scenario) => ({
  id: `${scenario.id}-rules`.slice(0, 64),
  version: scenario.version,
  patient: 'scripted',
});

/**
 * The case file for a scenario, if it has rules: its own (`scenario.rules`)
 * before the ones the app ships for it. Its own are a case file less the
 * names it takes from the scenario, and less the words of any line of the
 * scenario's script they tell the station: those are the script's, and are
 * put in here.
 */
export function caseFileFor(scenario: Scenario): unknown {
  // A script line the rules tell the station takes its words from the script (`withScriptLines`).
  if (scenario.rules !== undefined) return { ...namesFrom(scenario), ...withScriptLines(scenario.rules, scenario), scenario: scenario.id };
  return BUILT_IN_CASES[scenario.id];
}

/**
 * The rules the app ships for a scenario, as a scenario would carry them
 * (`scenario.rules`): for an editor to copy into a scenario so they can be
 * changed. Undefined when it ships none.
 */
export function shippedRulesFor(scenarioId: string): Record<string, unknown> | undefined {
  const file = BUILT_IN_CASES[scenarioId];
  if (typeof file !== 'object' || file === null) return undefined;
  const { id: _id, version: _version, scenario: _scenario, patient: _patient, ...rules } = file as Record<string, unknown>;
  return rules;
}

/**
 * A case's rules to begin with, as a scenario carries them
 * (`scenario.rules`): the app's standard tray on the learner station, the
 * scenario's own timed events at their own times, and the case ending at
 * its length. The tray is the same for every scenario, the one a case with
 * no rules is given, and every amount on it is set by hand
 * (`STATION_TRAY_NOTE`). The names a case file has
 * besides are the scenario's, and are not written in its rules.
 */
export function newRulesFor(scenario: Scenario): Record<string, unknown> {
  const { id: _id, version: _version, scenario: _scenario, patient: _patient, ...rules } = withStandardTray(OPEN_HOST, blankCase(scenario));
  return rules;
}

/** Compile a scenario's rules: the case, or what is wrong with them. */
export function compileRulesFor(scenario: Scenario): ({ ok: true } & BuiltInCase) | { ok: false; errors: string[] } {
  const file = caseFileFor(scenario);
  if (file === undefined) return { ok: false, errors: [`"${scenario.id}" has no rules`] };
  const compiled = compileCase(file, scenario, { library: BUILT_IN_LIBRARY });
  if (!compiled.ok) return compiled;
  const loaded = loadCase(compiled.case);
  if (!loaded.ok) return loaded;
  const { pack, layout } = loaded.loaded;
  // Parsed as it will be sent: a key the view does not list is dropped here.
  return { ok: true, pack, view: learnerViewSchema.parse(learnerView(pack, layout)) };
}

/** What is wrong with a shipped case, if anything: for the tests. */
export const compileBuiltIn = compileRulesFor;

const compiled = new WeakMap<Scenario, BuiltInCase | null>();

/**
 * The rules a run of this scenario can turn on, if it has any that
 * compile: its own, or the ones the app ships for it. A shipped case is
 * written for the bundled scenario's own ids and numbers, so a scenario
 * someone has edited gets it only while it still compiles against it.
 */
export function caseFor(scenario: Scenario): BuiltInCase | null {
  if (!compiled.has(scenario)) {
    const built = compileRulesFor(scenario);
    compiled.set(scenario, built.ok ? { pack: built.pack, view: built.view } : null);
  }
  return compiled.get(scenario) ?? null;
}

/** Raised whenever what is on that tray changes: a kept run and a saved
 *  record are put back only onto the tray they had. A test holds it to
 *  the library. */
export const STATION_TRAY_VERSION = 1;

const byHand = new WeakMap<Scenario, BuiltInCase | null>();

/**
 * A learner station for a scenario with no rules to turn on: the standard
 * tray and the call for help, no machine and no steps. Nothing in it acts
 * on the patient, marks an action or moves the case. The instructor does
 * all of that, as on any run by hand; what learners enter is written in
 * the record. Null for a scenario that has rules, whose station is the
 * case's own.
 *
 * It needs somebody at the controls, so it is offered on the faculty run
 * screen only: a room screen or a solo run asks `caseFor`.
 */
export function stationCaseFor(scenario: Scenario): BuiltInCase | null {
  if (!byHand.has(scenario)) byHand.set(scenario, caseFor(scenario) ? null : trayAlone(scenario));
  return byHand.get(scenario) ?? null;
}

function trayAlone(scenario: Scenario): BuiltInCase | null {
  const file = {
    id: `${scenario.id}-station`.slice(0, 64),
    version: String(STATION_TRAY_VERSION),
    scenario: scenario.id,
    patient: 'scripted',
    use: STATION_TRAY,
  };
  const built = compileCase(file, scenario, { library: BUILT_IN_LIBRARY });
  const loaded = built.ok ? loadCase(built.case) : built;
  if (!loaded.ok) return null;
  const { pack, layout } = loaded.loaded;
  return {
    pack: { ...pack, version: `${scenario.version.slice(0, 40)} tray ${STATION_TRAY_VERSION}`, byHand: true },
    view: learnerViewSchema.parse(learnerView(pack, layout)),
  };
}

/** What a run of this scenario that took a learner station ran as: its
 *  rules, or the tray alone. For putting a run or a record back. */
export const hostedCaseFor = (scenario: Scenario): BuiltInCase | null => caseFor(scenario) ?? stationCaseFor(scenario);
