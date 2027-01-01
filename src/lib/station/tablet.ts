import { formatClock } from '../format';
import type { LearnerView } from '../rules/case/view';
import type { LearnerAction } from '../rules/protocol';
import type { HistoryRead, StationHistory } from './history';
import { nearestStop } from './scale';
import type { StationOut } from './wire';

/**
 * What a learner station does with a press, apart from drawing it. No
 * React and no browser API in here: the clock and the timers are handed in.
 *
 * A drug, a fluid, something counted one at a time (a tablet, a vial, a
 * unit of blood), a step, something called out or a call for help is held
 * for a moment before it is sent, with an Undo. The session is told at once
 * that something is coming (the protocol's `utterance`, open), so when the
 * action follows it counts from the press and no window closes on the
 * learner meanwhile. Undone, only the close is sent and nothing happened.
 *
 * A control is sent once it has been still for a moment, as one setting,
 * however many times + and − were pressed on the way, and however far a
 * finger dragged it: while a finger is on it, no setting is sent. The
 * session is told that something is coming as it is first moved, so that a
 * session that is ended meanwhile waits for it.
 *
 * An entry is `sent` once the controller has said it has it, and not
 * before: until then it is `waiting`.
 *
 * A station sends learner actions from the protocol's closed list and
 * nothing else (CLAUDE.md, invariant 3): `give`, `set`, `perform`, `ask`,
 * `state`, `call_help`, `device`, and the `utterance` that brackets a held
 * press. It is never given a vital, a mark or a rule, and keeps none.
 *
 * A device (a face mask, an oral airway, a tracheal tube) is drawn in the
 * state the controller last said it is in, and in no other: a press asks
 * for a state, and the device reads as asked for (held, then on its way)
 * until the controller says it has changed or that it has not. While one
 * request for a device is out, a second is not made.
 */

/** How long a press can be taken back. */
export const HOLD_MS = 2000;
/** Told of a press that there was no room to keep for sending. */
export const NO_ROOM = 'too much is waiting to be sent';
/** Told of a press that a page left before it was sent, and the page that
 *  came back found: it never went, and can be entered again. */
export const NOT_SENT = 'it was not sent before this page was reloaded';
/** A case this far in, seconds, has something a page that has just come
 *  to it with nothing kept does not show. */
export const UNDER_WAY_SEC = 10;
/** How long a control must be still before its setting is sent. */
export const SETTLE_MS = 1000;
/** The most a `give` may carry: the protocol's own ceiling. */
export const MAX_AMOUNT = 100000;

export type Drug = LearnerView['drugs'][number];
export type Fluid = LearnerView['fluids'][number];
/** Something counted one container at a time: a tablet, a vial, a unit of blood. */
export type Counted = NonNullable<LearnerView['counted']>[number];
export type Control = LearnerView['controls'][number];
export type StatementGroup = LearnerView['statements'][number];
/** A step, a finding or a topic: an id from the case's lists and its name. */
export interface Named {
  id: string;
  label: string;
}

/** Something that can be put on the patient and taken off again. */
export type Device = NonNullable<LearnerView['devices']>[number];

/** How a device stands on this station. `on` is what the controller last
 *  said (null before it has said); `asked` is a request of this station's
 *  that has not been answered: `held` while Undo still takes it back,
 *  `waiting` once it is on its way. */
export interface DeviceStatus {
  on: boolean | null;
  /** The controller's count of the device's changes, as last said: what a
   *  question about the device is asked of, and is no longer good past. */
  rev: number | null;
  asked: { ref: string; to: 'on' | 'off'; state: 'held' | 'waiting' } | null;
}

export type EntryKind = 'drug' | 'fluid' | 'step' | 'ask' | 'say' | 'help' | 'set' | 'device';

/** One line of the record strip. */
export interface Entry {
  ref: string;
  kind: EntryKind;
  /** What it is a record of (a drug id, a control id), for the screen to match. */
  key: string;
  text: string;
  /** Session time it was pressed at, seconds. */
  atSec: number;
  /** `held`: Undo still takes it back. `waiting`: on its way, and the
   *  controller has not said it has it. `unconfirmed`: it was on its way
   *  when the page was reloaded, and the page that came back cannot tell
   *  whether it arrived: it is not sent again, and is not called recorded. */
  state: 'held' | 'waiting' | 'sent' | 'refused' | 'unconfirmed';
  reason?: string;
}

