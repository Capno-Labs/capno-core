import type { Cue, ExpectedAction, Phase, Scenario, ScenarioEvent } from '../engine/types';
import { phaseStartedBy } from './script';

/** One event of the case, with what is said around it and what is watched for. */
export interface SheetRow {
  event: ScenarioEvent;
  /** Its phase's lines that lead up to it, and its own. */
  lines: Cue[];
  /** The expected actions it is linked to. */
  actions: ExpectedAction[];
}

/** A phase of the sheet. The last one can have none: what belongs to no phase. */
export interface SheetPart {
  phase: Phase | undefined;
  rows: SheetRow[];
  /** The part's lines that go with none of its rows. One can name an event
   *  that is in another part. */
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
 * script or start fires it. A line that names an event goes with it, and any
 * other with the event the script fires next. But a line never leaves the
 * phase it was written in: where that event is in another phase, or the
 * line is for any point, it stays with its own part's lines. Every event and every expected action is somewhere on it.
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

  /**
   * Gives a script's lines to the rows of its own part, in the order they
   * were written; returns those that go with none of them.
   */
  const deal = (script: readonly Cue[], own: readonly SheetRow[]): Cue[] => {
    const rowOf = (cue: Cue | undefined) => own.find((row) => row.event.id === cue?.eventId);
    return script.filter((cue, i) => {
      const row = rowOf(cue.eventId === undefined ? script.slice(i).find((c) => c.kind === 'sim') : cue);
      row?.lines.push(cue);
      return !row;
    });
  };

  const linked = new Set([...rows.values()].flatMap((row) => row.actions.map((a) => a.id)));
  const part = (phase: Phase | undefined, script: readonly Cue[]): SheetPart => {
    const own = events.filter((e) => phaseOf(e)?.id === phase?.id).map((e) => rows.get(e.id)!);
    return {
      phase,
      rows: own,
      lines: deal(script, own),
      actions: expectedActions.filter((a) => !linked.has(a.id) && phases.find((p) => p.id === a.phase)?.id === phase?.id),
    };
  };
  const parts = phases.map((phase) => part(phase, phase.script ?? []));
  const loose = part(undefined, scenario.anytime ?? []);
  return loose.rows.length + loose.lines.length + loose.actions.length > 0 ? [...parts, loose] : parts;
}
