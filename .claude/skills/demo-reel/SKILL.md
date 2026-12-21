---
name: demo-reel
description: Launch Capno and capture a demo reel — storyboarded 1200×750 PNG screenshots plus Playwright-recorded WebM video of a scripted laryngospasm-lma session (case library → faculty controller → student monitor → debrief walkthrough and record). Use when asked for demo media, marketing screenshots, or a walkthrough video.
---

# Producing a Capno demo reel

Run the committed driver script to film a scripted session end-to-end.
`capture.mjs` is the source of truth for the storyboard (ten numbered
stills + two WebM recordings), geometry, and selectors — read it before
changing anything; don't re-derive its choreography from prose here.

## Launch and run

```bash
npm ci                 # fresh containers have no node_modules
npm run dev            # http://localhost:3000; prefer build+start for final assets
node .claude/skills/demo-reel/capture.mjs
```

`CAPNO_URL` overrides the server; `PLAYWRIGHT_MJS` overrides the
Playwright import path when running outside the container (point it at
an installed `playwright/index.mjs`). The sim runs in real time (~5 min),
logs each beat, self-checks output dimensions/sizes, and exits non-zero
on failure. If a selector has drifted, fix `capture.mjs` against the
component source — don't work around it inline. Outputs land in
`demo-reel-out/` (gitignored; `git status` should stay clean).

Four stills feed the capno-www marketing set: `02-case-library`,
`05-controller-obstruction` (→ `faculty-controller`),
`06-student-monitor`, `08-debrief` (the session record;
`08b-debrief-walkthrough` is the first card of the full-screen walkthrough).
www's committed copies are
palette-quantized downstream — not this skill's job, and no ffmpeg here
(no new dependencies).

## Gotchas (the non-derivable parts)

- The waveform is a sweep display redrawn in place: stale trace persists
  up to one full sweep (~12 s at 90 px/s). Set state, wait ≥13 s, then
  capture — this dominates the reel's pacing.
- Auto events are off; the script paces the case with `N` (fires the next
  unfired event in narrative order; blur focused buttons first). The one
  exception is `full-recovery`, tapped in Now's list — a blind `N` would fire
  the optional `nppe-complication` event that precedes it.
- The tour seen-flag `capno:demo:v1` is pre-seeded via `addInitScript` so
  coach marks never occlude the main pass; the tour shot uses a throwaway
  context with the flag cleared and `?demo=1`.
- The BP tile shows the last NIBP cuff reading with a staleness subtitle —
  teaching point, not a bug.
- The end-session ConfirmButton auto-cancels after 6 s; end the session
  in-app (End → Confirm) so the armed `beforeunload` never trips.
- From the start the Run tab opens on Now, which is what the stills show.
  The full action list is under `All events`: choose it before marking, and
  go back to `Now` after.
- The Flow panel auto-arms its "Critical only" filter at session start —
  disarm it before marking the full action list. (A browser remembers that
  choice for its next run; the script's contexts are new each time, so it
  always starts armed. `capture.mjs` checks before it clicks.) It also renders action rows
  only for open cards (the next event, and fired events still waiting for
  marks): press "Show all" first so every row is on the page, and press it
  again afterwards so the stills show the folded rail.
- At the reel's viewport the controller fits the window: the page does not
  scroll, each zone does. A fired event is a toggle, not a fire button —
  re-firing is "Fire again" inside it — and once its actions are marked it
  moves under the "Done" line at the top of the Flow.
- Videos are silent (Playwright records no audio) — don't debug
  "missing beeps".
- The "Simulation only — not for clinical use" disclaimer must stay
  visible in the landing and debrief shots (CLAUDE.md invariant 8).
