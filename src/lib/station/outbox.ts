import { MAX_ACTIONS_PER_MESSAGE, type StationMessage } from './wire';

/**
 * What a learner station has sent and the controller has not yet said it
 * has. No React and no browser API: the line and the timers are handed in.
 *
 * Everything pressed is given a number and kept until the controller
 * acknowledges that number. Messages go one at a time, in order: the next
 * is not sent until the one before it is acknowledged, so the controller
 * never hears a later press before an earlier one. One that is not
 * acknowledged is sent again about once a second. The controller takes
 * each number once (CLAUDE.md, invariant 3), so a message that arrives
 * twice is not a press made twice.
 *
 * The queue is kept in memory here; a host that keeps it across a reload
 * is told of each change (`kept`) and hands it back (`waiting`).
 */

export type StationInput = Extract<StationMessage, { t: 'input' }>;

/** How long a message waits for its acknowledgement before it is sent again. */
export const RESEND_MS = 1000;
/** Sent this many times with no answer, the controller is taken to be out
 *  of reach, for a screen to say so. The message is still sent. */
export const STALLED_AFTER = 3;
/** A station that cannot get through does not keep more than this. */
export const OUTBOX_LIMIT = 500;

export interface OutboxDeps {
  /** This station's name on the line. */
  device: string;
  /** Put one message on the line. May be called again with the same one. */
  send(message: StationInput): void;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(timer: unknown): void;
  /** Something a screen shows has changed. */
  changed(): void;
  /** The controller has said it has this message. */
  acknowledged?(message: StationInput): void;
  /**
   * The first number to use. A device counts from 1; a page that was
   * reloaded under the same device name goes on from where it stopped, so
   * that a number the controller has already taken is never used again.
   */
  startAt?: number;
  /** Told the next number to be used, each time one is, for a host that
   *  keeps it across a reload. */
  numbered?(next: number): void;
  /**
   * What was waiting when the page was last here, oldest first: sent
   * again from the start. Only this device's own messages, with numbers
   * below `startAt` and rising, are taken.
   */
  waiting?: readonly StationInput[];
  /** Told what is waiting, each time it changes, for a host that keeps it
   *  across a reload. */
  kept?(waiting: readonly StationInput[]): void;
}

export class Outbox {
  private readonly queue: StationInput[] = [];
  private next: number;
  private timer: unknown = null;
  /** How many times the message at the head has been sent. */
  private attempts = 0;
  private closed = false;

  constructor(private readonly deps: OutboxDeps) {
    const start = deps.startAt;
    this.next = start !== undefined && Number.isSafeInteger(start) && start >= 1 ? start : 1;
    let last = 0;
    for (const message of deps.waiting ?? []) {
      if (this.queue.length >= OUTBOX_LIMIT) break;
      if (message.device !== deps.device || message.seq <= last || message.seq >= this.next) continue;
      last = message.seq;
      this.queue.push(message);
    }
    this.sendHead();
  }

  /** How many messages the controller has not acknowledged. */
  get waiting(): number {
    return this.queue.length;
  }

  /** Whether the message at the head has gone unanswered for a while. */
  get stalled(): boolean {
    return this.queue.length > 0 && this.attempts >= STALLED_AFTER;
  }

  /**
   * Queue what the learner did, in the order to hand it to the session.
   * False when it was not taken: nothing to send, more than one message
   * carries, a full queue, or a closed outbox.
   */
  enqueue(actions: unknown[]): boolean {
    if (this.closed || actions.length === 0 || actions.length > MAX_ACTIONS_PER_MESSAGE) return false;
    if (this.queue.length >= OUTBOX_LIMIT) return false;
    this.queue.push({ t: 'input', device: this.deps.device, seq: this.next, actions });
    this.next += 1;
    this.deps.numbered?.(this.next);
    this.deps.kept?.(this.queue);
    if (this.queue.length === 1) this.sendHead();
    this.deps.changed();
    return true;
  }

  /**
   * The controller has a message. True when it was the one being sent:
   * it is let go and the next goes out at once. An acknowledgement for
   * another device, or for a number that is not waiting, changes nothing.
   */
  acknowledge(device: string, seq: number): boolean {
    const head = this.queue[0];
    if (this.closed || device !== this.deps.device || !head || head.seq !== seq) return false;
    this.queue.shift();
    this.deps.kept?.(this.queue);
    this.stopTimer();
    this.attempts = 0;
    this.deps.acknowledged?.(head);
    this.sendHead();
    this.deps.changed();
    return true;
  }

  /** Send nothing more. What was waiting stays with whoever keeps it. */
  close(): void {
    this.closed = true;
    this.stopTimer();
  }

  private stopTimer(): void {
    if (this.timer !== null) this.deps.clearTimer(this.timer);
    this.timer = null;
  }

  private sendHead(): void {
    const head = this.queue[0];
    if (!head || this.closed) return;
    this.attempts += 1;
    // The timer is set before the send: an acknowledgement that arrives
    // during the send finds it and clears it.
    this.timer = this.deps.setTimer(() => {
      this.timer = null;
      this.sendHead();
      this.deps.changed();
    }, RESEND_MS);
    try {
      this.deps.send(head);
    } catch {
      // Not sent is not acknowledged: it goes again when the timer runs.
    }
  }
}
