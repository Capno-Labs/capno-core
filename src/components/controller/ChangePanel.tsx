'use client';

import { useRef, useState, type MouseEvent, type ReactNode } from 'react';
import {
  courseOf,
  courseWords,
  LIVE_VITALS,
  plannedLines,
  readTarget,
  RECOVERY_SEC,
  SHORTCUTS,
  TIMES,
  timeWords,
  valuesFor,
  valueWords,
  vitalOf,
  type LiveVital,
  type VitalId,
} from '@/components/controller/liveVitals';
import { nowViewOf } from '@/components/controller/nextEvent';
import { QuickMark } from '@/components/controller/QuickMark';
import { Icon } from '@/components/ui/Icon';
import { useTabPanel } from '@/components/ui/Tabs';
import { VITAL_META, roundVital } from '@/lib/engine/vitals';
import { runSheet } from '@/lib/scenarios/runSheet';
import { drawnAs } from '@/lib/engine/flow';
import { useControllerStore } from '@/lib/store/controllerStore';

/** The second press of a doubled one, by when another button can stand there. */
const DOUBLED_MS = 500;
const SAME_SPOT_PX = 24;

/** A target and a time as they stand in the form. */
interface Draft {
  typed: string[];
  overSec: number;
}

/**
 * What the panel stands on. The screen keeps it, by run, so that a way back
 * is as it was left when the run sheet, and this panel with it, has been
 * away.
 */
export interface ChangeView {
  list: 'events' | 'vitals';
  vital: VitalId;
  /** What is typed for each vital sign: once it is changed, its way back. */
  drafts: Partial<Record<VitalId, Draft>>;
  /** What has been started here and not given back, on a run that holds nothing. */
  started: readonly VitalId[];
}
export const NO_CHANGE: ChangeView = { list: 'events', vital: 'hr', drafts: {}, started: [] };
const draftOf = (vital: LiveVital, values: readonly number[], overSec: number): Draft => ({
  typed: vital.keys.map((key, i) => roundVital(key, values[i]).toFixed(VITAL_META[key].decimals)),
  overSec,
});

/**
 * What someone says and what to watch for at this moment, over the forms: it
 * stands in the same place whatever is chosen under it.
 */
