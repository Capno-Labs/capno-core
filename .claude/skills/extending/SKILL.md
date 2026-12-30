---
name: extending
description: Recipes for extending Capno — add a scenario, numeric vital, rhythm, or sync transport; change cloud sync or scoring. Use whenever a task adds one of these or touches src/lib/cloud/ or scoring.ts.
---

# Extending Capno

Each recipe lists every file that must move together. The invariants in
`CLAUDE.md` still apply — especially #2 (types/schema mirroring) and #7
(clinical content must be source-verified).

## Add a scenario

**Read first:** no new bundled scenarios are added to this repo
(CLAUDE.md "Where features belong", maintainer decision 2026-12-09).
Use this recipe to fix a bundled scenario, to write a custom one for the
case editor or import, or when the maintainer has asked for a new
bundled one in the task.

Copy an existing file in `src/scenarios/` — the bundled scenarios are the
structural reference. Ids are lowercase `a-z0-9_-`. Every
`rubric.actionIds` entry must exist in `expectedActions`, and every action
`phase` must exist in `phases`. Deterioration events may have `autoAtSec`;
treatment-response events must not. Then register it: static import in
`src/lib/scenarios/registry.ts`, and update the exact count + id list in
`src/lib/engine/schema.test.ts`. `npm test` validates every scenario file
against the zod schema and the scenario lint rules (`lint.test.ts`).

Cite clinical sources in `docs/curriculum.md` for any clinical content
you change.

## Add a numeric vital

Extend together: `NumericVitals` + `NUMERIC_VITAL_KEYS`
(`src/lib/engine/types.ts`), `VITAL_META` (`src/lib/engine/vitals.ts`),
the zod partial (`src/lib/engine/schema.ts`), every scenario's
`baselineVitals`, `DEFAULT_VITALS`, a `VitalTile` in `MonitorDisplay`, and
`SLIDER_KEYS` in `VitalControls`.

## Add a machine reading

Ventilator and gas readings are not numeric vitals: they live in the optional
`vent` block (`Ventilation`, `VENT_KEYS`, `VENT_META` in
`src/lib/engine/types.ts`), so existing scenarios stay valid. Extend together:
those three, the default in `defaultVentilation` (`src/lib/engine/vitals.ts`,
with its source), the zod `ventSchema`, a tile in `MonitorDisplay`, the
generator's `SCHEMA_REFERENCE` and `docs/scenario.schema.md`. The controller
and editor fields are generated from `VENT_KEYS`. An alarm on it goes in
`evaluateAlarms` with a limit from a cited machine manual.

Inspired oxygen is the one derived reading: each tick it washes towards what
the fresh gas flows (`o2Flow`, `airFlow`, `FRESH_GAS_KEYS`) deliver
(`freshGasO2Pct`, `washInTimeConstantSec` in `vitals.ts`, both sourced),
unless it is held (`engine.setFio2Held`, or any `setVent({ fio2 })`). An
effect that moves a flow without stating `fio2` releases the hold. Keep
`baselineVentilation` in `engine.ts` backward compatible: a scenario that
states only `fio2` must start at that value and stay there.

## Touch the twitch monitor

The neuromuscular block is the optional `nmb` block (`NeuromuscularBlock`,
`NMB_KEYS`, `NMB_META` in `src/lib/engine/types.ts`), mirrored by `nmbSchema`.
The engine keeps the true block and, separately, what the monitor last
measured (`snapshot.tof`, refreshed every `TOF_INTERVAL_SEC` or by
`measureTof()`), the way it keeps true pressure and the last cuff reading.
The tile (`TofTile`) draws only from `snapshot.tof`; bar heights come from
`twitchHeights` in `readouts.ts`. The depth names (`blockDepth`) follow the
ASA table and are faculty-only. A new field moves with: those three, the zod
schema, `tofReading`, the tile, the controller block, `NmbFields`, the
generator's `SCHEMA_REFERENCE` and `docs/scenario.schema.md`.

## Touch alarm limits

