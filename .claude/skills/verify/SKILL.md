---
name: verify
description: Build, launch, and drive Capno in a browser to verify changes end-to-end (dev server + Playwright against the faculty controller and student monitor).
---

# Verifying Capno changes at runtime

## Launch

```bash
npm ci                 # fresh containers have no node_modules
npm run dev            # serves http://localhost:3000, ready in ~5s
```

No faculty PIN is required unless `NEXT_PUBLIC_FACULTY_PIN` is set — the
FacultyGate renders children directly.

## Drive (Playwright)

Use the preinstalled global Playwright + Chromium (do NOT `playwright install`):

```js
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
```

The canonical smoke flow:

1. Faculty page: `goto /faculty/run/anaphylaxis` (or `/faculty/run/quick-start`
   for a no-events session). The 4-char session code is the text of
   `[data-session-code]` (take `.first()`: before the start it is shown
   twice). Click `[data-tour="start"]` (event labels
   can contain "start" too, so a `/start/i` button match is ambiguous).
2. Student page: **same browser context** (BroadcastChannel only spans one
   profile), `goto /student`, fill `getByLabel('Session code')`, click
   `/join/i`. Assert monitor content via `document.body.innerText`; a
   tile's reading is `[data-tile-value]` inside its
   `getByRole('button', { name: 'HR alarm setup' })`.
3. Sliders: range inputs are `getByLabel('<label> target')`, the typed boxes
   are `getByLabel('<label> typed target')` (labels from VITAL_META, e.g.
   `HR`, `Et Agent`). Ramp preset buttons: `Instant`, `3 s`, `10 s`
   (`role="radio"`, `aria-checked`).
4. The sliders and the rest are the Controls, `[data-run-zone="controls"]`:
   a tab of the panel below 1440 px wide (choose `Controls` first;
   `showControls` in `e2e/fixtures.ts`), a column of their own from there.
   Everything on them after the sliders, the cuff line and the
   return is in folded groups, `[data-group="rhythm|ecg|capno|machine|alarms|twitch|leads"]`:
   press the group's own button (`> button`, `aria-expanded`) to open it
   (`openGroup` in `e2e/fixtures.ts`); `[data-group-summary]` is the line
   it shows folded. Which groups are open is remembered (`openControls` in
   `capno:run-layout:v1`). Rhythm/CO₂ buttons are named by their
   RHYTHM_LABELS / CAPNO_SHAPE_LABELS text (e.g. `Sinus with PVCs`); the
   case's own rhythms are in `[data-rhythms="case"]`, the rest in
   `[data-rhythms="others"]`.
6. Alarm setup: on the faculty preview, click the tile (`getByRole('button',
   { name: 'HR alarm setup' })`); the dialog (`Alarm setup`) has
   `Raise/Lower HR high alarm limit` buttons and an `HR alarms on — switch
   off` toggle. The tile's limits text, or 🔕, follows.
   The same works on a joined student display (same browser context) while
   `Learners can do the same on their display` (in the `alarms` group) is
   ticked on the controller;
   the log line then ends `on a student display`.
   `getByRole('button', { name: 'Silence alarms' })` is the monitor's Silence
   key (disabled with nothing alarming); a silenced alarm shows `✓` in the
   alarm bar. The faculty-only toggle above the preview is `pause all alarms`.
5. Twitch monitor (in the `twitch` group): click `Attach twitch monitor`; the steppers are
   `getByLabel('Count target')`, `Ratio target` (only at count 4) and
   `PTC target` (only at count 0). The TOF tile changes at the next
   measurement — click `Stimulate now` rather than waiting 15 s.
