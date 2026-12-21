'use client';

import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ActionMarkRow, STATUS_GLYPH, STATUS_TEXT } from '@/components/controller/ActionMarkRow';
import { eventTiming } from '@/components/controller/eventTiming';
import { fireOnce } from '@/components/controller/fireOnce';
import { ScriptLine } from '@/components/controller/ScriptPanel';
import { useKeptScroll } from '@/components/controller/useKeptScroll';
import { CATEGORY_DOT } from '@/components/eventCategories';
import { Icon } from '@/components/ui/Icon';
import { nowView } from '@/lib/engine/flow';
import type { ActionStatus, ExpectedAction } from '@/lib/engine/types';
import { formatClock } from '@/lib/format';
import { useControllerStore } from '@/lib/store/controllerStore';

/** What was marked or ticked stays where it is until nothing has been for this long. */
const QUIET_MS = 2500;
/** A tap this soon after the lists moved was meant for what stood there before. */
const MOVED_MS = 400;

const HEADING = 'px-0.5 text-[11px] font-bold uppercase tracking-wider text-muted';

/** Where a row is while it is held still: the list it was in when it was touched. */
type Place = 'open' | 'marked';

/**
 * Now: what one instructor running the case needs in front of them at this
 * moment, and no more. What happened last; on a case with a script, the
 * lines still to say or do; what the learners should be doing, with the
 * marks; what earlier moments asked of them and is not marked yet; and the
 * next few events after the one in the bar under the panel (`NextBar`), so
 * that one can be passed over in a tap. What is marked is folded away at
 * the end, where any of it can be changed.
 *
 * It follows the events that have fired (`nowView`), not the phase button
 * alone. Marking never fires an event.
 *
 * Nothing moves under a finger. A row that is marked and a line that is
 * ticked stay where they are until nothing has been for a moment, then
 * leave together. When the lists do move (an event fires by itself as a
 * finger comes down) a tap or a click in the next instant is not taken, since it was
 * meant for the row that stood there.
 */
