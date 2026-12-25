'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { STEP_SEC } from '@/lib/rules/session';
import { leaveRatings } from '@/lib/store/assessmentStore';
import { useControllerStore } from '@/lib/store/controllerStore';
import { clearKeptRun, keptRunIsAway, noCopy, noteCopy, readKeptRun, type KeptRun } from '@/lib/store/keptRun';
import { holdRun, lendRun, runLine, runName, RUN_WAIT_MS, takeRun } from '@/lib/store/runHost';
import { allowed, ASK_CHECK_MS, findRun, giveRun, resumeCopy, takeUpRun, type MoveRules } from '@/lib/store/runMove';
import { listSessions } from '@/lib/store/sessionArchive';

/** Somebody is moving the run here, or it could not be done: for `refused`,
 *  `says` is why. */
interface Trying {
  moving?: boolean;
  failed?: 'no-room' | 'changed' | 'no-answer' | 'ending' | 'late' | 'refused';
  says?: string;
}

export type HostState =
  | { at: 'asking' }
  /** This page hosts: what the tab kept is its own to bring back. */
  | { at: 'here' }
  /** Another page hosts the run this tab has a copy of. `lent`: it was here
   *  until somebody moved it there. */
  | ({ at: 'elsewhere'; lent?: boolean } & Trying)
  /** No page hosts it any more. `recorded`: its record is on this device.
   *  `copyAtSec`: where the copy here stands, if there is one to go on with. */
  | ({ at: 'gone'; recorded: boolean; copyAtSec: number | null } & Trying);

export interface RunHost {
  state: HostState;
  /** Move the run to this page. */
  move: () => void;
  /** Go on with the copy, the page that hosted it being gone. */
  carryOn: () => void;
  /** Leave that run be, and open a new session here. */
  startOther: () => void;
}

const HERE: HostState = { at: 'here' };

/** Whether the run of that name has a record on this device. */
const isRecorded = (name: string): boolean => listSessions().some((s) => (s.firstId ?? s.sessionId) === name.split(':')[0]);
/** Why it was not done, as it is shown. */
const failure = (why: Exclude<Trying['failed'], 'refused' | undefined> | { refused: string }): Trying =>
  typeof why === 'string' ? { failed: why } : { failed: 'refused', says: why.refused };

const locksHere = () => (typeof navigator === 'undefined' ? undefined : navigator.locks);

/**
 * One page hosts an instructor's run (`runHost.ts`). A page asks this before
 * it loads anything into the controller store, and loads only while the
 * state is `here`; what the tab kept elsewhere for want of room has been
 * fetched by then. `fresh`: the page is asked for a new session, so a copy
 * in this tab of another page's run is of no use to it, as it is to a page
 * asked for another scenario. Not `enabled`: a run that goes on in a
 * duplicated tab, apart from the first (a solo run). `rehearsing`: a try of
 * a draft, which hosts nothing and leaves alone what the tab has kept.
 *
 * `canGoOn`: whether the page has the case a run began with, as it was then.
 *
 * An app with cases of its own says when it has found the one the page was
 * asked for (`ready`: until then nothing is run, asked for or let go of), and
 * whether a kept run is of that case (`isMine`). `scenarioId` is then any name for what the page was
 * asked for: under another, all of it is asked again. `moves`: its rules for
 * a move, where not every page that has the case may have the run.
 */