7. Next event and Now: once the case has started, `[data-next-bar="<event
   id>"]` (empty with nothing next) stands under the panel on every
   tab, or at the foot of the window where the page scrolls. In it,
   `[data-fire="<event id>"]` fires, and on a rated case `[data-rate]` opens
   the scale and (then marked `data-back`) goes back. The Run tab opens on
   `Now` (`[data-now]`) at the start: `[data-now-latest="<event id>"]`,
   `[data-now-group="now|ahead|earlier|soon"]` (`ahead` is folded
   while `now` has rows), `[data-soon="<event id>"]` (a tap
   fires it) and `[data-now-marked] > button` (`aria-expanded`). A mark
   leaves its group about 2.5 s after the last one. A pointer's click on a
   row that moved in the last 0.4 s, and Fire or N within 0.4 s of the next
   event changing, are ignored, so wait for that; a second press for the
   same event is ignored for 1.5 s, and a second on Rate for 0.4 s.
   Flow rail (`All events`; choose that tab first once the case runs): each event is `[data-flow-card="<event id>"]` with
   `data-flow-state` = `next | upcoming | watching | done`. An unfired
   event's fire button is the one whose `title` is the event description
   (`button[title="…"]`); a fired event's header is a toggle
   (`aria-expanded`), and re-firing is `Fire again` inside it. `done` events
   (fired, nothing left to mark) are not in the DOM until the Done line is
   opened: `[data-flow-done-group] > button` (`aria-expanded`), about 2 s
   after the last mark. With `Show all` on, or a filter typed, every event
   renders in place instead. Action rows
   render only in open cards — press `Show all` (`aria-pressed`) to render
   every `getByLabel('<action>: Observed')`; a marked row folds after ~2 s
   into a `Change mark — <action>` button. `N` fires the next event from
   anywhere except a text field or an open dialog (no need to blur a button
   first); once the case's last event has fired it fires nothing, and the
   bar has `[data-review-events]` where earlier events were passed over.
   The list itself is `[data-flow-list]`; it is a scroll box of its
   own only where the controller fits the window (step 8).
