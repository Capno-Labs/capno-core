'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { SyncHealthBadge } from '@/components/SyncHealthBadge';
import { CopyJoinLinkButton, joinUrl } from '@/components/controller/JoinLink';
import { SoloLink } from '@/components/controller/SoloLink';
import { StationLink } from '@/components/controller/StationLink';
import { cloudEligible } from '@/lib/cloud/outbox';
import { ALARM_PROFILE_LABELS } from '@/lib/engine/types';
import { ALARM_PARAM_META } from '@/lib/engine/vitals';
import { caseFor } from '@/lib/rules/builtin';
import { coaches } from '@/lib/rules/director';
import type { RulesLevel, SessionMode } from '@/lib/rules/protocol';
import { COACHING_ORDER, COACHING_TEXT, RULES_TEXT } from '@/lib/rules/words';
import { getBuiltInScenario, getCustomScenario, getScenario } from '@/lib/scenarios';
import { useControllerStore } from '@/lib/store/controllerStore';

/**
 * Pre-start setup panel, shown while the session is idle: connect the
 * student display, glance over the run configuration, know where the
 * debrief will be stored. Dismissible and purely informational — it never
 * gates the Start button. It lives on the run page (not a separate route)
 * because the session code only exists once the controller has loaded the
 * scenario.
 */
