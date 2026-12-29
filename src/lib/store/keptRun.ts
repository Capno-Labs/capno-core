import { z } from 'zod';
import { scenarioSchema } from '../engine/schema';
import type { Scenario } from '../engine/types';
import { SESSION_MODES, type InputLogEntry } from '../rules/protocol';
import { stationOutSchema } from '../station/wire';
import type { RunPlace } from './rulesRun';
import { dropSpare, getSpare, hasSpareRoom, putSpare } from './spareRoom';

/**
 * A run with a case's rules on, kept in the tab that hosts it so that
 * reloading the controller's page does not lose it. Everything needed to
 * bring it back is here: which case, the session's id and code, the key
 * its learner stations joined by, and where it stood (`RunPlace`).
 *
 * It is the tab's own (`sessionStorage`): it is gone when the tab is
 * closed, and no other tab writes to it. A tab that the browser duplicates
 * begins with a copy of it, though: one of them hosts an instructor's run
 * (`runHost.ts`), and a learner's solo run goes on in both, apart. What is
 * read back is checked for shape here and its inputs are parsed again by
 * the session, as any input is.
 */

const KEY = 'capno:rules-run:v1';

/**
 * Room set aside in the tab with a run's first copy, and given up when a
 * later one does not fit: a run's copy grows with each input, and the tab
 * can be full by then (it also holds sessions the device could not store).
 * Enough for hundreds of inputs.
 */
const ROOM = 'capno:rules-run:room';
const ROOM_CHARS = 100_000;
/**
 * Whether the copy here is older than the run, since a later one did not
 * fit; the name of the last copy in the browser's spare room
 * (spareRoom.ts); and how many inputs the run had by then. There before the
 * first copy, and as long either way: a tab with no room for one character
 * more can still say so.
 */
const BEHIND = 'capno:rules-run:behind';
/** The run kept here is a copy: another page was found hosting it. */
const COPY = 'capno:rules-run:copy';
interface Mark {
  behind: boolean;
  slot: string;
  inputs: number;
}

const markOf = ({ behind, slot, inputs }: Mark): string => `${behind ? 1 : 0}${slot}${String(inputs).padStart(6, '0')}`;

function readMark(store: Storage | null): Mark | null {
  const [, behind, slot, inputs] = /^([01])([0-9a-f]{8})(\d{6})$/.exec(store?.getItem(BEHIND) ?? '') ?? [];
  return slot === undefined ? null : { behind: behind === '1', slot, inputs: Number(inputs) };
}

/**
 * The name this page writes under in the spare room. No other page has it: a
 * duplicated tab holds the first one's mark, and under the name in it would
 * write over what the first was told is kept. For the same reason a page
 * drops only its own copy. One left by an earlier page may be all that
 * another tab has to come back to, and goes after a day.
 */
let own: string | null = null;
const ownSlot = (): string => (own ??= Math.floor(Math.random() * 2 ** 32).toString(16).padStart(8, '0'));

/** The copy that did not fit, as this page wrote or fetched it last. */
let spare: { text: string; inputs: number } | null = null;
/** This page has asked the spare room for what an earlier one left. */
let fetched = false;

/** What a reload does to this page. For tests. */
export const forgetPage = (): void => {
  own = null;
  spare = null;
  fetched = false;
};

const id = z.string().min(1).max(64);
/** One accepted input: its step, and the learner's action or the
 *  instructor's override, which the session parses again when it is put back. */
const entry = z
  .object({ step: z.number().int().min(0) })
  .passthrough()
  .refine((e) => 'action' in e || 'override' in e);

