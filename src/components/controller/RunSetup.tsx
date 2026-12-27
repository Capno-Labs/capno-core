'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { SyncHealthBadge } from '@/components/SyncHealthBadge';
import { CopyJoinLinkButton, joinUrl } from '@/components/controller/JoinLink';
import { SoloLink } from '@/components/controller/SoloLink';
import { StationLink } from '@/components/controller/StationLink';
import { useAuthStore } from '@/lib/cloud/authStore';
import { savedWhere } from '@/components/controller/savedWhere';
import { uploadsAs } from '@/lib/cloud/outbox';
import { programLabel } from '@/lib/cloud/programLabel';
import { chooseProgram, loadPrograms, programGone, programNow, programsOf, usePrograms } from '@/lib/cloud/programs';
import { optionalConflicts, type StartsBy } from '@/lib/engine/flow';
import { ALARM_PROFILE_LABELS } from '@/lib/engine/types';
import { ALARM_PARAM_META } from '@/lib/engine/vitals';
import { caseFor, stationCaseFor } from '@/lib/rules/builtin';
import { coaches } from '@/lib/rules/director';
import type { RulesLevel, SessionMode } from '@/lib/rules/protocol';
import { COACHING_ORDER, COACHING_TEXT, RULES_TEXT } from '@/lib/rules/words';
import { getBuiltInScenario, getCustomScenario, getScenario } from '@/lib/scenarios';
import { useControllerStore, type HostedRules } from '@/lib/store/controllerStore';
import { readTry } from '@/lib/store/tryRun';

/** Why an event marked optional is not treated as one, said before Start. */
const FIRES_BY: Record<StartsBy, string> = {
  timer: 'it has a time of its own, when it fires by itself with auto events on',
  phase: 'it fires by itself when its phase starts',
  rule: 'this case’s rules can fire it by themselves',
};

/**
 * The studio's piece in the run screen's Set up tab (`RunCockpit`): connect
 * the student display, the pre-brief, the case's rules and the learner
 * station, a solo run, and what this run is set to. It is the tab that is
 * open before the start, and one tap away after it: the station's link,
 * the display's join link and what the run is set to stay here for the
 * whole run. What can be chosen only before the start (the pre-brief,
 * turning the rules on or off, coaching, handing the run to the room
 * screen) is offered only then. Nothing here gates the Start button.
 */
