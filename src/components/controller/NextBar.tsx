'use client';

import { useEffect, useRef, type MouseEvent } from 'react';
import { eventTiming } from '@/components/controller/eventTiming';
import { fireNext, nextHasChanged, nextJustChanged } from '@/components/controller/fireOnce';
import { awaitedOf, nextEventOf } from '@/components/controller/nextEvent';
import { eventHand, finalEventId } from '@/lib/engine/flow';
import { CATEGORY_DOT } from '@/components/eventCategories';
import { useControllerStore } from '@/lib/store/controllerStore';

/** The second tap of a doubled one on Rate, which is by then the way back. */
const DOUBLED_MS = 400;

/**
 * A button pressed by a finger or a mouse gives up the focus: it stays on
 * screen under a new event, and Space, meant to pause the case, would press
 * it again. Pressed by key it keeps the focus.
 */
const letGo = (e: MouseEvent<HTMLButtonElement>) => {
  if (e.detail > 0) e.currentTarget.blur();
};

/**
 * The next event, in one steady place whichever of the run screen's tabs is
 * open: what it is, when it is due, and Fire. It is the event the N key
 * fires and the event list calls next (`nextEventOf`), a "make next"
 * included. Once the case's last event has fired nothing is next: where
 * earlier ones were passed over, the bar has Review in Fire's place, which
 * opens the event list and fires nothing. A case of optional events only has
 * Choose there from the start, which does the same.
 *
 * On a run with rules the next event is one of the instructor's own
 * (`eventHand`): never one the patient will not take, one a rule of the
 * case will fire or offer, or one it is offering. With none of the
 * instructor's left while the case may still act, the bar says what the
 * case is waiting on, and does not say that it will come.
 *
 * On a case with a rating scale it also holds Rate, at the other end from
 * Fire: one tap to the scale in the Record tab, and one more, on the same
 * button, back to where the instructor was. Where the scale is and which
 * tab is open are the screen's (`RunCockpit`).
 */
