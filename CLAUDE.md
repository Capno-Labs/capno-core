# Capno — guide for AI agents and new contributors

Capno is an anesthesia simulation lab PWA: a faculty controller drives a
simulated patient monitor in real time; students watch a mirrored monitor;
sessions end in a card-by-card debrief walkthrough with a printable record. Read `README.md` for
architecture. This file is the working contract for changing the code:
prefer extending the existing patterns (zustand stores, adapter
interfaces, zod at the boundaries) over inventing new ones.

**Naming.** Company: Capno Labs LLC. Brand: CAPNO. The app is **CAPNO
Core** — the only branded name for this app (it was called CAPNO Studio
until 2026-12-20; that name is no longer this app's, so don't use it
here); its parts use plain descriptive names
(the student monitor, the case library and editor, the debrief). Don't
reintroduce module brand names — the old "CAPNO Rounds/Cases/Debrief" are
retired. All-caps CAPNO only in the product name, plain "Capno" in prose.
Display names only: routes, package names, and `capno:*` storage
keys/channel names stay lowercase and unchanged.

## Verify every change

```bash
npm test            # vitest: engine, scoring, schema + every scenario file
npm run lint        # CI runs it too
npm run typecheck   # tsc --noEmit
npm run build       # production build must pass
npm run test:e2e    # Playwright: the built app in Chromium and WebKit (CI's `browser` jobs)
```

Never commit with failing checks. The browser tests (`e2e/`) run the
flows a lab depends on: a display following the controller, the run
screen's tabs, what it remembers and how its vitals are reached in a
two-column window, the run screen with no shell
around it, the run screen with a case's rules on (a mark cleared, the
patient returned to its start values), a solo run,
a learner station beside the room screen, a learner station on a case
with no rules, the case editor's Learner station step (its standard
tray, its questions, a drug of the author's own, what counts as an
action, its steps and call-outs, when the case moves on and ends)
and its checklist, a draft
tried from the editor. A change to one of those
screens adds to them or changes them in the same pull request. For
anything they do not reach, also verify at runtime — the `verify` skill
(`.claude/skills/verify/SKILL.md`) has the canonical browser smoke flow
and Playwright selectors.

## Invariants — do not break these

If a requirement seems to force breaking one of these, stop and ask the
maintainer instead of working around it.

1. **`src/lib/engine/` stays framework-free.** No React, Next, zustand, or
   browser-only APIs (except types). It is the Apache-2.0 core and must run
   in Node (the tests do). UI behavior goes in components or stores.
   `src/lib/rules/` (the rules runtime, `src/lib/rules/README.md`) is held
   to the same rule, and to one more: no `Date`, `Math.random` or timers
   outside its tests, because a session must replay from its input log
   byte for byte.
2. **`types.ts` and `schema.ts` move together.** `types.ts` is the source of
   truth for shapes; `schema.ts` (zod) must mirror it exactly —
   `schema.test.ts` validates every scenario against it. If you change
   either, update: the other one, `docs/scenario.schema.md`, every file in
   `src/scenarios/`, the editor's `blankScenario()`, and the
   `SCHEMA_REFERENCE` prompt constant in `src/lib/llm/generator.ts`.
