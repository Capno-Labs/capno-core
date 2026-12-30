import type { Cue, ExpectedAction, Phase, Scenario, ScenarioEvent } from '../engine/types';
import { phaseStartedBy } from './script';

/** One event of the case, with what is said around it and what is watched for. */
export interface SheetRow {
  event: ScenarioEvent;
  /** The scenario's event this row also stands for, where the row is the
   *  case's own version of it drawn in its place (`drawnAs`). */
  standsFor?: string;
  /** Its phase's lines that come before it and are not its own. */
  before: Cue[];
  /** Its phase's lines that lead up to it, and its own. One written between
   *  them can name another event. */
  lines: Cue[];
  /** The expected actions it is linked to. */
  actions: ExpectedAction[];
}

/** A phase of the sheet. The last one can have none: what belongs to no phase. */
export interface SheetPart {
  phase: Phase | undefined;
  rows: SheetRow[];
  /** The part's lines after its last row. */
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
 * part it was written in, nor its place there: a part's lines, read from
 * the top (each row's `before` and `lines`, then the part's `lines`), are
 * its script. Where a line cannot stand with its event for that, it stands
 * where it was written. Every event and every expected action is somewhere
 * on it.
 *
 * `drawn` (`drawnAs`): the events drawn as one with the case's own version
 * of them, each to that version's id. The one row is the version, in the
 * place the scenario's event has in the script, with that event's lines
 * and the expected actions of both, each once. There is then no row for
 * the scenario's event, and none for the version where it stood.
 */
export function runSheet(
  scenario: Pick<Scenario, 'phases' | 'expectedActions' | 'anytime'>,
  /** The run's own list: with what was added during it. */
  all: readonly ScenarioEvent[],
  drawnAsOne: ReadonlyMap<string, string> = new Map(),
): SheetPart[] {
  const { phases, expectedActions } = scenario;
  const byId = new Map(expectedActions.map((a) => [a.id, a]));
  const eventOf = new Map(all.map((e) => [e.id, e]));
  // Only a pair whose two events are both in the run: with either gone, each that is left is its own row.
  const drawn = new Map([...drawnAsOne].filter(([of, version]) => eventOf.has(of) && eventOf.has(version)));
  // The versions that stand in another's place are not listed where they stood.
  const stands = new Set(drawn.values());
  const events = all.filter((e) => !stands.has(e.id));
  const rows = new Map<string, SheetRow>(
    events.map((event) => {
      const version = eventOf.get(drawn.get(event.id) ?? '');
      const linked = [...new Set([...(event.actionIds ?? []), ...(version?.actionIds ?? [])])];
      return [
        event.id,
        {
          event: version ?? event,
          ...(version ? { standsFor: event.id } : {}),
          before: [],
          lines: [],
          actions: linked.flatMap((id) => byId.get(id) ?? []),
        },
      ];
    }),
  );
  /** The id a row answers to in the script: the scenario's event, where the row stands for one. */
  const idOf = (row: SheetRow) => row.standsFor ?? row.event.id;
  const phaseOf = (event: ScenarioEvent): Phase | undefined =>
    phases.find((p) => p.id === event.phaseHint) ??
    phases.find((p) => p.script?.some((cue) => cue.eventId === event.id)) ??
    phaseStartedBy(phases, event.id);

  /**
   * Gives a script's lines to the rows of its own part. As many as can be go
   * with their rows; the others stand between the rows, so that the part
   * read from the top is the script. Returns those after the last row.
   */
  const deal = (script: readonly Cue[], own: readonly SheetRow[]): Cue[] => {
    // The row each line would go with, by its place; -1 for none.
    const wants = script.map((cue, i) => {
      const from = cue.eventId === undefined ? script.slice(i).find((c) => c.kind === 'sim') : cue;
      return own.findIndex((row) => idOf(row) === from?.eventId);
    });
    // The longest run of lines whose rows come in the rows' own order; of two as long, the later one.
    let kept: number[] = [];
    const upTo: number[][] = [];
    wants.forEach((want, i) => {
      let best: number[] = [];
      if (want >= 0) {
        for (let j = 0; j < i; j++) if (wants[j] >= 0 && wants[j] <= want && upTo[j].length > best.length) best = upTo[j];
        best = [...best, i];
      }
      upTo.push(best);
      if (best.length > 0 && best.length >= kept.length) kept = best;
    });
    let last = -1;
    let between: Cue[] = [];
    script.forEach((cue, i) => {
      if (!kept.includes(i)) return void between.push(cue);
      const row = own[wants[i]];
      (wants[i] === last ? row.lines : row.before).push(...between);
      row.lines.push(cue);
      between = [];
      last = wants[i];
    });
    return between;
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
