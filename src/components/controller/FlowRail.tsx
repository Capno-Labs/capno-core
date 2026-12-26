'use client';

import { useState } from 'react';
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
 * Now has the run sheet under it when the instructor asks for it (`RunSheet`):
 * the whole case to read, beside what to do. It is off at the start of every
 * run, and Now is the same with it as without.
 *
 * The views stay mounted behind their tabs, so a filter typed in the event
 * list, the cards opened there and each view's place are still there on
 * the way back.
 */
export function FlowRail({
  view: choice,
  onView,
  review,
}: {
  view: FlowView | null;
  onView: (view: FlowView) => void;
  /** How many times Review was pressed (see `FlowPanel`). */
  review: number;
}) {
  const scenario = useControllerStore((s) => s.engine?.scenario);
  const idle = useControllerStore((s) => s.snapshot?.status === 'idle');
  const sessionId = useControllerStore((s) => s.snapshot?.sessionId);
  // Script lines ticked off: a place-marker on this screen, not part of the
  // record. Tied to the session so the next run starts clean.
  const [ticked, tick] = useTicks('script', sessionId);
  const [sheet, setSheet] = useState(false);
  if (!scenario) return null;
  const scripted = hasScript(scenario);

  const now = (
    <div className="flex flex-col gap-2 fit:h-full fit:min-h-0">
      {/* The same element with the sheet and without, so nothing in it is lost. */}
      <div className={!sheet ? 'fit:min-h-0 fit:flex-1' : idle ? 'shrink-0' : 'fit:h-[45%] fit:shrink-0'}>
        <NowPanel
          ticked={ticked}
          onTick={tick}
          aside={
            <button
              type="button"
              aria-pressed={sheet}
              data-sheet-toggle
              title={sheet ? 'Put the run sheet away' : 'Show the whole case under this, to read ahead'}
              onClick={() => setSheet(!sheet)}
              className={`min-h-9 shrink-0 rounded-ctl px-2.5 text-xs font-semibold ring-1 ${
                sheet ? 'bg-brand-soft text-brand-strong ring-brand/40' : 'text-muted ring-line hover:bg-panel-2'
              }`}
            >
              Run sheet
            </button>
          }
        />
      </div>
      {sheet && <RunSheet ticked={ticked} />}
    </div>
  );
  const views = [
    { id: 'now' as const, label: 'Now', panel: now },
    ...(scripted
      ? [{ id: 'script' as const, label: 'Script', panel: <ScriptPanel ticked={ticked} onTick={tick} /> }]
      : []),
    { id: 'events' as const, label: 'All events', panel: <FlowPanel review={review} /> },
  ];
  const opening: FlowView = !idle ? 'now' : scripted ? 'script' : 'events';
  const view = views.some((v) => v.id === choice) ? choice! : opening;

  return (
    <div className="flex flex-col gap-2 fit:h-full fit:min-h-0">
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
