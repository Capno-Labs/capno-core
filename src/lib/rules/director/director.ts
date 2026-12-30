import type { ActionStatus, Scenario } from '../../engine';
import type { Cue, SessionMode } from '../protocol';
import type { ActionMatch, Comparison, Condition, Detector, DirectorSpec, RuleEffect, Scalar } from './schema';

/** What the physiology and the brain know right now, by dotted name. */
export type Facts = Readonly<Record<string, Scalar | undefined>>;

/** A learner action as the director sees it: its type plus flat fields
 *  (the brain adds derived ones, such as a drug's class). `saidAtSec` is set
 *  for a spoken action whose utterance is known: the moment the learner began
 *  to speak, which is the moment it counts from. */
export interface ObservedAction {
  type: string;
  atSec: number;
  saidAtSec?: number;
  [field: string]: Scalar | undefined;
}

/** When an action counts from. */
const countedAt = (a: ObservedAction): number => a.saidAtSec ?? a.atSec;

/**
 * A place in the order the learner's actions are judged in: by when each
 * counts from, and among those that count from the same moment (posted on
 * one step, or made of one utterance) by the order they arrived in. The
 * place lies just after the action that arrived `after`-th (from 0), or
 * before everything of that moment when `after` is -1.
 */
interface Place {
  sec: number;
  after: number;
}

/** Before anything the learner has done. */
const START: Place = { sec: 0, after: -1 };

/** An action with its number in the order the director was shown them. */
interface Seen {
  action: ObservedAction;
  arrived: number;
}

/** Everything the director can do to a session. The brain implements it on
 *  top of the engine, so the director itself touches nothing. */
export interface DirectorHost {
  phaseId(): string;
  setPhase(phaseId: string): void;
  /** `countedAtSec`: the moment the mark was judged from, when that was not
   *  the present: a spoken action's start, or, for a verdict kept under an
   *  instructor's mark and handed over as the mark is taken back, the
   *  moment it was reached. */
  markAction(actionId: string, status: Exclude<ActionStatus, 'pending'>, countedAtSec?: number): void;
  fireEvent(eventId: string): void;
  /** Whether a scenario event has fired in this session, whoever or
   *  whatever fired it. */
  fired(eventId: string): boolean;
  log(label: string): void;
  cue(cue: Cue): void;
  /** `speaker`: the member of the pack's cast the line is given to. */
  tell(say: string, speaker?: string): void;
  /** Tell the patient something has happened, by a name its kind knows. */
  signal(name: string, value?: number): void;
  /**
   * An ending's "when" holds. True when the case is ended by it: the rules
   * then do nothing more. `at`: its place in the case's list of endings.
   */
  end(outcome: string, at: number): boolean;
}

/**
 * When the rules stop for an ending. `carried`: when the case is ended by
 * one. `held`: the moment the "when" of one holds, whatever comes of it,
 * and endings under one word share one count of seconds. That is how it
 * was, and a session that ran so is put back so.
 */
export type EndingsRule = 'carried' | 'held';

type Resolved = Exclude<ActionStatus, 'pending'>;

interface DetectorState {
  /** When the window was seen to open: what its clock (`onTimeSec`,
   *  `lateSec`, the hints) runs from. */
  openedAtSec: number | null;
  /** Where the window judges the learner's actions from. */
  from: Place;
  /** The rules' own verdict, once they have reached one. An instructor's
   *  mark is not written here: see `overruled`. */
  resolved: Resolved | null;
  /** The moment the verdict was judged from: when the learner began to say
   *  what earned it, or else the moment the rules reached it. Null with no
   *  verdict, and for one given as the session ends. */
  judgedFromSec: number | null;
  /** The verdict has been handed to the session. */
  told: boolean;
  /**
   * An instructor's mark stands on the action. The rules go on judging it,
   * quietly: the window opens, its clocks run and a verdict is reached as
   * they would have been, and the session is told none of it until the
   * instructor takes the mark back (`handBack`).
   */
  overruled: boolean;
  /** The window opened while an instructor's mark stood: its opening event
   *  is still to be fired. */
  owesOpening: boolean;
  /** The hints whose time has come: said, or passed in silence while an
   *  instructor's mark stood. */
  hintsFired: Set<number>;
  /** For each hint that is for one situation and is in it: since when. */
  hintHeldSince: Map<number, number>;
  /** The window was found shut at an earlier evaluation and is only being
   *  held open for speech that began before it shut. */
  shutSeen: boolean;
}

