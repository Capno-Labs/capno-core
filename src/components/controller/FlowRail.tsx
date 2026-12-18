'use client';

import { useState } from 'react';
import { AssessmentRail } from '@/components/controller/AssessmentRail';
import { FlowPanel } from '@/components/controller/FlowPanel';
import { ScriptPanel } from '@/components/controller/ScriptPanel';
import { Tabs } from '@/components/ui/Tabs';
import { hasScript } from '@/lib/scenarios/script';
import { useControllerStore } from '@/lib/store/controllerStore';

type View = 'script' | 'events' | 'assess';

/**
 * The run screen's left rail. A case with a script opens on it (the run
 * sheet, phase by phase); a case with a rating scale has it one tap away;
 * the full event list is always there. A case with neither shows the event
 * list alone, as before.
 *
 * Every view stays mounted behind its tab, so a filter typed in the event
 * list, the cards opened there and a rating half made are still there on
 * the way back. Which tab is open belongs to the run and is not remembered
 * for the next one.
 */
export function FlowRail() {
  const scenario = useControllerStore((s) => s.engine?.scenario);
  const sessionId = useControllerStore((s) => s.snapshot?.sessionId);
  const [choice, setChoice] = useState<View | null>(null);
  // Script lines ticked off: a place-marker on this screen, not part of the
  // record. Tied to the session so the next run starts clean.
  const [ticks, setTicks] = useState<{ sessionId: string | undefined; ids: Set<string> }>({
    sessionId,
    ids: new Set(),
  });
  const ticked = ticks.sessionId === sessionId ? ticks.ids : new Set<string>();
  const tick = (cueId: string) => {
    const ids = new Set(ticked);
    if (!ids.delete(cueId)) ids.add(cueId);
    setTicks({ sessionId, ids });
  };
  if (!scenario) return null;
  const scripted = hasScript(scenario);
  const assessed = scenario.assessment !== undefined;
  if (!scripted && !assessed) return <FlowPanel />;

  const views = [
    ...(scripted
      ? [{ id: 'script' as const, label: 'Script', panel: <ScriptPanel ticked={ticked} onTick={tick} /> }]
      : []),
    { id: 'events' as const, label: scripted ? 'All events' : 'Events', panel: <FlowPanel /> },
    ...(assessed ? [{ id: 'assess' as const, label: 'Assess', panel: <AssessmentRail /> }] : []),
  ];
  const view: View = choice && views.some((v) => v.id === choice) ? choice : views[0].id;

  return (
    <div className="flex flex-col gap-2 fit:h-full fit:min-h-0">
      <Tabs
        label="Left rail"
        tabs={views}
        value={view}
        onChange={setChoice}
        listClassName="flex shrink-0"
        panelClassName="fit:min-h-0 fit:flex-1"
      />
    </div>
  );
}