/**
 * One line of the conversation: a finding or a line from the case, a press
 * that came to nothing, or a prompt. Each keeps its time, so a line that
 * is no longer true is seen to be old.
 */
export interface Notice {
  atSec: number;
  kind: 'told' | 'refused' | 'cue';
  text: string;
  /** The press a refusal answers, where the station no longer has it. */
  ref?: string;
}

/**
 * The most lines of the conversation a station keeps. A station keeps
 * everything it was told, in the order it was said, for a learner to read
 * back: a case says a few dozen lines. This is far above that, and is
 * there so that a station left open on a case that says a line every few
 * seconds does not grow without end. Past it the oldest lines are let go.
 */
export const NOTICES_KEPT = 500;

/** What a held press becomes. */
type PressAction = Extract<LearnerAction, { type: 'give' | 'perform' | 'ask' | 'state' | 'call_help' | 'device' }>;

export interface TabletDeps {
  /** A name for this station, unique in the session. */
  device: string;
  /** Hand actions to the controller, in order: one call is one message.
   *  False when it could not be taken for sending. */
  send(actions: LearnerAction[]): boolean;
  /** The number of this page's first press. A reloaded page has the same
   *  device name: it goes on from what was used, so that no two presses of
   *  a session have one id. */
  firstPress?: number;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(timer: unknown): void;
  /** Something a screen shows has changed. */
  changed(): void;
  /**
   * What this tab kept of this attempt before the page was reloaded
   * (`history.ts`): it is shown again, and nothing of it is sent again.
   * Absent: a station that keeps nothing (the instructor's pad).
   */
  restored?: HistoryRead;
  /** The entries of `restored` whose message is still the outbox's to
   *  send: the others that were on their way have been acknowledged. */
  stillWaiting?: ReadonlySet<string>;
}

/** No floating-point tails: 0.1 + 0.2 reads 0.3. */
export const tidy = (value: number): number => Number(value.toFixed(2));

/** An amount with its unit, as it is read aloud: "50 mcg", "2 units", "1 unit". */
export const counted = (value: number, unit: string): string => `${tidy(value)} ${unit === 'units' && tidy(value) === 1 ? 'unit' : unit}`;

/** How strong a syringe is, as its label reads: "10 mg/mL", "100 mcg/puff". */
export const strength = (drug: Drug): string => `${counted(drug.perMl, drug.unit)}/${drug.per ?? 'mL'}`;

/**
 * How much of the syringe an amount of a drug is: "10 mL", or "2 puffs"
 * for what is not drawn up in one.
 */
export function drawn(drug: Drug, amount: number): string {
  const volume = tidy(amount / drug.perMl);
  return drug.per === undefined ? `${volume} mL` : `${volume} ${drug.per}${volume === 1 ? '' : 's'}`;
}

/**
 * What a control's value reads as, and in what unit: a time in seconds is
 * read in minutes, "2:30" and "min"; anything else as its number and the
 * case's own unit.
 */
export function reading(control: Pick<Control, 'unit'>, value: number): { text: string; unit?: string } {
  if (control.unit === 's') return { text: formatClock(value), unit: 'min' };
  return { text: String(value), ...(control.unit ? { unit: control.unit } : {}) };
}

/** A control's setting as it is said: "2 L/min", "1.5 %", "2:30 min", and a
 *  bare number for a control without a unit. */
export function setting(control: Pick<Control, 'unit'>, value: number): string {
  const { text, unit } = reading(control, value);
  return unit ? `${text} ${unit}` : text;
}

/** Whether a control is a gas flow: drawn as a flowmeter tube, with the
 *  other flows beside it. A control is told by its unit and nothing else. */
export const isFlowmeter = (control: Pick<Control, 'unit'>): boolean => control.unit === 'L/min';

/**
 * The amount a syringe, a bag or something counted opens on: nothing. The learner chooses the
 * amount, from the ones the case offers one tap away or on the stepper. An
 * amount already chosen for them would be a dose suggested in an exercise
 * that marks the dose.
 */
export function startingAmount(_presets: readonly number[]): number | null {
  return null;
}

/**
 * One press of + or − on the dose stepper. Never below one step, never
 * above what a `give` may carry. From nothing, + gives one step and −
 * leaves nothing.
 */