3. **One authority per session.** Exactly one authoritative engine instance
   drives a session (today: the browser `controllerStore`) — never a second
   tick loop. On a run with a case's rules on, that one authority is the
   rules session the store holds (`src/lib/store/rulesRun.ts`): the store
   sends it every control as an input and reads its engine, and nothing
   else writes to that engine. A learner station's actions arrive on a
   line of their own (`src/lib/station/line.ts`), are handed to that same
   session, and what goes back is sorted in `src/lib/station/wire.ts`:
   a kind of session output is a station's to see only if it is listed
   there, and the type check fails until a new kind is listed. A run
   with rules on is kept in its tab (`src/lib/store/keptRun.ts`,
   `sessionStorage`, never shared between tabs) and comes back after a
   reload by replaying its inputs: still one authority, the tab that had it.
   A tab with no room left keeps it in the browser's database under a name
   only that page writes to (`store/spareRoom.ts`; a duplicated tab starts
   with a copy of the first one's storage, name and all); a sender is told
   its entry is in
   once it is written, and a run that lost something says so in its record.
   One page hosts an instructor's run (`store/runHost.ts`, `useRunHost`):
   it holds a browser lock in the run's name, and a duplicated tab that
   finds it held loads nothing and offers to move the run there. The lock
   decides: the first page lets go only once the other has the run, and
   until then it is the first's. A page that has found it held never takes the
   run up by itself once the page that ran it has gone. A run that is
   ending is not moved: it finishes, and its record is made, where End was
   pressed. An app with cases of its own passes `ready`, `isMine`, `canGoOn`
   and its rules for a move (`store/runMove.ts`): the page that hosts the run
   judges who asks before it stops or sends anything, and a page that is
   given it keeps nothing it was not allowed, or got too late. A copy that
   goes on once no page has the run is asked the same, while it holds the
   name, and does not where the run has a record by then. A new screen that hosts an
   instructor's run asks `useRunHost` before it loads one. A try asks
   nothing (`rehearsing`).
   The room screen (`src/app/room`) hosts a run the same way with nobody
   at the controls; it is a screen learners see, so like a display it
   never shows the case's title, a mark or the score. A solo run
   (`src/app/solo`) is the third host: one learner's own page, the
   monitor and an embedded learner station on it, the rules by
   themselves. It is a learner's screen under the same rule, it is not
   behind the faculty gate, and its run is kept to that device (no
   station line and no display broadcast over the network). It is
   practice: the case and its rules are in that browser. Student displays render what the controller broadcasts — the
   monitor fields of the snapshot (`src/lib/sync/displaySnapshot.ts`) — and
   never change simulation state themselves. They send two things: `hello`, and `monitor`
   requests to operate the monitor's alarms (step an alarm limit, switch one
   vital's alarms on or off, press Silence). A request is untrusted input: the
   controller parses it (`src/lib/sync/monitorRequest.ts`), drops anything
   else, and applies it to its own engine, so there is still one authority.
   Requests stay relative and narrow — no vitals, events, session control or
   absolute values. Widening what a display can ask for is a maintainer
   decision, not an incremental change. Displays also send `display` — which
   screens (vitals / vent / extras) a window has open, for the other displays
   (`src/lib/sync/displayPresence.ts`). The controller ignores it; it is
   parsed as untrusted and can only hide or show the vitals screen's vent
   tiles.

   A **learner station** (a touch screen the learners work the case on;
   maintainer decision, 2026-12-07; in the app as `/station`)
   is the one other thing that may send. It sends *learner actions* from
   one closed list: give a drug, set a control, perform or report a step,
   ask, call for help, and put one of the case's devices on the patient or
   take it off (a face mask, an oral airway, a tracheal tube; maintainer
   decision, 2026-12-29). A device request names the state asked for, never
   "the other one", and the revision of the device its sender last saw: the
   session holds each device's state and counts its changes, makes a change
   once, and turns away a request made from an older picture. Nothing about
   ventilation, position or credit is taken from the station; what follows
   from a device being on is the case's rules'. The reasons above bind it
   the same way. Each action
   is untrusted input: the controller parses it against one schema, drops
   anything else, and applies it to its own session, so there is still one
   authority. An action never carries a vital, an event, session control or
   a mark; what an action is worth is decided on the controller, by the
   case's rules or by faculty. Unlike a display's request, an action may
   carry an absolute value (a dose, a setting), so each one carries its
   sender's sequence number, and the controller acknowledges and
   de-duplicates by it: that is what keeps a press from being lost or
   doubled. The name it counts under belongs to one live window: a
   copied tab takes a name of its own (`claimDevice` in
   `src/lib/station/device.ts`), or the controller would drop its presses
   as repeats. An acknowledgement says only that a message arrived; what of
   it came to nothing goes back as a `refused`, and the station calls an
   entry sent only when it was acknowledged and not refused (a message sent
   again gets the same refusal again). Ending waits
   for the entries that learners have begun and nothing else (`endSession`
   in the store): the clock stops at once, and a record made without one
   says so in a note. A station is joined by a secret in its link, not by the
   four-character code, because what it sends changes the session. To
   draw itself it is sent the patient's name, age and weight, the names,
   units and ranges of what it offers, the strength of a bag or of
   something counted one at a time (a tablet, a vial, a unit of blood)
   where the case gives one (at most 32 characters, read on its tile), a
   syringe's marking where the case gives one (one of two words, `stripes` or
   `bar`: how its label is drawn besides its colour, read by no rule and
   written in no log), the shelves its
   tray is laid out in where the case names any (at most eight, each a
   name of at most 24 characters and the ids of what is on it), and its
   case's opening for learners (the case file's `opening`: at most twelve
   lines of at most 400 characters, written to be read before the start,
   each with the name of the cast member who says it when one does, sent
   with the view exactly as written), and the case's devices where it has
   any (at most six: each one's name, how its two states read and what the
   two requests are called, each at most 40 characters). It is also sent
   the session's clock
   and whether it is running, an acknowledgement of each message it sent,
   how each device stands (on or off, and the session's count of its
   changes), and what the case says back to learners: answers and lines with the
   speaker's name, prompts, and why a press came to nothing. Nothing else:
   never the rules, the marks or the vitals, and never the scenario's
   `scene`, which is faculty's. Adding to the list of learner actions is a
   maintainer decision, like widening what a display may ask for.

   A case with no rules can take a station too (`stationCaseFor` in
   `src/lib/rules/builtin.ts`): chosen before the start, off unless
   chosen, on the faculty run screen only. Turning it (or a case's rules)
   on or off goes through `changeSession`, which gives the new session
   everything the instructor had set up and refuses, naming it, what it
   cannot: a control added to the store that is used before the start goes
   through `control` there, or it is lost. It offers the standard tray
   and a call for help, and its actions are recorded and no more: no
   mark, no event and no vital comes of one. Such a run is still the rules
   session's (`Pack.byHand`), which is what takes the actions; the
   instructor's settings and the monitor stand as on a run by hand. The
   room screen and a solo run need real rules (`caseFor`).

   The run screen's **Learners** tab is not a station on the line. It is
   the instructor's own pad in the controller's page (`learnerPad` in
   the controller store): the same station part, joined to the session
   directly, so what faculty enter of what the learners did goes in as
   learner actions (`via: 'voice'`, `by` the instructor) and is judged as
   a station's press would be. It never sends on the stations' line, and
   a station that takes its name is still a station (`touch`).
   The list under the pad is not a second record: it is the session's log,
   read by `src/lib/station/feed.ts`, less every line without a `from`.
   The controller's side adds `from` out of the inputs
   (`RulesRun.log`); the session's own log never holds it, so who sent an
   entry decides nothing. It is not sent to a display or a station.
4. **Snapshots stay JSON-serializable.** No Dates, Maps, functions, or class
   instances in `SimSnapshot` — a test enforces round-tripping, and both the
   sync channel and localStorage archive depend on it.
5. **Offline-first.** No feature may require network when unconfigured.
   Supabase stays behind `supabaseConfigured()`; LLM features
   (`src/lib/llm/`) stay behind `llmConfigured()`/`useLlmConfigured()` —
   unconfigured means zero AI affordances rendered and zero network calls.
   Bundled scenarios are statically imported — never fetched.
6. **No new heavy dependencies without strong reason.** PDF export is print
   CSS on purpose; waveforms are hand-drawn canvas on purpose. Do not add
   jsPDF, chart libraries, or UI kits for incremental work.
7. **Clinical content must be source-verified.** Do not invent or "correct"
   drug doses, treatment sequences, or physiology numbers in scenarios from
   your own judgment or memory. If a change requires clinical content,
   verify it against trusted published sources (peer-reviewed literature,
   standard anesthesia texts, or professional-society guidelines), copy
   structural patterns from the existing scenarios, and cite the
   sources you used in your PR description (and in `docs/curriculum.md`).
8. **Safety text stays.** "Simulation only — not for clinical use"
   disclaimers (home page, debrief report, README) must not be removed. The
   faculty PIN is advisory, not security — never describe it otherwise.

## Where features belong (open core vs. hosted)

This repo is the complete, self-hostable simulator; Capno Labs builds a
hosted product on top of it, consuming this core unmodified. The placement
test:

- **Here:** value realized inside a single session on one lab setup —
  engine physiology, monitor fidelity, scenario authoring, the session
  debrief, local archives, offline operation. Since 2026-12-07 that
  names two more: a learner station, and rules that mark what learners
  do and move the case by criteria. Both run in the controller's page
  and must work with no network and no server.
- **Hosted layer, not here:** value across sessions, learners, or an
  organization (cohort analytics, longitudinal records, LMS/LTI, SSO), or
  anything requiring an operated service.
- **Extension points are welcome here:** config gates like
  `supabaseConfigured()`, adapter interfaces (`SyncChannel`), metadata
  fields the hosted layer builds on.
- **No clawbacks:** anything already shipped in this repo stays free —
  scope is enforced by declining to add, never by removing.

**No new bundled scenarios** (maintainer decision, 2026-12-09). The
twelve in `src/scenarios/` stay, and fixes to them are welcome; they
stand in for an institution's own cases, which are written in the case
editor or imported. Do not add a scenario to `src/scenarios/`, or rules
for a bundled one, unless the maintainer asks for it in the task. If a request sits on the boundary, ask the maintainer
instead of guessing in either direction.

## Known traps

- `schema.test.ts` asserts an **exact count** of built-in scenarios.
  Adding one requires: the JSON file, a static import in
  `src/lib/scenarios/registry.ts`, and updating that test's count + id list.
- BroadcastChannel only spans tabs of the **same browser profile on the same
  machine**. Cross-device sync needs Supabase env vars — don't chase
  "sync is broken" reports without checking which transport is in play.
- The tick interval lives in `controllerStore.loadScenario`. It's a
  module-level singleton (one session per device by design). `teardown()`
  must clear it — leaking intervals shows up as double-speed clocks.
- localStorage keys are versioned (`capno:sessions:v1`,
  `capno:custom-scenarios:v1`, `capno:theme:v1`, …— grep `'capno:` for
  the full set). If you change a stored shape, add a new versioned key
  and migrate; don't mutate the old shape in place (`legacyStorage.ts`
  migrates the old `labsim:*` keys).