function compare(value: Scalar | undefined, c: Comparison): boolean {
  if (value === undefined) return false;
  if (c.eq !== undefined && value !== c.eq) return false;
  const numeric = c.gt !== undefined || c.gte !== undefined || c.lt !== undefined || c.lte !== undefined;
  if (!numeric) return c.eq !== undefined;
  if (typeof value !== 'number') return false;
  if (c.gt !== undefined && !(value > c.gt)) return false;
  if (c.gte !== undefined && !(value >= c.gte)) return false;
  if (c.lt !== undefined && !(value < c.lt)) return false;
  if (c.lte !== undefined && !(value <= c.lte)) return false;
  return true;
}

function isComparison(clause: Scalar | Comparison): clause is Comparison {
  return typeof clause === 'object' && clause !== null;
}

/** Which hint tiers a mode shows: everything when guided, only the rescue
 *  tier in practice, nothing in an exam. */
function hintAllowed(mode: SessionMode, tier: number): boolean {
  if (mode === 'guided') return true;
  if (mode === 'practice') return tier >= 3;
  return false;
}

/** An expected action that is being waited for, and since when (session seconds). */
export interface OpenWindow {
  actionId: string;
  sinceSec: number;
}

/**
 * Runs a case with nobody driving it. Deterministic: its only inputs are the
 * actions it is shown and the facts and clock it is handed.
 */
export class Director {
  private readonly actions: ObservedAction[] = [];
  /** Actions seen since the last evaluation, for the reactions. */
  private readonly unanswered: ObservedAction[] = [];
  /** `actions` in the order they are judged in, kept until another is seen. */
  private ordered: Seen[] | null = null;
  private readonly detectors: { spec: Detector; state: DetectorState }[];
  /** When each `forSec` condition last became true (absent: not true now). */
  private readonly heldSince = new Map<string, number>();
  private readonly rulesFired = new Set<string>();
  private readonly ruleWasTrue = new Map<string, boolean>();
  private ended = false;

  constructor(
    private readonly spec: DirectorSpec,
    private readonly mode: SessionMode,
    private readonly host: DirectorHost,
    private readonly endings: EndingsRule = 'carried',
  ) {
    this.detectors = spec.detectors.map((d) => ({
      spec: d,
      state: {
        openedAtSec: null,
        from: START,
        resolved: null,
        judgedFromSec: null,
        told: false,
        overruled: false,
        owesOpening: false,
        hintsFired: new Set(),
        hintHeldSince: new Map(),
        shutSeen: false,
      },
    }));
  }

  observe(action: ObservedAction): void {
    this.actions.push(action);
    this.unanswered.push(action);
    this.ordered = null;
  }