export function stepAmount(amount: number | null, step: number, direction: 1 | -1): number | null {
  if (amount === null) return direction > 0 ? Math.min(MAX_AMOUNT, step) : null;
  return Math.min(MAX_AMOUNT, Math.max(step, tidy(amount + direction * step)));
}

/**
 * The amount a plunger drawn back to `amount` reads: the nearest whole
 * step, and nothing with the plunger at the tip.
 */
export function drawnUp(amount: number, step: number): number | null {
  const steps = Math.round(amount / step);
  return steps <= 0 ? null : Math.min(MAX_AMOUNT, tidy(steps * step));
}

/** Whether an amount is one a `give` may carry. */
export const givable = (amount: number | null): amount is number =>
  amount !== null && Number.isFinite(amount) && amount > 0 && amount <= MAX_AMOUNT;

/**
 * How a control moved, in the words the rules use: `on` as it leaves zero,
 * `off` as it returns, otherwise `up` or `down`. Undefined when there was no
 * earlier setting to compare with.
 */
export function changeOf(from: number | null, to: number): 'on' | 'off' | 'up' | 'down' | undefined {
  if (from === null || from === to) return undefined;
  if (from === 0) return 'on';
  if (to === 0) return 'off';
  return to > from ? 'up' : 'down';
}

interface Held {
  timer: unknown;
  action: PressAction;
}

interface Dial {
  control: Control;
  /** What the control reads. */
  shown: number | null;
  /** What the controller was last told. */
  settled: number | null;
  timer: unknown;
  /** The record line for the change in progress. */
  ref: string | null;
  /** A finger is on it: it does not settle until the finger lifts. */
  held: boolean;
}

/** What says a control is being moved. Not the setting's own id: a setting
 *  counts from when it was left where it is, not from the first touch. */
const turning = (ref: string) => `${ref}-turn`;
/** The entry that a message's reference is about: its own, or its control's moving. */
export const entryOf = (ref: string) => ref.replace(/-turn$/, '');

export class StationTablet {
  readonly entries: Entry[] = [];
  /** The conversation: what the station was told, oldest first. */
  readonly notices: Notice[] = [];
  private readonly held = new Map<string, Held>();
  private readonly dials = new Map<string, Dial>();
  /** The case's devices as the controller last said they are. */
  private readonly accepted = new Map<string, { on: boolean; rev: number }>();
  /** This station's request for a device that has no answer yet: the
   *  entry it is, what it asked for, and the revision it was made from. */
  private readonly asked = new Map<string, { ref: string; to: 'on' | 'off'; rev: number }>();
  private presses: number;
  private clockSec = 0;
  private closed = false;
  /** Where the controller was last told each control is, from before a reload. */
  private readonly keptSettings = new Map<string, number>();
  /**
   * The session time from which this station's lists are whole, seconds:
   * it came to a case already under way with nothing kept of it, or could
   * not bring back what it had. Null where nothing went before.
   */
  since: number | null = null;
  /** The controller has not said the clock to this page yet. */
  private unheard = true;

  constructor(private readonly deps: TabletDeps) {
    this.presses = Math.max(0, (deps.firstPress ?? 1) - 1);
    const kept = deps.restored?.kind === 'kept' ? deps.restored.history : null;
    if (!kept) return;
    this.since = kept.sinceSec;
    this.notices.push(...kept.notices);
    for (const [id, value] of Object.entries(kept.settings)) this.keptSettings.set(id, value);
    const unsent: LearnerAction[] = [];
    for (const entry of kept.entries) {
      if (entry.state === 'held') {
        // Pressed, and the page went before it was sent: it never went. Said
        // so, and what said it was coming is closed, so nothing waits for it.
        this.entries.push({ ...entry, state: 'refused', reason: NOT_SENT });
        this.notices.push({ atSec: entry.atSec, kind: 'refused', text: `Not done: ${entry.text}: ${NOT_SENT}`, ref: entry.ref });
        unsent.push({ type: 'utterance', id: entry.kind === 'set' ? turning(entry.ref) : entry.ref, state: 'close' });
      } else if (entry.state === 'waiting' && !deps.stillWaiting?.has(entry.ref)) {
        // On its way when the page went, and the outbox that comes back does
        // not have it. Either the controller had said it has it and the tab
        // did not get to keep that, or the tab had no room to keep it for
        // sending and it never went. This page cannot tell which, so it
        // says neither: not sent again, and not called recorded.
        this.entries.push({ ...entry, state: 'unconfirmed' });
        this.notices.push({
          atSec: entry.atSec,
          kind: 'cue',
          text: `Not confirmed: ${entry.text}. This page was reloaded before the session said it has it. Ask your instructor before you enter it again.`,
          ref: entry.ref,
        });
      } else this.entries.push({ ...entry });
    }
    if (unsent.length > 0) deps.send(unsent);
  }