- A **try** is not a record. The editor's "Try it" hands its draft to the
  run screen in the tab's own storage (`capno:try:v1`,
  `src/lib/store/tryRun.ts`; read back as untrusted) and the run page
  loads it with `tryRun` set in the controller store. A try writes no
  archive, queues no upload, is not kept in the tab for a reload
  (`keptRun`), keeps its ratings and ticked lines in the page's memory
  only (`trySession.ts`), leaves a run the tab had kept and everything
  kept beside it alone, and is told to this machine only, at both ends:
  its station and display links carry `here=1`, and the window each opens
  then speaks on this machine's channel and no other
  (`stationEndOnThisMachine`, `join(code, true)`; `tryLinks.test.ts`). A
  new link a run hands out carries that word on a try too. The record's one door is `keep` in
  `controllerStore.ts`, and the flag is read there: anything new that a
  finished or a running session writes goes through that door or asks
  `tryRun` first (`controllerStore.try.test.ts`, `e2e/editor-try.spec.ts`).
  Only the host sets the flag, as it loads the case.
- The LLM co-pilot never gets new engine surface: it emits `CopilotCommand`s
  that are validated/clamped in `src/lib/llm/copilot.ts` and applied through
  existing `controllerStore` actions only (propose + confirm — the faculty
  controller stays the single authority). Session lifecycle
  (start/pause/reset/end) is deliberately not LLM-controllable.
