'use client';

import { useRef, useState } from 'react';
import { ACTION_LEGEND, ActionMarkRow } from '@/components/controller/ActionMarkRow';
import { useKeptScroll } from '@/components/controller/useKeptScroll';
import { fireOnce } from '@/components/controller/fireOnce';
import { CATEGORY_DOT } from '@/components/eventCategories';
import { Icon } from '@/components/ui/Icon';
import { EventHandTag } from '@/components/controller/EventHandTag';
import { asPrinted, drawnAs, eventHand, fireWay, nextPhase, type EventStanding } from '@/lib/engine/flow';
import type { Cue, Phase, ScenarioEvent } from '@/lib/engine/types';
import { describeEvent } from '@/lib/scenarios/progression';
import { scriptedEventIds } from '@/lib/scenarios/script';
import { useControllerStore } from '@/lib/store/controllerStore';

/** Pointer fires closer together than this are one tap landing twice. */
const FIRE_LOCKOUT_MS = 400;

const KIND_TAG = 'w-12 shrink-0 pt-0.5 text-[10px] font-extrabold uppercase tracking-[0.11em]';

/** The button for an event a line fires. Without `onFire` (the session has
 *  ended) it is the event to read, and whether it fired. */
function FireButton({
  event,
  fired,
  onFire,
  standing,
}: {
  event: ScenarioEvent;
  fired: boolean;
  onFire?: (eventId: string) => void;
  /** On a run with rules: whose each event is as the run stands. */
  standing?: EventStanding;
}) {
  // What the line may print of the change: never a number this patient works out itself.
  const way = fireWay(event.id, standing);
  // Nothing of one the patient will not take: not what it would set, not a
  // note in the log (it is refused before it is logged), not "Not fired".
  const printed = way === 'none' ? '' : describeEvent(asPrinted(event, standing));
  // Without a way to fire it from here, it is the event to read: after the
  // session, one the patient will not take, one the case fires or is
  // offering (fired early on purpose from the event list, answered where
  // it is offered).
  if (!onFire || way !== 'fire') {
    return (
      <div
        data-script-event={event.id}
        data-script-held={onFire ? way : undefined}
        className="flex w-full items-start gap-2 rounded-ctl bg-panel-2/60 px-2.5 py-2 ring-1 ring-line"
      >
        <span className={`mt-[5px] h-2 w-2 shrink-0 rounded-full ${CATEGORY_DOT[event.category]}`} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold leading-snug text-ink-2">{event.label || 'Untitled change'}</span>
          {printed && <span className="mt-0.5 block text-xs leading-snug text-muted">{printed}</span>}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5 self-center">
          {standing && <EventHandTag hand={eventHand(event.id, standing)} />}
          {(!onFire || fired) && way !== 'none' && <span className="text-[11px] font-semibold text-muted">{fired ? 'Fired' : 'Not fired'}</span>}
        </span>
      </div>
    );
  }
  return (
    <button
      type="button"
      data-script-fire={event.id}
      onClick={() => onFire(event.id)}
      className={`flex w-full items-start gap-2 rounded-ctl px-2.5 py-2 text-left ring-1 transition ${
        fired
          ? 'bg-panel-2/60 ring-line hover:bg-panel-2'
          : 'bg-brand-soft ring-brand/40 hover:bg-brand-soft/70'
      }`}
      title={fired ? `Fire “${event.label}” again` : `Fire “${event.label}”`}
    >
      <span className={`mt-[5px] h-2 w-2 shrink-0 rounded-full ${CATEGORY_DOT[event.category]}`} />
      <span className="min-w-0 flex-1">
        <span className={`block text-sm font-bold leading-snug ${fired ? 'text-ink-2' : 'text-ink'}`}>
          {event.label || 'Untitled change'}
        </span>
        {printed && <span className="mt-0.5 block text-xs leading-snug text-muted">{printed}</span>}
      </span>
      <span
        className={`shrink-0 self-center rounded-ctl px-2 py-1 text-[11px] font-bold ${
          fired ? 'bg-panel-3 text-ink-2' : 'bg-brand text-on-brand'
        }`}
      >
        {fired ? '↻ Again' : 'Fire'}
      </span>
    </button>
  );
}

/**
 * One line of the script: to say or do (tap to tick it off), to do only if
 * something happens, or a change to the patient, which is the button that
 * fires it. The script and the Now view draw the same line.
 */