  /**
   * Whether this page has anything to keep yet: not before the controller
   * has first said where the session stands. Until then what the tab holds
   * is what the page before this one left, and is left as it is, so that a
   * page reloaded twice in a moment still finds it, or still finds it lost.
   */
  get settled(): boolean {
    return !this.unheard;
  }

  /** What a page that comes back to this attempt shows again. */
  history(): StationHistory {
    const settings: Record<string, number> = Object.fromEntries(this.keptSettings);
    for (const [id, dial] of this.dials) if (dial.settled !== null) settings[id] = dial.settled;
    return { entries: this.entries, notices: this.notices, settings, sinceSec: this.since };
  }

  /** The session clock, as the controller last gave it. */
  setClock(elapsedSec: number): void {
    this.clockSec = elapsedSec;
  }

  /**
   * The controller has said where the session stands. The first time, a
   * page with nothing of a case that is already under way says so: what
   * went before is not on this screen. It does not say that it reached the
   * session, nor that it did not: this page cannot know (a tab with no
   * room may have kept neither its lists nor what it had still to send).
   * It says to ask before a step is repeated.
   */
  heard(elapsedSec: number, underWay: boolean): void {
    if (!this.unheard) return;
    this.unheard = false;
    const had = this.deps.restored?.kind ?? 'kept';
    const nothingBefore = had === 'kept' || this.since !== null || (had === 'lost' ? elapsedSec <= 0 : !underWay || elapsedSec < UNDER_WAY_SEC);
    if (nothingBefore) {
      // From here on the tab keeps this page's lists.
      this.deps.changed();
      return;
    }
    this.since = elapsedSec;
    const at = formatClock(elapsedSec);
    this.notices.push({
      atSec: elapsedSec,
      kind: 'cue',
      text:
        had === 'lost'
          ? `This page was reloaded, and what it showed before ${at} is not available on this station. Ask your instructor before you repeat a step.`
          : `This station joined at ${at}. Earlier activity is not shown on this station. Ask your instructor before you repeat a step.`,
    });
    this.deps.changed();
  }

  private nextRef(): string {
    return `${this.deps.device}-${++this.presses}`;
  }

  /** A press that can be taken back for `HOLD_MS`. */
  private press(kind: Exclude<EntryKind, 'set'>, key: string, text: string, action: PressAction): string {
    const ref = this.nextRef();
    this.entries.push({ ref, kind, key, text, atSec: this.clockSec, state: 'held' });
    this.held.set(ref, { action, timer: this.deps.setTimer(() => this.commit(ref), HOLD_MS) });
    // Last: the answer may be there as soon as it has gone, and may be no.
    this.deps.send([{ type: 'utterance', id: ref, state: 'open' }]);
    this.deps.changed();
    return ref;
  }

  private commit(ref: string): void {
    const hold = this.held.get(ref);
    if (!hold || this.closed) return;
    this.held.delete(ref);
    this.handOver(ref, [
      { ...hold.action, utteranceId: ref },
      { type: 'utterance', id: ref, state: 'close' },
    ]);
    this.deps.changed();
  }

  /** Put an entry's own message on its way. */
  private handOver(ref: string, actions: LearnerAction[]): void {
    const entry = this.entries.find((e) => e.ref === ref);
    // Before it goes: the answer may be there as soon as it has.
    if (entry) entry.state = 'waiting';
    if (this.deps.send(actions) || !entry) return;
    this.refuse(entry, NO_ROOM, this.clockSec);
  }

  private refuse(entry: Entry, reason: string, atSec: number): void {
    // Told twice of one press (that it was coming, and what it was).
    if (entry.state === 'refused' && entry.reason === reason) return;
    entry.state = 'refused';
    entry.reason = reason;
    this.notices.push({ atSec, kind: 'refused', text: `Not done: ${reason}` });
    // Not taken: there is nothing left of it to send, or to take back.
    const hold = this.held.get(entry.ref);
    if (hold) this.deps.clearTimer(hold.timer);
    this.held.delete(entry.ref);
    this.forgetAsk(entry.ref);
    for (const dial of this.dials.values()) {
      if (dial.ref !== entry.ref) continue;
      if (dial.timer !== null) this.deps.clearTimer(dial.timer);
      Object.assign(dial, { shown: dial.settled, timer: null, ref: null, held: false });
    }
  }