- AI-generated scenario drafts carry an `ai-generated` topic tag (see
  invariant 7 — clinical content is reviewed material). Don't strip the
  tag programmatically; reviewers remove it in the editor after review.
- In the editor, the raw-JSON surface is opt-in ("Edit JSON") and
  *replaces* the form while open. JSON text is regenerated when the
  surface opens and becomes the source of truth only on "Apply JSON".
  Preserve that direction or you'll create silent data loss.
- All pages are client components (`'use client'`) — the app is
  local-first and stateful. Don't convert to server components.
- Every response carries a Content-Security-Policy
  (`src/lib/securityHeaders.mjs`): code, styles, fonts, frames and workers
  load from this origin only. Anything new that loads from another origin —
  a script, a font, an embedded frame, an image host — is blocked until it
  is added there, and the dev server will not show it if the source is a
  directive only the production build enforces (`'unsafe-eval'` is dev-only).
  Check a production build (`npm run build && npm run start`) for "Content
  Security Policy" console messages. Requests (`connect-src`) are open to
  any https/wss host on purpose.
- The editor and the run-sheet review turn zod's validation messages into
  plain sentences by matching zod's English wording (`plainMessage` in
  `src/components/editor/readiness.ts`). A zod release that rewords a
  message fails `readiness.test.ts`, which checks each pattern against a
  message zod really produces — update the patterns there, never the test's
  expected sentences. Unknown messages are shown as written.