export function useRunHost(
  scenarioId: string,
  {
    enabled: ownsRun = true,
    rehearsing = false,
    fresh,
    ready = true,
    isMine = (run) => run.scenarioId === scenarioId,
    canGoOn,
    moves,
  }: {
    enabled?: boolean;
    rehearsing?: boolean;
    fresh?: () => boolean;
    ready?: boolean;
    isMine?: (run: KeptRun) => boolean;
    canGoOn: (run: KeptRun) => boolean;
    moves?: MoveRules;
  },
): RunHost {
  const enabled = ownsRun && !rehearsing;
  const [state, setState] = useState<HostState>({ at: 'asking' });
  const held = useRef<{ name: string; letGo: () => void; stop?: () => void } | null>(null);
  /** The run another page hosts. */
  const theirs = useRef('');
  const mounted = useRef(false);
  /** Counts what the page was asked for: an answer to an earlier one is not this one's. */
  const visit = useRef(0);
  const now = useRef({ fresh, ready, isMine, canGoOn, moves });
  now.current = { fresh, ready, isMine, canGoOn, moves };
  const waiting = useRef<(() => void)[]>([]);
  useEffect(() => {
    if (ready) waiting.current.splice(0).forEach((go) => go());
  }, [ready]);

  const letGo = useCallback(() => {
    held.current?.stop?.();
    held.current?.letGo();
    held.current = null;
  }, []);

  /** The page that ran it does not now. */
  const gone = useCallback((name: string): HostState => {
    const kept = readKeptRun();
    return {
      at: 'gone',
      recorded: isRecorded(name),
      copyAtSec: kept && runName(kept) === name && now.current.canGoOn(kept) ? kept.steps * STEP_SEC : null,
    };
  }, []);

  useEffect(() => {
    let live = true;
    mounted.current = true;
    visit.current += 1;
    const untilReady = () => new Promise<void>((go) => (now.current.ready ? go() : waiting.current.push(go)));
    const ask = async (): Promise<HostState> => {
      const found = await findRun({
        locks: enabled ? locksHere() : undefined,
        untilReady,
        isMine: (run) => now.current.isMine(run) && !now.current.fresh?.(),
        live: () => live,
        hold: (name, free) => (held.current = { name, letGo: free }),
      });
      if (found.at === 'here') return HERE;
      theirs.current = found.name;
      return found.at === 'free' ? gone(found.name) : { at: 'elsewhere' };
    };
    // Nothing kept: nothing to ask about, and the page opens at once.
    if (rehearsing || (now.current.ready && !keptRunIsAway() && !readKeptRun())) setState(HERE);
    else {
      setState({ at: 'asking' });
      void ask().then((next) => live && setState(next));
    }
    return () => {
      live = false;
      mounted.current = false;
      letGo();
    };
  }, [scenarioId, enabled, rehearsing, gone, letGo]);

  // The run on this page, held in its own name, and given up when asked.
  // What listens for that lasts as long as the lock, not the run: a run
  // being handed over is off this page before it is known to have arrived.
  const sessionId = useControllerStore((s) => s.sessionId);
  const byRules = useControllerStore((s) => s.rules !== null);
  const here = state.at === 'here';
  useEffect(() => {
    const locks = locksHere();
    if (!here || !enabled || !locks || !sessionId) return;
    const kept = readKeptRun();
    const name = kept?.sessionId === sessionId ? runName(kept) : null;
    if (!name) {
      // A run by hand is kept nowhere. One that has ended is still answered
      // for: it is over.
      if (!byRules) letGo();
      return;
    }
    const serve = () => {
      const line = runLine(name);
      const stop = lendRun(line, {
        lend: (asks) => {
          const handed = giveRun(now.current, asks);
          if (typeof handed !== 'string' && !('refused' in handed)) setState({ at: 'elsewhere', lent: true, moving: true });
          return handed;
        },
        gone: () => {
          // The other page has it, in its own tab: what is here is old now.
          clearKeptRun();
          leaveRatings(sessionId);
          theirs.current = name;
          letGo();
          setState({ at: 'elsewhere', lent: true });
        },
        back: () => setState(HERE),
      });
      if (held.current)
        held.current.stop = () => {
          stop();
          line.close();
        };
    };
    if (held.current?.name === name) {
      if (!held.current.stop) serve();
      return;
    }
    letGo();
    let live = true;
    void holdRun(locks, name, RUN_WAIT_MS).then((free) => {
      if (!free) return;
      if (!live || !mounted.current) return free();
      held.current = { name, letGo: free };
      serve();
    });
    return () => {
      live = false;
    };
  }, [here, enabled, sessionId, byRules, letGo]);

  const move = useCallback(() => {
    const locks = locksHere();
    const name = theirs.current;
    if (!locks || !name) return;
    const asked = visit.current;
    const stillHere = () => mounted.current && visit.current === asked;
    setState((s) => (s.at === 'elsewhere' ? { at: 'elsewhere', lent: s.lent, moving: true } : s));
    const ask = async () => {
      const { moves: rules } = now.current;
      // Before the other page stops anything.
      const why = await allowed(rules, name.split(':')[0], ASK_CHECK_MS);
      if (why !== null) return { ok: false, why } as const;
      if (!stillHere()) return { ok: false, why: 'late' } as const;
      const line = runLine(name);
      const taken = await takeRun(
        locks,
        name,
        line,
        crypto.randomUUID(),
        (handed, inTime) => takeUpRun(now.current, handed, () => stillHere() && inTime()),
        rules?.asks(),
      );
      line.close();
      return taken;
    };
    void ask().then((taken) => {
      if (taken.ok) {
        if (!stillHere()) return taken.letGo();
        noCopy();
        held.current = { name, letGo: taken.letGo };
        return setState(HERE);
      }
      if (!stillHere()) return;
      const { why } = taken;
      if (why === 'free' || why === 'over') return setState(gone(name));
      noteCopy(name);
      setState((s) => ({ at: 'elsewhere', lent: s.at === 'elsewhere' && s.lent, ...failure(why) }));
    });
  }, [gone]);

  const carryOn = useCallback(() => {
    const locks = locksHere();
    const name = theirs.current;
    if (!locks || !name) return;
    const asked = visit.current;
    const stillHere = () => mounted.current && visit.current === asked;
    setState((s) => (s.at === 'gone' ? { at: 'gone', recorded: s.recorded, copyAtSec: s.copyAtSec, moving: true } : s));
    void resumeCopy(now.current, { locks, name, recorded: () => isRecorded(name), stillHere }).then((resumed) => {
      if (resumed.ok) {
        noCopy();
        held.current = { name, letGo: resumed.letGo };
        return setState(HERE);
      }
      if (!stillHere()) return;
      const { why } = resumed;
      if (why === 'elsewhere') return setState({ at: 'elsewhere' });
      setState(why === 'recorded' ? gone(name) : { ...gone(name), ...failure(why) });
    });
  }, [gone]);

  const startOther = useCallback(() => {
    clearKeptRun();
    setState(HERE);
  }, []);

  return { state, move, carryOn, startOther };
}