export function ScriptLine({
  cue,
  event,
  fired,
  ticked,
  onTick,
  onFire,
  standing,
}: {
  cue: Cue;
  /** The event the line fires, while the case still has it. */
  event: ScenarioEvent | undefined;
  /** Whether that event has fired. */
  fired: boolean;
  ticked: boolean;
  onTick: (cueId: string) => void;
  /** Left out once the session has ended: nothing can be fired. */
  onFire?: (eventId: string) => void;
  /** On a run with rules: whose each event is as the run stands. */
  standing?: EventStanding;
}) {
  if (cue.kind === 'sim') {
  return (
      <li data-script-line={cue.id} className="space-y-1">
        {cue.text.trim() && <p className="px-0.5 text-xs font-semibold text-ink-2">{cue.text}</p>}
        {event ? <FireButton event={event} fired={fired} onFire={onFire} standing={standing} /> : <p className="text-xs text-faint">This change is no longer in the case.</p>}
      </li>
    );
  }
  if (cue.kind === 'if') {
  return (
      <li
        data-script-line={cue.id}
        className="space-y-1 rounded-ctl bg-warn-soft/60 px-2.5 py-2 ring-1 ring-warn/30"
      >
        <p className="text-xs leading-snug text-ink-2">
          <span className="font-extrabold uppercase tracking-[0.08em] text-warn-strong">If </span>
          {cue.when}
        </p>
        <p className="text-sm leading-snug text-ink">
          {cue.as && <span className="font-semibold text-ink-2">{cue.as}: </span>}
          {cue.text}
        </p>
        {event && <FireButton event={event} fired={fired} onFire={onFire} standing={standing} />}
      </li>
    );
  }
  return (
    <li data-script-line={cue.id}>
      <button
        type="button"
        aria-pressed={ticked}
        onClick={() => onTick(cue.id)}
        title={ticked ? 'Ticked off. Tap to untick.' : 'Tap to tick this line off (on this screen only)'}
        className={`flex min-h-9 w-full items-start gap-2 rounded-ctl px-2.5 py-2 text-left hover:bg-panel-2 ${
          ticked ? 'opacity-55' : ''
        }`}
      >
        <span className={`${KIND_TAG} ${cue.kind === 'say' ? 'text-brand-strong' : 'text-muted'}`}>
          {ticked ? '✓' : cue.kind === 'say' ? 'Say' : 'Do'}
        </span>
        <span className={`min-w-0 flex-1 text-sm leading-snug text-ink ${ticked ? 'line-through' : ''}`}>
          {cue.as && <span className="font-semibold text-ink-2">As {cue.as}: </span>}
          {cue.text}
        </span>
      </button>
    </li>
  );
}

/**
 * The run sheet, on the run screen: the case's script for the phase it is
 * in, in the order the author wrote it.
 *
 * Before the start it leads with the scene to read aloud. Then, for the
 * current phase: what is going on, the instructor's lines (a line that
 * changes the patient is the button that fires its event), what the
 * learners should do with their marks, and what to wait for before moving
 * on, beside the button that moves on. The other phases are folded under it
 * and open for reading ahead; opening one does not move the case.
 *
 * Nothing here decides anything. An "if" line is the instructor's to judge,
 * a line ticked off is a place-marker on this screen only (it is not in the
 * record), and phases move when the instructor says. Events the script does
 * not mention are still on the "All events" view.
 */