- Housekeeping: caching changes require bumping `VERSION` in
  `public/sw.js`; the logo, app icons and share card are exports of the
  brand asset pack (`docs/brand.md`) — replace them from the pack, never
  redraw or hand-edit them; vitest runs in Node, so a `*.test.ts` must
  not touch DOM: what needs a page is a browser test in `e2e/`
  (`*.spec.ts`, Playwright), which is the only thing that directory
  holds.
- The faculty run screen is one part, `RunCockpit`
  (`src/components/controller/RunCockpit.tsx`): the top bar, the zones,
  their breakpoints and the fit to the window are laid out there. A host
  loads a run into the controller store, draws the part, and hands it
  its own pieces as plain nodes in named places; the studio's host is
  the run page (`/faculty/run/[scenarioId]`), inside the shell, and the
  shell's half of the fit (it clamps itself to the window and hides its
  own top bar there) is in `AppShell.tsx` and `TopBar.tsx`. The part
  does not need the shell: with none it frames itself as the page's
  `<main>`, and must then be the only thing that takes room in the
  window (`e2e/run-screen-alone.spec.ts`). A new piece of a host's goes
  in a place, or in a new place: the part lays the places out, and a
  host lays out only the inside of its own piece (what a host shows
  before the start goes in the Set up tab, `setup`, not in a band over
  the zones; a tall piece under the bar caps its own height in a fitted
  window).
- The faculty run screen's panels stay mounted behind their tabs
  (`src/components/ui/Tabs.tsx`): a hidden panel keeps its state, has no
  size and takes no focus. A panel that measures the page, moves focus or
  carries a `data-tour` anchor asks `useTabPanel()` first (`FlowPanel` does
  all three). `src/lib/runScreenGuard.test.ts` follows the run page down
  through what it really draws, and fails when an action of the controller
  store is left with no control on the screen (a panel the page no longer
  draws and a handler no button calls do not count), when a component in
  `src/components/controller/` is no longer drawn, when `RunCockpit`
  takes a place from its host and does not draw it once, or when the
  monitor is drawn twice (a second `MonitorDisplay` is a second
  heartbeat clock).
  The Run tab's Now view and the bar with the next event (`NowPanel.tsx`,
  `NextBar.tsx`) follow the events that have fired (`nowView` in
  `src/lib/engine/flow.ts`), and what is offered to be fired goes through
  `fireOnce.ts`: a control that fires an event for the first time uses it
  too. On a run with rules, whose an event is to start is asked of the
  running session each time the screen is told (`rules.events`, from
  `BrainSession.eventStanding`; never worked out once, never in the record,
  never sent to a learner's screen) and read in one place, `eventHand` in
  `src/lib/engine/flow.ts`: the patient will not take it, a rule of the
  case will fire or offer it, the case is offering it, or it is the
  instructor's. The Next bar, Fire and the N key hold only the last kind,
  and N accepts no offer: a new control that offers an event by itself
  asks there, by the event's id. The run sheet (`RunSheet.tsx`, from `runSheet` in
  `src/lib/scenarios/runSheet.ts`) takes Now's place when it is asked for,
  and `RunCockpit` lays the screen out in two columns for it. The tabs are
  then tools under the monitor (`RunTools.tsx`): every tab, and every view
  in one, needs a tool that opens it. Events and Vitals there
  (`ChangePanel.tsx`) take one vital sign over from the case
  (`takeVitals` in the engine): the case's own course for it goes on
  underneath, unseen, until it is given back. That is not in the snapshot.
  A run on the rules session sets the number instead, and does not hold it:
  holding it there would widen the protocol, a maintainer decision. The monitor has a face of its own there
  (`FacultyVitals.tsx`, the `faculty` prop of `MonitorDisplay`): a reading
  added to the learners' monitor is added to it too, and no screen that
  learners see passes that prop. Its actions
  are marked where they stand (`QuickMark.tsx`); nothing on it fires an
  event or moves the case.
  A line the case gives one of its cast (`told` with a speaker) stands over
  that bar until it is ticked as said (`SayNow.tsx`, from `rules.spoken`):
  one at a time, oldest first, and it takes its room from the panel's foot
  so nothing moves. Ticks are the tab's (`keptTicks.ts`), never the record's.
  What the screen remembers between runs is one key,
  `capno:run-layout:v1` (`src/components/controller/runLayout.ts`): how the
  instructor likes the screen, never anything about a case.
