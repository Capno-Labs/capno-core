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

/**
 * How a run's events stand for its instructor as the run is now: what the
 * running case says of itself, asked again whenever the screen is drawn,
 * because it changes with the rules' level and as rules are used. A case
 * run by hand has nothing in any of them (`NO_STANDING`). Never kept in a
 * record, and never sent to a learner's screen.
 */
export interface EventStanding {
  /** Events this run's patient will not take from anyone: each sets a
   *  number the patient works out for itself. The same for the whole run. */
  refused: readonly string[];
  /** What the case's rules do with an event when its condition is met. */
  does: 'fires' | 'offers' | 'nothing';
  /** Events a rule of the case may still fire, or offer, as the run stands.
   *  Empty while the rules decide nothing. Not a promise: a condition may
   *  never be met. */
  byCase: readonly string[];
  /** Events the case is offering at this moment: accepted or passed over
   *  where the offer is, and nowhere else. */
  offered: readonly string[];
  /** The vital signs this run's patient works out for itself: no screen
   *  prints one as what an event will set, because no event sets it. */
  computed: readonly string[];
  /** The case's own versions of the scenario's events: the id of each to
   *  the id of the event it is a version of, as its author linked them.
   *  Empty for a case with none, and for one compiled before the link was kept. */
  copies: Readonly<Record<string, string>>;
}

export const NO_STANDING: EventStanding = { refused: [], does: 'nothing', byCase: [], offered: [], computed: [], copies: {} };

/**
 * The events an instructor's screen draws as one with the case's own
 * version: each event the patient will not take that the case has a version
 * of, to that version's id. The one row stands where the scenario's event
 * stood, with its lines, and is the version's to fire and to mark by. Only
 * by the link the case's author wrote, never by a name; where two versions
 * were made of one event, the first in the run's list. An event the patient
 * does take is never drawn so: it and its version can both happen.
 */
export function drawnAs(events: readonly Pick<ScenarioEvent, 'id'>[], standing: EventStanding = NO_STANDING): ReadonlyMap<string, string> {
  const here = new Set(events.map((e) => e.id));
  const drawn = new Map<string, string>();
  for (const { id } of events) {
    const of = standing.copies[id];
    if (of === undefined || !here.has(of) || drawn.has(of)) continue;
    if (standing.refused.includes(of) && !standing.refused.includes(id)) drawn.set(of, id);
  }
  return drawn;
}

/**
 * The run's events in the order an instructor's screen goes through them:
 * the author's order, but with each version that is drawn in a scenario
 * event's place (`drawnAs`) standing right after that event and not where
 * the case's file added it, at the end. Next, Fire, the N key, Now, the
 * event list and the run sheet all go by this one order, so none comes to
 * an event another has not. Nothing is added or left out, and the engine's
 * own list and the record are as they were. With no such pair it is the
 * list it was given.
 */
export function inScriptOrder<E extends Pick<ScenarioEvent, 'id'>>(events: readonly E[], standing: EventStanding = NO_STANDING): readonly E[] {
  const drawn = drawnAs(events, standing);
  if (drawn.size === 0) return events;
  const byId = new Map(events.map((e) => [e.id, e]));
  const moved = new Set(drawn.values());
  return events.flatMap((e) => {
    if (moved.has(e.id)) return [];
    const version = byId.get(drawn.get(e.id) ?? '');
    return version ? [e, version] : [e];
  });
}

/**
 * Whose an event is to start. `you`: the instructor's, as every event of a
 * case run by hand is. `case`: a rule of the case fires it. `suggests`: the
 * case offers it, or is offering it. `patient`: nobody's, because the
 * patient works the change out itself and takes no such event.
 */
export type EventHand = 'you' | 'case' | 'suggests' | 'patient';

/**
 * The one place every instructor's screen asks whose an event is: the run
 * sheet, Now, the event list, the script, the Next bar, Fire and the N key.
 * By the event's id alone, never by its name.
 */
export function eventHand(eventId: string, standing: EventStanding = NO_STANDING): EventHand {
  if (standing.refused.includes(eventId)) return 'patient';
  if (standing.offered.includes(eventId)) return 'suggests';
  if (standing.byCase.includes(eventId)) return standing.does === 'offers' ? 'suggests' : 'case';
  return 'you';
}

/**
 * How an instructor's screen lets an event be started as the run stands.
 * `fire`: the instructor's own, by its usual control. `now`: the case's,
 * so by no control of its own, but it can be fired early on purpose from
 * inside its row ("Fire now"). `offer`: the case is offering it at this
 * moment, and it is answered where the offer is; no screen shows a second
 * button beside that. `none`: the patient takes no such event, so nothing
 * anywhere offers it.
 */
export type FireWay = 'fire' | 'now' | 'offer' | 'none';

export function fireWay(eventId: string, standing: EventStanding = NO_STANDING): FireWay {
  const hand = eventHand(eventId, standing);
  if (hand === 'you') return 'fire';
  if (hand === 'patient') return 'none';
  return standing.offered.includes(eventId) ? 'offer' : 'now';
}

/**
 * An event as a screen may print what it sets: nothing for one the patient
 * will not take (it never happens), and otherwise without the numbers the
 * patient works out for itself, which no event writes on this run.
 */
