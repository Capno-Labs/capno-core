'use client';

import { useEffect, useRef } from 'react';
import { FlowPanel } from '@/components/controller/FlowPanel';
import { NowPanel } from '@/components/controller/NowPanel';
import { RunSheet } from '@/components/controller/RunSheet';
import { ScriptPanel } from '@/components/controller/ScriptPanel';
import { useTicks } from '@/components/controller/useTicks';
import { Tabs } from '@/components/ui/Tabs';
import { hasScript } from '@/lib/scenarios/script';
import { useControllerStore } from '@/lib/store/controllerStore';

export type FlowView = 'now' | 'script' | 'events';

/**
 * The case's flow, in the run screen's Run tab: what to do now, the script
 * on a case that has one (the run sheet, phase by phase), and every event.
 * (The rating scale is in the Record tab.)
 *
 * Before the start it opens on the case to be read through: the script, or
 * the events where there is none. From the start it opens on Now. Between
 * those the instructor chooses, and which one is open is not remembered
 * for the next run. The choice is the screen's to keep (`RunCockpit`), so
 * that Review, in the bar under the panel, can open the events.
 *
 * Now can be turned into the run sheet (`RunSheet`): the whole case in one
 * list, to run it from. Which of the two is shown is the screen's to keep
 * too, since the sheet has the screen laid out for it. It is off at the
 * start of every run.
 *
 * The views stay mounted behind their tabs, so a filter typed in the event
 * list, the cards opened there and each view's place are still there on
 * the way back.
 */
export function FlowRail({
  view: choice,
  onView,
  review,
  sheet,
  onSheet,
}: {
  view: FlowView | null;
  onView: (view: FlowView) => void;
  /** How many times Review was pressed (see `FlowPanel`). */
  review: number;
  /** The run sheet in place of the Now view. */
  sheet: boolean;
  onSheet: (on: boolean) => void;
}) {
  const scenario = useControllerStore((s) => s.engine?.scenario);
  const idle = useControllerStore((s) => s.snapshot?.status === 'idle');
  const sessionId = useControllerStore((s) => s.snapshot?.sessionId);
  // Script lines ticked off: a place-marker on this screen, not part of the
  // record. Tied to the session so the next run starts clean.
  const [ticked, tick] = useTicks('script', sessionId);
  // The button stands elsewhere once pressed: someone working by key goes with it.
  const byKey = useRef(false);
  const rail = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (byKey.current) rail.current?.querySelector<HTMLElement>('[data-sheet-toggle]')?.focus();
    byKey.current = false;
  }, [sheet]);
  if (!scenario) return null;
  const scripted = hasScript(scenario);

  const turn = (label: string, title: string) => (
    <button
      type="button"
      data-sheet-toggle
      title={title}
      onClick={(e) => {
        byKey.current = e.detail === 0;
        onSheet(!sheet);
      }}
      className="btn-secondary btn-sm shrink-0"
    >
      {label}
    </button>
  );
  const now = sheet ? (
    <RunSheet ticked={ticked} onTick={tick} aside={turn('Focused view', 'Back to Now: only what this moment needs')} />
  ) : (
    <NowPanel ticked={ticked} onTick={tick} aside={turn('Run sheet', 'The whole case in one list, to run it from and read ahead')} />
  );
  const views = [
    { id: 'now' as const, label: sheet ? 'Run sheet' : 'Now', panel: now },
    ...(scripted
      ? [{ id: 'script' as const, label: 'Script', panel: <ScriptPanel ticked={ticked} onTick={tick} /> }]
      : []),
    { id: 'events' as const, label: 'All events', panel: <FlowPanel review={review} /> },
  ];
  const opening: FlowView = !idle ? 'now' : scripted ? 'script' : 'events';
  const view = views.some((v) => v.id === choice) ? choice! : opening;

  return (
    <div ref={rail} className="flex flex-col gap-2 fit:h-full fit:min-h-0">
      <Tabs
        label="The case"
        tabs={views}
        value={view}
        onChange={onView}
        look="underline"
        listClassName="flex shrink-0 px-1"
        panelClassName="fit:min-h-0 fit:flex-1"
      />
    </div>
  );
}
