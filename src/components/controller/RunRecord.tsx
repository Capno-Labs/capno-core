'use client';

import { useState } from 'react';
import { AssessmentRail } from '@/components/controller/AssessmentRail';
import { LogList } from '@/components/controller/LogPanel';
import { NotesList } from '@/components/controller/NotesPanel';
import { Tabs } from '@/components/ui/Tabs';
import { useControllerStore } from '@/lib/store/controllerStore';

type View = 'log' | 'notes' | 'rating';

/** A list that scrolls by itself: capped while the page scrolls, the rest of the tab when it is fitted. */
const LIST = 'max-h-[70vh] overflow-y-auto overscroll-contain fit:max-h-none fit:min-h-0 fit:flex-1';

/**
 * The run screen's Record tab: what is being written down for the debrief.
 * The log, the faculty notes (written in the box under the monitor), and the
 * case's rating scale when it has one. Each stays mounted behind its tab, so
 * a rating half made is still there on the way back. The log opens first;
 * which one is open belongs to the run and is not remembered.
 */
export function RunRecord() {
  const rated = useControllerStore((s) => s.engine?.scenario.assessment !== undefined);
  const [choice, setChoice] = useState<View>('log');
  const views = [
    { id: 'log' as const, label: 'Log', panel: <LogList /> },
    { id: 'notes' as const, label: 'Notes', panel: <NotesList /> },
    ...(rated ? [{ id: 'rating' as const, label: 'Rating scale', panel: <AssessmentRail /> }] : []),
  ];
  const view: View = views.some((v) => v.id === choice) ? choice : 'log';

  return (
    <div className="flex flex-col gap-2 fit:h-full fit:min-h-0" data-run-record>
      <Tabs
        label="Record"
        tabs={views}
        value={view}
        onChange={setChoice}
        look="underline"
        listClassName="flex shrink-0 px-1"
        panelClassName={view === 'rating' ? 'flex flex-col fit:min-h-0 fit:flex-1' : `card ${LIST}`}
      />
    </div>
  );
}