export function asPrinted<E extends Pick<ScenarioEvent, 'id' | 'effects'>>(event: E, standing: EventStanding = NO_STANDING): E {
  if (standing.refused.includes(event.id)) return { ...event, effects: [], releasesResults: undefined } as E;
  if (standing.computed.length === 0) return event;
  return {
    ...event,
    effects: event.effects.map((effect) =>
      effect.vitals === undefined
        ? effect
        : { ...effect, vitals: Object.fromEntries(Object.entries(effect.vitals).filter(([key]) => !standing.computed.includes(key))) },
    ),
  } as E;
}

/** The events that are not the instructor's to start as the run stands:
 *  never the next event by themselves, and never under the N key. */
export function notYours(standing: EventStanding = NO_STANDING): ReadonlySet<string> {
  return new Set([...standing.refused, ...standing.byCase, ...standing.offered]);
}

/** `optional`, and what the patient will not take: the events that are
 *  never the case's last, because one is fired only by choice and the
 *  other cannot happen. */
export function withRefused(optional: ReadonlySet<string>, standing: EventStanding = NO_STANDING): ReadonlySet<string> {
  return standing.refused.length === 0 ? optional : new Set([...optional, ...standing.refused]);
}

/** The last event its author wrote that is not optional: once it has fired, nothing is next. */
export function finalEventId(
  scenario: { readonly events: readonly Pick<ScenarioEvent, 'id'>[] },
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
  /**
   * On a run whose case acts for itself: the event the case's own course
   * comes to next, when that is not the instructor's to start (a rule of
   * the case fires or offers it). For a line that says so, to read. Not a
   * promise that it comes. Undefined when the next event in the case's
   * course is the instructor's own, and on a case run by hand.
   */
  awaited: ScenarioEvent | undefined;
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
 * What the learners should be doing follows the case's own course, not
 * what is under Fire. On a run whose case acts for itself the instructor's
 * next event can lie phases ahead (the case's own events before it are
 * not under Fire): that event is `next`, and decides nothing here. The
 * lists and the lines go by the next event in the case's course, whoever
 * starts it (`awaited` when it is the case's). On a case run by hand, and
 * while the rules decide nothing, the two are one event.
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
  listed: readonly ScenarioEvent[],
  /** In the order they fired. */
  firedIds: readonly string[],
  selectedPhaseId: string,
  pinnedId?: string | null,
  optional: ReadonlySet<string> = optionalEventIds(scenario),
  soonCount = 3,
  /** Whose each event is as the run stands. What is not the instructor's
   *  to start is never next and never among the choices. The case's last
   *  event is the last that can happen at all, whoever starts it: once it
   *  has fired nothing is next, as on a case run by hand. */
  standing: EventStanding = NO_STANDING,
): NowView {
  const { phases, expectedActions } = scenario;
  // One order for everything below: a version stands where its event stood.
  const events = inScriptOrder(listed, standing);
  const drawn = drawnAs(listed, standing);
  const standsFor = new Map([...drawn].map(([of, version]) => [version, of]));
  const fired = new Set(firedIds);
  const held = notYours(standing);
  const passed = held.size === 0 ? optional : new Set([...optional, ...held]);
  const finalId = finalEventId({ events: inScriptOrder(scenario.events, standing) }, withRefused(optional, standing));
  const next = nextUnfiredEvent(events, fired, finalId, pinnedId, passed);
  const latest = events.find((e) => e.id === firedIds[firedIds.length - 1]);
  const reached = flowProgressPhaseIndex(phases, selectedPhaseId, events, fired);
  const phaseOf = (id: string | undefined) => (id === undefined ? -1 : phases.findIndex((p) => p.id === id));
  // Where the case's own course goes next: the first event still to come
  // that can happen, whoever starts it. With nothing held it is `next`
  // itself, a pin included, as it always was.
  const canHappen = withRefused(optional, standing);
  const coming = held.size === 0 ? next : nextUnfiredEvent(events, fired, finalId, undefined, canHappen);
  const awaited = coming !== undefined && held.has(coming.id) ? coming : undefined;
  const nextPhaseIndex = phaseOf(coming?.phaseHint);

  const byId = new Map(expectedActions.map((a) => [a.id, a]));
  const linked = (list: readonly (ScenarioEvent | undefined)[]) =>
    list.flatMap((e) => e?.actionIds ?? []).flatMap((id) => byId.get(id) ?? []);
  const taken = new Set<string>();
  const take = (actions: readonly ExpectedAction[]) =>
    actions.filter((a) => !taken.has(a.id) && taken.add(a.id) !== undefined);

  const now = [
    ...take(linked([latest, coming])),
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
    ...nextScript.slice(0, Math.max(0, nextScript.findIndex((cue) => cue.eventId === (standsFor.get(coming?.id ?? '') ?? coming?.id)))),
    ...(scenario.anytime ?? []),
  ].filter((cue) => cue.kind !== 'sim');

  const over = finalId !== undefined && fired.has(finalId);
  const unfired = events.filter((e) => !fired.has(e.id) && e.id !== next?.id);
  const choices = unfired.filter((e) => optional.has(e.id) && !held.has(e.id));
  const waiting = over ? [] : unfired.filter((e) => !passed.has(e.id));
  // A pinned event is out of its place: what follows is still the author's order.
  return { phase: phases[reached], latest, next, awaited, choices, soon: waiting.slice(0, soonCount), now, earlier, ahead, lines };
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