export function NowPanel({
  ticked,
  onTick,
}: {
  /** Ids of the script's lines ticked off, held by the rail. */
  ticked: ReadonlySet<string>;
  onTick: (cueId: string) => void;
}) {
  const { engine, snapshot, markAction } = useControllerStore();
  const [held, setHeld] = useState<Record<string, Place>>({});
  const [markedOpen, setMarkedOpen] = useState(false);
  const quiet = useRef<number | undefined>(undefined);
  const movedAt = useRef(-Infinity);
  const box = useRef<HTMLDivElement | null>(null);
  const onScroll = useKeptScroll(box);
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

  const view =
    engine && snapshot
      ? nowView(engine.scenario, engine.getEvents(), snapshot.firedEventIds, snapshot.phaseId, engine.getPinnedNextEventId())
      : null;
  const statusOf = (id: string): ActionStatus => snapshot?.actions.find((a) => a.actionId === id)?.status ?? 'pending';
  const placeOf = (a: ExpectedAction): Place => held[a.id] ?? (statusOf(a.id) === 'pending' ? 'open' : 'marked');
  const events = new Map((engine?.getEvents() ?? []).map((e) => [e.id, e]));
  const fired = new Set(snapshot?.firedEventIds);
  // The script's lines for the phase the case has reached, and those for any
  // time. Changes to the patient are the bar's and the list's below.
  const lines = [...(view?.phase?.script ?? []), ...(engine?.scenario.anytime ?? [])].filter(
    (cue) =>
      (cue.kind === 'say' || cue.kind === 'do' || cue.kind === 'if') &&
      !(cue.eventId && fired.has(cue.eventId)) &&
      (!ticked.has(cue.id) || held[cue.id] !== undefined),
  );
  const now = view?.now.filter((a) => placeOf(a) === 'open') ?? [];
  const earlier = view?.earlier.filter((a) => placeOf(a) === 'open') ?? [];
  const soon = view?.soon ?? [];

  // Everything that stands in the lists, in order: when it changes, things
  // have moved.
  const standing = [lines, now, earlier, soon].map((list) => list.map((x) => x.id).join(',')).join('|');
  const stood = useRef(standing);
  useEffect(() => {
    if (stood.current === standing) return;
    stood.current = standing;
    movedAt.current = performance.now();
  }, [standing]);
  // A key goes to the row that has the focus, wherever that has moved to, so
  // only a finger or a mouse can miss (a click made by key has no detail).
  const notWhatItWas = (e: MouseEvent) => {
    if (e.detail === 0 || performance.now() - movedAt.current >= MOVED_MS) return;
    e.preventDefault();
    e.stopPropagation();
  };

  if (!engine || !snapshot || !view) return null;
  if (snapshot.status === 'idle') {
    return (
      <section className="card" data-now>
        <p className="text-sm text-muted">What to do now is shown here once the case has started.</p>
      </section>
    );
  }

  const { latest, phase } = view;
  // The last time it fired: an event can be fired again.
  const latestAt =
    latest &&
    engine
      .getFullLog()
      .filter((entry) => entry.kind === 'event' && entry.label === latest.label)
      .at(-1)?.t;
  const marked = engine.scenario.expectedActions.filter((a) => placeOf(a) === 'marked');

  const rows = (actions: readonly ExpectedAction[], place: Place) => (
    <ul className="space-y-1">
      {actions.map((a) => (
        <ActionMarkRow
          key={a.id}
          action={a}
          record={snapshot.actions.find((r) => r.actionId === a.id)}
          keepOpen={place === 'open'}
          onMark={(status) => {
            hold(a.id, place);
            markAction(a.id, status);
          }}
        />
      ))}
    </ul>
  );
  const group = (heading: ReactNode, body: ReactNode, name: string) => (
    <div className="space-y-1" data-now-group={name}>
      <h3 className={HEADING}>{heading}</h3>
      {body}
    </div>
  );

  return (
    <section className="card flex flex-col gap-2 fit:h-full fit:min-h-0 fit:p-3" data-now>
      <div className="flex items-baseline gap-2" data-now-latest={latest?.id ?? ''}>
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

      <div
        ref={box}
        onScroll={onScroll}
        onClickCapture={notWhatItWas}
        className="space-y-3 fit:-m-0.5 fit:min-h-0 fit:flex-1 fit:overflow-y-auto fit:overscroll-contain fit:p-0.5"
        data-now-list
      >
        {lines.length > 0 && (
          <ul className="space-y-1" data-now-lines>
            {lines.map((cue) => (
              <ScriptLine
                key={cue.id}
                cue={cue}
                event={cue.eventId ? events.get(cue.eventId) : undefined}
                fired={false}
                ticked={ticked.has(cue.id)}
                onTick={(id) => {
                        hold(id, 'open');
                  onTick(id);
                }}
                onFire={fireOnce}
              />
            ))}
          </ul>
        )}

        {now.length > 0 && group('Learners should', rows(now, 'open'), 'now')}
        {earlier.length > 0 && group('Earlier, still to mark', rows(earlier, 'open'), 'earlier')}
        {now.length === 0 && earlier.length === 0 && (
          <p className="px-0.5 text-[13px] text-muted">Nothing to mark right now.</p>
        )}

        {phase?.moveOn && (
          <p className="px-0.5 text-[13px] leading-snug text-ink" data-now-move-on>
            <span className="font-extrabold uppercase tracking-[0.08em] text-muted">Move on </span>
            {phase.moveOn}
          </p>
        )}

        {soon.length > 0 &&
          group(
            'After the next one',
            <ul className="space-y-1">
              {soon.map((event) => {
                const { short, imminent } = eventTiming(event, engine.scenario.phases, snapshot);
                return (
                  <li key={event.id}>
                    <button
                      type="button"
                      data-soon={event.id}
                      aria-label={`Fire now: ${event.label}`}
                      title={event.description ?? event.label}
                      onClick={() => fireOnce(event.id)}
                      className={`flex min-h-11 w-full items-center gap-2 rounded-ctl px-2.5 py-1.5 text-left ring-1 transition ${
                        imminent ? 'bg-warn-soft ring-warn/40' : 'bg-panel ring-line hover:bg-panel-2'
                      }`}
                    >
                      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${CATEGORY_DOT[event.category]}`} />
                      <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink-2">{event.label}</span>
                      {short && <span className="shrink-0 font-mono text-xs tabular-nums text-muted">{short}</span>}
                      <span className="shrink-0 text-xs font-bold text-brand-strong">Fire</span>
                    </button>
                  </li>
                );
              })}
            </ul>,
            'soon',
          )}

        {marked.length > 0 && (
          <div className="border-t border-line pt-1" data-now-marked>
            <button
              type="button"
              aria-expanded={markedOpen}
              onClick={() => setMarkedOpen(!markedOpen)}
              className="flex min-h-11 w-full items-center gap-2 rounded-ctl px-0.5 text-left hover:bg-panel-2"
            >
              <span className={`min-w-0 flex-1 ${HEADING}`}>Marked {marked.length}</span>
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