function LiveMoment() {
  const { engine, snapshot, rules, markAction } = useControllerStore();
  if (!engine || !snapshot) return null;
  const view = nowViewOf(engine, snapshot, rules?.events);
  const lead = view.latest ?? view.next;
  const row = runSheet(engine.scenario, engine.getEvents(), drawnAs(engine.getEvents(), rules && !rules.byHand ? rules.events : undefined))
    .flatMap((part) => part.rows)
    .find((r) => r.event.id === lead?.id);
  const said = row?.lines.find((cue) => cue.kind === 'say' && cue.text.trim() !== '');
  if (!row || (!said && row.actions.length === 0)) return null;
  // Two marks to a line leave half a line over when their number is odd: in a
  // short window what is said stands there, and the form gets its line.
  const beside = said && row.actions.length % 2 === 1;
  const words = said && (
    <>
      <span className="font-bold text-brand-strong">{said.as ?? 'Say'} </span>
      {said.text}
    </>
  );
  return (
    <section aria-label={row.event.label || 'This moment'} className="shrink-0 space-y-1.5 rounded-xl bg-panel p-2 ring-1 ring-line fit:p-1 roomy:p-2" data-change-moment>
      {said && (
        <p className={`truncate text-[13px] text-ink ${beside ? 'fit:hidden roomy:block' : ''}`} title={said.text}>
          {words}
        </p>
      )}
      {row.actions.length > 0 && (
        <ul className="grid max-h-[6.5rem] gap-1 overflow-y-auto sm:grid-cols-2 roomy:max-h-[13rem]">
          {beside && (
            <li className="hidden min-h-11 items-center px-1 fit:flex roomy:hidden" title={said.text} data-change-said>
              <span className="line-clamp-2 text-[13px] leading-tight text-ink">{words}</span>
            </li>
          )}
          {row.actions.map((a) => (
            <QuickMark
              key={a.id}
              action={a}
              record={snapshot.actions.find((r) => r.actionId === a.id)}
              onMark={snapshot.status === 'running' || snapshot.status === 'paused' ? (status) => markAction(a.id, status) : undefined}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * Changing one vital sign while the case runs, whatever the case does with
 * the others: from six shortcuts (`events`), or a vital sign by itself
 * (`vitals`). Choosing and typing change nothing; Start does.
 *
 * What is started stays the instructor's: the case's own changes to that
 * number go on unseen until it is given back (`takeVitals` in the engine).
 * As soon as one is started the way back stands here, ready to press, and
 * nothing recovers until it is. What was typed for it stays through Hold,
 * other vital signs and other tabs, for this run.
 *
 * On a run whose session is the rules' (a case's rules, a learner station)
 * a number the patient does not compute is set and not held: the case can
 * change it again, and the form says so.
 */
export function ChangePanel({
  view,
  onView,
  onAllEvents,
  onControls,
}: {
  view: ChangeView;
  onView: (view: ChangeView) => void;
  onAllEvents: () => void;
  onControls: () => void;
}) {
  const { engine, snapshot, rules, patient, takeVitals, returnVitals } = useControllerStore();
  const { active } = useTabPanel();
  const [shortcut, setShortcut] = useState<string | null>(null);
  const [opening, setOpening] = useState<Draft | null>(null);
  const { drafts, started } = view;
  const withStarted = (id: VitalId) => (started.includes(id) ? started : [...started, id]);

  const pressed = useRef<{ at: number; x: number; y: number; on: Element | null; key: boolean }>({ at: -Infinity, x: 0, y: 0, on: null, key: false });
  /** A second press of the same place is the first one again, unless it is a step that can be pressed again and again. */
  const once = (e: MouseEvent) => {
    const on = (e.target as Element).closest('button');
    if (!on) return;
    const was = pressed.current;
    const at = performance.now();
    const again = on === was.on && on.dataset.again !== undefined;
    // By key it is the button that counts, or the one the focus went to when
    // the first press took its button away.
    const samePlace = e.detail === 0 ? was.key && (on === was.on || !was.on?.isConnected) : !was.key && Math.hypot(e.clientX - was.x, e.clientY - was.y) <= SAME_SPOT_PX;
    if (!again && samePlace && at - was.at < DOUBLED_MS) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    pressed.current = { at, x: e.clientX, y: e.clientY, on, key: e.detail === 0 };
  };

  // Behind its tab it draws nothing: the marks on it are the sheet's too. What was typed stays.
  if (!engine || !snapshot || !active) return null;

  const live = snapshot.status === 'running' || snapshot.status === 'paused';
  const holds = rules === null;
  const held = patient?.held.map((h) => h.key) ?? [];
  const course = (id: VitalId) => courseOf(engine, vitalOf(id), held);
  const manual = (id: VitalId) => course(id).manual;

  const events = view.list === 'events';
  const chosen = events ? SHORTCUTS.find((s) => s.id === shortcut) : undefined;
  const vital = vitalOf(chosen?.vital ?? view.vital);
  const now = course(vital.id);
  const mine = now.manual || started.includes(vital.id);
  const draft = events ? opening : (drafts[vital.id] ?? draftOf(vital, now.values, RECOVERY_SEC));
  const setDraft = (next: Draft) => (events ? setOpening(next) : onView({ ...view, drafts: { ...drafts, [vital.id]: next } }));
  const target = draft ? readTarget(vital, draft.typed) : null;
  const ready = target !== null && 'values' in target;

  const verb = chosen ? chosen.label.toLowerCase() : mine ? `${vital.short} recovery` : `${vital.short} change`;
  const begin = () => {
    if (!draft || !target || !('values' in target)) return;
    takeVitals(valuesFor(vital, target.values), draft.overSec, chosen ? chosen.label : `${vital.short} ${mine ? 'recovery' : 'change'}`);
    setShortcut(null);
    setOpening(null);
    onView({
      list: 'vitals',
      vital: vital.id,
      started: withStarted(vital.id),
      // The way back: to where it stood, unless one is there already.
      drafts: mine && drafts[vital.id] ? drafts : { ...drafts, [vital.id]: draftOf(vital, now.values, RECOVERY_SEC) },
    });
  };
  const hold = () => {
    takeVitals(valuesFor(vital, now.values.map((value, i) => roundVital(vital.keys[i], value))), 0, `${vital.short} held`);
    // The form is as it was: what was typed for the way back stays.
    onView({ ...view, started: withStarted(vital.id), drafts: { ...drafts, [vital.id]: draft ?? undefined } });
  };
  const giveBack = () => {
    returnVitals(vital.keys, draft?.overSec ?? RECOVERY_SEC);
    // The next change of it starts from where it stands then.
    onView({ ...view, started: started.filter((id) => id !== vital.id), drafts: { ...drafts, [vital.id]: undefined } });
  };

  const others = LIVE_VITALS.filter((v) => v.id !== vital.id).flatMap((v) => {
    const c = course(v.id);
    return c.leftSec > 0 ? [`${v.short} ${courseWords(v, c)}`] : [];
  });
  const planned = plannedLines(engine.getPlannedChanges(), (id) => (holds || held.length > 0 ? manual(id) : false), holds ? vital.id : undefined);

  const tile = (id: string, on: boolean, icon: LiveVital['icon'], label: ReactNode, line: ReactNode, press: () => void) => (
    <button
      key={id}
      type="button"
      data-change-tile={id}
      aria-pressed={on}
      onClick={press}
      className={`flex h-12 min-w-0 items-center gap-2 rounded-ctl px-2 text-left ring-1 ring-inset ${events ? '' : 'fit:h-11 fit:px-1 roomy:h-12 roomy:px-2'} ${
        on ? 'bg-brand-soft ring-brand' : 'bg-panel ring-line-2 hover:bg-panel-3'
      }`}
    >
      <Icon name={icon} size={15} className={`shrink-0 text-brand-strong ${events ? '' : 'fit:hidden roomy:block'}`} />
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block truncate text-[13px] font-bold text-ink">{label}</span>
        <span className="block truncate text-[11px] tabular-nums text-ink-2">{line}</span>
      </span>
    </button>
  );

  return (
    // In a short window the room between things is small on purpose: what comes
    // next can take two lines, as the text is wider on some devices, and what
    // goes on has to be seen under it.
    <div className="flex flex-col gap-2 fit:h-full fit:min-h-0 fit:gap-1 roomy:gap-2" onClickCapture={once} data-change-panel={view.list}>
      <LiveMoment />
      <div className={`card flex flex-col gap-2 fit:min-h-0 fit:flex-1 ${events ? 'fit:p-2.5' : 'fit:gap-1 fit:p-1.5 roomy:gap-2 roomy:p-2.5'}`}>
        <div className={`space-y-2 fit:min-h-0 fit:flex-1 fit:overflow-y-auto fit:overscroll-contain fit:p-px ${events ? '' : 'fit:space-y-1 roomy:space-y-2'}`} data-change-form>
          {/* In a short window the form needs the room: what is chosen is in it and
              on Start, and Cancel brings the shortcuts back. */}
          <div
            className={`grid grid-cols-2 gap-1.5 sm:grid-cols-3 ${events ? (draft ? 'fit:hidden roomy:grid' : '') : 'fit:!grid-cols-6 roomy:!grid-cols-3'}`}
          >
            {events
              ? SHORTCUTS.map((s) => {
                  const v = vitalOf(s.vital);
                  return tile(s.id, s.id === shortcut, s.icon, s.label, `${v.short} → ${valueWords(v, s.target)} · ${timeWords(s.overSec)}`, () => {
                    setShortcut(s.id);
                    setOpening(draftOf(v, s.target, s.overSec));
                  });
                })
              : LIVE_VITALS.map((v) => {
                  const c = course(v.id);
                  return tile(
                    v.id,
                    v.id === vital.id,
                    v.icon,
                    <>
                      <span className="fit:hidden roomy:inline">{v.name}</span>
                      <span className="hidden fit:inline roomy:hidden">{v.short}</span>
                    </>,
                    <>
                      {valueWords(v, c.values)}{' '}
                      <span className="fit:hidden roomy:inline">
                        {courseWords(v, c)}
                        {c.manual && ' · '}
                      </span>
                      {c.manual && <span className="font-bold text-brand-strong">Manual</span>}
                    </>,
                    () => onView({ ...view, list: 'vitals', vital: v.id }),
                  );
                })}
          </div>

          {draft && (
            <>
              {/* For one vital sign, in a short window: the target and the times
                  side by side where they fit. The tile and Start name what it is. */}
              <div className={events ? 'space-y-2' : 'space-y-2 fit:flex fit:flex-wrap fit:gap-x-2 fit:gap-y-1 fit:space-y-0 roomy:block roomy:space-y-2'}>
                <div className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 ${events ? '' : 'fit:gap-x-2 roomy:gap-x-3'}`}>
                  <h3 className={`w-full text-[13px] font-bold leading-tight text-ink ${events ? '' : 'fit:hidden roomy:block'}`}>
                    {vital.name} {mine && !chosen ? 'recovery target' : 'target'} <span className="font-normal text-muted">{vital.unit}</span>
                  </h3>
                  <span className="text-lg font-bold tabular-nums text-ink" data-change-now>
                    <span className="sr-only">Now </span>
                    {valueWords(vital, now.values)} <span aria-hidden>→</span>
                  </span>
                  {vital.keys.map((key, i) => {
                    const { step, min, max, decimals, label } = VITAL_META[key];
                    const type = (text: string) => setDraft({ ...draft, typed: draft.typed.map((was, j) => (j === i ? text : was)) });
                    const by = (d: number) => {
                      const was = Number(draft.typed[i]);
                      if (draft.typed[i].trim() !== '' && Number.isFinite(was)) type(Math.min(max, Math.max(min, was + d * step)).toFixed(decimals));
                    };
                    return (
                      <span key={key} className="flex items-center gap-1">
                        <button type="button" data-again aria-label={`Lower ${label} target`} onClick={() => by(-1)} className="btn-secondary h-11 w-9 justify-center px-0 text-base">
                          −
                        </button>
                        <input
                          inputMode="decimal"
                          aria-label={`${label} target`}
                          value={draft.typed[i]}
                          onChange={(e) => type(e.target.value)}
                          onFocus={(e) => e.target.select()}
                          className="h-11 w-14 rounded-ctl bg-panel-2 text-center text-lg font-bold tabular-nums text-brand-strong outline-none ring-1 ring-line-2 focus:ring-focus"
                        />
                        <button type="button" data-again aria-label={`Raise ${label} target`} onClick={() => by(1)} className="btn-secondary h-11 w-9 justify-center px-0 text-base">
                          +
                        </button>
                      </span>
                    );
                  })}
                </div>
                <div role="group" aria-label="Time to get there" className={`grid grid-cols-6 gap-1 ${events ? '' : 'fit:min-w-[17.5rem] fit:flex-1'}`}>
                  {TIMES.map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      data-change-time={sec}
                      aria-pressed={draft.overSec === sec}
                      onClick={() => setDraft({ ...draft, overSec: sec })}
                      className={`h-11 rounded-ctl text-xs font-bold leading-tight ring-1 ring-inset ${
                        draft.overSec === sec ? 'bg-brand-soft text-ink ring-brand' : 'bg-panel text-ink-2 ring-line-2 hover:bg-panel-3'
                      }`}
                    >
                      {sec === 0 ? 'At once' : `${sec} s`}
                    </button>
                  ))}
                </div>
              </div>
              <ul className={`space-y-0.5 rounded-ctl bg-panel-2 px-2.5 py-1 text-xs leading-snug text-ink-2 ${events ? '' : 'fit:py-0.5 roomy:py-1'}`} data-change-says>
                {target && 'problem' in target && (
                  <li role="alert" className="font-semibold text-red">
                    {target.problem}
                  </li>
                )}
                {planned.map((line) => (
                  <li key={line} className="font-semibold text-ink">
                    {line}
                  </li>
                ))}
                {others.length > 0 && <li>Goes on: {others.join('; ')}.</li>}
                {now.leftSec > 0 && (
                  <li>
                    Replaces {vital.short} {courseWords(vital, now)}.
                  </li>
                )}
                <li>
                  {holds || (now.manual && held.length > 0)
                    ? `Only ${vital.short} changes. It stays manual until you give it back to the case.`
                    : `Only ${vital.short} changes. In this run the case can change it again.`}
                </li>
                {vital.id === 'bp' && snapshot.nibp && <li>The monitor shows a pressure when the cuff next reads.</li>}
              </ul>
            </>
          )}
          {events && !draft && <p className="text-[13px] text-muted">Choose one to see what it does. Nothing changes until you press Start.</p>}
          <button type="button" onClick={events ? onAllEvents : onControls} className="btn-ghost btn-sm" data-change-more>
            {events ? 'All of the case’s events' : 'All controls'}
          </button>
        </div>

        {draft && (
          <div className="flex shrink-0 flex-wrap items-stretch gap-1.5" data-change-foot>
            {events ? (
              <button
                type="button"
                data-change-cancel
                onClick={() => {
                  setShortcut(null);
                  setOpening(null);
                }}
                className="btn-secondary h-11 px-3 roomy:h-12"
              >
                Cancel
              </button>
            ) : (
              <>
                <button type="button" data-change-hold disabled={!live || (now.manual && now.leftSec === 0)} onClick={hold} className="btn-secondary h-11 px-3 roomy:h-12">
                  Hold {vital.short}
                </button>
                {now.manual && (
                  <button type="button" data-change-back disabled={!live} onClick={giveBack} className="btn-secondary h-11 px-3 roomy:h-12">
                    Use case plan
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              data-change-start
              disabled={!live || !ready}
              onClick={begin}
              className="btn-primary h-11 min-w-0 roomy:h-12 flex-1 justify-between gap-2 px-3"
            >
              <span className="truncate">{live ? `Start ${verb}` : 'Start the case first'}</span>
              {ready && (
                <span className="shrink-0 text-xs tabular-nums">
                  → {valueWords(vital, target.values)} · {timeWords(draft.overSec)}
                </span>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Which vital signs are manual, in the top bar while any is, whatever is
 * open under it. Pressed, it opens the first.
 */
export function ManualChip({ onOpen }: { onOpen: (vital: VitalId) => void }) {
  const { engine, snapshot, patient } = useControllerStore();
  if (!engine || !snapshot || snapshot.status === 'ended') return null;
  const held = patient?.held.map((h) => h.key) ?? [];
  const manual = LIVE_VITALS.filter((v) => courseOf(engine, v, held).manual);
  if (manual.length === 0) return null;
  return (
    <button
      type="button"
      data-manual-chip
      title="Changed by you, and not by the case. Press to manage"
      onClick={() => onOpen(manual[0].id)}
      className="btn-secondary btn-sm shrink-0 whitespace-nowrap"
    >
      {manual.length > 2 ? `${manual.length} vitals` : manual.map((v) => v.short).join(', ')} manual
    </button>
  );
}