  /**
   * Call once per simulation step, after the patient has advanced.
   * `pendingSinceSec` is when the oldest speech still being worked out began
   * (absent: none): a window is not closed on the learner while something
   * they said before the cut-off may yet turn out to be the action.
   */
  evaluate(facts: Facts, nowSec: number, pendingSinceSec?: number): void {
    if (this.ended) return;

    for (const t of this.spec.transitions) {
      if (t.from === this.host.phaseId() && this.test(t.when, facts, nowSec, START, `t:${t.from}>${t.to}`)) {
        this.host.setPhase(t.to);
      }
    }

    this.judge(facts, nowSec, pendingSinceSec);

    for (const action of this.unanswered.splice(0, this.unanswered.length)) {
      this.spec.reactions.forEach((reaction, i) => {
        if (reaction.modes && !reaction.modes.includes(this.mode)) return;
        if (!matches(action, reaction.on)) return;
        if (reaction.when && !this.test(reaction.when, facts, nowSec, START, `x${i}`)) return;
        for (const effect of reaction.do) this.apply(effect);
      });
    }

    for (const rule of this.spec.rules) {
      const now = this.test(rule.when, facts, nowSec, START, `r:${rule.id}`);
      const rose = now && !this.ruleWasTrue.get(rule.id);
      this.ruleWasTrue.set(rule.id, now);
      if (!rose) continue;
      if (rule.once && this.rulesFired.has(rule.id)) continue;
      if (rule.modes && !rule.modes.includes(this.mode)) continue;
      this.rulesFired.add(rule.id);
      for (const effect of rule.do) this.apply(effect);
    }

    if (this.endings === 'held') {
      for (const [at, e] of this.spec.end.entries()) {
        if (this.test(e.when, facts, nowSec, START, `e:${e.outcome}`)) {
          this.ended = true;
          this.host.end(e.outcome, at);
          return;
        }
      }
      return;
    }
    // Each ending by its place, so two under one word keep a count of
    // seconds each. An ending the host does not carry out (it was offered,
    // or passed over, or the rules decide nothing) leaves the rules going,
    // and the endings after it are still looked at.
    for (const [at, e] of this.spec.end.entries()) {
      if (this.test(e.when, facts, nowSec, START, `e${at}`) && this.host.end(e.outcome, at)) {
        this.ended = true;
        return;
      }
    }
  }

  /**
   * The scenario's events these rules may still fire as the run stands,
   * each once: for an instructor's screen, which does not offer as its own
   * what the case will do. Not a promise that any of them will come (a
   * condition may never be met), and nothing here is kept or replayed.
   *
   * Out of it: a rule or a reaction that is for other coaching levels than
   * this run's; a rule that fires once and has (whatever became of what it
   * decided); the event that opens a window which has opened, or will not
   * (its action is judged, or under an instructor's mark, which owes the
   * event only if the mark is taken back). After the case has ended, none.
   */
  mayFire(): string[] {
    if (this.ended) return [];
    const ids = new Set<string>();
    for (const { spec, state } of this.detectors) {
      if (spec.openEventId && state.openedAtSec === null && state.resolved === null && !state.overruled) ids.add(spec.openEventId);
    }
    const named = (effects: readonly RuleEffect[]) => {
      for (const effect of effects) if ('fireEvent' in effect) ids.add(effect.fireEvent);
    };
    for (const reaction of this.spec.reactions) {
      if (!reaction.modes || reaction.modes.includes(this.mode)) named(reaction.do);
    }
    for (const rule of this.spec.rules) {
      if (rule.modes && !rule.modes.includes(this.mode)) continue;
      if (rule.once && this.rulesFired.has(rule.id)) continue;
      named(rule.do);
    }
    return [...ids];
  }

  /** The case has been ended by an ending carried out later than its
   *  "when" first held (an instructor took the offer): nothing more is done. */
  stop(): void {
    this.ended = true;
  }

  /**
   * Call as the session ends, before `finalize`: what the learners did
   * since the last evaluation is judged as the next one would have judged
   * it. Verdicts only. The case is over, so no event is fired, nothing is
   * said, the phase stays and the case comes to no outcome. With nothing
   * done since, there is nothing to judge; nor is anything done after the
   * case's own rules ended it, unless it was `begun` before they did.
   */
  judgeLast(facts: Facts, nowSec: number, begun = false): void {
    if ((this.ended && !begun) || this.unanswered.length === 0) return;
    this.judge(facts, nowSec, undefined, true);
    this.unanswered.length = 0;
  }