export function NextBar({
  rate,
  onReview,
  className = '',
}: {
  /** Left out on a case with no rating scale. `backTo` is set while the
   *  scale is what is on screen: the tab the button goes back to. */
  rate?: { backTo: string | null; onPress: () => void };
  /** To the event list, where an event that was passed over can be chosen. */
  onReview: () => void;
  className?: string;
}) {
  const { engine, snapshot, rules } = useControllerStore();
  const standing = rules?.events;
  const next = engine && snapshot ? nextEventOf(engine, snapshot, standing) : undefined;
  const nextId = next?.id;
  const shownId = useRef(nextId);
  const ratedAt = useRef(-Infinity);
  useEffect(() => {
    if (shownId.current === nextId) return;
    shownId.current = nextId;
    nextHasChanged();
  }, [nextId]);

  if (!engine || !snapshot) return null;
  if (snapshot.status !== 'running' && snapshot.status !== 'paused') return null;
  const events = engine.getEvents();
  const hasEvents = events.length > 0;
  // Nothing in its order to offer, and nothing that could be its last event.
  const onlyChoices =
    !next &&
    engine.scenario.events.length > 0 &&
    finalEventId(engine.scenario, engine.getOptionalEventIds()) === undefined;
  const unfired = next ? [] : events.filter((e) => !snapshot.firedEventIds.includes(e.id));
  // What the event list can still fire: not what the patient will not take,
  // and not what the case is offering, which is answered where it is offered.
  const passedOver = unfired.filter((e) => !standing?.refused.includes(e.id) && !standing?.offered.includes(e.id)).length;
  const inPatient = unfired.some((e) => eventHand(e.id, standing) === 'patient');
  const awaited = next ? undefined : awaitedOf(engine, snapshot, standing);
  const offeredNow = awaited !== undefined && standing?.offered.includes(awaited.id) === true;
  if (!hasEvents && !rate) return null;

  const timing = next && eventTiming(next, engine.scenario.phases, snapshot);
  // While the case acts for itself, the instructor's next event can belong
  // to a phase the case has not reached (the case's own events before it
  // are not under Fire). The bar then says whose it is and where it
  // belongs, by the phase's own label. It is as ready to fire as ever.
  const { phases } = engine.scenario;
  const later =
    next && standing && standing.does !== 'nothing' && phases.findIndex((p) => p.id === next.phaseHint) > phases.findIndex((p) => p.id === snapshot.phaseId)
      ? phases.find((p) => p.id === next.phaseHint)
      : undefined;
  // What the script says beside the change: "once the tube is in".
  const cue = next && engine.scenario.phases.flatMap((p) => p.script ?? []).find((c) => c.kind === 'sim' && c.eventId === next.id);

  return (
    <section
      aria-label="Next event"
      data-next-bar={nextId ?? ''}
      className={`flex min-h-14 items-center gap-2.5 bg-panel px-2 py-1.5 ${
        timing?.imminent ? 'ring-2 ring-warn' : 'ring-2 ring-brand/60'
      } ${className}`}
    >
      {rate && (
        <button
          type="button"
          data-rate
          data-back={rate.backTo === null ? undefined : ''}
          className="btn-secondary h-11 min-w-20 shrink-0 px-3"
          title={rate.backTo === null ? 'Open the rating scale' : `Back to ${rate.backTo}`}
          onClick={(e) => {
            letGo(e);
            const at = performance.now();
            if (at - ratedAt.current < DOUBLED_MS) return;
            ratedAt.current = at;
            rate.onPress();
          }}
        >
          {rate.backTo === null ? 'Rate' : `← ${rate.backTo}`}
        </button>
      )}
      {next && timing ? (
        <>
          <div className="min-w-0 flex-1" title={next.description ?? next.label}>
            <p className="flex items-center gap-1.5 text-[11px] leading-tight text-muted">
              <span className="font-extrabold uppercase tracking-[0.11em] text-brand-strong" data-next-manual={later ? later.id : undefined}>
                {later ? 'Manual event' : 'Next'}
              </span>
              {later && <span className="shrink-0 font-semibold text-ink-2">· {later.label}</span>}
              <span className={`min-w-0 truncate ${timing.imminent ? 'font-semibold text-warn-strong' : ''}`}>
                {timing.short === null && cue?.text.trim() ? cue.text : timing.long}
              </span>
            </p>
            <p className="flex items-center gap-1.5">
              <span className={`h-2 w-2 shrink-0 rounded-full ${CATEGORY_DOT[next.category]}`} />
              <span className="line-clamp-2 min-w-0 text-sm font-bold leading-tight text-ink">
                {next.label || 'Untitled change'}
              </span>
            </p>
          </div>
          <button
            type="button"
            data-fire={next.id}
            aria-label={`Fire next: ${next.label || 'Untitled change'}`}
            aria-keyshortcuts="N"
            className="btn-primary h-11 min-w-24 shrink-0"
            // Enter held down is one press, as a held N is.
            onKeyDown={(e) => {
              if (e.repeat) e.preventDefault();
            }}
            onClick={(e) => {
              letGo(e);
              fireNext(next.id);
            }}
          >
            Fire <kbd className="ml-1.5 font-mono text-xs opacity-80">N</kbd>
          </button>
        </>
      ) : awaited ? (
        <>
          <p data-awaited={awaited.id} className="min-w-0 flex-1 px-1 text-sm leading-tight text-muted">
            {offeredNow
              ? `The case is offering “${awaited.label || 'Untitled change'}”. Accept it or pass it over where it is offered.`
              : `Nothing is yours to fire now. The case ${standing?.does === 'offers' ? 'offers' : 'fires'} “${awaited.label || 'Untitled change'}” if its condition is met.`}
          </p>
          {passedOver > 0 && (
            <button
              type="button"
              data-review-events
              aria-label="Open the event list"
              className="btn-secondary h-11 min-w-24 shrink-0 px-3"
              onKeyDown={(e) => {
                if (e.repeat) e.preventDefault();
              }}
              onClick={(e) => {
                letGo(e);
                if (!nextJustChanged()) onReview();
              }}
            >
              Events
            </button>
          )}
        </>
      ) : passedOver > 0 ? (
        <>
          <p className="min-w-0 flex-1 px-1 text-sm leading-tight text-muted">
            {onlyChoices
              ? 'Nothing is next by itself in this case: choose an event when you want it.'
              : `The last event has fired. ${passedOver} ${passedOver === 1 ? 'other has' : 'others have'} not.`}
          </p>
          <button
            type="button"
            data-review-events
            aria-label={onlyChoices ? 'Choose an event' : 'Review the events that have not fired'}
            className="btn-secondary h-11 min-w-24 shrink-0 px-3"
            onKeyDown={(e) => {
              if (e.repeat) e.preventDefault();
            }}
            onClick={(e) => {
              letGo(e);
              // The second press of a doubled Fire is not one of this.
              if (!nextJustChanged()) onReview();
            }}
          >
            {onlyChoices ? 'Choose' : 'Review'}
          </button>
        </>
      ) : (
        <p className="min-w-0 flex-1 px-1 text-sm text-muted">
          {!hasEvents
            ? 'This case has no events to fire.'
            : inPatient
              ? 'Nothing is left for you to fire. End the session when you are ready.'
              : 'Every event has fired. End the session when you are ready.'}
        </p>
      )}
    </section>
  );
}