  /** The controller has said it has this message: what it carried is sent,
   *  unless the controller has said that it came to nothing. */
  delivered(actions: readonly unknown[]): void {
    for (const action of actions as readonly Partial<{ type: string; utteranceId: string }>[]) {
      if (action.type === 'utterance' || action.utteranceId === undefined) continue;
      const entry = this.entries.find((e) => e.ref === action.utteranceId);
      if (entry?.state === 'waiting') entry.state = 'sent';
    }
    this.deps.changed();
  }

  /** How many entries the controller has not said it has. */
  get unconfirmed(): number {
    return this.entries.filter((e) => e.state === 'waiting').length;
  }

  /** How many entries a reload left this page unable to say arrived. */
  get doubted(): number {
    return this.entries.filter((e) => e.state === 'unconfirmed').length;
  }

  /** Whether the last press of this kind that was not refused is one this
   *  page cannot say arrived: its button says so, and not "recorded". */
  inDoubt(kind: EntryKind, key: string): boolean {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i];
      if (e.kind === kind && e.key === key && e.state !== 'refused') return e.state === 'unconfirmed';
    }
    return false;
  }

  /** The controls are out of reach (the case is held, or over): a finger
   *  still on one has left it where it is. */
  handsOff(): void {
    for (const dial of this.dials.values()) if (dial.held) this.turn(dial.control, null, false);
  }

  /** The page is going: what was pressed and not taken back is sent now,
   *  while there is still something to send it. */
  sendAll(): void {
    for (const [ref, hold] of [...this.held]) {
      this.deps.clearTimer(hold.timer);
      this.commit(ref);
    }
    for (const dial of this.dials.values()) {
      if (dial.timer !== null) this.deps.clearTimer(dial.timer);
      this.settle(dial.control);
    }
  }

  /** Give an amount of a drug from its syringe. Null when the amount is
   *  not one that can be given: nothing is pressed. */
  giveDrug(drug: Drug, amount: number | null): string | null {
    if (!givable(amount)) return null;
    const text = `${drug.label} ${counted(amount, drug.unit)} (${drawn(drug, amount)})`;
    return this.press('drug', drug.id, text, { type: 'give', item: drug.id, amount: tidy(amount), unit: drug.unit });
  }

  /** Give a volume of a fluid from its bag. */
  giveFluid(fluid: Fluid, amount: number | null): string | null {
    if (!givable(amount)) return null;
    const text = `${fluid.label} ${counted(amount, fluid.unit)}`;
    return this.press('fluid', fluid.id, text, { type: 'give', item: fluid.id, amount: tidy(amount), unit: fluid.unit });
  }

  /**
   * Give an amount of something counted one container at a time. It is a
   * `give` like any other, in the item's own unit and with no route: the
   * session writes the route the case gives it, where it gives one. To
   * the record strip it is a drug given.
   */
  giveCounted(item: Counted, amount: number | null): string | null {
    if (!givable(amount)) return null;
    const text = `${item.label} ${counted(amount, item.unit)}`;
    return this.press('drug', item.id, text, { type: 'give', item: item.id, amount: tidy(amount), unit: item.unit });
  }

  /**
   * The controller has said how the devices stand. A request of this
   * station's is answered once its device has been changed since it was
   * made, whoever changed it: the state shown is the controller's.
   */
  setDevices(states: readonly { id: string; on: boolean; rev: number }[]): void {
    for (const { id, on, rev } of states) {
      const had = this.accepted.get(id);
      // An older picture arriving late does not take the place of a newer.
      if (had && rev < had.rev) continue;
      this.accepted.set(id, { on, rev });
      const ask = this.asked.get(id);
      if (ask && rev > ask.rev && !this.held.has(ask.ref)) this.asked.delete(id);
    }
    this.deps.changed();
  }

  /** How a device stands here: what the controller has, and what this
   *  station has asked for and not been answered. */
  device(id: string): DeviceStatus {
    const on = this.accepted.get(id)?.on ?? null;
    const rev = this.accepted.get(id)?.rev ?? null;
    const ask = this.asked.get(id);
    if (!ask) return { on, rev, asked: null };
    return { on, rev, asked: { ref: ask.ref, to: ask.to, state: this.held.has(ask.ref) ? 'held' : 'waiting' } };
  }

  /**
   * Ask for a device to be put on, or taken off. Null, and nothing is
   * pressed, when the controller has not yet said how the device stands,
   * when it already stands so, or while a request for it is out: a second
   * tap can never undo the first. The request names the state wanted and
   * the revision it was made from, so the controller makes the change
   * once, and not at all if the device has changed since.
   *
   * `shownRev`: the revision the learner was looking at when they decided
   * (a removal is asked about first, and the answer may come later). If
   * the device has changed at all since, nothing is pressed: the answer
   * was to a question about a device that is no longer the one there.
   */
  askDevice(device: Device, to: 'on' | 'off', shownRev?: number): string | null {
    const had = this.accepted.get(device.id);
    if (!had || had.on === (to === 'on') || this.asked.has(device.id)) return null;
    if (shownRev !== undefined && shownRev !== had.rev) return null;
    const ref = this.press('device', device.id, to === 'on' ? device.putOn : device.takeOff, {
      type: 'device',
      device: device.id,
      to,
      seen: had.rev,
    });
    this.asked.set(device.id, { ref, to, rev: had.rev });
    this.deps.changed();
    return ref;
  }

  private forgetAsk(ref: string): void {
    for (const [id, ask] of this.asked) if (ask.ref === ref) this.asked.delete(id);
  }

  /** Report one step of the case as done. */
  perform(step: Named): string {
    return this.press('step', step.id, step.label, { type: 'perform', what: step.id });
  }

  /** Ask for something the monitor does not show. */
  ask(finding: Named): string {
    return this.press('ask', finding.id, finding.label, { type: 'ask', what: finding.id });
  }

  /** Say one of the things the case looks for, from the "Call out" list. */
  say(group: Pick<StatementGroup, 'kind' | 'heading'>, topic: Named): string {
    return this.press('say', `${group.kind}:${topic.id}`, `${group.heading}: ${topic.label}`, {
      type: 'state',
      kind: group.kind,
      topic: topic.id,
    });
  }

  callHelp(): string {
    return this.press('help', 'help', 'Called for help', { type: 'call_help' });
  }

  /** The press still held, newest first, if any: what Undo takes back. */
  get undoable(): Entry | undefined {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      if (this.held.has(this.entries[i].ref)) return this.entries[i];
    }
    return undefined;
  }

  /** Take back a press that has not been sent. False once it has. */
  undo(ref: string): boolean {
    const hold = this.held.get(ref);
    if (!hold) return false;
    this.deps.clearTimer(hold.timer);
    this.held.delete(ref);
    this.deps.send([{ type: 'utterance', id: ref, state: 'close' }]);
    this.forgetAsk(ref);
    const at = this.entries.findIndex((e) => e.ref === ref);
    if (at >= 0) this.entries.splice(at, 1);
    this.deps.changed();
    return true;
  }

  /** When something was last pressed and not refused, in session seconds:
   *  a step shows it on its button. Null when it has not been. */
  lastAt(kind: EntryKind, key: string): number | null {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i];
      if (e.kind === kind && e.key === key && e.state !== 'refused') return e.atSec;
    }
    return null;
  }

  /** What a control reads. */
  value(control: Control): number | null {
    return this.dials.get(control.id)?.shown ?? this.leftAt(control);
  }

  /** Where a control stood when the page was last here, if this tab kept
   *  it and it is still a setting the control has: else where the case starts it. */
  private leftAt(control: Control): number | null {
    const kept = this.keptSettings.get(control.id);
    return kept !== undefined && kept >= control.min && kept <= control.max ? kept : control.initial;
  }

  private dial(control: Control): Dial {
    let dial = this.dials.get(control.id);
    if (!dial) {
      const at = this.leftAt(control);
      dial = { control, shown: at, settled: at, timer: null, ref: null, held: false };
      this.dials.set(control.id, dial);
    }
    return dial;
  }

  /**
   * Show a control at `next` (null: where it is), and start again the
   * moment it has to be still for before it is sent. With a finger on it
   * (`held`) that moment does not start.
   */
  private turn(control: Control, next: number | null, held: boolean): void {
    const dial = this.dial(control);
    dial.held = held;
    if (next !== null && next !== dial.shown) {
      dial.shown = next;
      const text = `${control.label} ${setting(control, next)}`;
      const line = dial.ref ? this.entries.find((e) => e.ref === dial.ref) : undefined;
      if (line) line.text = text;
      else {
        dial.ref = this.nextRef();
        this.entries.push({ ref: dial.ref, kind: 'set', key: control.id, text, atSec: this.clockSec, state: 'held' });
        this.deps.send([{ type: 'utterance', id: turning(dial.ref), state: 'open' }]);
      }
    }
    if (dial.timer !== null) this.deps.clearTimer(dial.timer);
    // Nothing has moved since the controller was last told: nothing to settle.
    dial.timer = held || dial.ref === null ? null : this.deps.setTimer(() => this.settle(control), SETTLE_MS);
    this.deps.changed();
  }

  /** One press of + or −. */
  adjust(control: Control, direction: 1 | -1): void {
    const dial = this.dial(control);
    // A control that reads nothing yet starts from the end being moved away from.
    const from = dial.shown ?? (direction > 0 ? control.min - control.step : control.max + control.step);
    const next = Math.min(control.max, Math.max(control.min, tidy(from + direction * control.step)));
    if (next === dial.shown) return;
    this.turn(control, next, false);
  }

  /**
   * Put a control where a finger dragged or tapped it: at the stop of its
   * range nearest `value`. `held`: the finger is still on it, so it is
   * shown there and not sent; `release` says the finger has lifted. What
   * is sent in the end is the one setting it was left at, as with + and −.
   */
  setTo(control: Control, value: number, held = false): void {
    if (!Number.isFinite(value)) return;
    this.turn(control, nearestStop(control, value), held);
  }

  /** A finger has come down on a control and has not moved it yet. */
  hold(control: Control): void {
    this.turn(control, null, true);
  }

  /** The finger has lifted: the control is sent once it has been still for a moment. */
  release(control: Control): void {
    if (this.dials.get(control.id)?.held) this.turn(control, null, false);
  }

  private settle(control: Control): void {
    const dial = this.dials.get(control.id);
    if (!dial || dial.ref === null || this.closed) return;
    const ref = dial.ref;
    dial.timer = null;
    dial.ref = null;
    dial.held = false;
    const over: LearnerAction = { type: 'utterance', id: turning(ref), state: 'close' };
    const at = this.entries.findIndex((e) => e.ref === ref);
    if (dial.shown === null || dial.shown === dial.settled) {
      // Turned and turned back: nothing was set.
      if (at >= 0) this.entries.splice(at, 1);
      this.deps.send([over]);
    } else {
      const change = changeOf(dial.settled, dial.shown);
      dial.settled = dial.shown;
      this.handOver(ref, [{ type: 'set', target: control.id, value: dial.shown, ...(change ? { change } : {}), utteranceId: ref }, over]);
    }
    this.deps.changed();
  }

  /**
   * What the controller sent back. Every station of a session hears it
   * all: a refusal that answers another station's press is not this
   * station's to show.
   */
  receive(outs: readonly StationOut[]): void {
    for (const out of outs) {
      if (out.type === 'told') {
        this.notices.push({ atSec: out.atSec, kind: 'told', text: out.speaker ? `${out.speaker}: ${out.say}` : out.say });
      } else if (out.type === 'cue') {
        if (out.say) this.notices.push({ atSec: out.atSec, kind: 'cue', text: out.say });
      } else {
        if (out.ref !== undefined && !out.ref.startsWith(`${this.deps.device}-`)) continue;
        const { ref } = out;
        const entry = ref ? this.entries.find((e) => e.ref === entryOf(ref)) : undefined;
        if (entry) this.refuse(entry, out.reason, out.atSec);
        // Said again for one from before a reload: once is enough.
        else if (ref && this.notices.some((n) => n.ref === ref)) continue;
        else this.notices.push({ atSec: out.atSec, kind: 'refused', text: `Not done: ${out.reason}`, ...(ref ? { ref } : {}) });
      }
    }
    if (this.notices.length > NOTICES_KEPT) this.notices.splice(0, this.notices.length - NOTICES_KEPT);
    this.deps.changed();
  }

  /** The page is going: nothing held or settling is sent after this. */
  close(): void {
    this.closed = true;
    for (const hold of this.held.values()) this.deps.clearTimer(hold.timer);
    for (const dial of this.dials.values()) if (dial.timer !== null) this.deps.clearTimer(dial.timer);
  }
}