  /**
   * Look at every expected action not yet judged: open its window, and
   * reach a verdict on it, or hint at it. `last`: the session is ending, so
   * nothing is done but reach verdicts.
   */
  private judge(facts: Facts, nowSec: number, pendingSinceSec?: number, last = false): void {
    const awaited = (cutoffSec: number) => pendingSinceSec !== undefined && pendingSinceSec <= cutoffSec;

    this.detectors.forEach(({ spec, state }, i) => {
      if (state.resolved) return;
      // A detector under an instructor's mark is judged like any other, but
      // quietly: what it would have told the session (its opening event, a
      // hint, its verdict) is kept here, and everything it touches on the
      // way is its own (its state, and the timers under its own key).
      const key = `d${i}`;
      if (state.openedAtSec === null) {
        if (spec.opens) {
          if (!this.test(spec.opens, facts, nowSec, START, `${key}:opens`)) return;
          state.from = this.opening(spec.opens, facts, nowSec, `${key}:opens`);
        }
        state.openedAtSec = nowSec;
        if (spec.openEventId && !last) {
          if (state.overruled) state.owesOpening = true;
          else this.host.fireEvent(spec.openEventId);
        }
      }
      const openedAt = state.openedAtSec;
      // A window that opens on a condition judges only what happens after
      // what opened it (`opening`); one that is open from the start judges
      // the whole session.
      const since = state.from;
      const openFor = nowSec - openedAt;
      // Each is the moment the condition came true, or null: the present,
      // or for something the learner said, when they began to say it.
      const incorrectAt = spec.incorrectWhen ? this.when(spec.incorrectWhen, facts, nowSec, since, `${key}:incorrect`) : null;
      const doneAt = this.when(spec.done, facts, nowSec, since, `${key}:done`);
      const deadlineAt = spec.deadline ? this.when(spec.deadline, facts, nowSec, START, `${key}:deadline`) : null;
      const lateAt = spec.lateSec !== undefined && openFor > spec.lateSec ? openedAt + spec.lateSec : null;
      const shutAt = deadlineAt !== null && lateAt !== null ? Math.min(deadlineAt, lateAt) : (deadlineAt ?? lateAt);
      // Something true only now counts, as long as the window was not
      // already found shut (a tie goes to the learner). Something said
      // earlier counts if it was said before the window shut.
      const counts = (at: number | null): at is number =>
        at !== null && (at === nowSec ? !state.shutSeen : shutAt === null || at <= shutAt);
      const judgedFrom = (at: number) => (at === nowSec ? undefined : at);

      if (counts(incorrectAt)) {
        this.resolve(state, spec, 'incorrect', nowSec, judgedFrom(incorrectAt));
      } else if (counts(doneAt)) {
        const late = spec.onTimeSec !== undefined && doneAt - openedAt > spec.onTimeSec;
        this.resolve(state, spec, late ? 'delayed' : 'done', nowSec, judgedFrom(doneAt));
      } else if (shutAt !== null && awaited(shutAt)) {
        // Shut, but speech that began before it shut is still being worked
        // out and may yet be the action.
        state.shutSeen = true;
      } else if (deadlineAt !== null) {
        this.resolve(state, spec, spec.onDeadline ?? 'missed', nowSec);
      } else if (lateAt !== null) {
        this.resolve(state, spec, 'missed', nowSec);
      } else if (!last) {
        spec.hints?.forEach((hint, h) => {
          if (state.hintsFired.has(h) || !hintAllowed(this.mode, hint.tier)) return;
          // A hint for one situation waits in it: from when the situation
          // came to hold in the open window, and afresh if it comes again.
          let waited = openFor;
          if (hint.when) {
            if (!this.test(hint.when, facts, nowSec, START, `${key}:hint${h}`)) {
              state.hintHeldSince.delete(h);
              return;
            }
            const heldSince = state.hintHeldSince.get(h) ?? nowSec;
            state.hintHeldSince.set(h, heldSince);
            waited = nowSec - heldSince;
          }
          if (waited < hint.afterSec) return;
          state.hintsFired.add(h);
          // Under an instructor's mark its time passes unsaid, and it is
          // not said late when the mark is taken back.
          if (state.overruled) return;
          this.host.cue({ tier: hint.tier, say: hint.say, highlight: hint.highlight, actionId: spec.actionId });
        });
      }
    });
  }

