import type { Scenario } from '../engine/types';
import { hostedCaseFor, type BuiltInCase } from '../rules/builtin';
import type { RulesLevel } from '../rules/protocol';
import { STEP_SEC } from '../rules/session';
import { getScenario } from '../scenarios';
import { RESUMED_NOTE } from './controllerStore';
import { readKeptRun, scenarioPrint, type KeptRun } from './keptRun';

/**
 * The run this tab left unfinished for this scenario, if it can be brought
 * back: the scenario still has the same case, in the same version, that
 * the run was started with, and still says what it said then. What comes back is what `loadScenario` takes
 * as its `rules`.
 */
export function resumable(
  scenario: Scenario,
  kept: KeptRun | null = readKeptRun(),
): (BuiltInCase & { level: RulesLevel; resume: KeptRun }) | null {
  if (!kept || kept.scenarioId !== scenario.id) return null;
  const shipped = hostedCaseFor(scenario);
  if (!shipped || shipped.pack.id !== kept.packId || shipped.pack.version !== kept.packVersion) return null;
  if (kept.scenarioPrint !== undefined && kept.scenarioPrint !== scenarioPrint(scenario)) return null;
  // The level it stands at comes back with its inputs; this one is not used.
  return { ...shipped, level: 'automatic', resume: kept };
}

/** Whether a page of this app could go on with a run: its case is still here,
 *  as it was when the run began. */
export function canGoOn(run: KeptRun): boolean {
  const scenario = getScenario(run.scenarioId);
  return scenario !== undefined && resumable(scenario, run) !== null;
}

/** A run this tab left unfinished that opening a session would put an end to. */
export interface LeftRun {
  scenario: Scenario;
  back: NonNullable<ReturnType<typeof resumable>>;
  /** Its clock has run; otherwise it was only prepared. */
  started: boolean;
  atSec: number;
}

/** Whether somebody did something to a session that has not started, beyond
 *  what comes with every one: how it is run, and the note of a reload. */
const prepared = (kept: KeptRun): boolean =>
  kept.inputLog.some((entry) => {
    if (!('override' in entry)) return true;
    const { override } = entry;
    if (override.type === 'set_rules') return false;
    if (override.type !== 'command') return true;
    const { command } = override;
    return !(
      command.name === 'set_auto_events' ||
      command.name === 'set_pre_brief' ||
      (command.name === 'add_note' && command.text === RESUMED_NOTE)
    );
  });

/**
 * What this tab left unfinished, if opening `scenario` would lose it: a run
 * of another scenario, or, where a fresh session is asked for (`fresh`, the
 * next learner's), one of this scenario too. A tab keeps one run. Null when
 * nothing would be lost, or nothing could be brought back.
 */
export function leftBehind(scenario: Scenario, fresh: boolean): LeftRun | null {
  const kept = readKeptRun();
  if (!kept || (kept.scenarioId === scenario.id && !fresh)) return null;
  const of = getScenario(kept.scenarioId);
  const back = of ? resumable(of) : null;
  if (!of || !back || !(kept.started || prepared(kept))) return null;
  return { scenario: of, back, started: kept.started, atSec: kept.steps * STEP_SEC };
}
