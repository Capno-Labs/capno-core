'use client';

import { useState } from 'react';
import { FlowPanel } from '@/components/controller/FlowPanel';
import { NowPanel } from '@/components/controller/NowPanel';
import { ScriptPanel } from '@/components/controller/ScriptPanel';
import { Tabs } from '@/components/ui/Tabs';
import { hasScript } from '@/lib/scenarios/script';
import { useControllerStore } from '@/lib/store/controllerStore';

type View = 'now' | 'script' | 'events';

/**
 * The case's flow, in the run screen's Run tab: what to do now, the script
 * on a case that has one (the run sheet, phase by phase), and every event.
 * (The rating scale is in the Record tab.)
 *
 * Before the start it opens on the case to be read through: the script, or
 * the events where there is none. From the start it opens on Now. Between
 * those the instructor chooses, and which one is open is not remembered
 * for the next run.
 *
 * The views stay mounted behind their tabs, so a filter typed in the event
 * list, the cards opened there and each view's place are still there on
 * the way back.
 */
export function FlowRail() {
  const scenario = useControllerStore((s) => s.engine?.scenario);
  const idle = useControllerStore((s) => s.snapshot?.status === 'idle');
  const sessionId = useControllerStore((s) => s.snapshot?.sessionId);
  // A choice holds for the part of the run it was made in: what was opened
  // to read ahead before the start is not what the case starts on.
  const [choice, setChoice] = useState<{ idle: boolean; view: View } | null>(null);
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

  const views = [
    { id: 'now' as const, label: 'Now', panel: <NowPanel ticked={ticked} onTick={tick} /> },
    ...(scripted
      ? [{ id: 'script' as const, label: 'Script', panel: <ScriptPanel ticked={ticked} onTick={tick} /> }]
      : []),
    { id: 'events' as const, label: 'All events', panel: <FlowPanel /> },
  ];
  const opening: View = !idle ? 'now' : scripted ? 'script' : 'events';
  const view: View = choice?.idle === idle ? choice.view : opening;

  return (
    <div className="flex flex-col gap-2 fit:h-full fit:min-h-0">
      <Tabs
        label="The case"
        tabs={views}
        value={view}
        onChange={(next) => setChoice({ idle, view: next })}
        look="underline"
        listClassName="flex shrink-0 px-1"
        panelClassName="fit:min-h-0 fit:flex-1"
      />
    </div>
  );
}