  /**
   * Call as the session ends, before the engine turns what is still pending
   * into `missed`: an action the case never called for is credited when its
   * detector says so.
   */
  finalize(): void {
    for (const { spec, state } of this.detectors) {
      // An action an instructor's mark stands on has its mark already.
      if (!state.resolved && !state.overruled && state.openedAtSec === null && spec.ifNeverOpened === 'done') {
        this.resolve(state, spec, 'done', null);
      }
    }
  }

  /**
   * The expected actions being waited for now: each window that has opened
   * and has not been marked, by the rules or by an instructor, with when it
   * opened. For a host to show an instructor; nothing in the rules reads
   * it. A window with no `opens` has been open since the start.
   */
  openWindows(): OpenWindow[] {
    const open: OpenWindow[] = [];
    for (const { spec, state } of this.detectors) {
      if (state.resolved === null && !state.overruled && state.openedAtSec !== null) {
        open.push({ actionId: spec.actionId, sinceSec: state.openedAtSec });
      }
    }
    return open;
  }

  /**
   * An instructor has marked an expected action. Their mark stands: while
   * it does, the rules neither mark the action nor hint at it, nor fire the
   * event its window opens with. They do go on judging it, quietly: what
   * the learners do is counted at the moment they do it, the window's
   * clocks run, and a verdict is kept when one is reached. So an instructor
   * who takes the mark back (`handBack`) gets the rules' own answer, not
   * one worked out afresh from that moment. The mark itself is the
   * session's to record; which mark it is decides nothing here.
   */
  overrule(actionId: string, _status: Resolved): void {
    for (const { spec, state } of this.detectors) {
      if (spec.actionId === actionId) state.overruled = true;
    }
  }

  /**
   * An instructor has taken back their own mark. The rules carry on: an
   * opening event owed is fired now, and a verdict reached while the mark
   * stood is handed over now, once. A verdict handed over before is not
   * handed over again. With no verdict yet, the window is as the quiet
   * judging left it, and the next evaluation goes on from there.
   */
  handBack(actionId: string): void {
    for (const { spec, state } of this.detectors) {
      if (spec.actionId !== actionId || !state.overruled) continue;
      state.overruled = false;
      if (state.owesOpening) {
        state.owesOpening = false;
        if (spec.openEventId) this.host.fireEvent(spec.openEventId);
      }
      if (state.resolved !== null && !state.told) {
        state.told = true;
        this.host.markAction(spec.actionId, state.resolved, state.judgedFromSec ?? undefined);
      }
    }
  }

  /** Whether the rules have handed over a verdict for this action: it is then
   *  theirs no longer, whatever is cleared. */
  judged(actionId: string): boolean {
    return this.detectors.some(({ spec, state }) => spec.actionId === actionId && state.told);
  }

  /**
   * Keep a verdict, and hand it to the session unless an instructor's mark
   * stands on the action. `nowSec` is the moment it was reached (null as
   * the session ends); `countedAtSec` the earlier moment it was judged
   * from, when that was the start of something said.
   */
  private resolve(state: DetectorState, spec: Detector, status: Resolved, nowSec: number | null, countedAtSec?: number): void {
    state.resolved = status;
    state.judgedFromSec = countedAtSec ?? nowSec;
    if (state.overruled) return;
    state.told = true;
    this.host.markAction(spec.actionId, status, countedAtSec);
  }

  private apply(effect: RuleEffect): void {
    if ('fireEvent' in effect) this.host.fireEvent(effect.fireEvent);
    else if ('log' in effect) this.host.log(effect.log);
    else if ('setPhase' in effect) this.host.setPhase(effect.setPhase);
    else if ('tell' in effect) this.host.tell(effect.tell, effect.speaker);
    else if ('signal' in effect) this.host.signal(effect.signal, effect.value);
    else this.host.cue(effect.coach);
  }

