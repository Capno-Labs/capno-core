'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getScenario } from '@/lib/scenarios';
import { STEP_SEC } from '@/lib/rules/session';
import { adoptRatings, leaveRatings, ratingsOf } from '@/lib/store/assessmentStore';
import { keepRunForReload, useControllerStore } from '@/lib/store/controllerStore';
import { adoptKeptRun, clearKeptRun, fetchKeptRun, isCopy, keptRunIsAway, noCopy, noteCopy, readKeptRun, type KeptRun } from '@/lib/store/keptRun';
import { readTicks, writeTicks } from '@/lib/store/keptTicks';
import { resumable } from '@/lib/store/resumeRun';
import { holdRun, lendRun, runLine, runName, RUN_WAIT_MS, takeRun, type Handed, type Kept } from '@/lib/store/runHost';
import { listSessions } from '@/lib/store/sessionArchive';

export type HostState =
  | { at: 'asking' }
  /** This page hosts: what the tab kept is its own to bring back. */
  | { at: 'here' }
  /** Another page hosts the run this tab has a copy of. `lent`: it was here
   *  until somebody moved it there. `failed`: it could not be moved. */
  | { at: 'elsewhere'; lent?: boolean; moving?: boolean; failed?: 'no-room' | 'changed' | 'no-answer' }
  /** No page hosts it any more. `recorded`: its record is on this device.
   *  `copyAtSec`: where the copy here stands, if there is one to go on with. */
  | { at: 'gone'; recorded: boolean; copyAtSec: number | null };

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

/** What is kept in this tab, as the page that hosts it gives it away. */
function handOver(): Handed | 'over' | 'stays' {
  const { snapshot, teardown } = useControllerStore.getState();
  if (!snapshot || snapshot.status === 'ended') return 'over';
  keepRunForReload();
  const run = readKeptRun();
  // A case edited since the start: the run goes on here, where it is
  // loaded, and could be loaded nowhere else, nor here again.
  if (!run || !canGoOn(run)) return 'stays';
  teardown();
  const { sessionId } = run;
  const ratings = ratingsOf(sessionId);
  return { run, ratings: ratings?.record ?? null, ratingsLost: ratings?.lost, said: [...readTicks('said', sessionId)], script: [...readTicks('script', sessionId)] };
}

/** Whether this page's case and app are the ones the run began with. */
function canGoOn(run: KeptRun): boolean {
  const scenario = getScenario(run.scenarioId);
  return scenario !== undefined && resumable(scenario, run) !== null;
}

async function takeUp({ run, ratings, ratingsLost = false, said, script }: Handed): Promise<Kept> {
  // Asked first: what this page could not bring back would be lost with it.
  if (!canGoOn(run)) return 'changed';
  // All of it or none. The run last: where the tab is full it has the spare
  // room to go to, and the rest has only the tab.
  clearKeptRun();
  const whole =
    adoptRatings(run.sessionId, ratings, ratingsLost) &&
    writeTicks('said', run.sessionId, new Set(said)) &&
    writeTicks('script', run.sessionId, new Set(script)) &&
    (await adoptKeptRun(run));
  if (whole) return 'kept';
  leaveRatings(run.sessionId);
  return 'no-room';
}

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
 */
export function useRunHost(
  scenarioId: string,
  { enabled: ownsRun = true, rehearsing = false, fresh }: { enabled?: boolean; rehearsing?: boolean; fresh?: () => boolean } = {},
): RunHost {
  const enabled = ownsRun && !rehearsing;
  const [state, setState] = useState<HostState>({ at: 'asking' });
  const held = useRef<{ name: string; letGo: () => void; stop?: () => void } | null>(null);
  /** The run another page hosts. */
  const theirs = useRef('');
  const mounted = useRef(false);
  const isFresh = useRef(fresh);
  isFresh.current = fresh;

  const letGo = useCallback(() => {
    held.current?.stop?.();
    held.current?.letGo();
    held.current = null;
  }, []);

  /** The page that ran it does not now. */
  const gone = useCallback((name: string): HostState => {
    const id = name.split(':')[0];
    const kept = readKeptRun();
    return {
      at: 'gone',
      recorded: listSessions().some((s) => (s.firstId ?? s.sessionId) === id),
      copyAtSec: kept && runName(kept) === name && canGoOn(kept) ? kept.steps * STEP_SEC : null,
    };
  }, []);

  useEffect(() => {
    let live = true;
    mounted.current = true;
    const ask = async (): Promise<HostState> => {
      if (keptRunIsAway()) await fetchKeptRun();
      const locks = locksHere();
      const kept = readKeptRun();
      if (!enabled || !locks || !kept) return HERE;
      const name = runName(kept);
      const free = (await holdRun(locks, name, 0)) ?? (await holdRun(locks, name, RUN_WAIT_MS));
      if (!live) {
        free?.();
        return HERE;
      }
      if (free && !isCopy(name)) {
        held.current = { name, letGo: free };
        return HERE;
      }
      free?.();
      if (kept.scenarioId !== scenarioId || isFresh.current?.()) {
        clearKeptRun();
        return HERE;
      }
      noteCopy(name);
      theirs.current = name;
      return free ? gone(name) : { at: 'elsewhere' };
    };
    // Nothing kept: nothing to ask about, and the page opens at once.
    if (rehearsing || (!keptRunIsAway() && !readKeptRun())) setState(HERE);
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
        lend: () => {
          const handed = handOver();
          if (typeof handed !== 'string') setState({ at: 'elsewhere', lent: true, moving: true });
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
    setState((s) => (s.at === 'elsewhere' ? { at: 'elsewhere', lent: s.lent, moving: true } : s));
    const line = runLine(name);
    void takeRun(locks, name, line, crypto.randomUUID(), takeUp).then((taken) => {
      line.close();
      if (taken.ok) {
        if (!mounted.current) return taken.letGo();
        noCopy();
        held.current = { name, letGo: taken.letGo };
        return setState(HERE);
      }
      if (!mounted.current) return;
      const failed = taken.why;
      if (failed === 'free' || failed === 'over') return setState(gone(name));
      noteCopy(name);
      setState((s) => ({ at: 'elsewhere', lent: s.at === 'elsewhere' && s.lent, failed }));
    });
  }, [gone]);

  const carryOn = useCallback(() => {
    const locks = locksHere();
    const name = theirs.current;
    if (!locks) return;
    void holdRun(locks, name, 0).then((free) => {
      if (!free) return setState({ at: 'elsewhere' });
      if (!mounted.current) return free();
      noCopy();
      held.current = { name, letGo: free };
      setState(HERE);
    });
  }, []);

  const startOther = useCallback(() => {
    clearKeptRun();
    setState(HERE);
  }, []);

  return { state, move, carryOn, startOther };
}
