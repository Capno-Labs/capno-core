'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ActionMarkRow, STATUS_GLYPH, STATUS_TEXT } from '@/components/controller/ActionMarkRow';
import { eventTiming } from '@/components/controller/eventTiming';
import { fireOnce } from '@/components/controller/fireOnce';
import { nowViewOf } from '@/components/controller/nextEvent';
import { OptionalTag } from '@/components/controller/OptionalTag';
import { bringBelowBar } from '@/components/controller/runBar';
import { ScriptLine } from '@/components/controller/ScriptPanel';
import { useKeptScroll } from '@/components/controller/useKeptScroll';
import { CATEGORY_DOT } from '@/components/eventCategories';
import { Icon } from '@/components/ui/Icon';
import { useTabPanel } from '@/components/ui/Tabs';
import type { ActionStatus, ExpectedAction, ScenarioEvent } from '@/lib/engine/types';
import { formatClock } from '@/lib/format';
import { drawnAs } from '@/lib/engine/flow';
import { useControllerStore } from '@/lib/store/controllerStore';

/** What was marked or ticked stays where it is until nothing has been for this long. */
const QUIET_MS = 2500;
/** A tap this soon after a row moved was meant for what stood there before. */
const MOVED_MS = 400;

/** What stands in the list and can be moved under a finger. */
const ROW = 'li, [data-now-marked], [data-now-ahead]';

const HEADING = 'px-0.5 text-[11px] font-bold uppercase tracking-wider text-muted';

/** Where a row is while it is held still: the list it was in when it was touched. */
type Place = 'open' | 'marked';

/**
 * Now: what one instructor running the case needs in front of them at this
 * moment, and no more. What happened last; on a case with a script, the
 * lines still to say or do; what the learners should be doing, with the
 * marks; what they may go on to, for a team that is ahead of the case
 * (open when nothing else is left to mark, a tap away otherwise); what
 * earlier moments asked of them and is not marked yet; and the
 * next few events after the one in the bar under the panel (`NextBar`), so
 * that one can be passed over in a tap. What is marked is folded away at
 * the end, where any of it can be changed.
 *
 * It follows the events that have fired (`nowView`), not the phase button
 * alone. Marking never fires an event.
 *
 * Nothing moves under a finger. A row that is marked and a line that is
 * ticked stay where they are until nothing has been for a moment, then
 * leave together. When rows do move (an event fires by itself as a finger
 * comes down) a tap on one that has just moved is not taken, since it was
 * meant for what stood there. What happens in the case brings the list
 * back to its top, where what it calls for is.
 *
 * Once the session has ended nothing is left to do here: it says so, and
 * the marks are there to read. They are changed in the debrief.
 */