Limits live in `ALARM_PROFILES` (`src/lib/engine/vitals.ts`), one set per
patient category, with the manual each value came from. A scenario picks a
category (`monitoring.alarmProfile`) and may change single limits
(`monitoring.alarmLimits`); `resolveAlarmLimits` combines them and
`alarmLimitProblems` is what the schema rejects on. The engine sends the
limits in force in `snapshot.alarmLimits` — the tiles print them and the
debrief's turning points re-read history against them. A new vital with
limits joins `ALARM_VITALS` (types), every profile, `alarmLimitsSchema`, the
generator's `SCHEMA_REFERENCE` and the table in `docs/scenario.schema.md`.
Change a profile's numbers only with a source.

The machine's alarms (`paw`, `mv`, `fio2` — `MACHINE_ALARM_PARAMS`) share
the same limits object, with one limit a side in the band of the alarm's
priority. `ALARM_PARAMS` is everything with limits; `ALARM_PARAM_META` has
each one's label and range, and `ALARM_SET_KEYS` says which band key each
side sets (a vital's warning limit; a machine reading's only limit). Use
those three, not `VITAL_META` and `warnLow`/`warnHigh`, in anything that
handles limits generally. Minute-volume alarms still carry
`AlarmState.vital: 'vt'` — the tile they light.

At runtime the monitor is operated through `AlarmSetup`
(`src/components/monitor/`), opened by selecting a tile: it calls
`setAlarmLimit` / `setAlarmOff` (engine → `withAlarmLimit`, the `alarmsOff`
set). `MonitorDisplay` is operable where it is given `alarmSetup` actions:
the faculty preview passes the store's, and a student display passes ones
that send a `monitor` request (`src/lib/sync/monitorRequest.ts`) while
`snapshot.learnerAlarmSetup` is true. The controller validates each request,
counts it once (`createRequestGate` — a display can reach it on two
transports) and applies it with `by: 'display'`, which marks the log line.
The request vocabulary is deliberately three kinds (limit step, alarms
on/off, Silence); a test pins it, and invariant 3 says who decides on more.

Silence is `acknowledgeAlarms()`: it remembers which alarms were active
(`alarmKey` — vital, priority and kind, not the number) and marks them
`acknowledged` in the snapshot until their cause clears. Sound
(`alarmTier`), the banner and the tiles all read that mark; the faculty
"pause all alarms" toggle (`alarmsSilenced`) is a separate, global switch.

## Add a rhythm