  /**
   * Where a window that has just been seen to open judges from.
   *
   * Opened by something the learner did: just after the action that made
   * its condition true, in the order actions are judged in. So what was
   * posted with that action and after it counts, as it would have one step
   * later, and what was posted before it does not, as it would not have one
   * step earlier: where a step happens to fall decides nothing. For
   * something said, that is from when the learner began to say it.
   *
   * Opened by the facts alone (the condition holds without anything seen on
   * this step): from now, after everything seen so far.
   */
  private opening(opens: Condition, facts: Facts, nowSec: number, path: string): Place {
    const all = this.inOrder();
    const firstNew = this.actions.length - this.unanswered.length;
    const holds = (among: readonly Seen[]) => this.test(opens, facts, nowSec, START, path, among);
    if (holds(all.filter((s) => s.arrived < firstNew))) return { sec: nowSec, after: -1 };
    // The fewest actions, in the order they are judged in, with which the
    // condition holds: the last of them is the one that opened the window.
    let n = 1;
    while (n < all.length && !holds(all.slice(0, n))) n++;
    const opener = all[n - 1];
    return { sec: countedAt(opener.action), after: opener.arrived };
  }

  /** Every action seen, in the order they are judged in: by when each counts
   *  from, and (the sort is stable) by arrival among those of one moment. */
  private inOrder(): readonly Seen[] {
    this.ordered ??= this.actions
      .map((action, arrived) => ({ action, arrived }))
      .sort((x, y) => countedAt(x.action) - countedAt(y.action));
    return this.ordered;
  }

  private test(cond: Condition, facts: Facts, nowSec: number, from: Place, path: string, among?: readonly Seen[]): boolean {
    return this.when(cond, facts, nowSec, from, path, among) !== null;
  }

  /**
   * The moment a condition came true, or null while it is not. A fact is
   * true now; an action is true from when it counts (when it was done, or
   * for something spoken, when the learner began to say it); `all` from its
   * last part, `any` from its first.
   *
   * Only the actions `among` (absent: all of them) that lie after `from` are
   * looked at.
   *
   * `path` names where in the rule set the condition sits, so each `forSec`
   * clause keeps its own timer.
   */
  private when(
    cond: Condition,
    facts: Facts,
    nowSec: number,
    from: Place,
    path: string,
    among: readonly Seen[] = this.inOrder(),
  ): number | null {
    if ('all' in cond) {
      // Every branch is evaluated (no short-circuit) so `forSec` timers keep running.
      const parts = cond.all.map((c, i) => this.when(c, facts, nowSec, from, `${path}.all${i}`, among));
      return parts.some((at) => at === null) ? null : Math.max(...(parts as number[]));
    }
    if ('any' in cond) {
      const parts = cond.any.map((c, i) => this.when(c, facts, nowSec, from, `${path}.any${i}`, among));
      const held = parts.filter((at): at is number => at !== null);
      return held.length > 0 ? Math.min(...held) : null;
    }
    if ('not' in cond) return this.when(cond.not, facts, nowSec, from, `${path}.not`, among) === null ? nowSec : null;
    if ('fact' in cond) {
      const holds = compare(facts[cond.fact], cond);
      if (cond.forSec === undefined) return holds ? nowSec : null;
      if (!holds) {
        this.heldSince.delete(path);
        return null;
      }
      const since = this.heldSince.get(path) ?? nowSec;
      this.heldSince.set(path, since);
      return nowSec - since >= cond.forSec ? nowSec : null;
    }
    // Like a fact: true now, for as long as it holds. An event that has
    // fired stays fired, so it holds from the step it is first seen on.
    if ('event' in cond) return this.host.fired(cond.event) ? nowSec : null;
    const need = cond.count ?? 1;
    const seen = new Set<Scalar | undefined>();
    let found = 0;
    // In the order they count from, so the action that completes the count
    // is the one whose moment is returned.
    for (const { action: a, arrived } of among) {
      const at = countedAt(a);
      if (at < from.sec || (at === from.sec && arrived <= from.after) || !matches(a, cond)) continue;
      if (cond.distinct !== undefined) {
        if (seen.has(a[cond.distinct])) continue;
        seen.add(a[cond.distinct]);
      }
      // Something done by hand takes effect as it is seen; only speech
      // reaches back to an earlier moment.
      if (++found >= need) return a.saidAtSec ?? nowSec;
    }
    return null;
  }
}

