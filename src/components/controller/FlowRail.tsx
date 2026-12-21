'use client';

import { useState } from 'react';
import { FlowPanel } from '@/components/controller/FlowPanel';
import { ScriptPanel } from '@/components/controller/ScriptPanel';
import { Tabs } from '@/components/ui/Tabs';
import { hasScript } from '@/lib/scenarios/script';
import { useControllerStore } from '@/lib/store/controllerStore';

type View = 'script' | 'events';

/**
 * The case's flow, in the run screen's Run tab. A case with a script opens
 * on it (the run sheet, phase by phase), with the full event list one tap
 * away; a case with none shows the event list alone. (The rating scale is
 * in the Record tab.)
 *
 * Both views stay mounted behind their tabs, so a filter typed in the
 * event list and the cards opened there are still there on the way back.
 * Which one is open belongs to the run and is not remembered for the next
 * one.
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
  if (!scripted) return <FlowPanel />;

  const views = [
    { id: 'script' as const, label: 'Script', panel: <ScriptPanel ticked={ticked} onTick={tick} /> },
    { id: 'events' as const, label: 'All events', panel: <FlowPanel /> },
  ];
  const view: View = choice ?? 'script';

  return (
    <div className="flex flex-col gap-2 fit:h-full fit:min-h-0">
      <Tabs
        label="Script or events"
        tabs={views}
        value={view}
        onChange={setChoice}
        listClassName="flex shrink-0"
        panelClassName="fit:min-h-0 fit:flex-1"
      />
    </div>
  );
}
