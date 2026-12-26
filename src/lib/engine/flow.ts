import type { Cue, ExpectedAction, Phase, Scenario, ScenarioEvent, SimSnapshot } from './types';

/**
 * The session's pacing budget in seconds: the authored hard slot budget when
 * present, otherwise the library's run-time estimate — resolved here once so
 * every pacing display agrees (maintainer decision: the estimate is a useful
 * default pace signal, the authored budget is the override).
 */
export function sessionBudgetSec(scenario: Scenario): number {
  return scenario.targetDurationSec ?? scenario.estimatedMinutes * 60;
}

/** Where a clock stands against its time budget. */
export interface Pace {
  budgetSec: number;
  /** Time left; 0 once over. */
  remainingSec: number;
  /** Time past the budget; 0 until over. */
  overBySec: number;
  /** `low` = inside the last tenth of the budget; `over` = past it. */
  state: 'ok' | 'low' | 'over';
}

/** Pace of `elapsedSec` against `budgetSec`. Display only — never drives the engine. */
export function paceAgainst(elapsedSec: number, budgetSec: number): Pace {
  const remaining = budgetSec - elapsedSec;
  return {
    budgetSec,
    remainingSec: Math.max(0, remaining),
    overBySec: Math.max(0, -remaining),
    state: remaining < 0 ? 'over' : remaining <= budgetSec * 0.1 ? 'low' : 'ok',
  };
}

/** The whole session against its budget (see sessionBudgetSec). */
export function sessionPace(scenario: Scenario, elapsedSec: number): Pace {
  return paceAgainst(elapsedSec, sessionBudgetSec(scenario));
}

/**
 * Time spent in the current phase, and its pace when the phase has an
 * authored `targetDurationSec`. `phase` is undefined if the snapshot names a
 * phase the scenario does not have.
 */
export function phasePace(
  scenario: Scenario,
  snapshot: Pick<SimSnapshot, 'phaseId' | 'phaseChangedAtSec' | 'elapsedSec'>,
): { phase: Phase | undefined; elapsedInPhaseSec: number; pace: Pace | undefined } {
  const phase = scenario.phases.find((p) => p.id === snapshot.phaseId);
  const elapsedInPhaseSec = Math.max(0, snapshot.elapsedSec - (snapshot.phaseChangedAtSec ?? 0));
  return {
    phase,
    elapsedInPhaseSec,
    pace:
      phase?.targetDurationSec !== undefined
        ? paceAgainst(elapsedInPhaseSec, phase.targetDurationSec)
        : undefined,
  };
}

/** The phase after `currentId` in author order, if there is one. */
export function nextPhase(phases: readonly Phase[], currentId: string): Phase | undefined {
  const i = phases.findIndex((p) => p.id === currentId);
  return i >= 0 ? phases[i + 1] : undefined;
}

const NO_IDS: ReadonlySet<string> = new Set();

/** What fires an event by itself: its timer, the start of a phase, or a case's rule. */
export type StartsBy = 'timer' | 'phase' | 'rule';

/**
 * What fires `event` by itself, if anything does. The first phase starts
 * nothing: a case begins in it, so nothing ever moves into it.
 * `ruleFired`: the events the case's rules can fire.
 */
export function startsBy(
  event: ScenarioEvent,
  phases: readonly Phase[],
  ruleFired: ReadonlySet<string> = NO_IDS,
): StartsBy | undefined {
  if (event.autoAtSec !== undefined) return 'timer';
  if (phases.some((p, i) => i > 0 && p.onEnter === event.id)) return 'phase';
  return ruleFired.has(event.id) ? 'rule' : undefined;
}

/**
 * The events the run screen never offers by itself: those their author marked
 * `optional`, less any that fires by itself. The field alone decides, never a
 * label or a category. `ruleFired`: the events this run's rules can fire.
 */
export function optionalEventIds(
  scenario: Pick<Scenario, 'phases' | 'events'>,
  ruleFired: ReadonlySet<string> = NO_IDS,
): ReadonlySet<string> {
  return new Set(
    scenario.events
      .filter((e) => e.optional === true && startsBy(e, scenario.phases, ruleFired) === undefined)
      .map((e) => e.id),
  );
}

/** Events marked `optional` that fire by themselves all the same, and how: they are not optional. */
export function optionalConflicts(
  scenario: Pick<Scenario, 'phases' | 'events'>,
  ruleFired: ReadonlySet<string> = NO_IDS,
): { event: ScenarioEvent; by: StartsBy }[] {
  return scenario.events.flatMap((event) => {
    const by = event.optional === true ? startsBy(event, scenario.phases, ruleFired) : undefined;
    return by === undefined ? [] : [{ event, by }];
  });
}

/** The last event its author wrote that is not optional: once it has fired, nothing is next. */
export function finalEventId(
  scenario: Pick<Scenario, 'events'>,
  optional: ReadonlySet<string>,
): string | undefined {
  return scenario.events.findLast((e) => !optional.has(e.id))?.id;
}