/** Whether an action is of the kind a rule names. */
function matches(action: ObservedAction, match: ActionMatch): boolean {
  if (action.type !== match.action) return false;
  return Object.entries(match.where ?? {}).every(([field, clause]) =>
    isComparison(clause) ? compare(action[field], clause) : action[field] === clause,
  );
}

/** Every fact name a rule set tests, each once, in the order first met. */
export function namedFacts(spec: DirectorSpec): string[] {
  const names = new Set<string>();
  const walk = (cond: Condition | undefined): void => {
    if (!cond) return;
    if ('all' in cond) cond.all.forEach(walk);
    else if ('any' in cond) cond.any.forEach(walk);
    else if ('not' in cond) walk(cond.not);
    else if ('fact' in cond) names.add(cond.fact);
  };
  for (const t of spec.transitions) walk(t.when);
  for (const d of spec.detectors) [d.opens, d.done, d.deadline, d.incorrectWhen, ...(d.hints ?? []).map((hint) => hint.when)].forEach(walk);
  for (const r of spec.rules) walk(r.when);
  for (const r of spec.reactions) walk(r.when);
  for (const e of spec.end) walk(e.when);
  return [...names];
}

/** Every condition a rule set holds, wherever the format has one. */
function conditions(spec: DirectorSpec): (Condition | undefined)[] {
  return [
    ...spec.transitions.map((t) => t.when),
    ...spec.detectors.flatMap((d) => [d.opens, d.done, d.deadline, d.incorrectWhen, ...(d.hints ?? []).map((hint) => hint.when)]),
    ...spec.rules.map((r) => r.when),
    ...spec.reactions.map((r) => r.when),
    ...spec.end.map((e) => e.when),
  ];
}

/** Every scenario event a condition of a rule set waits for, each once, in
 *  the order first met. */
export function awaitedEvents(spec: DirectorSpec): string[] {
  const ids = new Set<string>();
  const walk = (cond: Condition | undefined): void => {
    if (!cond) return;
    if ('all' in cond) cond.all.forEach(walk);
    else if ('any' in cond) cond.any.forEach(walk);
    else if ('not' in cond) walk(cond.not);
    else if ('event' in cond) ids.add(cond.event);
  };
  conditions(spec).forEach(walk);
  return [...ids];
}

/** Problems that make a director spec unusable with a scenario, and the
 *  expected actions nothing is watching for (they can only end `missed`). */
