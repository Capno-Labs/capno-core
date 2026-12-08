import type { Scenario } from '../engine';
import { compileCase, learnerView, learnerViewSchema, loadCase, type LearnerView } from './case';
import inductionHypotension from './cases/induction-hypotension.json';
import library from './cases/library.json';
import type { Pack } from './session';

/**
 * The rules the app ships for its own scenarios: what the faculty
 * controller offers to turn on before a run. A case here is data (a case
 * file and the library items it uses, in `cases/`), compiled when it is
 * first asked for.
 *
 * Every clinical number in `cases/` is the scenario's own or a published
 * source's, listed in docs/curriculum.md. A number no source gives is not
 * written here: the behaviour is left out and stays the instructor's.
 */
export const BUILT_IN_LIBRARY: Record<string, unknown> = library;

/** Each shipped case file, by the id of the scenario it is written for. */
export const BUILT_IN_CASES: Record<string, unknown> = {
  'induction-hypotension': inductionHypotension,
};

/** A shipped case, ready to run: its pack, and what a learner station is
 *  sent to draw itself (names, units and ranges). */
export interface BuiltInCase {
  pack: Pack;
  view: LearnerView;
}

/** What is wrong with a shipped case, if anything: for the tests. */
export function compileBuiltIn(scenario: Scenario): ({ ok: true } & BuiltInCase) | { ok: false; errors: string[] } {
  const file = BUILT_IN_CASES[scenario.id];
  if (!file) return { ok: false, errors: [`no case ships for "${scenario.id}"`] };
  const compiled = compileCase(file, scenario, { library: BUILT_IN_LIBRARY });
  if (!compiled.ok) return compiled;
  const loaded = loadCase(compiled.case);
  if (!loaded.ok) return loaded;
  const { pack, layout } = loaded.loaded;
  // Parsed as it will be sent: a key the view does not list is dropped here.
  return { ok: true, pack, view: learnerViewSchema.parse(learnerView(pack, layout)) };
}

const compiled = new Map<Scenario, BuiltInCase | null>();

/**
 * The rules a run of this scenario can turn on, if it has any. A case is
 * written for the bundled scenario's own ids and numbers, so a scenario
 * someone has edited gets its rules only while they still compile against
 * it; otherwise none are offered.
 */
export function caseFor(scenario: Scenario): BuiltInCase | null {
  if (!compiled.has(scenario)) {
    const built = compileBuiltIn(scenario);
    compiled.set(scenario, built.ok ? { pack: built.pack, view: built.view } : null);
  }
  return compiled.get(scenario) ?? null;
}
