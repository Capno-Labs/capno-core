import { z } from 'zod';
import { learnerViewSchema } from '../rules/case/view';
import type { BrainOut } from '../rules/protocol';

/**
 * What passes between a learner station and the faculty controller that
 * hosts the session (CLAUDE.md, invariant 3). Plain JSON, parsed on arrival
 * at both ends.
 *
 * A station sends what the learner did, as learner actions of the rules
 * runtime, numbered so the controller takes each once and can say it has.
 * The controller answers with how to draw the station (with the case's
 * opening for learners, when it has one), the session clock, and the part
 * of what the session said back that is a learner's to see. A station is
 * never sent the rules, the marks or the vitals: the monitor is the
 * student display's.
 */

const id = z.string().min(1).max(64);

/** The most actions one message carries: one press is one or two. */
export const MAX_ACTIONS_PER_MESSAGE = 8;

export const stationMessageSchema = z.discriminatedUnion('t', [
  /** A station has opened, or lost track: the controller sends the view again. */
  z.object({ t: z.literal('hello'), device: id }).strict(),
  /**
   * What the learner did, in the order to hand it to the session. `seq`
   * counts a device's messages from 1: the controller takes each once even
   * if it arrives twice, and acknowledges it by that number. The actions
   * are untrusted and parsed again by the session.
   */
  z
    .object({
      t: z.literal('input'),
      device: id,
      seq: z.number().int().positive(),
      actions: z.array(z.unknown()).min(1).max(MAX_ACTIONS_PER_MESSAGE),
    })
    .strict(),
]);
export type StationMessage = z.infer<typeof stationMessageSchema>;

/**
 * Every kind of thing a session says back, sorted once into what a station
 * is sent and what stays on the controller. The check below fails the type
 * check if a kind the runtime gains is in neither list, or in both: whether
 * a learner may see it is decided here, not by default.
 */
export const STATION_OUT_TYPES = ['told', 'refused', 'cue'] as const;
export const CONTROLLER_ONLY_OUT_TYPES = ['snapshot', 'action_marked', 'override_refused', 'suggested', 'ended'] as const;

type Sent = (typeof STATION_OUT_TYPES)[number];
type Kept = (typeof CONTROLLER_ONLY_OUT_TYPES)[number];
type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const everyKindIsSorted: Exact<Sent | Kept, BrainOut['type']> = true;
const noKindIsInBoth: Exact<Sent & Kept, never> = true;
void everyKindIsSorted;
void noKindIsInBoth;

/** Something the session said back that a station shows. */
export const stationOutSchema = z.discriminatedUnion('type', [
  /** A finding or a line: part of the case. `speaker` is who said it. */
  z.object({ type: z.literal('told'), atSec: z.number(), say: z.string(), speaker: z.string().optional() }).strict(),
  /** A press that came to nothing, and why. `ref` is the press's own id. */
  z.object({ type: z.literal('refused'), atSec: z.number(), reason: z.string(), ref: z.string().optional() }).strict(),
  /** A coaching prompt, in the modes that coach. */
  z.object({ type: z.literal('cue'), atSec: z.number(), tier: z.number(), say: z.string().optional() }).strict(),
]);
export type StationOut = z.infer<typeof stationOutSchema>;

export const SESSION_STATES = ['waiting', 'running', 'paused', 'ended'] as const;
export type SessionState = (typeof SESSION_STATES)[number];

export const hostMessageSchema = z.discriminatedUnion('t', [
  /** How to draw the station: names, units and ranges, the strength of a
   *  bag or of something counted one at a time, a syringe's marking and
   *  the tray's shelves where the case has them, and the case's opening
   *  for learners when it has one. */
  z.object({ t: z.literal('view'), view: learnerViewSchema }).strict(),
  /** The session clock and whether it is running. */
  z.object({ t: z.literal('tick'), elapsedSec: z.number(), state: z.enum(SESSION_STATES) }).strict(),
  /** What the session said back that is a learner's to see. */
  z.object({ t: z.literal('out'), outs: z.array(stationOutSchema).min(1) }).strict(),
  /**
   * The case's devices as the session has them (a face mask, an oral
   * airway, a tracheal tube): for each, whether it is on, and the
   * session's count of its changes, which a station sends back with its
   * next request so that one made from an older picture is turned away.
   * Sent whole, when a station joins and whenever one changes. A state and
   * a count, and nothing of what follows from them.
   */
  z
    .object({
      t: z.literal('devices'),
      devices: z.array(z.object({ id, on: z.boolean(), rev: z.number().int().min(0) }).strict()).max(6),
    })
    .strict(),
  /** The controller has this device's message of this number: stop sending it. */
  z.object({ t: z.literal('ack'), device: id, seq: z.number().int().positive() }).strict(),
]);
export type HostMessage = z.infer<typeof hostMessageSchema>;

/**
 * What a station is told of a message the session did not take: for each
 * press in it, that it came to nothing and why. A press taken back is no
 * press, so its closing is not answered.
 */
export function turnedAway(actions: readonly unknown[], atSec: number, reason: string): StationOut[] {
  const refs = new Set<string>();
  for (const action of actions) {
    if (typeof action !== 'object' || action === null) continue;
    const { type, id: own, state, utteranceId } = action as Record<string, unknown>;
    const ref = type === 'utterance' ? (state === 'open' ? own : undefined) : utteranceId;
    if (typeof ref === 'string') refs.add(ref);
  }
  return [...refs].map((ref) => ({ type: 'refused', atSec, reason, ref }));
}

/**
 * What of the session's output a station is shown: findings, refusals and
 * prompts. Everything else is dropped here. `speakerLabel` gives the case's
 * own name for who spoke.
 */
export function forStation(outs: readonly BrainOut[], speakerLabel: (speaker: string) => string | undefined): StationOut[] {
  const shown: StationOut[] = [];
  for (const out of outs) {
    if (out.type === 'told') {
      const speaker = out.speaker ? speakerLabel(out.speaker) : undefined;
      shown.push({ type: 'told', atSec: out.atSec, say: out.say, ...(speaker ? { speaker } : {}) });
    } else if (out.type === 'refused') {
      const ref = 'utteranceId' in out.action ? out.action.utteranceId : undefined;
      shown.push({ type: 'refused', atSec: out.atSec, reason: out.reason, ...(ref ? { ref } : {}) });
    } else if (out.type === 'cue') {
      shown.push({ type: 'cue', atSec: out.atSec, tier: out.tier, ...(out.say ? { say: out.say } : {}) });
    }
  }
  return shown;
}