- Displays are sent a `DisplaySnapshot`, not the `SimSnapshot`: only the
  fields in `DISPLAY_FIELDS` (`src/lib/sync/displaySnapshot.ts`), which are
  what the monitor draws from. Notes, the log, rubric marks, fired events
  and the case's id are not sent over the sync channel, and a display drops
  anything else it hears; both cuts happen in `createSyncChannels`. The cut
  is by top-level field — `vitals` goes whole, including values the monitor
  does not print (true pressure between cuff readings, true block, rhythm
  and capnogram shape by name). A new `SimSnapshot` field must be sorted into
  `DISPLAY_FIELDS` or `FACULTY_ONLY_FIELDS` — the typecheck fails
  otherwise. Put it in the first only if the monitor draws it: whatever is
  listed there can be read by anyone holding the session code.
- Nothing unbounded goes into `SimSnapshot` — it is rebuilt twice a second
  and its display fields are broadcast each time, so its size must not grow
  with session length. Vitals
  history (`engine.getHistory()`) is archive-only (that's why
  `ArchivedSession.history` is a separate field), and the snapshot log is
  capped at `SNAPSHOT_LOG_TAIL` entries with `getFullLog()` for the
  archive. Any new automatically-growing record follows the same pattern:
  capped or absent in the snapshot, full copy archive-side. (Faculty
  `notes` are the accepted exception — human-rate-bounded and archived
  whole via the snapshot, so don't cap them.)
- `snapshot.preBrief` is what students see before Start. It exists only while
  the session is idle and faculty have turned the pre-brief on (off by
  default — some patient blocks hold faculty notes), and it carries
  the scenario's `patient` and nothing else. Never add the title, summary,
  objectives or events to it (or to any other field in `DISPLAY_FIELDS`) —
  those fields are broadcast to learners, and these give the case away.
- In NIBP cuff mode (the default), displayed BP and BP alarms come from
  `snapshot.nibp` (last measured), not live values. Only artLine scenarios
  show live pressure. Don't "fix" a stale NIBP tile — the staleness is the
  teaching point.
- The TOF tile shows `snapshot.tof` — what the twitch monitor last measured —
  not `vitals.nmb`, the true block. It refreshes every 15 s or on "Stimulate
  now", so a block change appears late by design, like the cuff.
- The monitor shows *measured* values, not always the snapshot's. The HR tile
  is `vitals.hr × clock.measuredRate()` (counted from the beats the shared
  `BeatClock` drew, so it can sit a beat off the slider and wanders in AF);
  SpO₂ shows `--` whenever `hasPulse(vitals)` is false and NIBP `--/--` after a cuff cycle
  below 30 mmHg systolic (`src/components/monitor/readouts.ts`); a capnogram breath can
  peak up to 4% under the EtCO₂ number. All of it is display
  only — alarm levels, the log, history and the debrief use engine values.
  Don't "fix" these by pushing them into the engine or the snapshot.
- The monitor's drawing and sound constants are sourced: each cites its
  reference in a comment, `docs/curriculum.md` ("Clinical sources for the
  monitor display") lists them, and tests assert the published ranges. Change
  a constant only with a source, and update all three.

## Extending

Step-by-step recipes for common changes — add a scenario, numeric vital,
rhythm, or sync transport; touch cloud sync or scoring — live in the
`extending` skill (`.claude/skills/extending/SKILL.md`).

## Demo media

Storyboarded screenshots and a WebM walkthrough of a scripted session are
produced by the `demo-reel` skill (`.claude/skills/demo-reel/SKILL.md`).