/**
 * The next event the instructor is expected to fire: the first unfired event
 * in author order (scenario authors write events in narrative order) that is
 * not `optional`. Shared
 * by the run screen's "Next up" highlight and its next-event hotkey so the
 * key always fires exactly what the highlight shows.
 *
 * Once the case's last event has fired (`finalId`, see `finalEventId`) there is none: what is still unfired was passed over, often a
 * complication left out on purpose, and one press after the recovery must
 * not start it. Those events are fired by choosing them.
 *
 * In a case of optional events only, nothing is next by itself: not one
 * added during the run either.
 *
 * A pinned id (the instructor's "make next" override) wins while that event
 * is unfired — pacing can be re-ordered without moving cards. A pin on a
 * fired or unknown event is inert: author order resumes automatically.
 */
export function nextUnfiredEvent(
  events: readonly ScenarioEvent[],
  firedIds: ReadonlySet<string> | readonly string[],
  finalId: string | undefined,
  pinnedId?: string | null,
  optional: ReadonlySet<string> = NO_IDS,
): ScenarioEvent | undefined {
  const fired = firedIds instanceof Set ? firedIds : new Set(firedIds);
  if (pinnedId != null && !fired.has(pinnedId)) {
    const pinned = events.find((e) => e.id === pinnedId);
    if (pinned) return pinned;
  }
  if (finalId === undefined ? optional.size > 0 : fired.has(finalId)) return undefined;
  return events.find((e) => !fired.has(e.id) && !optional.has(e.id));
}

/**
 * An id for an event added live during a session: the smallest unused
 * `adhoc-N`. Keeps the lowercase a-z0-9_- id convention and can never
 * collide with authored ids already in the list.
 */
export function adhocEventId(events: readonly ScenarioEvent[]): string {
  const taken = new Set(events.map((e) => e.id));
  let n = 1;
  while (taken.has(`adhoc-${n}`)) n += 1;
  return `adhoc-${n}`;
}

/**
 * How the run screen's Flow rail draws one event:
 * - `done`: fired, and none of its linked actions is still waiting for a
 *   mark — it collapses to one line.
 * - `watching`: fired, with linked actions still to mark — the learners'
 *   response to it is what faculty are looking for right now.
 * - `next`: the event the highlight and the N key point at.
 * - `upcoming`: everything else, one line each.
 *
 * `pendingActions` counts the linked actions the rail is showing (so under
 * "Critical only" a fired event with only non-critical actions left is done).
 */
export type FlowCardState = 'done' | 'watching' | 'next' | 'upcoming';

export function flowCardState(input: {
  fired: boolean;
  isNext: boolean;
  pendingActions: number;
}): FlowCardState {
  if (!input.fired) return input.isNext ? 'next' : 'upcoming';
  return input.pendingActions > 0 ? 'watching' : 'done';
}

/**
 * The label to show for an event's `phaseHint`: the phase's label, or the
 * raw hint when no phase has that id (the hint is free text in the schema).
 */
export function phaseHintLabel(
  phases: readonly Phase[],
  phaseHint: string | undefined,
): string | undefined {
  if (phaseHint === undefined) return undefined;
  return phases.find((p) => p.id === phaseHint)?.label ?? phaseHint;
}

/**
 * How far the case has got, as an index into `phases`: the furthest of the
 * phase the instructor has selected, the phase of any fired event, and the
 * phase of the next event. Phases only advance when the instructor presses
 * the stepper, so the selected phase alone can lag the events — this keeps
 * phase-scoped prompts (the rail's "Also watch for" groups) in step with
 * what has actually happened. -1 when nothing resolves to a phase.
 */
export function flowProgressPhaseIndex(
  phases: readonly Phase[],
  currentPhaseId: string,
  events: readonly ScenarioEvent[],
  firedIds: ReadonlySet<string> | readonly string[],
  next?: ScenarioEvent,
): number {
  const fired = firedIds instanceof Set ? firedIds : new Set(firedIds);
  const indexOf = (id: string | undefined) =>
    id === undefined ? -1 : phases.findIndex((p) => p.id === id);
  let progress = Math.max(indexOf(currentPhaseId), indexOf(next?.phaseHint));
  for (const ev of events) {
    if (fired.has(ev.id)) progress = Math.max(progress, indexOf(ev.phaseHint));
  }
  return progress;
}

/** What the run screen's Now view is about at this moment (see `nowView`). */
export interface NowView {
  /** The furthest phase the case has reached; undefined when none resolves. */
  phase: Phase | undefined;
  /** The event that fired last. */
  latest: ScenarioEvent | undefined;
  /** The event "Next" points at, the one the N key fires. None once the case's last has fired. */
  next: ScenarioEvent | undefined;
  /** The optional events not fired yet, in author order, all of them: any may come before the next one. */
  choices: ScenarioEvent[];
  /** The other unfired events after the next, in author order. None once the case's last has fired: what was passed over is in the event list. */
  soon: ScenarioEvent[];
  /** What the learners should be doing now, what matters most first. */
  now: ExpectedAction[];
  /** What earlier phases and events asked of them. */
  earlier: ExpectedAction[];
  /** What they may already go on to: the next phase that asks anything of them. */
  ahead: ExpectedAction[];
  /** The script's lines to say or do now, those for any time last. */
  lines: Cue[];
}

