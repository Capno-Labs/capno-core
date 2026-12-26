import type { Cue, ExpectedAction, Phase, Scenario, ScenarioEvent } from '../engine/types';
import { phaseStartedBy } from './script';

/** One event of the case, with what is said around it and what is watched for. */
export interface SheetRow {
  event: ScenarioEvent;
  /** The script's lines that lead up to it, and its own. */
  lines: Cue[];
  /** The expected actions it is linked to. */
  actions: ExpectedAction[];
}

/** A phase of the sheet. The last one can have none: what belongs to no phase. */
export interface SheetPart {
  phase: Phase | undefined;
  rows: SheetRow[];
  /** The phase's lines that lead up to no event. */
  lines: Cue[];
  /** The phase's expected actions that no event is linked to. */
  actions: ExpectedAction[];
}

/**
 * The case as a run sheet: every phase, in it every event in the order its
 * author wrote them, and beside each what is to be said and watched for.
 * It says nothing of where the run has got to (`nowView`) and nothing about
 * what is next (`nextUnfiredEvent`).
 *
 * An event is in the phase its author gave it; with none, in the one whose
 * script or start fires it. A line of a phase's script goes with the event
 * the script fires after it; an "if" line that names an event goes with
 * that one. Every event and every expected action is somewhere on it.
 */
export function runSheet(
  scenario: Pick<Scenario, 'phases' | 'expectedActions' | 'anytime'>,
  /** The run's own list: with what was added during it. */
  events: readonly ScenarioEvent[],
): SheetPart[] {
  const { phases, expectedActions } = scenario;
  const byId = new Map(expectedActions.map((a) => [a.id, a]));
  const rows = new Map<string, SheetRow>(
    events.map((event) => [
      event.id,
      { event, lines: [], actions: [...new Set(event.actionIds)].flatMap((id) => byId.get(id) ?? []) },
    ]),
  );
  const phaseOf = (event: ScenarioEvent): Phase | undefined =>
    phases.find((p) => p.id === event.phaseHint) ??
    phases.find((p) => p.script?.some((cue) => cue.eventId === event.id)) ??
    phaseStartedBy(phases, event.id);

  /** Gives each line to its event; returns those that lead up to none. */
  const deal = (script: readonly Cue[]): Cue[] => {
    let waiting: Cue[] = [];
    for (const cue of script) {
      const row = cue.eventId === undefined ? undefined : rows.get(cue.eventId);
      if (!row) waiting.push(cue);
      else if (cue.kind === 'sim') {
        row.lines.push(...waiting, cue);
        waiting = [];
      } else row.lines.push(cue);
    }
    return waiting;
  };

  const linked = new Set([...rows.values()].flatMap((row) => row.actions.map((a) => a.id)));
  const part = (phase: Phase | undefined, script: readonly Cue[]): SheetPart => ({
    phase,
    lines: deal(script),
    rows: events.filter((e) => phaseOf(e)?.id === phase?.id).map((e) => rows.get(e.id)!),
    actions: expectedActions.filter((a) => !linked.has(a.id) && phases.find((p) => p.id === a.phase)?.id === phase?.id),
  });
  const parts = phases.map((phase) => part(phase, phase.script ?? []));
  const loose = part(undefined, scenario.anytime ?? []);
  return loose.rows.length + loose.lines.length + loose.actions.length > 0 ? [...parts, loose] : parts;
}
