'use client';

import { useState } from 'react';
import { AssessmentRail } from '@/components/controller/AssessmentRail';
import { FlowPanel } from '@/components/controller/FlowPanel';
import { ScriptPanel } from '@/components/controller/ScriptPanel';
import { hasScript } from '@/lib/scenarios/script';
import { useControllerStore } from '@/lib/store/controllerStore';

type View = 'script' | 'events' | 'assess';

const TAB = (on: boolean) =>
  `min-h-9 flex-1 rounded-ctl px-2 py-1.5 text-xs font-semibold transition ${
    on ? 'bg-brand text-on-brand' : 'bg-panel-2 text-muted hover:bg-panel-3'
  }`;

/**
 * The run screen's left rail. A case with a script opens on it (the run
 * sheet, phase by phase); a case with a rating scale has it one tap away;
 * the full event list is always there. A case with neither shows the event
 * list alone, as before.
 */
export function FlowRail() {
  const scenario = useControllerStore((s) => s.engine?.scenario);
  const sessionId = useControllerStore((s) => s.snapshot?.sessionId);
  const [choice, setChoice] = useState<View | null>(null);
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
  if (!scenario) return null;
  const scripted = hasScript(scenario);
  const assessed = scenario.assessment !== undefined;
  if (!scripted && !assessed) return <FlowPanel />;

  const views: { id: View; label: string }[] = [
    ...(scripted ? [{ id: 'script' as const, label: 'Script' }] : []),
    { id: 'events', label: scripted ? 'All events' : 'Events' },
    ...(assessed ? [{ id: 'assess' as const, label: 'Assess' }] : []),
  ];
  const view = choice && views.some((v) => v.id === choice) ? choice : views[0].id;

  return (
    <div className="flex flex-col gap-2 fit:h-full fit:min-h-0">
      <div className="flex shrink-0 gap-1" role="tablist" aria-label="Left rail">
        {views.map((v) => (
          <button
            key={v.id}
            type="button"
            role="tab"
            aria-selected={view === v.id}
            className={TAB(view === v.id)}
            onClick={() => setChoice(v.id)}
          >
            {v.label}
          </button>
        ))}
      </div>
      <div className="fit:min-h-0 fit:flex-1">
        {view === 'script' ? (
          <ScriptPanel ticked={ticked} onTick={tick} />
        ) : view === 'assess' ? (
          <AssessmentRail />
        ) : (
          <FlowPanel />
        )}
      </div>
    </div>
  );
}
