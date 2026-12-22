/**
 * Guided demo tour: step definitions and the "seen" flag.
 *
 * Framework-free so the step data is testable in Node. Steps anchor to
 * `data-tour` attributes on the run-page cockpit; a null anchor renders the
 * coach mark centered. Copy is UI guidance only — clinical narration stays
 * in the scenario's own reviewed text (invariant 7).
 */

export const DEMO_SEEN_KEY = 'capno:demo:v1';

export interface DemoTourStep {
  id: string;
  /** CSS selector for the element to highlight; null = centered card. */
  anchor: string | null;
  title: string;
  body: string;
}

export const DEMO_TOUR_STEPS: readonly DemoTourStep[] = [
  {
    id: 'welcome',
    anchor: null,
    title: 'Welcome to the faculty controller',
    body:
      'This two-minute tour shows the loop: connect a student display, start the ' +
      'session, pace events, drive the vitals, mark learner actions, and end in a ' +
      'scored debrief. The page stays live — try things as you go.',
  },
  {
    id: 'connect',
    anchor: '[data-tour="connect"]',
    title: 'Connect the student display',
    body:
      'Students watch a mirrored monitor. The Set up tab, open until you start, ' +
      'has what joins one: open the student display in another tab (Copy join link ' +
      'or Open display ↗) — it joins with this 4-character code. Tabs of this ' +
      'browser connect instantly; other devices need the cloud backend.',
  },
  {
    id: 'start',
    anchor: '[data-tour="start"]',
    title: 'Start the session',
    body:
      'Start (or the spacebar) begins the clock. Nothing fires on its own unless ' +
      'you turn Auto events on in the menu beside it (⋯) — you set the pace. ' +
      'Reset and skipping ahead are in that menu too.',
  },
  {
    id: 'flow',
    anchor: '[data-tour="flow"]',
    title: 'Pace the case from one place',
    body:
      'Once the case runs, this opens on Now: what happened last, what learners ' +
      'should be doing, and what follows. The next event stays under this panel ' +
      'on every tab — press Fire or the N key. All events has the whole case: tap ' +
      'any event to fire it out of order, or + Add event to improvise one.',
  },
  {
    id: 'vitals',
    anchor: '[data-tour="vitals"]',
    title: 'Drive the physiology',
    body:
      'The Controls (a tab beside Run, or a column of their own on a wide screen): ' +
      'sliders ramp vitals over the selected transition time. Below them, rhythm, ' +
      'the CO₂ waveform and the monitor setup fold away, each showing what it is set to; ' +
      'the groups you open stay open next time. Every change shows up on the student monitor.',
  },
  {
    id: 'mark-actions',
    anchor: '[data-tour="flow"]',
    title: 'Mark learner actions as you observe them',
    body:
      'Now brings up the actions that belong to the moment — one tap marks ' +
      'Observed, Delayed, Incorrect, or Missed. What is marked folds away under ' +
      'Marked, where you can change it. Any mark can be amended later in the debrief.',
  },
  {
    id: 'end',
    anchor: '[data-tour="end"]',
    title: 'End into a debrief',
    body:
      'End session archives the run on this device and opens the scored, ' +
      'printable debrief report.',
  },
  {
    id: 'finish',
    anchor: null,
    title: "That's the loop",
    body:
      'Case library → run → debrief. Keep exploring this demo case — the ' +
      'Restart tour button in the top bar replays this walkthrough, and the ' +
      'homepage demo link brings it back next visit.',
  },
];

export function hasSeenDemo(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(DEMO_SEEN_KEY) !== null;
  } catch {
    return false;
  }
}

export function markDemoSeen(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      DEMO_SEEN_KEY,
      JSON.stringify({ seenAtIso: new Date().toISOString() }),
    );
  } catch {
    // Storage unavailable — the tour will simply offer itself again.
  }
}