export function NowPanel({
  ticked,
  onTick,
  aside,
}: {
  /** Ids of the script's lines ticked off, held by the rail. */
  ticked: ReadonlySet<string>;
  onTick: (cueId: string) => void;
  /** At the end of its first line. */
  aside?: ReactNode;
}) {
  const { engine, snapshot, rules, markAction, tryRun } = useControllerStore();
  const [held, setHeld] = useState<Record<string, Place>>({});
  const [markedOpen, setMarkedOpen] = useState(false);
  const quiet = useRef<number | undefined>(undefined);
  const [aheadChoice, setAheadChoice] = useState<{ phase: string | undefined; open: boolean } | null>(null);
  const { active } = useTabPanel();
  const panel = useRef<HTMLElement | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => () => window.clearTimeout(quiet.current), []);

  const hold = useCallback((id: string, place: Place) => {
    setHeld((h) => (h[id] ? h : { ...h, [id]: place }));
    const settle = () => {
      // Someone working by key is on that row: it stays while they are.
      const focused = document.activeElement;
      if (focused && box.current?.contains(focused) && focused.matches(':focus-visible')) {
        quiet.current = window.setTimeout(settle, QUIET_MS);
      } else setHeld({});
    };
    window.clearTimeout(quiet.current);
    quiet.current = window.setTimeout(settle, QUIET_MS);
  }, []);

  const view = engine && snapshot ? nowViewOf(engine, snapshot, rules?.events) : null;
  const latest = view?.latest;
  // The last time it fired: an event can be fired again.
  const latestAt = engine?.getFirings().findLast((f) => f.eventId === latest?.id)?.atSec;
  const happened = `${latest?.id ?? ''}@${latestAt ?? ''}`;
  const onScroll = useKeptScroll(box, happened);
  const statusOf = (id: string): ActionStatus => snapshot?.actions.find((a) => a.actionId === id)?.status ?? 'pending';
  const placeOf = (a: ExpectedAction): Place => held[a.id] ?? (statusOf(a.id) === 'pending' ? 'open' : 'marked');
  const events = new Map((engine?.getEvents() ?? []).map((e) => [e.id, e]));
  const fired = new Set(snapshot?.firedEventIds);
  const over = snapshot?.status === 'ended';
  const lines = (over ? [] : (view?.lines ?? [])).filter(
    (cue) => !(cue.eventId && fired.has(cue.eventId)) && (!ticked.has(cue.id) || held[cue.id] !== undefined),
  );
  const now = view?.now.filter((a) => placeOf(a) === 'open') ?? [];
  const earlier = view?.earlier.filter((a) => placeOf(a) === 'open') ?? [];
  const ahead = view?.ahead.filter((a) => placeOf(a) === 'open') ?? [];
  const aheadPhase = ahead[0]?.phase;
  const aheadOpen = aheadChoice?.phase === aheadPhase && aheadChoice ? aheadChoice.open : now.length === 0;
  const soon = over ? [] : (view?.soon ?? []);
  const choices = over ? [] : (view?.choices ?? []);
  // What the case's own course comes to next, when a rule of the case has
  // it: said in a line to read, with no control, and as a condition, never
  // as something that will happen.
  // A line that names an event the patient will not take fires the case's own version of it (`drawnAs`).
  const oneRow = drawnAs(engine?.getEvents() ?? [], rules && !rules.byHand ? rules.events : undefined);
  const awaited = over ? undefined : view?.awaited;
  const offering = awaited !== undefined && rules?.events.offered.includes(awaited.id) === true;

  // What happens brings the list back to its top (`useKeptScroll`). Where
  // the page scrolls it brings the page back to the panel's top too, but
  // only for someone working here: not under a note being typed or a slider.
  const pressedHere = useRef(false);
  useEffect(() => {
    const onPress = (e: PointerEvent) => {
      const at = e.target as Element | null;
      pressedHere.current = !!at && (!!panel.current?.contains(at) || !!at.closest('[data-next-bar]'));
    };
    window.addEventListener('pointerdown', onPress, true);
    return () => window.removeEventListener('pointerdown', onPress, true);
  }, []);
  const shownFor = useRef(happened);
  const pageMovedAt = useRef(-Infinity);
  useLayoutEffect(() => {
    if (shownFor.current === happened) return;
    shownFor.current = happened;
    if (!active) return;
    pageMovedAt.current = performance.now();
    if (panel.current && pressedHere.current) bringBelowBar(panel.current);
  }, [happened, active]);

  // Where each row stands, and when it last moved: looked at whenever what
  // is in the list changes, while the panel is on screen.
  const stands = useRef(new WeakMap<Element, { top: number; movedAt: number }>());
  const drawn = useRef(false);
  // The instructor's own opening or folding of a list surprises nobody.
  const byHand = useRef(false);
  const look = useCallback(() => {
    // Hidden, or not drawn: nothing stands anywhere.
    if (!box.current || box.current.offsetParent === null) return;
    const at = performance.now();
    for (const row of box.current.querySelectorAll<HTMLElement>(ROW)) {
      const was = stands.current.get(row);
      const top = row.offsetTop;
      if (!was || was.top !== top) stands.current.set(row, { top, movedAt: drawn.current && !byHand.current ? at : -Infinity });
    }
    byHand.current = false;
    drawn.current = true;
  }, []);
  // The mark that has the focus, for someone working by key. A row that goes
  // to another list is drawn anew there, and would leave the focus on
  // nothing. By its action's id: another may have the same words, and a key
  // held down would press it.
  const focusOn = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!active) return;
    look();
    if (focusOn.current === null || document.activeElement !== document.body) return;
    const again = [...(box.current?.querySelectorAll<HTMLElement>('[data-mark]') ?? [])].find(
      (b) => b.dataset.mark === focusOn.current,
    );
    if (again) again.focus({ preventScroll: true });
    else focusOn.current = null;
  });
  // A row folds or opens by itself, with no draw of the list around it.
  const listed = view !== null && snapshot?.status !== 'idle';
  useEffect(() => {
    if (!listed || !box.current) return;
    const watch = new MutationObserver(look);
    watch.observe(box.current, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [listed, look]);
  // A key goes to the row that has the focus, wherever that has moved to, so
  // only a finger or a mouse can miss (a click made by key has no detail).
  const notWhatItWas = (e: MouseEvent) => {
    if (e.detail === 0) return;
    const row = (e.target as Element).closest(ROW);
    const movedAt = Math.max(pageMovedAt.current, (row && stands.current.get(row)?.movedAt) ?? -Infinity);
    if (performance.now() - movedAt >= MOVED_MS) return;
    e.preventDefault();
    e.stopPropagation();
  };

  if (!engine || !snapshot || !view) return null;
  if (snapshot.status === 'idle') {
    return (
      <section className="card flex items-center gap-2" data-now>
        <p className="min-w-0 flex-1 text-sm text-muted">What to do now is shown here once the case has started.</p>
        {aside}
      </section>
    );
  }

  const { phase } = view;
  const marked = engine.scenario.expectedActions.filter((a) => placeOf(a) === 'marked');

  const rows = (actions: readonly ExpectedAction[], place: Place) => (
    <ul className="space-y-1">
      {actions.map((a) => (
        <ActionMarkRow
          key={a.id}
          action={a}
          record={snapshot.actions.find((r) => r.actionId === a.id)}
          keepOpen={place === 'open'}
          onMark={
            over
              ? undefined
              : (status) => {
                  hold(a.id, place);
                  markAction(a.id, status);
                }
          }
        />
      ))}
    </ul>
  );
  const fireRows = (events: readonly ScenarioEvent[], kind: 'soon' | 'choice') => (
    <ul className="space-y-1">
      {events.map((event) => {
        const { short, imminent } = eventTiming(event, engine.scenario.phases, snapshot);
        return (
          <li key={event.id}>
            <button
              type="button"
              {...{ [`data-${kind}`]: event.id }}
              aria-label={`Fire now: ${event.label}${kind === 'choice' ? ' (optional)' : ''}`}
              title={event.description ?? event.label}
              onClick={() => fireOnce(event.id)}
              className={`flex min-h-11 w-full items-center gap-2 rounded-ctl px-2.5 py-1.5 text-left ring-1 transition ${
                imminent ? 'bg-warn-soft ring-warn/40' : 'bg-panel ring-line hover:bg-panel-2'
              }`}
            >
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${CATEGORY_DOT[event.category]}`} />
              <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink-2">{event.label}</span>
              {kind === 'choice' && <OptionalTag />}
              {short && <span className="shrink-0 font-mono text-xs tabular-nums text-muted">{short}</span>}
              <span className="shrink-0 text-xs font-bold text-brand-strong">Fire</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
  const group = (heading: ReactNode, body: ReactNode, name: string) => (
    <div className="space-y-1" data-now-group={name}>
      <h3 className={HEADING}>{heading}</h3>
      {body}
    </div>
  );

  return (
    <section ref={panel} className="card flex flex-col gap-2 fit:h-full fit:min-h-0 fit:p-3" data-now>
      <div className="flex items-center gap-2">
        <div className="flex min-w-0 flex-1 items-baseline gap-2" data-now-latest={latest?.id ?? ''}>
          {latest ? (
            <>
              <span className={`h-2 w-2 shrink-0 self-center rounded-full ${CATEGORY_DOT[latest.category]}`} />
              <h2 className="min-w-0 flex-1 truncate text-sm font-bold text-ink" title={latest.description ?? latest.label}>
                {latest.label}
              </h2>
              {latestAt !== undefined && (
                <span className="shrink-0 font-mono text-xs tabular-nums text-muted">
                  {formatClock(snapshot.elapsedSec - latestAt)} ago
                </span>
              )}
            </>
          ) : (
            <h2 className="min-w-0 flex-1 truncate text-sm font-bold text-ink">{phase?.label ?? 'Started'}</h2>
          )}
        </div>
        {aside}
      </div>

      <div
        ref={box}
        onScroll={onScroll}
        onClickCapture={notWhatItWas}
        onFocus={(e) => {
          focusOn.current = e.target.matches(':focus-visible') ? (e.target.dataset.mark ?? null) : null;
        }}
        onBlur={() => {
          focusOn.current = null;
        }}
        className="relative space-y-3 fit:-m-0.5 fit:min-h-0 fit:flex-1 fit:overflow-y-auto fit:overscroll-contain fit:p-0.5"
        data-now-list
      >
        {lines.length > 0 && (
          <ul className="space-y-1" data-now-lines>
            {lines.map((cue) => (
              <ScriptLine
                key={cue.id}
                cue={cue}
                event={cue.eventId ? events.get(oneRow.get(cue.eventId) ?? cue.eventId) : undefined}
                fired={false}
                ticked={ticked.has(cue.id)}
                onTick={(id) => {
                  hold(id, 'open');
                  onTick(id);
                }}
                onFire={fireOnce}
                standing={rules && !rules.byHand ? rules.events : undefined}
              />
            ))}
          </ul>
        )}

        {awaited && (
          <p className="rounded-ctl bg-panel-2/60 px-2.5 py-1.5 text-xs leading-snug text-muted" data-now-awaited={awaited.id}>
            <span className="font-semibold text-ink-2">{offering ? 'The case is offering' : rules?.events.does === 'offers' ? 'The case offers' : 'By the case'}</span>
            {': '}
            {awaited.label || 'Untitled change'}
            {offering ? '. Accept it or pass it over where it is offered.' : ', if its condition is met.'}
          </p>
        )}

        {now.length > 0 && group('Learners should', rows(now, 'open'), 'now')}
        {ahead.length > 0 && (
          <div className="space-y-1" data-now-group="ahead" data-now-ahead>
            <button
              type="button"
              aria-expanded={aheadOpen}
              onClick={() => {
                byHand.current = true;
                setAheadChoice({ phase: aheadPhase, open: !aheadOpen });
              }}
              className="flex min-h-11 w-full items-center gap-2 rounded-ctl px-0.5 text-left hover:bg-panel-2"
            >
              <span className={`min-w-0 flex-1 ${HEADING}`}>They may go on to: {ahead.length}</span>
              <Icon
                name="chevron-down"
                size={13}
                className={`text-faint transition-transform duration-150 ${aheadOpen ? '' : '-rotate-90'}`}
              />
            </button>
            {aheadOpen && rows(ahead, 'open')}
          </div>
        )}
        {earlier.length > 0 && group('Earlier, still to mark', rows(earlier, 'open'), 'earlier')}
        {now.length === 0 && ahead.length === 0 && earlier.length === 0 && (
          <p className="px-0.5 text-[13px] text-muted">
            {over
              ? tryRun
                ? 'The case has ended. This was a try: nothing is kept.'
                : 'The case has ended. Marks can be changed in the debrief.'
              : 'Nothing to mark right now.'}
          </p>
        )}

        {phase?.moveOn && !over && (
          <p className="px-0.5 text-[13px] leading-snug text-ink" data-now-move-on>
            <span className="font-extrabold uppercase tracking-[0.08em] text-muted">Move on </span>
            {phase.moveOn}
          </p>
        )}

        {soon.length > 0 && group(view?.next ? 'After the next one' : 'Added in this run', fireRows(soon, 'soon'), 'soon')}
        {choices.length > 0 && group('Only when you choose', fireRows(choices, 'choice'), 'choices')}

        {marked.length > 0 && (
          <div className="border-t border-line pt-1" data-now-marked>
            <button
              type="button"
              aria-expanded={markedOpen}
              onClick={() => {
                byHand.current = true;
                setMarkedOpen(!markedOpen);
              }}
              className="flex min-h-11 w-full items-center gap-2 rounded-ctl px-0.5 text-left hover:bg-panel-2"
            >
              {/* At the end an action nobody marked counts as missed: that is not a mark. */}
              <span className={`min-w-0 flex-1 ${HEADING}`}>
                {over ? 'Expected actions' : 'Marked'} {marked.length}
              </span>
              <span className="flex shrink-0 gap-1 text-xs font-bold" aria-hidden>
                {marked.slice(-8).map((a) => (
                  <span key={a.id} className={STATUS_TEXT[statusOf(a.id)]}>
                    {STATUS_GLYPH[statusOf(a.id)]}
                  </span>
                ))}
              </span>
              <Icon
                name="chevron-down"
                size={13}
                className={`text-faint transition-transform duration-150 ${markedOpen ? '' : '-rotate-90'}`}
              />
            </button>
            {markedOpen && rows(marked, 'marked')}
          </div>
        )}
      </div>
    </section>
  );
}
