'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  ACTION_LEGEND,
  ActionMarkRow,
  STATUS_GLYPH,
  STATUS_TEXT,
} from '@/components/controller/ActionMarkRow';
import { AddEventForm } from '@/components/controller/AddEventForm';
import { eventTiming } from '@/components/controller/eventTiming';
import { nextEventOf } from '@/components/controller/nextEvent';
import { EventHandTag } from '@/components/controller/EventHandTag';
import { drawnAs, eventHand, fireWay, inScriptOrder } from '@/lib/engine/flow';
import { OptionalTag } from '@/components/controller/OptionalTag';
import { criticalOnlyAtStart, keepsChoices, loadRunLayout, saveRunLayout } from '@/components/controller/runLayout';
import { fireOnce } from '@/components/controller/fireOnce';
import { useListFollow } from '@/components/controller/useListFollow';
import { CATEGORY_DOT } from '@/components/eventCategories';
import { Icon } from '@/components/ui/Icon';
import { useTabPanel } from '@/components/ui/Tabs';
import {
  flowCardState,
  flowProgressPhaseIndex,
  phaseHintLabel,
  type FlowCardState,
} from '@/lib/engine/flow';
import type { ActionStatus, ExpectedAction, ScenarioEvent } from '@/lib/engine/types';
import { formatClock } from '@/lib/format';
import { useKeyboardShortcuts } from '@/lib/hooks/useKeyboardShortcuts';
import { payloadFromEvent } from '@/lib/scenarios/eventLibrary';
import { saveEventToLibrary } from '@/lib/scenarios/eventLibraryStore';
import { useControllerStore } from '@/lib/store/controllerStore';
import { toast } from '@/lib/store/toastStore';

/** A card that was just fired or marked keeps its size this long. */
const HOLD_MS = 2000;
/** Pointer fires closer together than this are one tap landing twice. */
const FIRE_LOCKOUT_MS = 400;

const HEADER_TOGGLE = (on: boolean, tone: 'brand' | 'red' = 'brand') =>
  `rounded-ctl px-2 py-1 text-xs font-semibold transition ${
    on
      ? tone === 'red'
        ? 'bg-red-soft text-red ring-1 ring-red/40'
        : 'bg-brand-soft text-brand-strong ring-1 ring-brand/30'
      : 'bg-panel-2 text-muted hover:bg-panel-3'
  }`;

const SMALL_LINK = 'text-[10px] font-semibold text-faint hover:text-brand-strong';

/** Disclosure chevron: points down when open, right when closed. */
function Chevron({ open }: { open: boolean }) {
  return (
    <Icon
      name="chevron-down"
      size={13}
      className={`text-faint transition-transform duration-150 ${open ? '' : '-rotate-90'}`}
    />
  );
}

/**
 * The case flow: the scenario's events in author (narrative) order, each
 * with the expected learner actions linked to it (event.actionIds) — one
 * place to run the sequence and mark the response.
 *
 * The rail reads as done / now / later (see flowCardState):
 * - a fired event whose actions are all marked leaves the list for the
 *   "Done" line at the top (count and a tally of marks). Open it to see the
 *   finished events, each a one-line row — tap one to reopen it (its
 *   actions, and "Fire again");
 * - a fired event with actions still to mark stays open, in place;
 * - the next event is the large card, and the one the N key fires. A
 *   per-card "make next" points it at a different unfired event;
 * - every other event is a one-line row that still fires on a tap, so the
 *   case can be run out of order. Once the case's last event has fired
 *   those are the ones passed over, and none is next unless made so.
 * "Show all" opens every card (it is on until the session first runs, for
 * reading the case through); a filter opens whatever it matches. When an
 * event fires — by tap, the N key or its auto timer — the rail scrolls to
 * keep it and the new next event in view.
 *
 * Actions no event links sit in "Also watch for", grouped by phase; a group
 * opens once the case has reached its phase. "Critical only" trims actions
 * (never events) to critical ones with larger, labelled tap targets; it arms
 * itself once when the scenario first starts running, unless the instructor
 * switched it off with its button during an earlier run (that choice is
 * remembered on this device, see runLayout.ts). "+ Add event" improvises a
 * session-only event (see AddEventForm).
 *
 * In the viewport-fit cockpit the header and legend stay put and the list
 * between them scrolls; otherwise the panel is as tall as its content.
 *
 * It is in the run screen's Run tab (on a case with a script, behind a
 * tab of its own there) and stays mounted while another tab is open. Hidden, it
 * keeps everything it held and does not scroll; back on screen, it takes up
 * its place in the list again and catches up with what fired meanwhile.
 */