export function lintDirector(
  spec: DirectorSpec,
  scenario: Scenario,
): { problems: string[]; unobserved: string[] } {
  const problems: string[] = [];
  const actionIds = new Set(scenario.expectedActions.map((a) => a.id));
  const phaseIds = new Set(scenario.phases.map((p) => p.id));
  const eventIds = new Set(scenario.events.map((e) => e.id));
  const watched = new Set<string>();
  for (const d of spec.detectors) {
    if (!actionIds.has(d.actionId)) problems.push(`detector for unknown action "${d.actionId}"`);
    if (watched.has(d.actionId)) problems.push(`two detectors for action "${d.actionId}"`);
    watched.add(d.actionId);
    if (d.openEventId && !eventIds.has(d.openEventId)) problems.push(`unknown event "${d.openEventId}"`);
    if (d.onTimeSec !== undefined && d.lateSec !== undefined && d.lateSec < d.onTimeSec) {
      problems.push(`"${d.actionId}": lateSec is before onTimeSec`);
    }
  }
  for (const t of spec.transitions) {
    for (const id of [t.from, t.to]) if (!phaseIds.has(id)) problems.push(`transition names unknown phase "${id}"`);
  }
  const ruleIds = new Set<string>();
  for (const r of spec.rules) {
    if (ruleIds.has(r.id)) problems.push(`two rules with id "${r.id}"`);
    ruleIds.add(r.id);
    for (const effect of r.do) {
      if ('fireEvent' in effect && !eventIds.has(effect.fireEvent)) problems.push(`unknown event "${effect.fireEvent}"`);
      if ('setPhase' in effect && !phaseIds.has(effect.setPhase)) problems.push(`unknown phase "${effect.setPhase}"`);
    }
  }
  const reactionIds = new Set<string>();
  for (const r of spec.reactions) {
    if (reactionIds.has(r.id)) problems.push(`two reactions with id "${r.id}"`);
    reactionIds.add(r.id);
    for (const effect of r.do) {
      if ('fireEvent' in effect && !eventIds.has(effect.fireEvent)) problems.push(`unknown event "${effect.fireEvent}"`);
      if ('setPhase' in effect && !phaseIds.has(effect.setPhase)) problems.push(`unknown phase "${effect.setPhase}"`);
    }
  }
  for (const id of awaitedEvents(spec)) if (!eventIds.has(id)) problems.push(`a condition waits for unknown event "${id}"`);
  const unobserved = scenario.expectedActions.map((a) => a.id).filter((id) => !watched.has(id));
  return { problems, unobserved };
}

/** Every scenario event a rule set can fire. */
/**
 * Whether how much a session coaches changes anything in this case: it has
 * a hint to show, or a rule or a reaction that is for some levels only. A
 * screen offers the choice only then.
 */
export function coaches(spec: DirectorSpec): boolean {
  return (
    spec.detectors.some((d) => (d.hints?.length ?? 0) > 0) ||
    spec.rules.some((r) => r.modes !== undefined) ||
    spec.reactions.some((r) => r.modes !== undefined)
  );
}

export function firedEvents(spec: DirectorSpec): string[] {
  const ids = new Set<string>();
  for (const d of spec.detectors) if (d.openEventId) ids.add(d.openEventId);
  for (const r of [...spec.rules, ...spec.reactions]) for (const e of r.do) if ('fireEvent' in e) ids.add(e.fireEvent);
  return [...ids];
}

/** Every member of the cast a rule set gives a line to. */
export function namedSpeakers(spec: DirectorSpec): string[] {
  const ids = new Set<string>();
  for (const r of [...spec.rules, ...spec.reactions]) {
    for (const e of r.do) if ('tell' in e && e.speaker !== undefined) ids.add(e.speaker);
  }
  return [...ids];
}

/** Every signal a rule set can send the patient. */
export function sentSignals(spec: DirectorSpec): string[] {
  const names = new Set<string>();
  for (const r of [...spec.rules, ...spec.reactions]) for (const e of r.do) if ('signal' in e) names.add(e.signal);
  return [...names];
}

/** Every kind of learner action a rule set looks for: the type and the
 *  fields it tests, wherever in a condition or a reaction it appears. */
export function namedActions(spec: DirectorSpec): ActionMatch[] {
  const found: ActionMatch[] = [];
  const walk = (cond: Condition | undefined): void => {
    if (!cond) return;
    if ('all' in cond) cond.all.forEach(walk);
    else if ('any' in cond) cond.any.forEach(walk);
    else if ('not' in cond) walk(cond.not);
    else if ('action' in cond) found.push({ action: cond.action, where: cond.where });
  };
  for (const t of spec.transitions) walk(t.when);
  for (const d of spec.detectors) [d.opens, d.done, d.deadline, d.incorrectWhen, ...(d.hints ?? []).map((hint) => hint.when)].forEach(walk);
  for (const r of spec.rules) walk(r.when);
  for (const r of spec.reactions) {
    found.push(r.on);
    walk(r.when);
  }
  for (const e of spec.end) walk(e.when);
  return found;
}
