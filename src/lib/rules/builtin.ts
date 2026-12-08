import type { Scenario } from '../engine';
import type { Pack } from './session';

/**
 * The rules the app ships for its own scenarios, by scenario id: what the
 * faculty controller offers to turn on before a run. None ships yet, so
 * the controller offers nothing and every run is faculty-run, as before.
 *
 * A scenario someone edited is no longer the one a shipped case was
 * written for: rules are offered only for the bundled scenario itself.
 */
const BUILT_IN: Record<string, (scenario: Scenario) => Pack | null> = {};

/** The rules a run of this scenario can turn on, if it has any. */
export function packFor(scenario: Scenario): Pack | null {
  return BUILT_IN[scenario.id]?.(scenario) ?? null;
}