export function FlowPanel({
  review = 0,
}: {
  /** How many times Review was pressed: each brings the first event not fired into view. */
  review?: number;
}) {
  const { engine, snapshot, rules, triggerEvent, markAction, pinNextEvent } = useControllerStore();
  const [filter, setFilter] = useState('');
  const [flashId, setFlashId] = useState<string | null>(null);
  const [criticalOnly, setCriticalOnly] = useState(false);
  const [showAll, setShowAll] = useState(true);
  const [showAddForm, setShowAddForm] = useState(false);
  // Instructor's own open/closed choice per card or group; wins over the default.
  const [openOverride, setOpenOverride] = useState<Record<string, boolean>>({});
  // Cards held open after a fire or a mark: id → expiry (ms).
  const [held, setHeld] = useState<Record<string, number>>({});
  const autoArmed = useRef(false);
  const filterRef = useRef<HTMLInputElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const prevFired = useRef<Set<string> | null>(null);
  const lastFireAt = useRef(-Infinity);
  const running = snapshot?.status === 'running';
  // Whether the panel is on screen (it can sit behind a tab of the rail).
  const { active, show } = useTabPanel();
  // "/" was pressed while the panel was hidden.
  const wantFilter = useRef(false);

  // First run: fold the read-through view, and trim to the critical actions
  // unless the instructor switched that off during an earlier run.
  useEffect(() => {
    if (running && !autoArmed.current) {
      autoArmed.current = true;
      setCriticalOnly(criticalOnlyAtStart(loadRunLayout()));
      setShowAll(false);
    }
  }, [running]);

  // "Critical only" as the instructor sets it with its own button. Once the
  // case has started it is their working choice and the next run starts
  // with it. Before the start, and between Reset and the next start, the
  // Flow is for reading the case through, and that is not remembered.
  const sessionStatus = snapshot?.status;
  const chooseCriticalOnly = (on: boolean) => {
    forget();
    setCriticalOnly(on);
    if (sessionStatus !== undefined && keepsChoices(sessionStatus)) saveRunLayout({ criticalOnly: on });
  };

  // "/" jumps to the flow filter from anywhere on the run screen, with the
  // same guards as every other shortcut. Behind another tab, the panel is
  // shown first: a hidden field cannot take the focus.
  useKeyboardShortcuts({
    '/': () => {
      const input = filterRef.current;
      if (!input) return;
      if (active) return input.focus();
      wantFilter.current = true;
      show();
    },
  });

  // The list follows what fires, unless the instructor is typing in the
  // panel (the filter or the add-event form), has moved it, or has just
  // pressed Review, which goes to a place of its own.
  const reviewed = useRef(review);
  const busy = () => {
    const at = document.activeElement;
    return (
      showAddForm ||
      wantFilter.current ||
      reviewed.current !== review ||
      (at instanceof HTMLInputElement && !!bodyRef.current?.closest('section')?.contains(at))
    );
  };
  const { follow, settle, forget, land, turning, hands } = useListFollow({ box: bodyRef, active, busy });

  const hold = useCallback((id: string) => {
    const until = Date.now() + HOLD_MS;
    setHeld((h) => ({ ...h, [id]: until }));
    const letGo = () => {
      // Not while the wheel is turning: the turn would be lost.
      const wait = turning();
      if (wait > 0) return void window.setTimeout(letGo, wait);
      setHeld((h) => {
        if (h[id] !== until) return h;
        const rest = { ...h };
        delete rest[id];
        return rest;
      });
    };
    window.setTimeout(letGo, HOLD_MS);
  }, [turning]);

  // Once drawn: a card that has just fired is held, so it is in the list to
  // be followed; one no longer held may have left for the Done line.
  const justFired = useRef<string | null>(null);
  const heldBefore = useRef(held);
  useLayoutEffect(() => {
    const before = heldBefore.current;
    heldBefore.current = held;
    const id = justFired.current;
    justFired.current = null;
    if (id !== null) follow(id);
    else if (Object.keys(before).some((was) => !(was in held))) settle();
  }, [held, follow, settle]);

  // Every way an event fires (a tap, the N key, an auto timer) lands in
  // snapshot.firedEventIds, so the flash, the hold and the follow-along key
  // off that rather than off the tap handler.
  const firedKey = snapshot?.firedEventIds.join('\n') ?? '';
  useEffect(() => {
    const now = new Set(firedKey ? firedKey.split('\n') : []);
    const prev = prevFired.current;
    prevFired.current = now;
    if (!prev) return;
    if (now.size < prev.size) {
      // Reset: start the next run from the default view.
      setOpenOverride({});
      forget();
      return;
    }
    const fresh = [...now].filter((id) => !prev.has(id));
    const id = fresh[fresh.length - 1];
    if (id === undefined) return;
    setFlashId(id);
    // Fallback clear: under reduced motion the animation (and its
    // animationend event) never runs.
    window.setTimeout(() => setFlashId((cur) => (cur === id ? null : cur)), 400);
    justFired.current = id;
    hold(id);
  }, [firedKey, hold, forget]);

  // Review: the first event not fired, whatever the list was following and
  // whatever it was filtered to.
  useLayoutEffect(() => {
    if (!active || reviewed.current === review) return;
    reviewed.current = review;
    justFired.current = null;
    forget();
    setFilter('');
    // What is held open under the finger is put away now, so that it does not
    // move the list again once the instructor is reading it.
    setHeld({});
    requestAnimationFrame(() => {
      const box = bodyRef.current;
      const first = box?.querySelector<HTMLElement>('[data-flow-state="upcoming"]');
      if (!box || !first) return;
      if (box.scrollHeight > box.clientHeight + 1) {
        // With its phase's caption, or the row before it, over it.
        land(first.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 32);
      } else {
        // Where the page scrolls, clear of the bars at its top and foot.
        const edge = (bar: string) => document.querySelector(bar)?.getBoundingClientRect();
        const { top, bottom } = first.getBoundingClientRect();
        const from = (edge('[data-run-bar]')?.bottom ?? 0) + 8;
        const to = (edge('[data-run-foot]:not(:empty)')?.top ?? window.innerHeight) - 8;
        if (top < from || bottom > to) window.scrollBy({ top: top - from, behavior: 'instant' });
      }
    });
  }, [active, review, forget, land]);

  // Back on screen because "/" asked for the filter.
  useLayoutEffect(() => {
    if (!active || !wantFilter.current) return;
    wantFilter.current = false;
    filterRef.current?.focus();
  }, [active]);

  if (!engine || !snapshot) return null;

  const scenario = engine.scenario;
  // The working event list (authored + live-added); the authored set marks
  // which cards get the "added live" chip.
  const events = engine.getEvents();
  const authoredIds = new Set(scenario.events.map((e) => e.id));
  const pinned = engine.getPinnedNextEventId();
  const optional = engine.getOptionalEventIds();
  const fired = new Set(snapshot.firedEventIds);
  const actionsById = new Map(scenario.expectedActions.map((a) => [a.id, a]));
  const recordFor = (id: string) => snapshot.actions.find((a) => a.actionId === id);
  const statusOf = (id: string): ActionStatus => recordFor(id)?.status ?? 'pending';
  // Once the session has ended the list is there to read: nothing in it
  // can be fired, added or marked, and no event is next.
  const over = snapshot.status === 'ended';
  const next = over ? undefined : nextEventOf(engine, snapshot, rules?.events);
  // On a run with rules each card says whose its event is, and is fired
  // only the way that allows (`fireWay`). A case run by hand has neither.
  const standing = rules && !rules.byHand ? rules.events : undefined;
  const handTag = (ev: ScenarioEvent) => standing && <EventHandTag hand={eventHand(ev.id, standing)} />;

  const fire = (id: string) => {
    // Never what the patient will not take, nor what the case is offering:
    // that is answered where it is offered.
    const way = fireWay(id, standing);
    if (way === 'none' || way === 'offer') return;
    // A second tap arriving as the list re-flows must not fire whatever card
    // slid under the pointer.
    const now = performance.now();
    if (now - lastFireAt.current < FIRE_LOCKOUT_MS) return;
    lastFireAt.current = now;
    // Again is on purpose; the first time is once.
    if (fired.has(id)) triggerEvent(id);
    else fireOnce(id);
  };

  const q = filter.trim().toLowerCase();
  const eventMatches = (ev: ScenarioEvent) =>
    !q ||
    ev.label.toLowerCase().includes(q) ||
    ev.description?.toLowerCase().includes(q) ||
    (ev.actionIds ?? []).some((id) => actionsById.get(id)?.label.toLowerCase().includes(q));
  // An event the patient will not take is not listed beside the case's own
  // version of it: that version is its card (`drawnAs`).
  const drawn = drawnAs(events, standing);
  // In the order Next goes through them: the version where its event stood.
  const visibleEvents = inScriptOrder(events, standing).filter((ev) => !drawn.has(ev.id) && eventMatches(ev));
  // The "Next up" card is pinned even when the filter would hide it — the N
  // hotkey fires it, so it must never be invisible.
  const listed =
    next && !visibleEvents.some((ev) => ev.id === next.id) ? [next, ...visibleEvents] : visibleEvents;

  const linkedActions = (ev: ScenarioEvent): ExpectedAction[] =>
    (ev.actionIds ?? [])
      .map((id) => actionsById.get(id))
      .filter((a): a is ExpectedAction => a !== undefined && (!criticalOnly || a.critical));

  // Actions no event claims: the general checklist, grouped by phase.
  const claimed = new Set(events.flatMap((e) => e.actionIds ?? []));
  const actionVisible = (a: ExpectedAction) =>
    !claimed.has(a.id) && (!criticalOnly || a.critical) && (!q || a.label.toLowerCase().includes(q));
  const otherGroups = scenario.phases
    .map((phase, index) => ({
      phase,
      index,
      actions: scenario.expectedActions.filter((a) => a.phase === phase.id && actionVisible(a)),
    }))
    .filter((g) => g.actions.length > 0);
  const otherUngrouped = scenario.expectedActions.filter((a) => !a.phase && actionVisible(a));
  if (otherUngrouped.length > 0) {
    otherGroups.push({ phase: { id: '_other', label: 'Any phase' }, index: -1, actions: otherUngrouped });
  }
  const hiddenCount = criticalOnly ? scenario.expectedActions.filter((a) => !a.critical).length : 0;
  const progressIndex = flowProgressPhaseIndex(scenario.phases, snapshot.phaseId, events, fired, next);
  const currentPhase = scenario.phases.find((p) => p.id === snapshot.phaseId);

  const isOpen = (id: string, byDefault: boolean) =>
    showAll || q !== '' || (openOverride[id] ?? ((held[id] ?? 0) > 0 || byDefault));
  const toggle = (id: string, currentlyOpen: boolean) => {
    // Something else is being looked at now.
    forget();
    setOpenOverride((o) => ({ ...o, [id]: !currentlyOpen }));
  };

  const timing = (ev: ScenarioEvent) => eventTiming(ev, scenario.phases, snapshot);

  const actionList = (cardId: string, actions: ExpectedAction[], holdOnMark = true) => (
    <ul className="space-y-1">
      {actions.map((a) => (
        <ActionMarkRow
          key={a.id}
          action={a}
          record={recordFor(a.id)}
          large={criticalOnly}
          onMark={
            over
              ? undefined
              : (status) => {
                  markAction(a.id, status);
                  // Marking the last pending action would fold the card (and
                  // move it into the Done group) at once; hold it so the row
                  // stays under the finger. A card already in the group isn't
                  // going anywhere, so it needs no hold.
                  if (holdOnMark) hold(cardId);
                }
          }
        />
      ))}
    </ul>
  );

  const addedLive = (
    <span
      className="shrink-0 rounded-ctl bg-violet-soft px-1 py-0.5 text-[9px] font-bold uppercase text-violet ring-1 ring-violet/40"
      title="Improvised during this session — not part of the authored scenario"
    >
      added live
    </span>
  );

  const dot = (ev: ScenarioEvent) => (
    <span className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${CATEGORY_DOT[ev.category]}`} />
  );

  const cardStateOf = (ev: ScenarioEvent): { actions: ExpectedAction[]; state: FlowCardState } => {
    const actions = linkedActions(ev);
    return {
      actions,
      state: flowCardState({
        fired: fired.has(ev.id),
        isNext: next?.id === ev.id,
        pendingActions: actions.filter((a) => statusOf(a.id) === 'pending').length,
      }),
    };
  };

  // Finished events (fired, nothing left to mark) leave the list for a single
  // "Done" line at the top, so the events still in play and the next one sit
  // in the same place all session instead of sliding down behind a growing
  // run of finished rows. Not while reading through (Show all) or filtering —
  // then every event shows in place — and not during a card's hold, so
  // nothing moves the moment it is touched.
  const grouping = !showAll && q === '';
  const inDoneGroup = (ev: ScenarioEvent) =>
    grouping && cardStateOf(ev).state === 'done' && !((held[ev.id] ?? 0) > 0);

  const eventCard = (ev: ScenarioEvent, inGroup = false) => {
    const isFired = fired.has(ev.id);
    const isPinned = pinned === ev.id;
    const adhoc = !authoredIds.has(ev.id);
    const { actions, state } = cardStateOf(ev);
    const t = timing(ev);
    const imminent = !isFired && t.imminent;
    const open = isOpen(ev.id, state === 'watching' || state === 'next');
    const way = fireWay(ev.id, standing);
    // An event's description is its author's note on firing it and what it
    // sets ("58/32. Fire if..."). Of one the patient will not take it is
    // shown nowhere, as a title either: it never happens as written.
    const said = way === 'none' ? undefined : ev.description;
    const flash = flashId === ev.id ? 'motion-safe:animate-event-fire' : '';

    // Improvised events that worked well can be kept for reuse in other
    // scenarios. Authored events are saved from the case editor instead.
    const saveControl = adhoc && (
      <button
        className={SMALL_LINK}
        title="Save this improvised event to your personal library"
        onClick={() => {
          const result = saveEventToLibrary(payloadFromEvent(ev));
          toast(
            result.ok ? `Saved “${ev.label}” to your event library` : result.error,
            result.ok ? 'success' : result.duplicate ? 'info' : 'error',
          );
        }}
      >
        ☆ save
      </button>
    );

    const frame =
      state === 'next'
        ? imminent
          ? 'bg-warn-soft ring-2 ring-warn'
          : 'bg-panel-2 ring-2 ring-brand'
        : imminent
          ? 'bg-warn-soft ring-1 ring-warn/40'
          : state === 'done' && !open
            ? ''
            : 'bg-panel-2/50 ring-1 ring-line';

    let header: ReactNode;
    if (isFired) {
      // Fired: the header opens and closes the card. Firing again is a
      // separate button inside, so a tap on a small row can't repeat a
      // deterioration.
      header = (
        <button
          type="button"
          className={`flex w-full items-center gap-2 rounded-ctl px-2.5 py-1.5 text-left text-xs font-semibold hover:bg-panel-2 ${
            state === 'watching' ? 'text-ink' : 'text-muted'
          }`}
          aria-expanded={open}
          onClick={() => toggle(ev.id, open)}
        >
          <span className="w-3 shrink-0 text-center text-faint" title="fired">
            ✓
          </span>
          <span className="min-w-0 flex-1 truncate">{ev.label}</span>
          {adhoc && addedLive}
          {optional.has(ev.id) && <OptionalTag />}
          {handTag(ev)}
          {actions.length > 0 && (
            <span className="flex shrink-0 gap-1 text-[11px]" aria-hidden>
              {actions.map((a) => (
                <span key={a.id} className={STATUS_TEXT[statusOf(a.id)]}>
                  {STATUS_GLYPH[statusOf(a.id)]}
                </span>
              ))}
            </span>
          )}
          <Chevron open={open} />
        </button>
      );
    } else if (state === 'next') {
      header = (
        <button
          type="button"
          onClick={() => fire(ev.id)}
          title={ev.description}
          className="w-full rounded-ctl px-2.5 py-2 text-left hover:bg-panel-3/60"
        >
          <span className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-extrabold uppercase tracking-[0.11em] text-brand-strong">
              Next up
            </span>
            <span className="flex items-center gap-1.5">
              {adhoc && addedLive}
              {optional.has(ev.id) && <OptionalTag />}
              {handTag(ev)}
              <kbd
                className="rounded-ctl bg-brand px-1.5 py-0.5 font-mono text-[10px] font-bold text-on-brand"
                title="Press N to fire this event"
              >
                N
              </kbd>
            </span>
          </span>
          <span className="mt-1 flex items-start gap-2">
            <span className="mt-[7px] flex">{dot(ev)}</span>
            <span className="min-w-0 text-sm font-bold leading-snug text-ink">{ev.label}</span>
          </span>
          {/* iOS never shows the hover title, so the one event faculty need
              context for right now carries its description. No `block` on
              the span: line-clamp needs its display:-webkit-box to survive
              the cascade or the clamp is inert. */}
          {ev.description && (
            <span className="line-clamp-3 mt-1 text-xs font-normal leading-snug text-muted">
              {ev.description}
            </span>
          )}
          <span
            className={`mt-1 block font-mono text-[10px] ${imminent ? 'font-bold text-warn-strong' : 'text-faint'}`}
          >
            {t.long}
          </span>
        </button>
      );
    } else if (way !== 'fire') {
      // Not the instructor's to start by a tap on its name: the header only
      // opens and closes the card. One the case fires has "Fire now" inside.
      header = (
        <button
          type="button"
          data-flow-held={way}
          className="flex w-full items-center gap-2 rounded-ctl px-2.5 py-2 text-left text-xs font-semibold text-ink-2 hover:bg-panel-3/60"
          aria-expanded={open}
          title={said}
          onClick={() => toggle(ev.id, open)}
        >
          {dot(ev)}
          <span className="min-w-0 flex-1 truncate">{ev.label}</span>
          {adhoc && addedLive}
          {handTag(ev)}
          <Chevron open={open} />
        </button>
      );
    } else {
      header = (
        <div className="flex items-center gap-1 pr-1.5">
          <button
            type="button"
            onClick={() => fire(ev.id)}
            title={ev.description}
            disabled={over}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-ctl px-2.5 py-2 text-left text-xs font-semibold text-ink enabled:hover:bg-panel-3/60"
          >
            {dot(ev)}
            <span className="min-w-0 flex-1 truncate">{ev.label}</span>
            {adhoc && addedLive}
            {optional.has(ev.id) && <OptionalTag />}
            {handTag(ev)}
            {t.short && (
              <span
                className={`shrink-0 font-mono text-[10px] font-normal ${imminent ? 'font-bold text-warn-strong' : 'text-faint'}`}
              >
                {t.short}
              </span>
            )}
          </button>
          {(actions.length > 0 || ev.description) && (
            <button
              type="button"
              className="flex shrink-0 items-center gap-0.5 rounded-ctl px-1.5 py-1 text-[10px] font-semibold text-faint hover:bg-panel-3 hover:text-ink-2"
              aria-expanded={open}
              aria-label={`${open ? 'Hide' : 'Show'} details for ${ev.label}`}
              title={open ? 'Hide details' : 'Show the description and expected actions'}
              onClick={() => toggle(ev.id, open)}
            >
              {actions.length > 0 && <span className="tabular-nums">{actions.length}</span>}
              <Chevron open={open} />
            </button>
          )}
          {!over && (
            <button
              type="button"
              className="shrink-0 rounded-ctl px-1.5 py-1 text-xs text-faint hover:bg-panel-3 hover:text-brand-strong"
              aria-label={`Make ${ev.label} the next event`}
              title="Make next — the N key will fire this event"
              onClick={() => {
                pinNextEvent(ev.id);
                // The card that fires it takes this row's place: a doubled tap
                // must not land there.
                lastFireAt.current = performance.now();
              }}
            >
              ⤒
            </button>
          )}
        </div>
      );
    }

    const controls: ReactNode[] = [];
    if (saveControl) controls.push(<span key="save">{saveControl}</span>);
    if (state === 'next' && isPinned) {
      controls.push(
        <button key="unpin" className={SMALL_LINK} onClick={() => pinNextEvent(null)}>
          ⤫ unpin
        </button>,
      );
    }
    if (!isFired && !over && way === 'now') {
      controls.push(
        <button
          key="fire-now"
          type="button"
          data-fire-now={ev.id}
          className="rounded-ctl bg-panel-3 min-h-11 px-3 py-1 text-[11px] font-semibold text-ink-2 hover:bg-line-2 hover:text-ink"
          title={`Fire “${ev.label}” now, before the case does`}
          onClick={() => fire(ev.id)}
        >
          Fire now
        </button>,
      );
    }
    if (!isFired && !over && way === 'offer') {
      controls.push(
        <span key="offered" data-offered={ev.id} className="text-[11px] text-muted">
          The case is offering this. Accept it or pass it over where it is offered.
        </span>,
      );
    }
    if (isFired && !over && way !== 'none' && way !== 'offer') {
      controls.push(
        <button
          key="refire"
          type="button"
          className="rounded-ctl bg-panel-3 px-2 py-1 text-[11px] font-semibold text-ink-2 hover:bg-line-2 hover:text-ink"
          title={`Fire “${ev.label}” again`}
          onClick={() => fire(ev.id)}
        >
          ↻ Fire again
        </button>,
      );
    }

    // The next card's description is already in its header.
    const hasBody =
      actions.length > 0 || controls.length > 0 || (state !== 'next' && !!said);

    return (
      <div
        key={ev.id}
        data-flow-card={ev.id}
        data-flow-state={state}
        onAnimationEnd={() => setFlashId((cur) => (cur === ev.id ? null : cur))}
        className={`rounded-ctl ${frame} ${flash}`}
      >
        {header}
        {open && hasBody && (
          <div className="space-y-1.5 px-1.5 pb-1.5">
            {state === 'upcoming' && said && (
              <p className="px-1 text-xs leading-snug text-muted">{said}</p>
            )}
            {isFired && ev.description && actions.length === 0 && (
              <p className="px-1 text-xs leading-snug text-faint">{ev.description}</p>
            )}
            {actions.length > 0 && actionList(ev.id, actions, !inGroup)}
            {controls.length > 0 && (
              <div className="flex items-center justify-end gap-3 px-1">{controls}</div>
            )}
          </div>
        )}
      </div>
    );
  };

  const doneEvents = listed.filter(inDoneGroup);
  const doneOpen = openOverride['group:done'] ?? false;
  // Marks across the finished events, for the group's one-line tally.
  const doneTally: Partial<Record<ActionStatus, number>> = {};
  for (const ev of doneEvents) {
    for (const a of linkedActions(ev)) {
      const status = statusOf(a.id);
      doneTally[status] = (doneTally[status] ?? 0) + 1;
    }
  }

  // A phase caption wherever the events move into a different phase — a
  // reading aid only: the cards stay in author order.
  const rows: ReactNode[] = [];
  let lastPhase: string | undefined;
  for (const ev of listed) {
    if (inDoneGroup(ev)) continue;
    const label = phaseHintLabel(scenario.phases, ev.phaseHint);
    if (label !== undefined && label !== lastPhase) {
      const current = ev.phaseHint === snapshot.phaseId;
      rows.push(
        <p
          key={`phase-${ev.id}`}
          className={`px-1 pt-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] ${
            current ? 'text-brand-strong' : 'text-faint'
          }`}
        >
          {label}
          {current && ' · current'}
        </p>,
      );
    }
    lastPhase = label ?? lastPhase;
    rows.push(eventCard(ev));
  }

  return (
    <section
      className="card flex flex-col gap-2 fit:h-full fit:min-h-0"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="whitespace-nowrap text-sm font-bold uppercase tracking-wider text-muted">
          Flow
          <span
            className="ml-2 font-normal normal-case tabular-nums text-faint"
            title={`${fired.size} of ${events.length} events fired`}
          >
            {fired.size}/{events.length}
            <span className="hidden min-[1560px]:inline"> fired</span>
          </span>
        </h2>
        <div className="flex items-center gap-2 whitespace-nowrap">
          {!over && (
            <button
              className={HEADER_TOGGLE(showAddForm)}
              onClick={() => {
                forget();
                setShowAddForm(!showAddForm);
                bodyRef.current?.scrollTo({ top: 0 });
              }}
              aria-pressed={showAddForm}
              aria-expanded={showAddForm}
            >
              + Add event
            </button>
          )}
          <button
            className={HEADER_TOGGLE(criticalOnly, 'red')}
            onClick={() => chooseCriticalOnly(!criticalOnly)}
            aria-pressed={criticalOnly}
          >
            ● Critical only
          </button>
        </div>
      </div>
      <div className="flex items-center gap-2">
        {events.length > 8 && (
          <input
            ref={filterRef}
            className="input"
            value={filter}
            onChange={(e) => {
              forget();
              setFilter(e.target.value);
            }}
            placeholder="Filter events and actions… ( / )"
            aria-label="Filter events and actions"
          />
        )}
        {events.length > 0 && (
          <button
            className={`ml-auto shrink-0 ${HEADER_TOGGLE(showAll)}`}
            onClick={() => {
              forget();
              setShowAll(!showAll);
            }}
            aria-pressed={showAll}
            title="Open every event to read its description and expected actions"
          >
            Show all
          </button>
        )}
      </div>

      {/* The scrolling list. The padding/negative margin pair keeps the
          cards' rings from being clipped by the scroll box. */}
      <div
        ref={bodyRef}
        className="space-y-1.5 fit:-m-0.5 fit:min-h-0 fit:flex-1 fit:overflow-y-auto fit:overscroll-contain fit:p-0.5"
        data-flow-list
        {...hands}
      >
        {/* Inside the scrolling list, so its buttons are always reachable. */}
        {showAddForm && !over && <AddEventForm onDone={() => setShowAddForm(false)} />}
        {/* The author's line for the phase the case is in. On the phase
            stepper it is a hover title, which a tablet never shows. */}
        {currentPhase?.description && (
          <p className="rounded-ctl bg-panel-2 px-2.5 py-1.5 text-xs leading-snug text-muted" data-phase-note>
            <span className="font-semibold text-ink-2">{currentPhase.label}: </span>
            {currentPhase.description}
          </p>
        )}
        {doneEvents.length > 0 && (
          <div
            data-flow-done-group
            className={`rounded-ctl ${doneOpen ? 'bg-panel-2/50 ring-1 ring-line' : ''}`}
          >
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-ctl px-2.5 py-1.5 text-left text-xs font-semibold text-muted hover:bg-panel-2"
              aria-expanded={doneOpen}
              title={
                doneOpen
                  ? 'Hide the finished events'
                  : 'Show the finished events — to change a mark or fire one again'
              }
              onClick={() => toggle('group:done', doneOpen)}
            >
              <span className="w-3 shrink-0 text-center text-faint">✓</span>
              <span className="min-w-0 flex-1 truncate">
                Done
                <span className="ml-1.5 font-normal tabular-nums text-faint">
                  {doneEvents.length} event{doneEvents.length === 1 ? '' : 's'}
                </span>
              </span>
              <span className="flex shrink-0 gap-2 text-[11px] tabular-nums" aria-hidden>
                {(['done', 'delayed', 'incorrect', 'missed'] as const).map(
                  (status) =>
                    doneTally[status] !== undefined && (
                      <span key={status} className={STATUS_TEXT[status]}>
                        {STATUS_GLYPH[status]} {doneTally[status]}
                      </span>
                    ),
                )}
              </span>
              <Chevron open={doneOpen} />
            </button>
            {doneOpen && (
              <div className="space-y-0.5 px-1 pb-1">
                {doneEvents.map((ev) => eventCard(ev, true))}
              </div>
            )}
          </div>
        )}
        {rows}
        {events.length === 0 && (
          <p className="text-xs text-faint">
            This case has no scripted events. Drive it from the vitals, or improvise one with
            “+ Add event”.
          </p>
        )}
        {events.length > 0 && visibleEvents.length === 0 && !next && (
          <p className="text-xs text-faint">No events match “{filter}”.</p>
        )}

        {otherGroups.length > 0 && (
          <div className="space-y-1.5 border-t border-line pt-2">
            <h3 className="px-1 text-[11px] font-bold uppercase tracking-wider text-muted">
              Also watch for
            </h3>
            {otherGroups.map(({ phase, index, actions }) => {
              const groupId = `group:${phase.id}`;
              const pending = actions.filter((a) => statusOf(a.id) === 'pending').length;
              const reached = index < 0 || index <= progressIndex;
              const open = isOpen(groupId, criticalOnly || (reached && pending > 0));
              const current = phase.id === snapshot.phaseId;
              return (
                <div key={phase.id}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 rounded-ctl px-1 py-1 text-left hover:bg-panel-2"
                    aria-expanded={open}
                    onClick={() => toggle(groupId, open)}
                  >
                    <span
                      className={`min-w-0 flex-1 truncate font-mono text-[10px] font-semibold uppercase tracking-[0.14em] ${
                        current ? 'text-brand-strong' : 'text-faint'
                      }`}
                    >
                      {phase.label}
                      {current && ' · current'}
                    </span>
                    <span className="shrink-0 text-[10px] tabular-nums text-faint">
                      {pending > 0 ? `${pending} to mark` : 'marked'}
                    </span>
                    <Chevron open={open} />
                  </button>
                  {open && actionList(groupId, actions)}
                </div>
              );
            })}
          </div>
        )}

        {hiddenCount > 0 && (
          // A look at what is hidden, for the run in hand: not a choice to
          // remember. Only the button in the header is.
          <button
            className="px-1 text-xs text-brand-strong hover:underline"
            onClick={() => {
              forget();
              setCriticalOnly(false);
            }}
          >
            {hiddenCount} non-critical action{hiddenCount === 1 ? '' : 's'} hidden — show{' '}
            {hiddenCount === 1 ? 'it' : 'them'}
          </button>
        )}
      </div>

      <p
        className="truncate text-[10px] text-faint"
        title={over ? ACTION_LEGEND : `Tap an event to fire it; tap a fired event to reopen it. ${ACTION_LEGEND}`}
      >
        {next && (
          <>
            <kbd className="font-mono font-bold text-muted">N</kbd> fires next ·{' '}
          </>
        )}
        {!over && (
          <>
            <span className="text-muted">⤒</span> make next ·{' '}
          </>
        )}
        {/* The labelled marks need no key. */}
        {criticalOnly ? '● critical action' : ACTION_LEGEND}
      </p>
    </section>
  );
}