export function PreStartPanel() {
  const { engine, snapshot, sessionCode, syncHealth, rules, coaching, stationSecret, stationsHere, setPreBrief, loadScenario } =
    useControllerStore();
  const [dismissed, setDismissed] = useState(false);
  // The scenario as the library has it: with rules on, the engine's copy is
  // the case's, which may carry events of its own.
  const scenarioId = engine?.scenario.id;
  const authored = useMemo(() => (scenarioId ? getScenario(scenarioId) : undefined), [scenarioId]);
  const shipped = useMemo(() => (authored ? caseFor(authored) : null), [authored]);

  if (!engine || !snapshot || dismissed || snapshot.status !== 'idle') return null;

  const scenario = engine.scenario;
  // The pre-brief rides in the snapshot only while idle, which is the only
  // time this panel shows — so its presence is the toggle's state.
  const preBriefOn = Boolean(snapshot.preBrief);
  const crossDevice = syncHealth.some((h) => h.kind === 'supabase');
  const nibpMin = Math.round((scenario.monitoring?.nibpIntervalSec ?? 180) / 60);
  const actionCount = scenario.expectedActions.length;
  const criticalCount = scenario.expectedActions.filter((a) => a.critical).length;
  const scriptedCount = scenario.events.filter((e) => e.autoAtSec !== undefined).length;
  // Two storage tiers exist today: local-only, or outbox pushes to the
  // institution archive (Supabase configured + signed-in faculty account).
  const storage = cloudEligible()
    ? {
        label: 'Institution archive enabled',
        detail: 'The debrief saves on this device and syncs to your institution archive.',
      }
    : {
        label: 'This device only',
        detail: 'The debrief saves in this browser. Sign in on the Account page to enable the institution archive.',
      };

  // Rules are chosen before the start: the run is set up again on the same
  // session code, so a display that has joined stays joined.
  const chosen: RulesLevel | 'off' = rules?.level ?? 'off';
  // How much the run coaches is chosen before the start too, and only for
  // a case it changes anything in: one with hints, or rules for one level.
  const coached: SessionMode = coaching ?? 'practice';
  const caseCoaches = Boolean(shipped && coaches(shipped.pack.director));
  const offersCoaching = caseCoaches && chosen !== 'off';
  // A solo run's link opens the case on the learner's own device, which
  // has the cases that come with the app and nothing saved in this browser.
  const comesWithTheApp = Boolean(scenarioId && getBuiltInScenario(scenarioId) && !getCustomScenario(scenarioId));
  const chooseRules = (level: RulesLevel | 'off') => {
    if (!authored || !shipped || level === chosen) return;
    loadScenario(authored, sessionCode, level === 'off' ? undefined : { ...shipped, level, mode: coached });
  };
  const chooseCoaching = (mode: SessionMode) => {
    if (!authored || !shipped || chosen === 'off' || mode === coached) return;
    loadScenario(authored, sessionCode, { ...shipped, level: chosen, mode });
  };

  return (
    <section
      className="card space-y-3 ring-1 !ring-brand/30 fit:max-h-[38dvh] fit:shrink-0 fit:overflow-y-auto"
      data-tour="connect"
    >
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-sm font-bold uppercase tracking-wider text-brand-strong">
          Before you start
        </h2>
        <button
          className="text-xs text-faint hover:text-ink-2"
          onClick={() => setDismissed(true)}
        >
          Hide — I know this screen ✕
        </button>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <h3 className="label">Connect the student display</h3>
          <div className="flex flex-wrap items-center gap-3 rounded-ctl bg-panel-2 p-3">
            <span
              className="font-mono text-3xl font-bold tracking-[0.3em] text-ink"
              title="Session code"
              data-session-code
            >
              {sessionCode}
            </span>
            <span className="flex flex-wrap items-center gap-2">
              <CopyJoinLinkButton sessionId={sessionCode} />
              <button
                className="btn-secondary btn-sm"
                onClick={() => window.open(joinUrl(sessionCode), '_blank', 'noopener')}
              >
                Open display ↗
              </button>
              <SyncHealthBadge health={syncHealth} />
            </span>
          </div>
          <p className="text-xs text-faint">
            {crossDevice
              ? 'Cross-device sync is on — displays can join from any device with the link or code.'
              : 'Displays join from this device or another tab of this browser. Joining from a different device needs the cloud realtime backend on both sides.'}
          </p>
          <label className="flex cursor-pointer items-start gap-2 rounded-ctl bg-panel-2 p-3 text-sm">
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
                  : 'Off: displays show the monitor on standby. Turn on to put the patient’s history, allergies, medications, airway exam and plan on the displays — check the Patient tab below first, since learners see it exactly as written.'}
              </span>
            </span>
          </label>
          {shipped && (
            <div className="rounded-ctl bg-panel-2 p-3 text-sm" data-testid="rules-choice">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-ink">The case’s rules</span>
                <span className="flex gap-1" role="group" aria-label="The case’s rules">
                  {(['off', 'suggest', 'automatic'] as const).map((level) => (
                    <button
                      key={level}
                      type="button"
                      className={`btn-sm ${level === chosen ? 'btn-primary' : 'btn-ghost'}`}
                      aria-pressed={level === chosen}
                      data-rules={level}
                      onClick={() => chooseRules(level)}
                    >
                      {level === 'off' ? 'Off' : RULES_TEXT[level].name}
                    </button>
                  ))}
                </span>
              </div>
              <span className="mt-1 block text-xs text-faint">
                {chosen === 'off'
                  ? 'Off: you fire every event and mark every action, as always. This case has rules that act on what learners enter at a learner station: turn them on to open one.'
                  : `${RULES_TEXT[chosen].says} Every control you use is logged as yours. Reset is not available with rules on. Skipping ahead and learners’ alarm setup are not offered.`}
              </span>
              {offersCoaching && (
                <div className="mt-2 border-t border-line pt-2" data-testid="coaching-choice">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-ink">Coaching</span>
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
                  </div>
                  <span className="mt-1 block text-xs text-faint">
                    {COACHING_TEXT[coached].says} It is set for the whole run: choose it before you start.
                  </span>
                </div>
              )}
              {stationSecret && (
                <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-line pt-2" data-testid="station-link">
                  <span className="font-semibold text-ink">Learner station</span>
                  <StationLink code={sessionCode} secret={stationSecret} otherDevices={crossDevice && !stationsHere} />
                  <span className="basis-full text-xs text-faint">
                    Where learners give the drugs, turn the controls and report each step.{' '}
                    {crossDevice && !stationsHere
                      ? 'Open it on the learners’ device with the link or the QR code, or in another window here.'
                      : 'Open it in another window of this browser. A station on another device needs the cloud realtime backend on both sides.'}{' '}
                    The link carries this run’s key, so give it to the learners’ screen only.
                  </span>
                  <span className="basis-full text-xs text-faint">
                    Nobody at the controls?{' '}
                    <Link className="link" href={`/room/${scenario.id}`} data-testid="open-room">
                      Hand this run to the room screen
                    </Link>
                    : it shows the monitor, and the case runs by its rules.
                  </span>
                </div>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-line pt-2" data-testid="solo-link">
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
              </div>
            </div>
          )}
        </div>

        <div className="space-y-2">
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
              {/* On a run with rules a display is never offered the alarm
                  setup, whatever the session's own flag reads. */}
              {snapshot.learnerAlarmSetup && rules === null
                ? ' Learners can silence alarms, set limits and switch alarms off on their display.'
                : ' Only you can change alarm limits.'}
              {snapshot.alarmsOff && snapshot.alarmsOff.length > 0
                ? ` Switched off: ${snapshot.alarmsOff.map((v) => ALARM_PARAM_META[v].label).join(', ')}.`
                : ''}
            </li>
            <li>
              {actionCount} expected learner actions ({criticalCount} critical) — mark them in the
              checklist as you observe.
            </li>
            {scriptedCount > 0 && (
              <li>
                {snapshot.autoEventsEnabled
                  ? `${scriptedCount} scripted deteriorations fire automatically on their authored timeline — toggle "Auto events" in the top bar to take manual control.`
                  : `${scriptedCount} scripted deteriorations with suggested times — auto-fire is off; you press every event. Toggle "Auto events" in the top bar for the authored timeline.`}
              </li>
            )}
            <li>
              <span className="font-semibold text-ink">{storage.label}.</span>{' '}
              <span className="text-muted">{storage.detail}</span>
            </li>
          </ul>
        </div>
      </div>
    </section>
  );
}
