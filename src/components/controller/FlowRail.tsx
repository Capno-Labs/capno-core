'use client';

import { useState } from 'react';
import { FlowPanel } from '@/components/controller/FlowPanel';
import { ScriptPanel } from '@/components/controller/ScriptPanel';
import { hasScript } from '@/lib/scenarios/script';
import { useControllerStore } from '@/lib/store/controllerStore';

const TAB = (on: boolean) =>
  `min-h-9 flex-1 rounded-ctl px-2 py-1.5 text-xs font-semibold transition ${
    on ? 'bg-brand text-on-brand' : 'bg-panel-2 text-muted hover:bg-panel-3'
  }`;

/**
 * The run screen's left rail. A case with a script opens on it (the run
 * sheet, phase by phase), with the full event list one tap away; a case
 * without one shows the event list alone, as before.
 */
export function FlowRail() {
  const scenario = useControllerStore((s) => s.engine?.scenario);
  const sessionId = useControllerStore((s) => s.snapshot?.sessionId);
  const [view, setView] = useState<'script' | 'events'>('script');
  // Script lines ticked off: a place-marker on this screen, not part of the
  // record. Kept here so switching to the event list and back keeps it, and
  // tied to the session so the next run starts clean.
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
  if (!scenario || !hasScript(scenario)) return <FlowPanel />;
  return (
    <div className="flex flex-col gap-2 fit:h-full fit:min-h-0">
      <div className="flex shrink-0 gap-1" role="tablist" aria-label="Left rail">
        <button type="button" role="tab" aria-selected={view === 'script'} className={TAB(view === 'script')} onClick={() => setView('script')}>
          Script
        </button>
        <button type="button" role="tab" aria-selected={view === 'events'} className={TAB(view === 'events')} onClick={() => setView('events')}>
          All events
        </button>
      </div>
      <div className="fit:min-h-0 fit:flex-1">
        {view === 'script' ? <ScriptPanel ticked={ticked} onTick={tick} /> : <FlowPanel />}
      </div>
    </div>
  );
}