export function ScriptPanel({
  ticked,
  onTick,
}: {
  /** Ids of the lines ticked off. Held by the rail, so a look at the event
   *  list does not lose the instructor's place. */
  ticked: ReadonlySet<string>;
  onTick: (cueId: string) => void;
}) {
  const { engine, snapshot, rules, triggerEvent, markAction, setPhase } = useControllerStore();
  // Phases opened to read ahead.
  const [peek, setPeek] = useState<Set<string>>(new Set());
  // The cast's briefs: open for the read-through, folded once the case runs.
  const [castChoice, setCastOpen] = useState<boolean | null>(null);
  const lastFireAt = useRef(0);
  const box = useRef<HTMLDivElement | null>(null);
  const onScroll = useKeptScroll(box);

  if (!engine || !snapshot) return null;
  const scenario = engine.scenario;
  const phases = scenario.phases;
  const live = snapshot.status === 'running' || snapshot.status === 'paused';
  const idle = snapshot.status === 'idle';
  const over = snapshot.status === 'ended';
  const castOpen = castChoice ?? idle;
  const events = new Map(engine.getEvents().map((e) => [e.id, e]));
  const fired = new Set(snapshot.firedEventIds);
  const scripted = scriptedEventIds(scenario);
  const cast = scenario.cast ?? [];
  const currentIndex = Math.max(0, phases.findIndex((p) => p.id === snapshot.phaseId));
  const upcoming = nextPhase(phases, snapshot.phaseId);
  const recordFor = (id: string) => snapshot.actions.find((a) => a.actionId === id);

  const standing = rules && !rules.byHand ? rules.events : undefined;
  // A line that names an event the patient will not take fires the case's
  // own version of it, where the case has one (`drawnAs`).
  const drawn = drawnAs(engine.getEvents(), standing);
  const fire = (id: string) => {
    if (fireWay(id, standing) !== 'fire') return;
    const now = performance.now();
    if (now - lastFireAt.current < FIRE_LOCKOUT_MS) return;
    lastFireAt.current = now;
    // Again is on purpose; the first time is once.
    if (fired.has(id)) triggerEvent(id);
    else fireOnce(id);
  };

  const fireButton = (event: ScenarioEvent) => <FireButton event={event} fired={fired.has(event.id)} onFire={over ? undefined : fire} standing={standing} />;

  const line = (cue: Cue) => (
    <ScriptLine
      key={cue.id}
      cue={cue}
      event={cue.eventId ? events.get(drawn.get(cue.eventId) ?? cue.eventId) : undefined}
      fired={cue.eventId !== undefined && fired.has(drawn.get(cue.eventId) ?? cue.eventId)}
      ticked={ticked.has(cue.id)}
      onTick={onTick}
      onFire={over ? undefined : fire}
      standing={standing}
    />
  );

  /** One phase, opened: its note, lines, other changes, actions and move-on. */
  const phaseBody = (phase: Phase, isCurrent: boolean) => {
    const actions = scenario.expectedActions.filter((a) => a.phase === phase.id);
    const others = [...events.values()].filter((e) => e.phaseHint === phase.id && !scripted.has(e.id));
    const isLast = phases[phases.length - 1]?.id === phase.id;
  return (
      <div className="space-y-2.5">
        {phase.description && <p className="px-0.5 text-[13px] leading-snug text-muted">{phase.description}</p>}
        {phase.onEnter !== undefined && events.get(phase.onEnter) && (
          <div className="space-y-1" data-script-entry={phase.onEnter}>
            <p className="px-0.5 text-xs font-semibold text-ink-2">
              {phase.id === phases[0]?.id ? 'The case begins here, so this does not fire by itself' : 'Fires by itself when this phase starts'}
            </p>
            {fireButton(events.get(phase.onEnter)!)}
          </div>
        )}
        {(phase.script?.length ?? 0) > 0 && <ul className="space-y-1.5">{phase.script!.map(line)}</ul>}
        {others.length > 0 && (
          <div className="space-y-1">
            <h4 className="px-0.5 text-[10px] font-bold uppercase tracking-wider text-faint">Also in this phase</h4>
            <ul className="space-y-1">
              {others.map((e) => (
                <li key={e.id}>{fireButton(e)}</li>
              ))}
            </ul>
          </div>
        )}
        {actions.length > 0 && (
          <div className="space-y-1">
            <h4 className="px-0.5 text-[10px] font-bold uppercase tracking-wider text-faint">Learners should</h4>
            <ul className="space-y-1">
              {actions.map((a) => (
                <ActionMarkRow
                  key={a.id}
                  action={a}
                  record={recordFor(a.id)}
                  onMark={over ? undefined : (status) => markAction(a.id, status)}
                />
              ))}
            </ul>
          </div>
        )}
        {(phase.moveOn || (isCurrent && upcoming)) && (
          <div className="flex flex-wrap items-center gap-2 rounded-ctl bg-panel-2 px-2.5 py-2">
            <p className="min-w-0 flex-1 basis-40 text-[13px] leading-snug text-ink">
              <span className="font-extrabold uppercase tracking-[0.08em] text-muted">Move on </span>
              {phase.moveOn ?? 'when the phase is done.'}
            </p>
            {isCurrent && live && upcoming && (
              <button
                type="button"
                className="btn-primary min-h-9 shrink-0"
                data-script-next
                onClick={() => setPhase(upcoming.id)}
              >
                Next: {upcoming.label} →
              </button>
            )}
          </div>
        )}
        {isLast && scenario.endsWhen && (
          <p className="rounded-ctl bg-panel-2 px-2.5 py-2 text-[13px] leading-snug text-ink" data-script-ends>
            <span className="font-extrabold uppercase tracking-[0.08em] text-muted">Ends when </span>
            {scenario.endsWhen}
          </p>
        )}
      </div>
    );
  };

  const looseActions = scenario.expectedActions.filter((a) => !a.phase || !phases.some((p) => p.id === a.phase));

  return (
    <section
      className="card flex flex-col gap-2 fit:h-full fit:min-h-0"
      data-script-panel
    >
      <h2 className="text-sm font-bold uppercase tracking-wider text-muted">
        Script
        <span className="ml-2 font-normal normal-case text-faint">
          phase {currentIndex + 1} of {phases.length}
        </span>
      </h2>

      <div
        ref={box}
        onScroll={onScroll}
        className="space-y-3 fit:-m-0.5 fit:min-h-0 fit:flex-1 fit:overflow-y-auto fit:overscroll-contain fit:p-0.5"
      >
        {idle && scenario.scene && (
          <div className="rounded-ctl bg-brand-soft px-3 py-2.5 ring-1 ring-brand/30" data-script-scene>
            <p className="text-[10px] font-extrabold uppercase tracking-[0.11em] text-brand-strong">
              Read aloud to set the scene
            </p>
            <p className="mt-1 whitespace-pre-line text-[15px] leading-relaxed text-ink">{scenario.scene}</p>
          </div>
        )}

        {phases.map((phase, index) => {
          const isCurrent = index === currentIndex;
          const open = isCurrent || peek.has(phase.id);
          return (
            <div
              key={phase.id}
              data-script-phase={phase.id}
              className={`rounded-ctl ${isCurrent ? 'bg-panel-2/40 p-2 ring-2 ring-brand' : open ? 'p-2 ring-1 ring-line' : ''}`}
            >
              {isCurrent ? (
                <p className="mb-2 flex items-baseline gap-2 px-0.5">
                  <span className="text-[10px] font-extrabold uppercase tracking-[0.11em] text-brand-strong">
                    Now · {index + 1}
                  </span>
                  <span className="min-w-0 text-sm font-bold text-ink">{phase.label}</span>
                </p>
              ) : (
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() =>
                    setPeek((prev) => {
                      const next = new Set(prev);
                      if (!next.delete(phase.id)) next.add(phase.id);
                      return next;
                    })
                  }
                  className={`flex min-h-9 w-full items-center gap-2 rounded-ctl px-2 py-1.5 text-left text-xs font-semibold hover:bg-panel-2 ${
                    index < currentIndex ? 'text-faint' : 'text-muted'
                  } ${open ? 'mb-2' : ''}`}
                >
                  <span className="w-4 shrink-0 text-center font-mono">{index < currentIndex ? '✓' : index + 1}</span>
                  <span className="min-w-0 flex-1 truncate">{phase.label}</span>
                  <Icon
                    name="chevron-down"
                    size={13}
                    className={`text-faint transition-transform duration-150 ${open ? '' : '-rotate-90'}`}
                  />
                </button>
              )}
              {open && phaseBody(phase, isCurrent)}
            </div>
          );
        })}

        {(scenario.anytime?.length ?? 0) > 0 && (
          <div className="space-y-1.5 border-t border-line pt-2" data-script-anytime>
            <h3 className="px-0.5 text-[10px] font-bold uppercase tracking-wider text-faint">At any point</h3>
            <ul className="space-y-1.5">{scenario.anytime!.map(line)}</ul>
          </div>
        )}

        {cast.length > 0 && (
          <div className="border-t border-line pt-2" data-script-cast>
            <button
              type="button"
              aria-expanded={castOpen}
              onClick={() => setCastOpen(!castOpen)}
              className="flex min-h-9 w-full items-center gap-2 rounded-ctl px-0.5 py-1 text-left hover:bg-panel-2"
            >
              <span className="min-w-0 flex-1 text-[10px] font-bold uppercase tracking-wider text-faint">
                Cast <span className="font-normal normal-case tracking-normal">{cast.map((m) => m.role).join(', ')}</span>
              </span>
              <Icon
                name="chevron-down"
                size={13}
                className={`text-faint transition-transform duration-150 ${castOpen ? '' : '-rotate-90'}`}
              />
            </button>
            {castOpen && (
              <ul className="mt-1 space-y-1.5">
                {cast.map((member, i) => (
                  <li key={i} className="rounded-ctl bg-panel-2 px-2.5 py-1.5 text-[13px] leading-snug">
                    <p className="font-semibold text-ink">
                      {member.role}
                      {member.playedBy && <span className="font-normal text-muted"> · played by {member.playedBy}</span>}
                    </p>
                    {member.brief && <p className="mt-0.5 whitespace-pre-line text-ink-2">{member.brief}</p>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {looseActions.length > 0 && (
          <div className="space-y-1 border-t border-line pt-2">
            <h3 className="px-0.5 text-[10px] font-bold uppercase tracking-wider text-faint">At any point</h3>
            <ul className="space-y-1">
              {looseActions.map((a) => (
                <ActionMarkRow
                  key={a.id}
                  action={a}
                  record={recordFor(a.id)}
                  onMark={over ? undefined : (status) => markAction(a.id, status)}
                />
              ))}
            </ul>
          </div>
        )}
      </div>

      <p className="truncate text-[10px] text-faint" title={`A patient line fires its change. ${ACTION_LEGEND}`}>
        Tap a line to tick it off · {ACTION_LEGEND}
      </p>
    </section>
  );
}
