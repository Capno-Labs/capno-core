'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { LogList } from '@/components/controller/LogPanel';
import { NotesPanel } from '@/components/controller/NotesPanel';
import { PatientDetails } from '@/components/controller/PatientCard';
import { ResultsList } from '@/components/controller/ResultsPanel';
import {
  dockAtStart,
  dockTabToKeep,
  loadRunLayout,
  saveRunLayout,
  type DockSide,
  type DockTab,
} from '@/components/controller/runLayout';
import { releaseHiddenFocus, TabList, TabPanel, tabPanelId, type TabItem } from '@/components/ui/Tabs';
import { useControllerStore } from '@/lib/store/controllerStore';

const SIDE_TABS: readonly TabItem<DockSide>[] = [
  { id: 'log', label: 'Log' },
  { id: 'results', label: 'Results' },
  { id: 'patient', label: 'Patient' },
];
const ALL_TABS: readonly TabItem<DockTab>[] = [{ id: 'notes', label: 'Notes' }, ...SIDE_TABS];

/** A side panel fills the card under its tabs, as its content did alone. */
const SIDE_PANEL = 'flex min-h-0 flex-1 flex-col';

/**
 * The dock under the monitor preview: faculty notes, the live log, results
 * to send to the student display, and the patient background. In the viewport-fit cockpit it takes whatever height
 * the monitor leaves, so the space under the preview is working space rather
 * than a gap. At `desk` Notes sits beside a Log | Results | Patient card;
 * narrower layouts show one of the four at a time.
 *
 * The patient opens first (the pre-brief toggle asks faculty to read it) and
 * the dock turns to the notes and log when the session first runs — or to
 * the tab the instructor chose during an earlier run, which is remembered
 * on this device (`runLayout.ts`; the Patient tab is never the one kept).
 *
 * Every pane stays mounted behind its tab: a note half written and a
 * result half typed are still there on the way back. A pane that is hidden
 * gives up the focus.
 */
export function RunDock() {
  const { engine, snapshot } = useControllerStore();
  const panels = useId();
  // Below `desk` only one pane fits: notes, or the side card.
  const [showNotes, setShowNotes] = useState(false);
  const [side, setSide] = useState<DockSide>('patient');
  const turned = useRef(false);
  const dock = useRef<HTMLDivElement | null>(null);
  const running = snapshot?.status === 'running';

  useEffect(() => {
    if (running && !turned.current) {
      turned.current = true;
      const at = dockAtStart(loadRunLayout());
      setSide(at.side);
      setShowNotes(at.showNotes);
    }
  }, [running]);

  // Below `desk` Notes and the side card take turns, hidden by width and
  // tab together and not by a `TabPanel`: the focus is taken back here from
  // whichever of them has just gone. (Where both are shown, nothing has.)
  useEffect(() => {
    releaseHiddenFocus(dock.current);
  }, [showNotes]);

  if (!engine || !snapshot) return null;

  // A tab chosen once the case has started is the instructor's working
  // choice, and the next run turns to it. Before the start the dock is for
  // reading the patient, and what is opened then is not remembered; the
  // Patient tab never is (`dockTabToKeep`).
  const remember = (tab: DockTab) => {
    const keep = dockTabToKeep(tab, snapshot.status);
    if (keep !== null) saveRunLayout({ dockTab: keep });
  };
  const pick = (tab: DockTab) => {
    if (tab === 'notes') {
      setShowNotes(true);
    } else {
      setSide(tab);
      setShowNotes(false);
    }
    remember(tab);
  };
  const pickSide = (tab: DockSide) => {
    setSide(tab);
    remember(tab);
  };

  return (
    <div ref={dock} className="flex min-w-0 flex-col gap-2 fit:h-full fit:min-h-0">
      {/* One-at-a-time tabs for the layouts where the panes don't sit side
          by side. Only one of the two rows of tabs is ever displayed; both
          name the same panes. */}
      <TabList
        label="Notes, log, results and patient"
        tabs={ALL_TABS}
        value={showNotes ? 'notes' : side}
        onChange={pick}
        panels={panels}
        look="underline"
        className="flex px-1 desk:hidden"
      />
      <div className="grid gap-3 desk:grid-cols-2 fit:min-h-0 fit:flex-1 fit:grid-rows-[minmax(0,1fr)]">
        {/* At `desk` Notes is a pane of its own beside the tabs, so it is
            hidden by width and not by its tab alone. */}
        <NotesPanel id={tabPanelId(panels, 'notes')} className={showNotes ? 'flex' : 'hidden desk:flex'} />
        <section
          className={`card min-w-0 flex-col gap-2 fit:min-h-0 ${showNotes ? 'hidden desk:flex' : 'flex'}`}
        >
          <TabList
            label="Log, results or patient"
            tabs={SIDE_TABS}
            value={side}
            onChange={pickSide}
            panels={panels}
            look="underline"
            className="hidden desk:flex"
          />
          <TabPanel panels={panels} id="log" label="Log" active={side === 'log'} className={SIDE_PANEL}>
            <LogList />
          </TabPanel>
          <TabPanel panels={panels} id="results" label="Results" active={side === 'results'} className={SIDE_PANEL}>
            <ResultsList />
          </TabPanel>
          <TabPanel panels={panels} id="patient" label="Patient" active={side === 'patient'} className={SIDE_PANEL}>
            <PatientDetails patient={engine.scenario.patient} />
          </TabPanel>
        </section>
      </div>
    </div>
  );
}