Extend together: the `Rhythm` union + `RHYTHM_LABELS`
(`src/lib/engine/types.ts`), the zod enum (`src/lib/engine/schema.ts`), the
hard-coded lists (`RHYTHMS` in `src/components/import/fieldRegistry.ts`, the
`set_rhythm` line of the co-pilot prompt in `src/lib/llm/copilot.ts`, the
generator's `SCHEMA_REFERENCE`, `docs/scenario.schema.md`), and a complex in
`ecgBeat` (`src/components/monitor/waveforms.ts`), timed in milliseconds from
the beat's R wave (`beat.rMs`). If the rhythm can never perfuse, add it to
`NON_PERFUSING_RHYTHMS` in `types.ts` — `hasPulse()` is what flattens the
pleth, blanks SpO₂, stops the pulse tone and fails the cuff; an organized
rhythm without a pulse is the `pulseless` flag, not a new rhythm. Cite the
ECG criteria you drew it from, in the code and in `docs/curriculum.md`. Beat
*timing* (irregular intervals, ectopy patterns, per-beat pulse
strength) lives in `src/components/monitor/beatClock.ts`, which the ECG,
pleth, arterial trace and pulse tone all share; a beat starts with its P
wave, carries its own R-wave time, and may be non-conducted (a P wave with no
QRS, pulse or tone). A rhythm with no discrete beats goes in its
`NON_BEATING` set and draws from `ecgBaseline`. If the new
rhythm has normal-pattern complexes that ST/T/QRS/QT settings should reshape,
add it to `MORPHOLOGY_RHYTHMS` in `types.ts` (that set also decides whether
the monitor prints an ST level) and draw its complex through the
morphology-aware helpers in `ecgBeat`.

## Add a sync transport

Implement `SyncChannel` (`src/lib/sync/types.ts`), including the
`onStatus`/`getHealth` transport-health methods, and register it in
`createSyncChannels`. The protocol is full replication of the display
snapshot (`displaySnapshot.ts`: the monitor fields, never the faculty-side
record) — no deltas, no ordering assumptions. A new `SimSnapshot` field
reaches displays only when it is added to `DISPLAY_FIELDS`. Transport health is adapter-local
metadata, never on the wire.

## Touch cloud sync (`src/lib/cloud/`)

Everything there must no-op unless `cloudEligible()` (Supabase configured
and a signed-in faculty account), and the local localStorage write must
succeed on its own first — cloud pushes go through the outbox, never
inline. Validate anything pulled from the cloud with the same zod boundary
as file imports.

Things are queued while others are being sent, and in other tabs. A push is
done only with the change it was of (`OutboxOp.change`); the queue is read
again after every wait, never written back from an earlier read. Pushes, an
approval and the cloud delete take turns over all tabs (`inTurn`), so that an
older push does not land after a newer one or after a delete. A turn is taken
away after a minute; a push that lands after that is sent once more (`late`).
An op has an `owner`, the account whose work it is, and is sent under no other;
checks of who is signed in are made again after every wait. A session's owner is
kept on it (`ArchivedSession.facultyId`), so a refusal or a full device does not
lose it. Queue behind `uploadsAs()`, not `cloudEligible()`: opened with no
connection, an account is signed in and its role not known yet. One without an
owner is from an older version: it waits until somebody claims it.

A `sessions` row is created once. The first push from a device inserts it and
records its id (`SyncMetaEntry.cloudRowId`); every later push is an update
that never inserts, so a session deleted from the archive is not put back by
a device that still holds the debrief. Keep that when touching
`pushSession`. A session's four-character code is not its identity: a run can
be given another (`ArchivedSession.firstId`), and another run can come to have
the one it had. Queue, push record and deletion go by `sessionCloudId()`. `deleteCloudSession()` is the only cloud delete: it is
never queued, and it reads the outcome from the rows returned, because a
delete that row-level security refuses comes back as no rows and no error.

Where the database has programs (`org_members`, not in `db/schema.sql`), that
first push names `ArchivedSession.program`, which is written down at the start
and never after (`programs.ts`). A choice made before the start carries on only
through "Run next student" (same case, code, account and sign-in), and a
program that is gone is never replaced by the one that is left. Two programs can
have the same name: write one with `programLabel`, never its `name` alone. Never fill it in, or choose one for a session
that has none, from what the account is in by now: such a session is not sent,
and its debrief says "Not uploaded" (`uploadState`). "No answer" about programs
is not "none": it stays queued.

Review state (`scenarios.status`, `approved_*`) is owned by the database
trigger `scenarios_review_guard` (`db/migrations/0004_scenario_review.sql`):
the head upsert in `scenarioCloud.ts` must never name those columns, and
approval goes through `approveScenario()` only. Per-scenario cloud facts
(version id, review state) live in the sync meta (`outbox.ts`
`SyncMetaEntry`) — add fields there, never a new storage key.

## Touch scoring

The policy (done=full, delayed=half, missed/incorrect=0, critical actions
surfaced separately) is documented in `src/lib/engine/scoring.ts` and
covered by its tests. Change the tests and `docs/scenario.schema.md` in
the same commit, and call the policy change out loudly in the PR.

The score is computed and stored (`ArchivedSession.score`: the JSON export,
the cloud `sessions.score` column, the hosted layer's cohort analytics) but
**not shown anywhere in the studio** — the debrief walkthrough and the
session record report marks, not points. Don't add a score back to the
debrief UI, and don't stop storing it: both are maintainer decisions.