const keptRunSchema = z
  .object({
    scenarioId: id,
    /** The case it ran, and its version: a kept run is only brought back
     *  into the same case. */
    packId: id,
    packVersion: z.string().min(1).max(64),
    /** What the scenario said (`scenarioPrint`): an edited case keeps its
     *  version unless its author changes it. Absent in a run kept before
     *  this was. */
    scenarioPrint: z.string().min(1).max(32).optional(),
    sessionId: id,
    sessionCode: id,
    stationSecret: z.string().min(1).max(64).nullable(),
    /** How much the run coached, when it was not `practice`: it comes back
     *  at the level it ran at. Absent in a run kept before the level could
     *  be chosen, and for a `practice` run. */
    mode: z.enum(SESSION_MODES).optional(),
    /** Its learner stations are kept to this machine: it comes back so. */
    stationsHere: z.literal(true).optional(),
    /** Its monitor is told to this machine's displays only: it comes back so. */
    displaysHere: z.literal(true).optional(),
    started: z.boolean(),
    steps: z.number().int().min(0),
    inputLog: z.array(entry).max(100_000),
    /** How many of those inputs, the last ones, were still waiting for a
     *  step. Absent when none was, and in a run kept before this was. */
    waiting: z.number().int().positive().optional(),
    stationMessages: z.number().int().min(0),
    /** Its rules go on until an ending is carried out. Absent in a run kept
     *  before that was so, which comes back under the rule it began with. */
    endings: z.literal('carried').optional(),
    /** The instructor had ended it, and it was waiting for an entry that a
     *  learner had begun: it comes back ending. */
    ending: z.literal(true).optional(),
    /** The last message taken from each station, by its own count. */
    stationSeen: z.record(z.string().min(1).max(64), z.number().int().positive()),
    /** What of that message was turned away, for a station that did not
     *  hear so and sends it again. */
    turned: z.record(z.string().min(1).max(64), z.array(stationOutSchema).min(1)).optional(),
    /** The last message taken from what the instructor entered for the
     *  learners, by its own count. Absent until the instructor has entered
     *  one, and in a run kept before they could. */
    padSeen: z.number().int().positive().optional(),
    /** The word its results are tagged with on the displays, so that a
     *  reload does not announce again what learners have read. Absent in a
     *  run kept before results were tagged: it comes back with a new one. */
    displayTag: z
      .string()
      .regex(/^[0-9a-f]{8}$/)
      .optional(),
    /** The institution account that started it: its record is that one's,
     *  whoever is signed in when it is brought back or ends. */
    startedBy: id.optional(),
    /** The program it was started for (`ArchivedSession.program`). */
    program: z.object({ id, name: z.string(), short: z.string().optional() }).strict().optional(),
    /** The instructor does not let learners operate the alarm setup, which
     *  this run cannot offer: for the next one that can. */
    learnerAlarmsOff: z.literal(true).optional(),
  })
  .strict();

export type KeptRun = Omit<z.infer<typeof keptRunSchema>, 'inputLog'> & { inputLog: InputLogEntry[] };

const prints = new WeakMap<Scenario, string>();

/** The same value with every object's keys in one order. */
export const ordered = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(ordered)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([key, v]) => [key, ordered(v)]),
        )
      : value;

/**
 * A short mark of everything a scenario says, to tell an edited case from
 * the one a run was started on. Read through the schema first: a case comes
 * out of storage with its fields in the schema's order, not its author's.
 * It guards against a mistake, not against anyone.
 */
export function scenarioPrint(scenario: Scenario): string {
  const known = prints.get(scenario);
  if (known) return known;
  const parsed = scenarioSchema.safeParse(scenario);
  const text = JSON.stringify(ordered(parsed.success ? parsed.data : scenario));
  // Two 32-bit FNV-1a passes from different starts.
  let a = 0x811c9dc5;
  let b = 0x050c5d1f;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ text.charCodeAt(i), 0x01000193) ^ (b >>> 15);
  }
  const print = [a, b].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('');
  prints.set(scenario, print);
  return print;
}

/** Where a kept run stood, as a `RulesRun` takes it. */
export const placeOf = (kept: KeptRun): RunPlace => ({
  started: kept.started,
  steps: kept.steps,
  inputLog: kept.inputLog,
  ...(kept.waiting === undefined ? {} : { waiting: kept.waiting }),
  stationMessages: kept.stationMessages,
  ...(kept.endings === undefined ? {} : { endings: kept.endings }),
});