export function RunSetup() {
  const { engine, snapshot, sessionCode, syncHealth, rules, coaching, stationSecret, stationsHere, startedBy, startedFor, tryRun, setPreBrief, changeSession } =
    useControllerStore();
  // The scenario as the library has it: with rules on, the engine's copy is
  // the case's, which may carry events of its own.
  const scenarioId = engine?.scenario.id;
  // A try runs the editor's draft, which the library does not have.
  const authored = useMemo(
    () => (!scenarioId ? undefined : tryRun ? readTry()?.scenario : getScenario(scenarioId)),
    [scenarioId, tryRun],
  );
  const shipped = useMemo(() => (authored ? caseFor(authored) : null), [authored]);
  // A case with no rules can take a learner station all the same.
  const tray = useMemo(() => (authored ? stationCaseFor(authored) : null), [authored]);

  /** A change that would lose some of the setup, waiting for a yes. */
  const [asked, setAsked] = useState<{
    sessionId: string;
    /** How much the rules did when it was asked: the answer is for that run. */
    level: RulesLevel | undefined;
    at: 'rules' | 'station';
    rules: HostedRules | undefined;
    lost: string[];
  } | null>(null);

  // The programs it could be for, asked again for each run: the page can have
  // been open for days. What a run was started for is not changed by it.
  usePrograms();
  const user = useAuthStore((s) => s.user?.id);
  const role = useAuthStore((s) => s.profile?.role);
  const loaded = snapshot?.sessionId;
  useEffect(() => {
    if (!tryRun) void loadPrograms();
  }, [loaded, user, role, tryRun]);

  if (!engine || !snapshot) return null;

  const scenario = engine.scenario;
  const idle = snapshot.status === 'idle';
  const over = snapshot.status === 'ended';
  // The pre-brief rides in the snapshot only while idle.
  const preBriefOn = Boolean(snapshot.preBrief);
  // A try is told to this machine only, whatever the device could reach.
  const crossDevice = !tryRun && syncHealth.some((h) => h.kind === 'supabase');
  const nibpMin = Math.round((scenario.monitoring?.nibpIntervalSec ?? 180) / 60);
  const actionCount = scenario.expectedActions.length;
  const criticalCount = scenario.expectedActions.filter((a) => a.critical).length;
  const notOptional = optionalConflicts(scenario, engine.getRuleFiredEventIds());
  const scriptedCount = scenario.events.filter((e) => e.autoAtSec !== undefined).length;
  // Two storage tiers exist today: local-only, or outbox pushes to the
  // institution archive (Supabase configured + signed-in faculty account).
  // A run that has started is uploaded for the account that started it.
  const as = uploadsAs();
  const runBy = startedBy === undefined ? as : startedBy;
  const known = programsOf(runBy ?? as);
  const program = startedBy === undefined ? programNow(as) : startedFor;
  const gone = programGone(as);
  const choices = known.kind === 'programs' && known.programs.length > (program ? 1 : 0) ? known.programs : null;
  const storage = savedWhere({ tryRun, started: startedBy !== undefined, runBy, as, program, known });

  // Rules and the station are turned on or off before the start: the case
  // is loaded again on the same code with what was set up given to it
  // again, and it asks first where some of that would be lost. Once rules
  // are on, how much they do is chosen at the top of this tab.
  // Said yes to, it looks once more: what has been set up since it asked
  // is asked about too.
  const change = (at: 'rules' | 'station', next: HostedRules | undefined, agreed?: string[]) => {
    if (!authored) return;
    const lost = changeSession(authored, next, agreed);
    setAsked(lost.length > 0 ? { sessionId: snapshot.sessionId, level: rules?.level, at, rules: next, lost } : null);
  };
  const question = (at: 'rules' | 'station') =>
    idle &&
    authored &&
    asked?.at === at &&
    asked.sessionId === snapshot.sessionId &&
    asked.level === rules?.level && (
      <div className="space-y-2 rounded-ctl bg-panel-2 p-2.5" role="alertdialog" aria-label="Restart setup" data-testid="restart-setup">
        <p className="text-ink">
          This changes the kind of run, and cannot carry over: <strong>{asked.lost.join(', ')}</strong>. Everything else you
          have set up is kept.
        </p>
        <span className="flex gap-2">
          <button type="button" className="btn-secondary btn-sm" autoFocus onClick={() => setAsked(null)}>
            Cancel
          </button>
          <button
            type="button"
            className="btn-danger btn-sm"
            onClick={() => change(at, asked.rules, asked.lost)}
          >
            Restart setup
          </button>
        </span>
      </div>
    );
  const chosen: RulesLevel | 'off' = rules?.level ?? 'off';
  const coached: SessionMode = coaching ?? 'practice';
  const caseCoaches = Boolean(shipped && coaches(shipped.pack.director));
  const offersCoaching = caseCoaches && chosen !== 'off';
  // A solo run's link opens the case on the learner's own device, which
  // has the cases that come with the app and nothing saved in this browser.
  const comesWithTheApp = Boolean(scenarioId && getBuiltInScenario(scenarioId) && !getCustomScenario(scenarioId));
  const chooseRules = (level: RulesLevel | 'off') => {
    if (!idle || !authored || !shipped || level === chosen) return;
    change('rules', level === 'off' ? undefined : { ...shipped, level, mode: coached });
  };
  const withStation = rules?.byHand === true;
  const chooseStation = (on: boolean) => {
    if (!idle || !authored || !tray || on === withStation) return;
    change('station', on ? { ...tray, level: 'manual' } : undefined);
  };
  const chooseCoaching = (mode: SessionMode) => {
    if (!idle || !authored || !shipped || chosen === 'off' || mode === coached) return;
    change('rules', { ...shipped, level: chosen, mode });
  };

  const stationHow = `${
    crossDevice && !stationsHere
      ? 'Open it on the learners’ device with the link or the QR code, or in another window here.'
      : tryRun
        ? 'Open it in another window of this browser. A try is on this device only.'
        : 'Open it in another window of this browser. A station on another device needs the cloud realtime backend on both sides.'
  } The link carries this run’s key, so give it to the learners’ screen only.`;

  return (
    <div className="space-y-3" data-testid="run-setup">
      {idle && !tryRun && as && choices && (
        <section className="card space-y-2 !p-3 text-sm" data-testid="program-choice" aria-label="Program">
          <label className="block space-y-1">
            <span className="label">Program this session is for</span>
            <select className="input" value={program?.id ?? ''} onChange={(e) => chooseProgram(as, e.target.value)}>
              <option value="" disabled>
                Choose a program
              </option>
              {choices.map((p) => (
                <option key={p.id} value={p.id}>
                  {programLabel(p)}
                </option>
              ))}
            </select>
          </label>
          <p className="text-xs text-faint">
            {program
              ? `The debrief is uploaded to ${programLabel(program)} and nowhere else. This is fixed when you start. “Run next student” keeps it for this case.`
              : gone
              ? `You no longer have access to ${programLabel(gone)}. Choose another only if this session is for it. If you start without one, the debrief stays on this device and is not uploaded.`
              : 'If you start without one, the debrief stays on this device and is not uploaded.'}
          </p>
        </section>
      )}
      <section className="card space-y-2 !p-3" data-tour="connect" aria-label="Connect the student display">
        <h3 className="label">Connect the student display</h3>
        <div className="flex flex-wrap items-center gap-2 rounded-ctl bg-panel-2 p-2.5">
          <span className="font-mono text-2xl font-bold tracking-[0.3em] text-ink" title="Session code">
            {sessionCode}
          </span>
          <SyncHealthBadge health={syncHealth} />
          <span className="flex basis-full flex-wrap items-center gap-2">
            <CopyJoinLinkButton sessionId={sessionCode} thisMachine={tryRun} />
            <button
              className="btn-secondary btn-sm"
              onClick={() => window.open(joinUrl(sessionCode, tryRun), '_blank', 'noopener')}
            >
              Open display ↗
            </button>
          </span>
        </div>
        <p className="text-xs text-faint">
          {tryRun
            ? 'A try is on this device only: a display joins from another tab or window of this browser.'
            : crossDevice
            ? 'Cross-device sync is on — displays can join from any device with the link or code.'
            : 'Displays join from this device or another tab of this browser. Joining from a different device needs the cloud realtime backend on both sides.'}
        </p>
        {idle && (
          <label className="flex cursor-pointer items-start gap-2 rounded-ctl bg-panel-2 p-2.5 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 accent-brand"
              checked={preBriefOn}
              onChange={(e) => setPreBrief(e.target.checked)}
            />
            <span>
              <span className="font-semibold text-ink">Show the patient pre-brief until Start</span>
              <span className="block text-xs text-faint">
                {preBriefOn
                  ? 'Displays now show the patient’s history, allergies, medications, airway exam and plan, exactly as written in the scenario — never its title or events. The monitor takes over when you start.'
                  : 'Off: displays show the monitor on standby. Turn on to put the patient’s history, allergies, medications, airway exam and plan on the displays — check the Patient tab first, since learners see it exactly as written.'}
              </span>
            </span>
          </label>
        )}
      </section>

      {shipped && (
        <section className="card space-y-2 !p-3 text-sm" data-testid="rules-choice" aria-label="Rules and station">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="label">The case’s rules</h3>
            {idle && (
              <span className="flex gap-1" role="group" aria-label="The case’s rules">
                {(['off', 'suggest', 'automatic'] as const).map((level) =>
                  // With the rules on, how much they do is chosen at the
                  // top of this tab; here they are only turned off.
                  chosen !== 'off' && level !== 'off' ? null : (
                    <button
                      key={level}
                      type="button"
                      className={`btn-sm ${level === chosen ? 'btn-primary' : 'btn-ghost'}`}
                      aria-pressed={level === chosen}
                      data-rules={level}
                      onClick={() => chooseRules(level)}
                    >
                      {level === 'off' ? (chosen === 'off' ? 'Off' : 'Turn off') : RULES_TEXT[level].name}
                    </button>
                  ),
                )}
              </span>
            )}
          </div>
          <span className="block text-xs text-faint">
            {chosen === 'off'
              ? idle
                ? 'Off: you fire every event and mark every action, as always. This case has rules that act on what learners enter at a learner station: turn them on before Start to have one. Its link can then be opened during the run. A run with rules has no Reset, no skipping ahead and no learners’ alarm setup.'
                : 'Off for this run: you fire every event and mark every action.'
              : `${RULES_TEXT[chosen].says} Every control you use is logged as yours. Reset is not available with rules on. Skipping ahead and learners’ alarm setup are not offered.`}
          </span>
          {question('rules')}
          {offersCoaching && (
            <div className="border-t border-line pt-2" data-testid="coaching-choice">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-ink">Coaching</span>
                {idle ? (
                  <span className="flex gap-1" role="group" aria-label="Coaching">
                    {COACHING_ORDER.map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        className={`btn-sm ${mode === coached ? 'btn-primary' : 'btn-ghost'}`}
                        aria-pressed={mode === coached}
                        data-coaching={mode}
                        onClick={() => chooseCoaching(mode)}
                      >
                        {COACHING_TEXT[mode].name}
                      </button>
                    ))}
                  </span>
                ) : (
                  <span className="text-ink-2">{COACHING_TEXT[coached].name}</span>
                )}
              </div>
              <span className="mt-1 block text-xs text-faint">
                {COACHING_TEXT[coached].says} It is set for the whole run{idle ? ': choose it before you start.' : '.'}
              </span>
            </div>
          )}
          {stationSecret && !over && (
            <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2" data-testid="station-link">
              <span className="font-semibold text-ink">Learner station</span>
              <StationLink code={sessionCode} secret={stationSecret} otherDevices={crossDevice && !stationsHere} thisMachine={tryRun} />
              <span className="basis-full text-xs text-faint">
                Where learners give the drugs, turn the controls and report each step. {stationHow}
              </span>
              {idle && !tryRun && (
                <span className="basis-full text-xs text-faint">
                  Nobody at the controls?{' '}
                  <Link className="link" href={`/room/${scenario.id}`} data-testid="open-room">
                    Hand this run to the room screen
                  </Link>
                  : it shows the monitor, and the case runs by its rules.
                </span>
              )}
            </div>
          )}
          {/* A solo run and the room screen open the case as it is saved, not a draft. */}
          {!tryRun && <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2" data-testid="solo-link">
            <span className="font-semibold text-ink">Solo run</span>
            <SoloLink scenarioId={scenario.id} mode={offersCoaching ? coached : undefined} />
            <span className="basis-full text-xs text-faint">
              One learner works this case alone on their own device: the monitor and a learner station on one page, the
              case running by its rules. It is practice, not an exam: the case and its rules are in the learner’s
              browser.{' '}
              {offersCoaching ? `The link coaches as chosen above (${COACHING_TEXT[coached].name}). ` : ''}
              {comesWithTheApp
                ? 'Send the link; it needs no account and no network once the page has loaded.'
                : 'This case is saved in this browser, so the link opens it only here.'}
            </span>
          </div>}
        </section>
      )}

      {tray && (
        <section className="card space-y-2 !p-3 text-sm" data-testid="station-choice" aria-label="Learner station">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="label">Learner station</h3>
            {idle && (
              <span className="flex gap-1" role="group" aria-label="Learner station">
                {[false, true].map((on) => (
                  <button
                    key={String(on)}
                    type="button"
                    className={`btn-sm ${on === withStation ? 'btn-primary' : 'btn-ghost'}`}
                    aria-pressed={on === withStation}
                    data-station={on ? 'on' : 'off'}
                    onClick={() => chooseStation(on)}
                  >
                    {on ? 'On' : 'Off'}
                  </button>
                ))}
              </span>
            )}
          </div>
          <p className="text-xs text-faint">
            {withStation
              ? `On: what learners give, and a call for help, is written in the log with its time. It marks nothing and changes nothing on the monitor: you run the case, as always. ${over ? '' : 'Learners can open the station link now or at any time during the run. '}Not available on this run: Reset, skipping ahead and learners’ alarm setup.`
              : idle
                ? 'Off: learners say what they give, as always. On gives them a touch screen with a tray of drugs and fluids and a call for help. Turn on the station before Start. Once enabled, learners can open the station link during the run. A run with a station has no Reset, no skipping ahead and no learners’ alarm setup.'
                : 'Off for this run. A station is turned on before Start.'}
          </p>
          {question('station')}
          {withStation && stationSecret && !over && (
            <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2" data-testid="station-link">
              <StationLink code={sessionCode} secret={stationSecret} otherDevices={crossDevice && !stationsHere} thisMachine={tryRun} />
              <span className="basis-full text-xs text-faint">
                {stationHow} When learners tell you instead, enter it in the Learners tab.
              </span>
            </div>
          )}
        </section>
      )}

      <section className="card space-y-1.5 !p-3" aria-label="This run">
        <h3 className="label">This run</h3>
        <ul className="space-y-1 text-sm text-ink-2">
          <li>
            {scenario.monitoring?.artLine
              ? 'Arterial line — the monitor shows live blood pressure.'
              : `NIBP cuff every ${nibpMin} min — the monitor shows the last reading, not live pressure.`}
          </li>
          <li>
            Alarms {snapshot.alarmsSilenced ? 'paused' : 'on'} — toggle above the monitor preview.
            {snapshot.alarmProfile && snapshot.alarmProfile !== 'adult'
              ? ` ${ALARM_PROFILE_LABELS[snapshot.alarmProfile]} alarm limits.`
              : ''}
            {scenario.monitoring?.alarmLimits ? ' This case sets some limits of its own.' : ''}
            {/* On a run with rules or a station a display is never offered the alarm
                setup, whatever the session's own flag reads. */}
            {snapshot.learnerAlarmSetup && rules === null
              ? ' Learners can silence alarms, set limits and switch alarms off on their display.'
              : ' Only you can change alarm limits.'}
            {snapshot.alarmsOff && snapshot.alarmsOff.length > 0
              ? ` Switched off: ${snapshot.alarmsOff.map((v) => ALARM_PARAM_META[v].label).join(', ')}.`
              : ''}
          </li>
          <li>
            {actionCount} expected learner actions ({criticalCount} critical) — mark them in the checklist as you
            observe.
          </li>
          {scriptedCount > 0 && (
            <li>
              {snapshot.autoEventsEnabled
                ? `${scriptedCount} scripted deteriorations fire automatically on their authored timeline — turn "Auto events" off in the bar's menu (⋯) to take manual control.`
                : `${scriptedCount} scripted deteriorations with suggested times — auto-fire is off; you press every event. Turn "Auto events" on in the bar's menu (⋯) for the authored timeline.`}
            </li>
          )}
          {idle &&
            notOptional.map(({ event, by }) => (
              <li key={event.id} data-not-optional={event.id}>
                “{event.label}” is marked optional, but {FIRES_BY[by]}, so it is offered in its usual order.
              </li>
            ))}
          <li>
            <span className="font-semibold text-ink">{storage.label}.</span>{' '}
            <span className="text-muted">{storage.detail}</span>
          </li>
        </ul>
      </section>
    </div>
  );
}