8. Layout: the monitor on the left (`[data-run-zone="monitor"]`, with the
   note box `[data-note-box]` under it) beside one panel with one row of
   tabs, `getByRole('tablist', { name: 'Run screen' })`: `Run`, `Controls`
   (below 1440 px wide only), `Learners` (a run that takes a learner
   station), `Patient`, `Record`, `Set up` (where there is something to
   set). Below 1024 px the panel is under the monitor. At ≥1024×640 the
   controller fits the window: the page does not scroll
   (`document.documentElement.scrollHeight <= innerHeight`), and each
   column scrolls on its own (the open tab; the Controls' column; the
   monitor's only when the monitor would need to be smaller than 60%).
   The monitor preview is scaled to its column there (`FitMonitor`);
   `[data-monitor-scale]` holds the scale (1.00 when drawn at its own size),
   and a box measured on it is the scaled one. Smaller windows scroll the
   page. The zones are
   `[data-run-zone="monitor|panel|flow|controls"]` (`flow` is what the Run
   tab holds; `panel` is `display: contents` at 1440 px and wider) and the
   session clock is `[data-run-clock]`: use these, not class names, to find
   or measure a zone. The screen itself is `[data-run-screen]`
   (`RunCockpit`). A monitor's root is `[data-monitor]`; the run page holds
   exactly one.
9. Tabs: `aria-selected` says which is chosen; the arrow keys, Home and End
   move along a row. **Every panel stays in the page**:
   `[data-tab-panel="<id>"]` is `hidden` while another tab is chosen, and
   keeps its state (the Controls' box is hidden by its tab and the width
   together, and is not a `data-tab-panel`). So a selector can match a
   card in a hidden panel: choose the tab first, or scope to the visible
   panel. Set up is chosen before the start (connect the display, the
   pre-brief, the case's rules and the station's link, the solo link, or
   on a case with no rules `[data-testid="station-choice"]` with
   `[data-station="on"]`, what the run is set to, and `[data-testid="restart-setup"]`
   under either when a change would lose something of the setup; on a run with rules, `[data-testid="rules-panel"]` at
   its top) and Run from the start on. The Run tab
   has a row of its own: `Now`, `Script` (on a case with a script; the
   twelve bundled cases have none) and `All events`. Before the start it is
   on `Script`, or `All events` where there is none.
   `[data-tour="flow"]` is only ever on the Run tab's visible view.
   `Learners` has the last entry (`[data-feed-last]`) over the pad
   (`[data-run-learners]`) and the list of what the learners did under it
   (`[data-run-feed]`, one `[data-feed-line]` per entry).
   `Patient` holds the chart and the results (`Type a result…`); `Record`
   (`[data-run-record]`) has `Log`, `Notes` and, on a case with one,
   `Rating scale`. The bar's menu `summary[aria-label="More session
   controls"]` holds the copy buttons, `Auto events: on|off`,
   `+1 min`/`+5 min` and `↺ Reset` → `Discard attempt and restart` (with `[data-reset-question]` saying what is lost), each a `menuitem`.
10. Remembered between runs (`capno:run-layout:v1` in localStorage,
   `src/components/controller/runLayout.ts`): the ramp; the open groups
   (`openControls`); `Critical only` as last set with its own button once
   the case has started. Nothing else, and not the panel's tab. Critical
   only pressed while the session is idle is not stored: not before the
   first Start, and not between Reset and the next. A new browser context
   starts from the defaults (3 s, every group folded, Critical only on at
   the first start). Clear that key, or use a new context, when a check
   depends on the defaults.

## Run-sheet import flow

1. `goto /scenarios/import`, fill `getByLabel('Run sheet text')` with the
   contents of `src/lib/import/fixtures/sample-airway-guide.md`, click
   `/review pasted text/i`. The review page (`/scenarios/import?source=…`)
   shows two scenario tabs, a **Review queue** pill with the unresolved
   count, and the source blocks on the left.
2. Hover/click a field's `source bN` link → block `#block-bN` gets
   `ring-brand`. `Save to library` stays disabled until the queue is empty;
   vitals and patient demographics must be typed by hand (never defaulted).
3. After saving, `/editor?id=<slug>` opens with the `imported` tag; running
   it and ending the session gives a session record whose action table has a
   **Rubric descriptors** column (all actions have 0 points) under a count
   line (`[data-action-counts]`, "N of M expected actions done…"). No score
   appears anywhere in the studio.

## Debrief walkthrough

After `Confirm end → debrief` the session record opens (`/debrief/<id>`).
`getByRole('button', { name: 'Start debrief' })` opens the walkthrough: a
`[data-debrief-deck]` overlay portalled to `<body>`, with the rest of the
page `inert`. The current card is `[data-card]` (its id; `data-card-kind` is
`scene`, `prompt`, `timeline`, `list`, `plusDelta`, `doneWell`, `gap`,
`otherGaps`, `question`, `takeaways` or `end`). Keys go to `window`:
`ArrowRight`/`ArrowLeft`/`PageDown`/`PageUp`/`Home`/`End` move, `n` toggles
`[data-deck-cue]`, `Escape` closes. One `gap` card exists per critical action
not marked done — amend a status on the record and reopen to see it go. On
the `takeaways` card, `getByLabel('Add a take-away')` + `Add` saves a
post-hoc faculty note prefixed `Take-away: `.

## Gotchas

- The waveform is a sweep display that redraws in place: after changing HR or
  rhythm, **stale trace persists up to one full sweep (~12 s at 90 px/s)**.
  For clean waveform screenshots, set the state first, wait ≥13 s, then
  screenshot `page.locator('canvas').first()`.
- Displayed BP is the last NIBP cuff reading by design — don't expect the BP
  tile to follow SBP/DBP sliders live (see CLAUDE.md).
- The HR tile is counted from drawn beats: in sinus rhythm it can read one
  either side of the slider value, and in AF several — assert a range, not an
  exact number. SVT, VT and PEA are metronomic and read exactly.
- In VF/PEA/asystole the SpO₂ tile reads `--`; after a cuff cycle
  below 30 mmHg systolic the NIBP tile reads `--/--`.