function storage(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function parse(raw: string | null | undefined): KeptRun | null {
  if (!raw) return null;
  try {
    const parsed = keptRunSchema.safeParse(JSON.parse(raw));
    return parsed.success ? (parsed.data as unknown as KeptRun) : null;
  } catch {
    return null;
  }
}

/** The run this tab was hosting, if it left one unfinished. After a reload,
 *  ask `keptRunIsAway` first. */
export function readKeptRun(): KeptRun | null {
  try {
    const store = storage();
    return (spare && readMark(store)?.behind && parse(spare.text)) || parse(store?.getItem(KEY));
  } catch {
    return null;
  }
}

/** Whether the last copy of the run is still to be fetched (`fetchKeptRun`). */
export function keptRunIsAway(): boolean {
  try {
    return !fetched && !spare && hasSpareRoom() && readMark(storage())?.behind === true;
  } catch {
    return false;
  }
}

/** Fetch it. Whatever comes of that, `readKeptRun` has the best there is. */
export async function fetchKeptRun(): Promise<void> {
  const mark = readMark(storage());
  const left = mark ? await getSpare(mark.slot) : null;
  fetched = true;
  if (!left) return;
  const [here, there] = [parse(storage()?.getItem(KEY)), parse(left.text)];
  if (!there || (here && (here.sessionId !== there.sessionId || here.inputLog.length > there.inputLog.length))) return;
  spare = { text: left.text, inputs: there.inputLog.length };
}

const put = (store: Storage, key: string, value: string): boolean => {
  try {
    store.setItem(key, value);
    return true;
  } catch {
    return false;
  }
};

/**
 * Keep where the run stands. Where the tab has no room for it, the browser's
 * spare room is asked, and the answer comes later. False when it could not
 * be kept: the run goes on, and a reload would lose it, or what came after
 * the last copy that fitted.
 */
export function writeKeptRun(run: KeptRun): boolean | Promise<boolean> {
  const store = storage();
  if (!store) return false;
  const text = JSON.stringify(run);
  const inputs = run.inputLog.length;
  try {
    const first = store.getItem(KEY) === null;
    let mark = readMark(store);
    if (!mark) {
      mark = { behind: false, slot: ownSlot(), inputs: 0 };
      // No first copy without the word on it: once behind, it would pass for
      // whole. (One an earlier version of this app kept has none, and stays.)
      if (!put(store, BEHIND, markOf(mark))) {
        store.removeItem(ROOM);
        if (!put(store, BEHIND, markOf(mark))) return false;
      }
    }
    const slot = ownSlot();
    if (!put(store, KEY, text)) {
      store.removeItem(ROOM);
      if (!put(store, KEY, text)) {
        // Said before it is written there: a page that dies in between is
        // not taken for whole. The copy an earlier page left is the one to
        // come back to until this page's first is there.
        const before = mark.behind ? mark.slot : slot;
        put(store, BEHIND, markOf({ behind: true, slot: before, inputs }));
        spare = { text, inputs };
        if (!hasSpareRoom()) return false;
        return putSpare({ slot, text, inputs, atMs: Date.now() }).then((kept) => {
          const now = kept && before !== slot ? readMark(store) : null;
          if (now?.behind && now.slot === before) put(store, BEHIND, markOf({ ...now, slot }));
          return kept;
        });
      }
    } else if (first) put(store, ROOM, ' '.repeat(ROOM_CHARS));
    spare = null;
    if (mark.behind) {
      put(store, BEHIND, markOf({ behind: false, slot, inputs: 0 }));
      dropSpare(slot);
    }
    return true;
  } catch {
    return false;
  }
}

/** Give up the room set aside for a run: a finished session needs it more.
 *  False when there was none. */
export function giveUpRoom(): boolean {
  try {
    const store = storage();
    if (!store || store.getItem(ROOM) === null) return false;
    store.removeItem(ROOM);
    return true;
  } catch {
    return false;
  }
}

/** Whether what is kept is without the last of what was done. */
export function keptRunIsBehind(): boolean {
  try {
    const mark = readMark(storage());
    return mark?.behind === true && !(spare && spare.inputs >= mark.inputs);
  } catch {
    return false;
  }
}

/** Note that what this tab keeps is a copy of a run another page hosts: once
 *  that page is gone, it is not to be taken for the run as it was left. */
export function noteCopy(name: string): void {
  const store = storage();
  if (store) put(store, COPY, name);
}

export function isCopy(name: string): boolean {
  try {
    return storage()?.getItem(COPY) === name;
  } catch {
    return false;
  }
}

/** It is this page's to host from here on. */
export function noCopy(): void {
  try {
    storage()?.removeItem(COPY);
  } catch {
    // Nothing noted where there is no storage.
  }
}

/** Keep a run another page has handed over, in place of what is here. */
export function adoptKeptRun(run: KeptRun): boolean | Promise<boolean> {
  const checked = parse(JSON.stringify(run));
  if (!checked) return false;
  clearKeptRun();
  const written = writeKeptRun(checked);
  const orNothing = (kept: boolean) => {
    if (!kept) clearKeptRun();
    return kept;
  };
  return typeof written === 'boolean' ? orNothing(written) : written.then(orNothing);
}

export function clearKeptRun(): void {
  spare = null;
  try {
    if (own && readMark(storage())?.behind) dropSpare(own);
    // The next run's copy is not to be taken for this one's.
    own = null;
    for (const key of [KEY, ROOM, BEHIND, COPY]) storage()?.removeItem(key);
  } catch {
    // Nothing to clear where there is no storage.
  }
}
