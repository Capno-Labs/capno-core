'use client';

import { useEffect, useState } from 'react';
import { caseFor } from '@/lib/rules/builtin';
import type { OpeningLine } from '@/lib/rules/case/view';
import type { SessionMode } from '@/lib/rules/protocol';
import { getScenario } from '@/lib/scenarios';
import { useControllerStore } from '@/lib/store/controllerStore';
import { clearKeptRun } from '@/lib/store/keptRun';
import { canGoOn, resumable } from '@/lib/store/resumeRun';
import { sweepSpares } from '@/lib/store/spareRoom';
import { useBeforeUnload } from './useBeforeUnload';
import { useRunHost } from './useRunHost';
import { useWakeLock } from './useWakeLock';

/** Whether the case a page was asked to run is here and can run by itself. */
export type Found = 'looking' | 'no-scenario' | 'no-rules' | 'ready';

export interface UnattendedOptions {
  /**
   * The run is one learner's, on this device: its learner station and its
   * monitor are kept to this machine, so it sends nothing over the network
   * whatever is configured. Only a run that was set up that way is brought
   * back after a reload; anything else this tab had kept is replaced.
   */
  alone?: boolean;
  /** How much a fresh run coaches (`practice` when it is not said). A run
   *  brought back coaches as it did. */
  mode?: SessionMode;
}

/**
 * Hosting a case with nobody at the controls: the page that calls this is
 * the session's one authority (CLAUDE.md, invariant 3), as the faculty
 * controller's page is, with the case's rules doing everything by
 * themselves. The room screen and the solo run are both this.
 *
 * It sets the run up, or brings back the one this tab was hosting; holds
 * the rules at Automatic, since nobody is there to accept a suggestion;
 * keeps the screen awake; and warns before a running case is left. The
 * session stops when the page is left, and what was kept for a reload
 * stays.
 */
export function useUnattendedRun(scenarioId: string, { alone = false, mode }: UnattendedOptions = {}) {
  const { engine, snapshot, sessionId, sessionCode, stationSecret, stationsHere, syncHealth, rules, loadScenario, teardown, start, pause, endAndArchive, endSession, ending, setRulesLevel } =
    useControllerStore();
  const [found, setFound] = useState<Found>('looking');
  /** Bumped to host a fresh session of the same case. */
  const [again, setAgain] = useState(0);
  // One learner's own run goes on in a duplicated tab, apart from the first.
  const host = useRunHost(scenarioId, { enabled: !alone, canGoOn });
  const mayHost = host.state.at === 'here';
  /** The case's opening for learners, as its learner station is sent it:
   *  the page that hosts the run draws it on its start card. */
  const [opening, setOpening] = useState<readonly OpeningLine[]>([]);

  useEffect(() => {
    const scenario = getScenario(scenarioId);
    if (!scenario) {
      setFound('no-scenario');
      return;
    }
    if (!mayHost) return;
    sweepSpares();
    // A run this tab was already hosting comes here as it stands: set up
    // on the controller and handed over, or this page reloaded.
    // Not one with a station and no rules: somebody has to run that case.
    const left = resumable(scenario);
    const kept = left?.pack.byHand ? null : left;
    const back = kept && (!alone || (kept.resume.stationsHere === true && kept.resume.displaysHere === true)) ? kept : null;
    const shipped = back ?? caseFor(scenario);
    if (!shipped) {
      setFound('no-rules');
      return;
    }
    loadScenario(
      scenario,
      undefined,
      back ?? {
        ...shipped,
        level: 'automatic',
        ...(mode ? { mode } : {}),
        ...(alone ? { stationsHere: true, displaysHere: true } : {}),
      },
    );
    setOpening(shipped.view.opening ?? []);
    setFound('ready');
    return () => teardown();
  }, [scenarioId, again, alone, mode, mayHost, loadScenario, teardown]);

  // Nobody is here to accept a suggestion: whatever level a run came in
  // at, on this screen the rules do everything by themselves.
  const level = rules?.level;
  const status = snapshot?.status;
  useEffect(() => {
    if (level !== undefined && level !== 'automatic' && status !== 'ended') setRulesLevel('automatic');
  }, [level, status, setRulesLevel]);

  // Nor to decide about an entry that does not come: the record says so.
  const overdue = ending?.overdue === true;
  useEffect(() => {
    if (overdue) endAndArchive();
  }, [overdue, endAndArchive]);

  useWakeLock(Boolean(snapshot));
  useBeforeUnload(status === 'running' || status === 'paused');

  return {
    found,
    /** Host a fresh session of the same case. */
    runAgain: () => {
      clearKeptRun();
      setAgain((n) => n + 1);
    },
    /** Which page hosts the run, and how to move it here. */
    host,
    opening,
    engine,
    snapshot,
    /** What the session is kept under, once it has ended. */
    sessionId,
    sessionCode,
    stationSecret,
    stationsHere,
    syncHealth,
    rules,
    start,
    pause,
    /** End it, once what a learner is in the middle of entering is in. */
    endAndArchive: () => endSession(),
  };
}
