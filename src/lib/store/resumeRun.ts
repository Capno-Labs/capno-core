import type { Scenario } from '../engine/types';
import { hostedCaseFor, type BuiltInCase } from '../rules/builtin';
import type { RulesLevel } from '../rules/protocol';
import { readKeptRun, scenarioPrint, type KeptRun } from './keptRun';

/**
 * The run this tab left unfinished for this scenario, if it can be brought
 * back: the scenario still has the same case, in the same version, that
 * the run was started with, and still says what it said then. What comes back is what `loadScenario` takes
 * as its `rules`.
 */
export function resumable(
  scenario: Scenario,
): (BuiltInCase & { level: RulesLevel; resume: KeptRun }) | null {
  const kept = readKeptRun();
  if (!kept || kept.scenarioId !== scenario.id) return null;
  const shipped = hostedCaseFor(scenario);
  if (!shipped || shipped.pack.id !== kept.packId || shipped.pack.version !== kept.packVersion) return null;
  if (kept.scenarioPrint !== undefined && kept.scenarioPrint !== scenarioPrint(scenario)) return null;
  // The level it stands at comes back with its inputs; this one is not used.
  return { ...shipped, level: 'automatic', resume: kept };
}