/**
 * Where the case is, worked out from the events that have fired and not
 * from the phase button alone: phases move only when the instructor (or a
 * rule) moves them, so the button can lag the case. The phase reached is
 * the furthest of the one selected and those of the fired events.
 *
 * `now` holds, once each and in this order: the actions of the event that
 * fired last; those of the next event (many events are the patient's
 * response to a treatment, so the learners act before it fires); those of
 * the phase reached; those of the next event's phase; and those with no
 * phase. `earlier` is what is left of the phases passed and of the events
 * fired. `ahead` is the first phase after it that has actions left: a
 * case often has more ways to get worse, some of them optional, between
 * the crisis and the event that answers its treatment, and learners who
 * treat it at once must find their treatment here. What is later still is
 * in none of them. Whether an action has been marked is not looked at
 * here: the lists do not change under a mark.
 *
 * `lines` are what the script has to say, do, or do if, in the phase
 * reached; and where the next event opens a later phase, that phase's
 * lines that come before it.
 */
export function nowView(
  scenario: Pick<Scenario, 'phases' | 'events' | 'expectedActions' | 'anytime'>,
  events: readonly ScenarioEvent[],
  /** In the order they fired. */
  firedIds: readonly string[],
  selectedPhaseId: string,
  pinnedId?: string | null,
  optional: ReadonlySet<string> = optionalEventIds(scenario),
  soonCount = 3,
): NowView {
  const { phases, expectedActions } = scenario;
  const fired = new Set(firedIds);
  const finalId = finalEventId(scenario, optional);
  const next = nextUnfiredEvent(events, fired, finalId, pinnedId, optional);
  const latest = events.find((e) => e.id === firedIds[firedIds.length - 1]);
  const reached = flowProgressPhaseIndex(phases, selectedPhaseId, events, fired);
  const phaseOf = (id: string | undefined) => (id === undefined ? -1 : phases.findIndex((p) => p.id === id));
  const nextPhaseIndex = phaseOf(next?.phaseHint);

  const byId = new Map(expectedActions.map((a) => [a.id, a]));
  const linked = (list: readonly (ScenarioEvent | undefined)[]) =>
    list.flatMap((e) => e?.actionIds ?? []).flatMap((id) => byId.get(id) ?? []);
  const taken = new Set<string>();
  const take = (actions: readonly ExpectedAction[]) =>
    actions.filter((a) => !taken.has(a.id) && taken.add(a.id) !== undefined);

  const now = [
    ...take(linked([latest, next])),
    ...take(expectedActions.filter((a) => reached >= 0 && phaseOf(a.phase) === reached)),
    ...take(expectedActions.filter((a) => nextPhaseIndex >= 0 && phaseOf(a.phase) === nextPhaseIndex)),
    ...take(expectedActions.filter((a) => phaseOf(a.phase) === -1)),
  ];
  const firedLinks = new Set(events.filter((e) => fired.has(e.id)).flatMap((e) => e.actionIds ?? []));
  const earlier = take(expectedActions.filter((a) => phaseOf(a.phase) < reached || firedLinks.has(a.id)));

  // From the phase reached and not from the next event's: that event may be
  // a turn for the worse that skips the phase the treatment is in.
  const aheadPhase = phases.find(
    (p, i) => i > reached && expectedActions.some((a) => a.phase === p.id && !taken.has(a.id)),
  );
  const ahead = take(expectedActions.filter((a) => aheadPhase !== undefined && a.phase === aheadPhase.id));

  const nextScript = nextPhaseIndex > reached ? (phases[nextPhaseIndex].script ?? []) : [];
  const lines = [
    ...(phases[reached]?.script ?? []),
    ...nextScript.slice(0, Math.max(0, nextScript.findIndex((cue) => cue.eventId === next?.id))),
    ...(scenario.anytime ?? []),
  ].filter((cue) => cue.kind !== 'sim');

  const over = finalId !== undefined && fired.has(finalId);
  const unfired = events.filter((e) => !fired.has(e.id) && e.id !== next?.id);
  const choices = unfired.filter((e) => optional.has(e.id));
  const waiting = over ? [] : unfired.filter((e) => !optional.has(e.id));
  // A pinned event is out of its place: what follows is still the author's order.
  return { phase: phases[reached], latest, next, choices, soon: waiting.slice(0, soonCount), now, earlier, ahead, lines };
}

/**
 * The fired events' ids, the one that fired last at the end: the engine
 * lists each where it first fired, and an event can be fired again. A
 * firing newer than the list (a run with rules publishes a moment after)
 * waits until the list has it.
 */
export function inFiringOrder(firedIds: readonly string[], firings: readonly { eventId: string }[]): readonly string[] {
  const last = firings.findLast((f) => firedIds.includes(f.eventId))?.eventId;
  return last === undefined ? firedIds : [...firedIds.filter((id) => id !== last), last];
}
