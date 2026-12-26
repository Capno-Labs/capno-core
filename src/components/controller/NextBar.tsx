'use client';

import { useEffect, useRef, type MouseEvent } from 'react';
import { eventTiming } from '@/components/controller/eventTiming';
import { fireNext, nextHasChanged, nextJustChanged } from '@/components/controller/fireOnce';
import { nextEventOf } from '@/components/controller/nextEvent';
import { finalEventId } from '@/lib/engine/flow';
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
  const { engine, snapshot } = useControllerStore();
  const next = engine && snapshot ? nextEventOf(engine, snapshot) : undefined;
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
  const passedOver = next ? 0 : events.filter((e) => !snapshot.firedEventIds.includes(e.id)).length;
  if (!hasEvents && !rate) return null;

  const timing = next && eventTiming(next, engine.scenario.phases, snapshot);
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
              <span className="font-extrabold uppercase tracking-[0.11em] text-brand-strong">Next</span>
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
          {hasEvents ? 'Every event has fired. End the session when you are ready.' : 'This case has no events to fire.'}
        </p>
      )}
    </section>
  );
}
