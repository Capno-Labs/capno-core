# CAPNO Core — Anesthesia Simulation Lab Platform

[![CI](https://github.com/Capno-Labs/capno-core/actions/workflows/ci.yml/badge.svg)](https://github.com/Capno-Labs/capno-core/actions/workflows/ci.yml)

CAPNO Core is an open, installable web app for running realistic anesthesia scenarios in a simulation lab. Faculty drive a simulated patient monitor in real time — vitals, rhythms, and prebuilt clinical events — while students follow on a full-screen OR-style **student monitor** on a projector, wall display, or iPad. Scenarios come from the built-in **case library and editor**, and every session ends in a **debrief walkthrough** — full-screen cards in PEARLS order, built from the case and what was marked — with a printable record behind it.

Created and maintained by **[Arthur Ke, Jr., CAA](https://www.linkedin.com/in/arthurke/)**, founder of **Capno Labs LLC**.

> ⚠️ **For simulation and education only. Not a medical device. Never use for clinical care.**

## Highlights

- 🎛️ **Faculty controller** — start/pause/reset, live sliders for HR, BP, SpO₂, EtCO₂, RR, temperature, anesthetic depth and agent, rhythm selection, phase-of-care stepper, and timestamped notes. The controller fits the window — the monitor preview, the next event and your notes stay on screen while each zone scrolls on its own. It is laid out for one instructor working alone: the next event and **Fire** stay in view on every tab, **Now** holds what just happened and the learner actions that belong to the moment (observed / delayed / incorrect / missed), and on a case with a rating scale it is one tap away and one tap back. The **Flow panel** has the whole case: events in narrative order with their linked actions, any of them one tap away. Scripted deteriorations are manual by default — a toggle restores the authored auto-fire timeline with live countdowns.
- 🫀 **Student monitor** — sweep-style ECG, plethysmograph and capnograph waveforms rendered on canvas, numeric tiles with trend arrows, and conventional alarm limits with warning/critical states. Optional monitor audio (Web Audio, no deps): per-beat pulse tone whose pitch falls with SpO₂, plus a critical-alarm tone that respects faculty silencing. NIBP behaves like a real cuff — readings update on a cycle interval (with on-demand "cycle now"), and BP alarms judge the last *measured* value; scenarios can opt into an arterial line for continuous pressure.
- 🧠 **Scenario engine** — a framework-free, tick-driven state machine with linear vital ramps, delayed/automatic events, phases, expected actions, and scoring. Fully unit-tested.
- 📚 **Starter library** — twelve polished scenarios organized as a curriculum modeled on how leading programs structure simulation training (see [docs/curriculum.md](docs/curriculum.md)): post-induction hypotension (hemodynamics), laryngospasm after LMA and cannot-intubate-cannot-oxygenate (airway), severe bronchospasm and unexplained hypoxemia (respiratory), unstable bradycardia→asystole and myocardial ischemia (cardiac), postpartum hemorrhage (hemorrhage/obstetric), venous air embolism (embolic), intraoperative anaphylaxis (hypersensitivity), LAST after a peripheral nerve block (toxicity), and malignant hyperthermia (temperature/metabolic). Each includes objectives, setup, patient background, progression, triggers, correct management, common errors, a debrief guide, and a rubric.
- ✏️ **Case editor** — six form steps in the order a case is written (basics, patient, starting state, progression, debrief, review), covering the whole schema. Autosaved drafts, undo/redo, a plain-language readiness checklist, version history, import/export of scenario files, and an opt-in raw JSON view for power users.
- 🗂 **Collections** — build a library that matches your syllabus: named, ordered collections of built-in and custom scenarios ("CA-1 fall block", "oral boards prep") shown as the library's primary sections, with one-file bundle export/import that carries a collection and its custom scenarios between machines.
- 🧩 **Rules and the learner station (optional, off by default)** — a case can carry rules that mark what learners do and move the case by criteria. With rules on, learners enter their own actions at a touch **learner station** (`/station`): drugs from a tray, the machine's controls, steps, findings. The station shows no vitals, marks or score, and faculty can override the rules at any time (Automatic / Suggest / Manual). A **room screen** (`/room`) runs a case with nobody at the controls, and a **solo run** (`/solo/<case id>`) puts the monitor and a station on one page for one learner practising alone. A case with no rules can take a station too, chosen before the start: what learners give is written in the log, and faculty mark and drive the case as always. All of it works with no network and no server. See the [faculty guide](docs/faculty-guide.md).
- 📋 **Debrief** — **Start debrief** opens a full-screen walkthrough faculty click through with the room, one card at a time, in the order of the PEARLS debriefing framework: setting the scene, reactions, what happened (the key moments from the log), analysis (what went well and what to change, one card per critical action that was missed or delayed, the case's own discussion questions and teaching points), and take-aways, which are saved to the record. Facilitator cues stay hidden until asked for. Behind it is the written record — timeline, turning points, actions taken vs. missed critical actions, faculty notes, the debrief guide — with one-click PDF export. No score and no vitals graph: the debrief is a conversation about the case, not a grade ([sources](docs/curriculum.md#debrief-structure-sources)). Action statuses can be amended post-hoc — marking reliably mid-crisis is unrealistic — and learner names can be added to the printed report. Faculty can also skip uneventful scenario time (+1/+5 min). Session archives export/import as JSON for backup or moving between machines.
- 📱 **PWA** — installable on iPad/laptop, offline-capable: bundled scenarios and previously-visited views work with no connectivity.
- 🔌 **Realtime sync** — works with zero configuration on one device (controller window + student window/projector), with a join timeout, a stale-connection watchdog on the student display, and a Local/Cloud sync-health indicator. Add Supabase for cross-device sync (iPad controller → projector PC).
- 🏫 **Institutional layer (optional)** — with Supabase configured, faculty sign in at `/account` (email/password); custom scenarios and session debriefs then sync to institution-wide storage through an offline-first outbox (local saves always succeed; pushes queue and drain when online). Synced scenarios carry a review state (draft / review / published); faculty **Approve & publish** a saved version from the editor, sessions pin to the approved version, and editing a published scenario returns it to draft. The debrief page gains an institution archive across devices: read-only, except that the instructor who ran a session (or an administrator) can delete it from the archive.

## Quick start

```bash
npm install
npm run dev
# open http://localhost:3000
```

Typical lab flow:

1. Open **Faculty Controller** → pick a scenario → **Run**. Note the 4-character session code.
2. On the projector/student device, open **Student Display** and enter the code.
3. **Start** the scenario. Drive vitals with the sliders, fire events, mark learner actions, add notes.
4. **End session** → the session record opens. **Start debrief** walks the room through it card by card; **Export PDF** uses the browser print dialog.

With no backend configured, the student display must be a second window/tab of the same browser on the same machine (BroadcastChannel transport) — which covers the common "laptop + projector" lab setup. For separate devices, configure Supabase (below).

## Documentation

| Guide | For |
| --- | --- |
| [docs/faculty-guide.md](docs/faculty-guide.md) | Instructors — room setup, connecting the student display, driving vitals/events, assessing learners, debrief and PDF export, scenario authoring basics, troubleshooting. |
| [docs/student-guide.md](docs/student-guide.md) | Learners / projector operators — joining with the session code, reading the monitor, NIBP vs arterial line, alarms and sound. |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Admins — Vercel, self-hosted Node, offline lab machines, Supabase setup, PWA installation. |
| [docs/scenario.schema.md](docs/scenario.schema.md) | Scenario authors — the full scenario JSON field reference. |
| [docs/curriculum.md](docs/curriculum.md) | Educators & scenario authors — how the library is organized: topic taxonomy, difficulty/training-level tiers, and the clinical sources behind each scenario. |

## Configuration

Copy `.env.example` to `.env.local`. Everything is optional:

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Enables cross-device realtime sync (Supabase Realtime broadcast), institution sign-in at `/account`, and cloud persistence of custom scenarios and session debriefs for faculty accounts. Run `db/schema.sql` in your Supabase project and enable the Email auth provider (see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)). Existing projects apply `db/migrations/` in order; builds with scenario approval require `0004_scenario_review.sql`. |
| `NEXT_PUBLIC_FACULTY_PIN` | Advisory PIN gate on faculty views for shared lab machines. Not a security boundary (it is a public client value) — use Supabase auth + RLS for real access control. Signed-in faculty/admin accounts bypass the PIN. |
| `NEXT_PUBLIC_SITE_URL` | Public origin of this deployment (e.g. `https://capno.your-school.edu`). Enables absolute URLs in Open Graph share metadata, canonical links, robots.txt, and sitemap.xml. Purely cosmetic for discoverability — offline labs can ignore it. |
| `ROBOTS_NOINDEX` | Set to `1` to keep the whole deployment out of search engines (every response carries `X-Robots-Tag: noindex, nofollow`; no sitemap). Use it for staging, demo, and private lab instances that are reachable from the internet. Unset, only the home page is indexable — the tool views (`/student`, `/scenarios`, `/editor`, `/debrief`, `/faculty`, `/account`, `/settings`) are always `noindex`. Read at build time. |

### Optional AI assistance (bring your own key)

Capno can optionally use an LLM for three faculty-side features, configured at
runtime under **Settings** (no env vars, no rebuild):

- **Sim co-pilot** — on the faculty controller, type e.g. *"SBP to 60s over
  2 min, HR 135 sinus tach, fire the anaphylaxis event"*. The model proposes
  structured commands rendered as chips; nothing touches the sim until you
  apply them, and every applied command runs through the same controller
  actions as the buttons and sliders.
- **Scenario drafting** — in the editor, generate a complete scenario draft
  from a prompt, optionally grounded in a pasted syllabus page or lab handout
  (its objectives, drugs, and doses are used verbatim). Drafts are validated
  against the scenario schema (with an automatic repair loop), are shown as a
  preview before they replace anything, and carry an `ai-generated` topic tag plus an editor
  banner until faculty review them.
- **Syllabus intake** — on the library page, paste a syllabus or lab
  schedule; the model lists the sim sessions it describes, you pick which to
  draft, and each becomes a document-grounded draft assembled into a
  collection — a program's semester becomes a reviewable scenario library in
  one pass.

You supply an [OpenRouter](https://openrouter.ai) API key and model id; both
are stored only in that browser's localStorage. With nothing configured, no
AI affordance renders and the app makes no network calls — offline-first is
unchanged. Scenario data and your typed prompts are sent to OpenRouter only
when you use these features. AI output is authoring assistance, not clinical
guidance: faculty must review all generated clinical content before use with
learners.

## Architecture

```
src/
  lib/
    engine/          # Apache-2.0 core: pure TS, no framework imports
      types.ts       #   scenario + runtime types (single source of truth)
      schema.ts      #   zod validation for scenario JSON (editor, import, registry)
      engine.ts      #   SimulationEngine: tick-driven state machine, vital ramps
      vitals.ts      #   display metadata, clamping, alarm evaluation
      scoring.ts     #   rubric scoring from marked actions
    sync/            # realtime transports behind one SyncChannel interface
      broadcast.ts   #   BroadcastChannel (default: same-device, offline)
      supabase.ts    #   Supabase Realtime broadcast (cross-device, optional)
    store/           # zustand stores
      controllerStore.ts  # faculty side: owns the engine, ticks, broadcasts the monitor's view
      studentStore.ts     # student side: snapshot mirror + liveness watchdog + alarm-setup requests
      sessionArchive.ts   # completed sessions in localStorage (debrief input)
      sessionExport.ts    # JSON export/import of session archives
    cloud/           # optional Supabase layer (auth, offline-first outbox,
                     # scenario + session cloud sync) — no-ops when unconfigured
    scenarios/       # built-in registry + custom scenarios (localStorage, versioned)
  scenarios/*.json   # the starter scenario library (validated at load)
  components/
    monitor/         # waveform canvas, vital tiles, alarms, full monitor
    controller/      # session, vitals, events, actions, phases, notes, log panels
    debrief/         # card-by-card walkthrough + printable record
    editor/          # scenario editor
  app/               # Next.js routes: /, /student, /scenarios, /faculty/run/[id],
                     # /debrief, /debrief/[id], /debrief/cloud/[id], /editor, /account
db/schema.sql        # optional Supabase schema: roles, scenarios, sessions, RLS
public/sw.js         # offline service worker
```

### Key design decisions

- **The faculty controller is authoritative.** The engine runs only on the faculty device; student displays are mirrors of what it broadcasts, and the only thing one can send back is a request to operate the monitor's alarm setup, which the controller validates and applies. A display is sent the monitor's fields only (`src/lib/sync/displaySnapshot.ts`); faculty notes, the log and rubric marks are not sent over the sync channel. Replicating that whole view each time (1–2 KB, twice a second) makes late joins, refreshes, and dropped messages self-healing — a display is always correct within one tick.
- **Realtime is an adapter, not a dependency.** `SyncChannel` has two implementations: BroadcastChannel (free, offline, same device) and Supabase Realtime broadcast (cross-device). A WebSocket server adapter can be added without touching UI code.
- **Scenarios are data.** Plain JSON validated by one zod schema shared by the registry, the editor, and file import. Built-ins are statically bundled — which is what makes them available offline with zero fetches.
- **PDF export is the browser's print engine.** The debrief report has dedicated print CSS; "Export PDF" opens the native dialog. Zero heavy dependencies, works offline, and produces clean, paginated documents.
- **Open-core split.** Everything under `src/lib/engine` is deliberately framework-free and Apache-2.0. Premium institutional features (hosted accounts, cross-session analytics, LMS export) layer on via the database schema and live in separate packages/services, not in the engine. The dividing line: anything valuable within a single session on one lab setup belongs in this repo, free; value that emerges across sessions, learners, or an organization — or that requires an operated service — belongs in the hosted product. Nothing shipped in this repo will ever move behind a paid tier.

## Scenario file format

See `docs/scenario.schema.md` for the full field reference, or export any built-in scenario from the library as a working example. Minimal shape:

```jsonc
{
  "id": "my-scenario", "version": "1.0.0",
  "title": "…", "summary": "…",
  "tags": { "topics": ["airway"], "difficulty": "beginner", "trainingLevels": ["srna"] },
  "learningObjectives": ["…"], "setup": ["…"],
  "patient": { "name": "…", "age": 55, "sex": "male", "weightKg": 80, "heightCm": 175,
               "asa": 2, "allergies": [], "medications": [], "pmh": [],
               "airway": { "mallampati": 2 } },
  "baselineVitals": { "hr": 72, "sbp": 120, "dbp": 75, "spo2": 98, "etco2": 36,
                      "rr": 14, "temp": 36.6, "depth": 95, "agentEt": 0, "agentFi": 0,
                      "rhythm": "sinus" },
  "phases": [{ "id": "induction", "label": "Induction" }],
  "events": [{ "id": "hypotension", "label": "Hypotension", "category": "circulation",
               "effects": [{ "vitals": { "sbp": 72, "dbp": 40 }, "overSec": 90 }] }],
  "expectedActions": [{ "id": "give-pressor", "label": "Administer vasopressor",
                        "phase": "induction", "critical": true, "points": 20 }],
  "expectedProgression": ["…"], "correctManagement": ["…"], "commonErrors": ["…"],
  "debrief": { "points": ["…"], "questions": ["…"] },
  "rubric": [{ "id": "management", "label": "Management", "actionIds": ["give-pressor"] }],
  "estimatedMinutes": 15
}
```

## Development

```bash
npm run dev        # dev server
npm test           # vitest unit tests (engine, scoring, schema + scenario validation)
npm run test:e2e   # Playwright browser tests: builds the app, runs it in Chromium and WebKit
npm run typecheck  # tsc --noEmit
npm run lint       # next lint (ESLint)
npm run build      # production build
```

## Deployment

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — covers Vercel, self-hosted Node, static lab machines, Supabase setup, and PWA installation on iPad.

## Security posture

- No PHI: Capno stores simulated patients only. Learner names on debriefs are optional free text entered by faculty — treat them per your institution's policy.
- All scenario input is schema-validated; imported files and cloud-fetched definitions never execute code and pass the same zod boundary.
- Realtime messages are ephemeral broadcast state; nothing per-tick is persisted.
- The faculty PIN is an advisory gate for shared machines, not authentication. Real role-based access (student/faculty/admin) is Supabase auth (email/password sign-in at `/account`) + the RLS policies in `db/schema.sql`; new accounts default to `student` and only admins can promote.
- No analytics, tracking, or third-party requests in the core app; the only external endpoint is your own Supabase project, when configured.

## Roadmap ideas

- Server-authoritative session host (WebSocket adapter) for multi-room installations
- Learner self-service session review
- Vital-sign *physiology models* (drug PK/PD, baroreflex) layered on the ramp engine
- Waveform artifact library (motion, electrocautery, disconnects) and audible alarms/beep tones
- Multi-monitor layouts (anesthesia machine screen, ventilator loops, agent analyzer)
- Scenario branching graphs with guarded transitions (currently: phases, faculty judgment, and optional rules by criteria)

## License

Core: [Apache-2.0](LICENSE). The twelve starter scenarios are provided under the same license — no additional restrictions. Institutional/hosted features are intended to live outside this repository.

© 2026 Capno Labs LLC · Apache-2.0
