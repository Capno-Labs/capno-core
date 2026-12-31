# Scenario file reference

A Capno scenario is a single JSON document validated by the zod schema in
`src/lib/engine/schema.ts` (the runtime source of truth). Export any built-in
scenario from the library for a complete working example.

## Top level

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | Stable, lowercase, `a-z0-9_-`. Custom scenarios with a built-in id shadow the built-in. |
| `version` | string | Free-form (semver recommended). Shown in version history. |
| `title`, `summary` | string | Library card text. |
| `tags.topics` | string[] | Free-form topic tags (≥1). Used for library filtering. Convention: `topics[0]` is one curriculum domain from the closed vocabulary in [curriculum.md](curriculum.md); the rest are free-form specifics. |
| `tags.difficulty` | enum | `beginner` \| `intermediate` \| `advanced` |
| `tags.trainingLevels` | enum[] | `medical_student`, `srna`, `saa`, `resident_junior`, `resident_senior`, `crna`, `caa`, `attending` |
| `learningObjectives` | string[] | ≥1. Shown in library details and debrief. |
| `setup` | string[] | Room/equipment/confederate instructions for faculty. |
| `scene` | string? | What faculty read aloud to set the scene before the case starts. Shown on the faculty run screen only. |
| `endsWhen` | string? | What ends the case, in words. Shown at the end of the script on the faculty run screen; nothing checks it. |
| `anytime` | object[]? | Script lines that belong to no phase: what holds at any point in the case. Same lines as a phase's `script` — see [The script](#the-script). |
| `cast` | object[]? | The people in the room who are part of the case: `{ role, playedBy?, brief? }`. `role` is who they are ("Surgeon"), `playedBy` who plays them, `brief` what they need to know to play it. Shown on the faculty run screen only. |
| `estimatedMinutes` | number | Library display only. |
| `targetDurationSec` | number? | Optional hard time budget for a scheduled lab slot. The run screen counts down against it and flags overruns; pacing display only, never drives engine behavior. |
| `monitoring` | object? | What the monitor is connected to. Absent = NIBP cuff cycling every 180 s, ECG lead II only. `{ "artLine": true }` = continuous arterial pressure. `{ "nibpIntervalSec": 120 }` overrides the cuff interval (15–1800 s). `{ "v5": true }` adds a V5 ECG trace under lead II, with its own ST level. In cuff mode the monitor and BP alarms use the last *measured* reading; faculty can cycle the cuff, place a line, or add the V5 lead during a session. `alarmProfile`, `alarmLimits` and `alarmsOff` set the alarm limits and which alarms start switched off — see [Alarm limits](#alarm-limits). |
| `assessment` | object? | The rating scale the case is assessed on — see [`assessment`](#assessment). |
| `results` | object[]? | Blood gases and labs faculty can send to the student display's Extras screen — see [`results`](#results). |

## `patient`

Demographics (`name`, `age`, `sex`, `weightKg`, `heightCm`, `asa` 1–6), plus
`allergies`, `medications`, `pmh` (string arrays), an `airway` exam
(`mallampati` 1–4 and optional `mouthOpeningCm`, `thyromentalCm`,
`neckMobility`, `dentition`, `notes`) and an optional free-text `plan`.

**Learners may see this block.** Faculty can turn on a pre-brief that shows
the whole `patient` object on student displays until the scenario starts (off
by default). Write it as the pre-operative record a learner would be handed:
facilitator notes and anything that gives the case away belong in `setup` or
the events, not here. Nothing else in the scenario — title, summary,
objectives, events — is ever sent to a student display.

## `baselineVitals`

All fields required: `hr`, `sbp`, `dbp`, `spo2`, `etco2`, `rr`, `temp` (°C),
`depth` (0–100 processed-EEG-style index), `agentEt`, `agentFi` (volatile %),
and `rhythm` (one of `sinus`, `sinus_brady`, `sinus_tach`, `pvc`, `pac`,
`afib`, `svt`, `vtach`, `vfib`, `pea`, `asystole`, `av_block_1`,
`av_block_mobitz1`, `av_block_mobitz2`, `av_block_3`, `junctional`,
`aflutter`, `torsades`, `paced`, `idioventricular`).

Optional: `pulseless` (boolean) — no pulse despite an organized rhythm.
Pulseless electrical activity is any organized rhythm with
`"pulseless": true` (a sinus tachycardia with no pulse, for example); pulseless
VT is `vtach` with it. The pleth and arterial trace go flat, SpO₂ loses its
reading, the pulse tone stops and the cuff fails; the ECG and the heart-rate
number carry on, and the only alarm is the oximeter's "no pulse". `vfib`,
`torsades`, `asystole` and the older wide-complex `pea` rhythm never have a
pulse, whatever this says. It does not change the pressures: set those in the
same effect.

Keep a pulse pressure of at least 20 mmHg (`dbp` ≤ `sbp` − 20) here and in
every event effect: validation rejects a `baselineVitals` block or an effect
that sets both values closer than that, and the engine clamps `dbp` down to
`sbp` − 20 at runtime (including effects that move only one of the pair).
The floor is 0, so arrest states (`sbp: 0, dbp: 0`) remain valid.

Optional: `capnoShape` — capnograph trace morphology: `normal` (default),
`bronchospasm` (the slurred, upsloping "shark fin" of obstructed expiration),
`curare_cleft` (a normal plateau with a transient notch — spontaneous
respiratory effort during partial neuromuscular blockade), `cardiogenic`
(ripples in time with the heartbeat as a long expiration tails off), or
`leak` (the trace peaks early and sags — a cuff or circuit leak). These are
display-only; the EtCO2 number is unaffected.

`esophageal` is the exception: the tube is in the esophagus, so the *measured*
EtCO2 starts at no more than 7 mmHg, shrinks with each breath and reads zero
from the seventh breath on, whatever `etco2` is set to — the number, the
trace and the low-CO2 alarm all follow. Set the shape back to `normal` and
the monitor reads the authored value again.

Optional: `agent` — the volatile agent `agentEt`/`agentFi` refer to:
`sevoflurane` (default), `isoflurane` or `desflurane`. The monitor labels the
tile SEV, ISO or DES and shows the end-tidal value as a multiple of the
patient's age-adjusted MAC, computed from `patient.age`.

Optional: `vent` — anesthesia-machine readings. Its presence, even as `{}`,
puts three more tiles on the monitor from the start; leave it out for a case
with no ventilator (faculty can still add the tiles during a session).

| Field | Range | Meaning |
| --- | --- | --- |
| `fio2` | 0–100 % | Inspired oxygen. |
| `pip` | 0–80 cmH₂O | Peak inspiratory pressure. |
| `pplat` | 0–60 cmH₂O | Plateau pressure. |
| `peep` | 0–25 cmH₂O | Positive end-expiratory pressure. |
| `vt` | 0–1500 mL | Exhaled tidal volume. Minute volume is shown from it and `rr`. |
| `o2Flow` | 0–15 L/min | Fresh gas: oxygen flow. |
| `airFlow` | 0–15 L/min | Fresh gas: air flow. |

Fields left out take the defaults for the patient: tidal volume 7 mL/kg of
*predicted* body weight (from `patient.heightCm` and `sex`), PEEP 5, peak 18,
plateau 16, FiO₂ 50, and the oxygen and air flows that give that FiO₂ at
2 L/min in total.

**Inspired oxygen follows the fresh gas.** The monitor's FiO₂ moves towards
what the two flows deliver — (100 × `o2Flow` + 21 × `airFlow`) ÷ their sum —
at the breathing system's pace: 95% of the way in 3 minutes at 10 L/min in
total, 15 minutes at 2 L/min. `overSec` ramps the flowmeters, not the gas.
So:

- **To change the oxygen, set the flows.** 100% at high flow is
  `{ "o2Flow": 10, "airFlow": 0 }`. In `baselineVitals` you may state `fio2`
  alone instead, as older scenarios do: the flows are then set to give it.
- **`fio2` in an effect is a supply fault.** It is held at that value
  whatever the flowmeters deliver — a crossed pipeline reading 10% with the
  oxygen flowmeter fully open — and ramps over `overSec` as any reading
  does. It stays held until a later effect changes a flow without stating
  `fio2`, or faculty press **Follow the flowmeters**. A baseline `fio2`
  that the baseline flows do not deliver (or one under 21%) is held from the
  start.
- With both flows at 0 the reading stays where it is.

The other readings are not a lung model: nothing else moves
when they change, so an effect that raises peak pressure for bronchospasm
should also set the SpO₂, EtCO₂ and capnogram shape that go with it. The
monitor shows the plateau no higher than the peak and PEEP no higher than the
plateau. Alarms: airway pressure above 40 or below 8 cmH₂O, minute volume
under 3 or over 12 L/min, inspired oxygen under 20% — the starting limits,
which a scenario or the monitor's alarm setup can change (see
[Alarm limits](#alarm-limits)).

Optional: `nmb` — the neuromuscular block, as a twitch monitor finds it. Its
presence, even as `{}`, attaches a twitch monitor from the start (faculty can
also attach one during a session): a TOF tile with the reading and four bars
for the twitches of the last train.

| Field | Range | Meaning |
|---|---|---|
| `tofCount` | 0–4, whole | Train-of-four count: twitches present after four stimuli. |
| `tofRatio` | 0–100 % | Fourth twitch as a percentage of the first. Read only while the count is 4. |
| `ptc` | 0–15, whole | Post-tetanic count. Read only while the count is 0. |

Fields left out mean no block (count 4, ratio 100%). A count under 4 takes
the ratio to 0 unless you state one, so a later recovery climbs from 0. The
tile shows the ratio when all four twitches are present and the count alone
when fewer are, with the post-tetanic count beneath at a count of 0. Like the
cuff, the twitch monitor shows its last measurement: it stimulates every
15 seconds (or when faculty press **Stimulate now**), so a change appears at
the next measurement, not at once. There are no alarms on it. It is a
reading, not a drug model: a reversal event states the count and ratio it
produces and how fast (`overSec`).

Optional: `fico2` — inspired CO2 in mmHg (0–30), the level the trace returns
to between breaths. Normally 0; above zero is rebreathing (exhausted
absorbent, a stuck valve) and the baseline rises to it. Shown beside the
respiratory rate as "Fi", with a warning alarm above 4 mmHg. In an effect it
ramps over `overSec`. It does not change `etco2` — and in reported cases of
rebreathing EtCO2 rose as well, so raise that in the same effect.

Optional: `pvcFrequency` — how often an ectopic complex replaces a sinus
beat while the rhythm is `pvc`: `rare` (1:8), `occasional` (1:4, default),
`trigeminy` (1:3), or `bigeminy` (1:2). Display-only; ignored for other
rhythms.

Optional: `ecg` — how each complex is drawn in lead II, independent of the
rhythm. Omit it (or any field) for a normal ECG.

| Field | Values | Meaning |
| --- | --- | --- |
| `stMm` | −5 to 5 | ST-segment level in lead II, in millimetres at standard gain (1 mm = 0.1 mV). Negative = depression, positive = elevation. Shown on the monitor as "ST II". |
| `stV5Mm` | −5 to 5 | The same for lead V5, independent of lead II. Drawn, and shown as "ST V5", only when the monitor has a V5 lead (`monitoring.v5`, or added by faculty). |
| `tWave` | `normal`, `peaked`, `flat`, `inverted` | T-wave shape. |
| `qrs` | `normal`, `wide` | QRS width. |
| `qt` | `normal`, `long` | QT interval. |

Display-only — HR, pressures and alarms are unaffected. It reshapes beats
with a normal conduction pattern (the sinus rhythms, AF, SVT, PACs and the
normal beats between PVCs); PVCs themselves, VT, VF, PEA and asystole are
drawn as before, and the monitor shows "ST II --" for the last four.

## `phases`

Ordered list of `{ id, label, description?, targetDurationSec?, script?,
moveOn?, onEnter? }` — phases
of care (e.g. preinduction → induction → maintenance…). The faculty
controller steps through them; expected actions group by phase. The
optional `targetDurationSec` is a pacing budget for that phase: the phase
stepper shows elapsed-in-phase against it and flags overruns (display
only, no engine behavior).

### The script

`script` is the instructor's lines for a phase, in the order a paper run
sheet would give them, and `moveOn` is what faculty wait for before moving
the case on ("Monitors on and checked"). Together with the scenario's `scene` and
`endsWhen` they put the run sheet on the faculty run screen. All four are
optional, are words for faculty, and are never sent to a student display.
Nothing in them is checked by the engine: phases still move, and events
still fire, when faculty say so.

Each line is `{ id, kind, text, as?, when?, eventId? }`:

| `kind` | What it is | Fields |
| --- | --- | --- |
| `say` | Something faculty say. | `text`; `as` = who they speak as ("Surgeon"), absent = the instructor. |
| `do` | Something faculty do in the room, or a note to themselves. | `text` |
| `sim` | A change to the patient. The line is a button that fires one of the scenario's `events`. | `eventId` (required); `text` may be empty, and the event's label then stands for it. |
| `if` | A line held back until the learners do or ask something. | `when` = what they do, in words (required); `text` = the answer; `as?`; `eventId?` = an event to fire with it. |

```json
{
  "id": "induction",
  "label": "Induction",
  "moveOn": "Monitors on and checked.",
  "script": [
    { "id": "ask-ready", "kind": "say", "as": "Surgeon", "text": "Are we ready to start?" },
    { "id": "pressure", "kind": "sim", "text": "Once the airway is in", "eventId": "pressure-falls" },
    { "id": "fasting", "kind": "if", "when": "They ask when the patient last ate", "text": "Nothing since midnight." }
  ]
}
```

A scenario's `anytime` list holds lines of the same shape that belong to no
phase: an answer, or a change to the patient, that applies whenever the
learners do something. The run screen keeps them in view under the current
phase.

Line ids are unique across the scenario (phases and `anytime` together), and
an `eventId` must be one of the scenario's events. A staged change ("first… then, half a minute later…")
is one event with several effects, each with its own `afterSec` — see
[`events`](#events).

### The patient in a phase

Many run sheets give each state its own vital signs. Here a phase has no
values of its own; it may name one event, `onEnter`, that fires when the
case moves **forward** into the phase:

```json
{ "id": "deterioration", "label": "Deterioration", "onEnter": "pressure-falls" }
```

It is an event like any other: only the values its effects name change, over
the time they give, and it is logged and can be fired again by hand. So a
phase can carry "its" vital signs without the scenario holding two copies of
the patient. Stepping back to an earlier phase fires nothing. The first
phase's `onEnter` never fires — the case starts there, and its values are
`baselineVitals`. The rule holds whoever moves the case: faculty, or a case's
rules.

## `assessment`

Optional. The rating scale faculty rate learners on in this case: a
checklist, a rubric with levels, a program's own tool. It is kept in the
scenario so the case is whole by itself. The engine never reads it, it
changes nothing about the patient, the marks on `expectedActions` or the
score, and it is never sent to a student display.

```json
"assessment": {
  "title": "Assessment tool",
  "levels": [
    { "id": "met", "label": "Met" },
    { "id": "partly", "label": "Partly met" },
    { "id": "not-met", "label": "Not met" }
  ],
  "notApplicable": "Not observed",
  "subject": "team",
  "rows": [
    {
      "id": "recognizes",
      "label": "Recognizes the change",
      "group": "Crisis management",
      "descriptors": { "met": "Says what changed, unprompted", "not-met": "Does not notice" },
      "actionIds": ["calls-for-help"],
      "timing": { "fromEventId": "pressure-falls", "within": { "met": 30, "partly": 60 } }
    }
  ]
}
```

| Field | Notes |
| --- | --- |
| `levels` | The scale, in the order shown; at least two. `value` is an optional number for programs that add ratings up — the studio computes no total. |
| `notApplicable` | The label of an answer outside the scale ("Not applicable", "Not observed"). Absent = none offered. |
| `subject` | `team` (default): the team is rated as one. `learner`: each named learner is rated. |
| `rows[].group` | A heading rows are gathered under. |
| `rows[].descriptors` | Level id → what that level looks like for this row. Optional, per level. |
| `rows[].actionIds` | Expected actions whose marks are shown beside the row as evidence. |
| `rows[].timing` | `fromEventId`: the run screen runs a clock from the first time that event fires, and a tap stamps the time on the row. `within` (level id → seconds) proposes a level when the stamp comes within its limit; the tightest limit that holds wins. Faculty always choose the level. |

Level ids and row ids are unique within the scale; a row's descriptors and
time limits name the scale's levels, its `actionIds` the scenario's expected
actions, and its `fromEventId` one of the scenario's events.

A session's ratings are not in the scenario: they are in the session's
record (`assessment: { subjects, ratedBy?, ratings }`, each rating
`{ rowId, subject?, levelId?, notApplicable?, atSec?, sinceEventSec?, note? }`),
made on the run screen or at the debrief.

The editor starts a scale from a blank shape (a checklist, three levels,
four levels) or from one saved on the device. Published instruments are
their owners' work: none is bundled, and a program enters the one it uses.

## Alarm limits

The monitor alarms when a vital crosses a limit: a **warning** below `warnLow`
or above `warnHigh`, **critical** below `critLow` or above `critHigh`. The
limits come from the monitor's patient category, `monitoring.alarmProfile`:

| Vital | `adult` (default) | `pediatric` | `neonatal` |
|---|---|---|---|
| `hr` warning / critical | 50–110 / 40, 140 | 75–160 / 55, 180 | 100–200 / 80, 220 |
| `sbp` warning / critical | 90–160 / 70, 200 | 70–120 / 60, 130 | 40–90 / 35, 95 |
| `spo2` low warning / critical | 92 / 85 | 92 / 85 | 85 / 80 |
| `rr` warning / critical | 8–24 / 4, 35 | 8–30 / 4, 35 | 30–100 / 4, none |
| `etco2` warning / critical | 25–50 / 15, 60 | same | same |
| `temp` warning / critical high | 35–38 / 39.5 | same | same |
| `paw` critical (airway pressure, cmH₂O) | 8, 40 | same | same |
| `mv` warning (minute volume, L/min) | 3–12 | same | same |
| `fio2` critical low (inspired oxygen, %) | 20 | same | same |

The last three are the anesthesia machine's alarms. They apply only while
the machine readings are on the monitor, and each has one limit a side, in
the band of its priority: `paw` uses `critLow` (the apnea-pressure
threshold) and `critHigh`, `mv` uses `warnLow` and `warnHigh`, and `fio2`
uses `critLow` only. Their starting values are the machine's defaults in
every category, so a small child's minute volume sits under 3 L/min until a
scenario lowers `mv.warnLow`.

Blood-pressure limits are systolic, and in cuff mode they are read against
the last cuff measurement. The category is the author's choice, as it is the
user's on a real monitor: it does not follow `patient.age` (the editor notes
a patient under 18 left on the adult limits). Faculty can switch category
during a session.

`monitoring.alarmLimits` changes single limits for one case. Only the limits
listed change; `null` switches one off:

```jsonc
"monitoring": {
  "alarmProfile": "pediatric",
  "alarmLimits": {
    "hr": { "warnHigh": 170 },      // this child runs fast: warn above 170, not 160
    "temp": { "warnLow": null }     // no low-temperature warning in this case
  }
}
```

`monitoring.alarmsOff` lists vitals whose limit alarms start switched off —
`"alarmsOff": ["spo2"]` for the monitor someone left with the saturation
alarm disabled. The monitor shows an alarms-off mark (🔕) beside that number
in place of its limits. Only limit alarms are switched off: the oximeter's
lost-signal alarm and the rhythm alarms still sound.

During a session the low and high limit of each vital and machine reading
are set, and its alarms switched on or off, by selecting the number on the
monitor — by faculty on the preview, and by learners on their display while
faculty allow it; a reset returns to what the scenario states.

Each limit must lie in the vital's range, and the result must stay
consistent — a critical limit at or beyond its warning limit, low limits
below high ones — or validation rejects the scenario. The monitor prints the
limits beside each number. The inspired-CO₂ alarm and the rhythm alarms are
fixed.

## `events`

Faculty-triggerable (or automatic) occurrences:

```jsonc
{
  "id": "full-anaphylaxis",
  "label": "Full anaphylaxis",
  "description": "Profound vasoplegia and bronchospasm",
  "category": "circulation",     // physiology | airway | circulation | drug |
                                 // equipment | surgical | resolution | other
  "autoAtSec": 300,              // optional: fires itself at elapsed t (else faculty-only)
  "optional": true,              // optional: Fire and N pass it over; fired only when chosen
  "actionIds": ["give-epinephrine-early"],  // optional: linked expectedActions ids
  "releasesResults": ["tryptase"],          // optional: results sent to learners when it fires
  "effects": [
    { "vitals": { "sbp": 55, "dbp": 30 }, "overSec": 120 },  // ramp over 120 s
    { "rhythm": "sinus_tach" },                               // rhythm switches instantly
    { "capnoShape": "bronchospasm" },                         // CO2 trace morphology, instant
    { "fico2": 8, "overSec": 300 },                           // rebreathing: the baseline creeps up
    { "vent": { "pip": 42 }, "overSec": 60 },                 // peak airway pressure climbing; plateau unchanged
    { "nmb": { "tofCount": 4, "tofRatio": 90 }, "overSec": 120 }, // block reversing: four twitches, ratio climbing to 90%
    { "ecg": { "stMm": -1, "stV5Mm": -2 }, "overSec": 60 },   // ST depression developing over 60 s, deeper in V5
    { "ecg": { "tWave": "peaked", "qrs": "wide" } },          // other ECG changes switch instantly
    { "rhythm": "sinus_tach", "pulseless": true },            // PEA: the rhythm stays, the pulse goes
    { "vitals": { "spo2": 88 }, "overSec": 90, "afterSec": 60 } // starts 60 s later
  ]
}
```

Effects ramp numeric vitals linearly to the target over `overSec` seconds
(0/omitted = instant); the ST levels in `ecg`, `fico2` and every reading in
`vent` and `nmb` ramp the same way (a ramping count passes through the whole
numbers between). An
`ecg` effect changes only the fields it lists — to return to normal, set
them explicitly (`"stMm": 0`, `"tWave": "normal"`). `afterSec` delays the
effect after the trigger.
Faculty can always override any vital manually afterward — manual changes and
events use the same ramp mechanism, last write wins per vital.

### Authoring conventions and editor warnings

- **Automatic vs faculty-fired.** An event with `autoAtSec` fires itself at
  that elapsed time (scripted deterioration); an event without it only fires
  when faculty tap it (treatment responses, improvised turns). Deterioration
  events may have `autoAtSec`; treatment-response events must not. Faculty
  can always fire an automatic event early, which cancels its timer.
- **`optional: true` is for an event the instructor may leave out** (a
  complication, a worse turn). Fire and N pass it over; it fires from Now,
  the event list or Make next, and the case's last event is the last one that
  is not optional. The words of a label never make an event optional. Not
  with `autoAtSec`, a later phase's `onEnter` or a rule that fires it: such
  an event fires by itself, and is treated as not optional (for a rule, on a
  run with the case's rules on). Linked actions are
  scored as ever, used or not.
- **`phaseHint` is a display hint, not a reference.** It is shown verbatim
  on the faculty run screen and is not validated against `phases` (the
  editor offers a dropdown of phase ids but tolerates free text).
- **`actionIds` links an event to the learner actions it embodies or
  responds to** (e.g. an epinephrine-response event links the "give
  epinephrine" action), so the run screen can show those actions next to
  the event's fire button. Every entry must be an existing
  `expectedActions` id — this *is* validated. Linking is display/grouping
  only: firing an event never marks an action, and marking an action never
  fires an event. Actions linked by no event appear in the run screen's
  general checklist.
- **`releasesResults` sends results to learners when the event fires** —
  the blood gas that comes back as the crisis develops. Every entry must be
  an existing `results` id (validated). Faculty can also send any prepared
  result from the run screen's Results tab, or type one there.
- **Write events in narrative order.** The run screen sorts automatic events
  by time, but the file reads best when the story reads top to bottom.

The editor also runs non-blocking lint checks (`lintScenario` in
`src/lib/engine/lint.ts`) and shows the results as authoring warnings —
saving is never blocked:

| Severity | Check |
| --- | --- |
| warning | `phaseHint` matches no phase id |
| warning | `autoAtSec` is later than `estimatedMinutes` × 60 |
| warning | `optional` on an event with `autoAtSec`, or one a later phase's `onEnter` or the case's `rules` fire |
| info | an action linked only to an `optional` event (it still counts when the event is left out) |
| info | event has no effects (log-only marker — often intentional) |
| info | `autoAtSec` is 0 (fires the instant the scenario starts) |
| info | automatic events listed out of time order |

## `expectedActions`

`{ id, label, description?, phase?, critical, points }` — the checklist the
faculty marks during the run. `critical: true` actions are highlighted, and
any critical action not marked **done** appears in the debrief's
"Missed or delayed critical actions" list and gets its own card in the
debrief walkthrough. Scoring: done = full points, delayed = half,
missed/incorrect = 0 — the score is stored with the session but not shown in
the studio.

## `rubric`

Categories `{ id, label, actionIds[] }` grouping actions for the stored score
breakdown (e.g. recognition / management / communication). Every `actionId`
must exist; uncategorized actions still count in an "Other actions" bucket.

## `results`

Results learners read on the student display's **Extras** screen. Each is
`{ id, label, items[], note? }`; each item is
`{ name, value, unit?, flag? }` with `flag` one of `low`, `high` or
`critical` (drawn in the monitor's warning or critical colour with an
L / H / !! mark). Values are strings, printed as written ("7.06",
"pending").

```jsonc
"results": [
  {
    "id": "abg-1",
    "label": "Arterial blood gas",
    "items": [
      { "name": "pH", "value": "7.06", "flag": "critical" },
      { "name": "PaCO₂", "value": "78", "unit": "mmHg", "flag": "high" }
    ],
    "note": "Drawn after the first dantrolene dose"
  }
]
```

Nothing is shown until a result is sent: by an event's `releasesResults`,
or from the run screen. Sending one again is a repeat draw (it appears
again, timed then); faculty can withdraw one sent by mistake. Each send is
logged, so the debrief timeline shows when results came back. Result
values are clinical content: source them like any other number
(curriculum.md).

## `rules`

Optional. A scenario can carry **rules**: what a learner station offers
(drugs, fluids, machine controls, steps, things to look up and things to
say), what counts as each of the scenario's expected actions, and what
sets off each of its events. With rules, the faculty controller offers to
run the case by them (off unless the instructor turns them on); without,
or with them off, the case is faculty-run as always.

The engine carries the block and never reads it. It is a case file as the
rules runtime reads one (`src/lib/rules/case/schema.ts`, and the folder's
README), less four names taken from the scenario: `id` (the scenario's id
with `-rules`), `version` (the scenario's), `scenario` (its id) and
`patient` (`scripted`).

```jsonc
"rules": {
  "use": ["medications/phenylephrine", "machine/anesthesia-machine", "steps/induction"],
  "named": { "low": { "fact": "map", "lt": 65 } },
  "actions": {
    "administer-vasopressor": { "opens": "low", "done": { "giveClass": "vasopressor" } }
  },
  "events": [
    {
      "id": "phenylephrine-response",
      "fire": "phenylephrine-effect",
      "on": { "give": "phenylephrine" },
      "when": { "all": ["low", { "total": "phenylephrine", "unit": "mcg", "gte": 100 }] },
      "note": "The scenario's response is to 100 mcg."
    }
  ],
  "ends": [{ "outcome": "time", "when": { "atScenarioEnd": true } }]
}
```

- `use` names items of the app's library (`src/lib/rules/cases/library.json`):
  medications with their syringe strengths and sizes, infusions, the
  anesthesia machine, steps, findings, a whole problem with its criteria,
  and the five shelves of a standard tray (below). A case can also define
  any of these itself, in the same shape.
- **The standard tray** is five shelves of library items, the same for
  any case: `shelves/standard`, `shelves/emergency`, `shelves/other`,
  `shelves/fluids` and `shelves/pumps`. Each brings its shelf and what is
  on it, so a case gets the whole tray by using the five, in the order
  their tabs should stand:

  ```jsonc
  "use": ["shelves/standard", "shelves/emergency", "shelves/other", "shelves/fluids", "shelves/pumps"]
  ```

  One shelf can be used without the others, and one drug without its
  shelf (`medications/naloxone`, `pumps/propofol`). An item of the tray is
  a name, a strength as supplied where a source gives one, a route where
  one is written, a class and, for a syringe, a label colour (and, on
  seven syringes, a marking). None has a rule or an effect: what
  a drug does in a case is for that case's rules to say. None the tray
  added has a dose one tap away either, and on the tray's shelves nothing
  has one: each shelf is `manualOnly` (below), so phenylephrine, ephedrine
  and lactated Ringer's, which the tray shares with the bundled induction
  case, offer that case's amounts only off these shelves. What is on each shelf, which
  class each drug is in, and where each strength, size and range comes
  from, is in curriculum.md ("Clinical sources for the standard tray").
  Five things to know when a case's rules name what the tray brings:

  - A rule names a medication or a control by its id in the library item,
    which is the last part of the item's own id: `naloxone`,
    `calcium_chloride`, `epinephrine_10` and `epinephrine_100`. An
    infusion's id ends in `_infusion` (`propofol_infusion`), because a
    shelf cannot hold an id that is both a medication and a control.
  - What is counted in millilitres is a fluid to the rules: sodium
    bicarbonate, the lipid emulsion bag, the oxytocin bag and the two
    bags of fluid. A rule finds one with `fluid` or with `total` and
    `"unit": "mL"`. `give` and `giveClass` do not match it.
  - What is counted one at a time is a drug given to the rules:
    dantrolene and hydrocortisone (by the vial, in mg), magnesium sulfate
    (by the bag, in g), aspirin and misoprostol (by the tablet, in mg and
    in mcg), and red cells, plasma and platelets (in units; their ids are
    `red_cells`, `plasma` and `platelets`). A rule finds one with `give`,
    `giveClass`, or `total` in a unit of its measure; `fluid` is refused
    for it. A total is of one medication: a case that has the same drug
    twice, as a syringe of its own and as the tray's vial, has two
    totals. Dantrolene, hydrocortisone and magnesium sulfate were counted
    in millilitres of the mixed solution when the tray was first
    published. A rule written then that names one of them with `fluid`,
    or with a `total`, `limit` or `respond` in mL, no longer compiles,
    and the editor's **Learner station** step says which: write the amount in
    mg or g.
  - `giveClass` matches every medication of that class the case has. With
    the Emergency shelf in a case, `"giveClass": "vasopressor"` is met by
    either epinephrine syringe and by vasopressin as well as by
    phenylephrine and ephedrine. Name the drug with `give` where only one
    should count.
  - A case can restate a shelf the tray brought, by its `id` (`standard`,
    `emergency`, `other`, `fluids`, `pumps`), to add a medication of its
    own to it. A medication left on no shelf is drawn under a last tab
    that is also named Other, so put it on a shelf.
- `cast` names who else is in the room, each by an id and the name shown
  beside what they say. A line the learners are told can be given to one
  of them with `speaker`: a line the case says when something happens (an
  event's `tell`), and a finding's answer (its `tell`, and each answer it
  gives `instead`). The line is then written in the log and shown on the
  learner station as that person's ("The circulating nurse: …"). With no
  speaker an answer is logged as "Told: …" and shown as the line alone,
  as before. Each answer names its own speaker: an `instead` does not take
  the finding's. A speaker who is not in the cast is an error. The words
  below are made up to show the shape, and say nothing clinical:

  ```jsonc
  "cast": { "nurse": "The circulating nurse" },
  "findings": {
    "ask_nurse": {
      "label": "Ask the nurse",
      "tell": "Example answer, made up for this page.",
      "speaker": "nurse",
      "instead": [{ "when": "low", "tell": "Another example answer.", "speaker": "nurse" }]
    }
  }
  ```
- `opening` is what the learners are told before the case starts: up to
  twelve lines (each up to 400 characters, like any written words in a
  case file), read in order, each with a `speaker` from the `cast` when
  someone says it. A learner station draws it while it waits to start and
  keeps it under **Opening** during the run; the start card of a solo run
  and of the room screen draw it too. It is the one part of the rules that
  is sent to a learner's screen as it is written, so write nothing in it
  that is for faculty only. It is not the scenario's `scene` (top of this
  page), which is what faculty read aloud and is shown on the faculty run
  screen only. It is shown as written (`{patient.…}` is not read in it),
  it is not written in the session's log, and a record replays the same
  with it or without: a line that belongs in the log is an event's
  `tell`. The words below are made up to show the shape, and say nothing
  clinical:

  ```jsonc
  "cast": { "nurse": "The circulating nurse" },
  "opening": [
    { "tell": "Example opening line, made up for this page." },
    { "tell": "Example line for someone in the room to say.", "speaker": "nurse" }
  ]
  ```
- `shelves` lays the learner station's tray out in tabs: a list of
  shelves, in the order their tabs are shown, each with an `id`, a `label`
  (the tab's text, up to 24 characters) and its `items`. An item is the id
  of one of the case's `medications`, or of one of its `machine` controls:
  a control on a shelf is drawn in that shelf's tab and not with the
  machine, which is how an infusion (a control, in this format) is put
  beside the drugs. An item goes on one shelf; an item the case does not
  have, and an item on two shelves, are errors. A medication on no shelf
  is drawn under a last tab, **Other**, so a case that gains one shelf
  still runs. At most eight shelves, with up to 32 items on each. With no
  `shelves` the tray is one list, as it always was. A shelf says where a
  thing is drawn and nothing else: no rule reads it, it is not written in
  the session's log, and a record replays the same with it or without. A
  learner's screen is sent each shelf's `label` and the ids of its
  `items`, and neither the shelf's own `id` nor its `note`. Keep the names
  short: the tabs take a second line when they do not fit on one (on a
  tablet, about four names of one short word each), and a name of nothing
  but spaces is refused. The names below are made up to show the shape:

  ```jsonc
  "shelves": [
    { "id": "first", "label": "Example shelf", "items": ["phenylephrine", "ephedrine"] },
    { "id": "second", "label": "Another example", "items": ["crystalloid", "cuff"] }
  ]
  ```

  A shelf may say `"manualOnly": true`: every amount of what is on it is
  then set with − and + alone. No medication on that shelf offers an
  amount one tap away, whatever its own `presets` say, whichever library
  item brought it and in whatever order the case names what it uses. The
  medication's own entry is not changed and nothing else reads the mark:
  it is how the tray is drawn, no rule sees it, the session's log does
  not hold it, a record replays the same with it or without, and it is
  not sent to a learner's screen (only the empty list of amounts is).
  The word is written `true` or left out; anything else is refused. The
  five shelves of the standard tray are written so. The names below are
  made up to show the shape:

  ```jsonc
  "shelves": [{ "id": "first", "label": "Example shelf", "items": ["phenylephrine"], "manualOnly": true }]
  ```

  Shelves are a list, where `medications` and `machine` are written by
  id, because the order of the tabs has to be the order written wherever
  a scenario is kept. A store may sort the keys of an object, and none
  reorders a list: a scenario saved to the cloud is kept in a PostgreSQL
  `jsonb` column, which does not keep the order of an object's keys.
  Shelves written by id (`"shelves": { "first": { … } }`) are refused.

  A shelf's `id` is the case's own word for it (up to 64 characters). It
  is what an error about what a shelf holds names it by (an error in how
  one shelf is written names its place in the list, counted from 0), and
  it is what lets a case change a shelf it was given. When a case is put together, the shelves of the
  library items it `use`s come first, in the order used, then the case's
  own; a shelf whose `id` is already there replaces the earlier one where
  it stood. So a case can restate a shelf an item brought, with another
  name or other things on it, and its tab does not move; a shelf with a
  new `id` goes after the rest. The earlier shelf is replaced whole, its
  `items` included, but for one thing: a shelf that was `manualOnly`
  stays so under its `id`, for everything on it, a medication of the
  case's own included. A case that wants amounts one tap away beside
  such a shelf puts those things on a shelf of its own, with another
  `id`. Within one list a shelf is written once: two of one
  `id` in the same file are an error.
- A medication is drawn up in a `syringe`, hung in a `bag`, or `counted`
  one container at a time, and is in only one of the three. Each may
  leave `presets`, the amounts one tap away, empty: the learner then sets
  an amount with − and + alone, a `step` at a time. A bag may carry a
  `strength`: up to 32 characters, sent to a learner's screen as written
  and shown on its tile where "bag" is
  otherwise read. Nothing computes from it: what is given from a bag is
  still a volume, and `fluid` and `total` criteria count it as before. The
  words below are made up to show the shape, and say nothing clinical:

  ```jsonc
  "bag": { "presets": [], "step": 10, "strength": "example strength" }
  ```

  What is given one container at a time is `counted`: a tablet, a vial as
  it comes, a unit of blood, a premixed bag given whole. Its `unit` is a
  mass (`mcg`, `mg`, `g`) or `units`, never a volume, and its `step` is
  what one container holds in that unit, so one press of + is one of
  them. An amount in `presets` is a whole number of steps. It may carry a
  `strength`, as a bag may: up to 32 characters for what one container
  is, sent to a learner's screen as written and shown on its tile.
  Nothing computes from it. With none, the tile reads what one press
  gives ("1 unit"). The tile has no colour band and the dose panel no
  syringe, because there is no strength per millilitre to draw. To a
  case's rules it is a drug given: `give`, `giveClass` and `total` (in
  any unit of its measure) find it, and so do `limit` and `respond`.
  `fluid` is refused for it, since a bolus of it cannot happen. A total
  is of one medication: a case that has the same drug twice, under two
  ids, has two totals. The session's log writes the amount in the
  medication's unit, and one of something counted in `units` as
  "1 unit". The words below are made up to show the shape, and say
  nothing clinical:

  ```jsonc
  "counted": { "presets": [], "step": 5, "strength": "example words" }
  ```

  A syringe may carry a `marking`, which says how its label is drawn
  besides its `color`. There are two: `"stripes"` draws diagonal white
  stripes across the colour, which is how a drug that reverses or opposes
  another is told from it at a glance, and `"bar"` draws the drug's name
  in white on a black bar. Any other word is refused, and a bag takes
  none. A marking is a drawing and nothing else: it is sent to a learner's
  screen with the rest of the syringe, no rule reads it, it is not written
  in the session's log, and a record replays the same with it or without.
  No words are written on the colour itself, so a name reads the same
  whatever colour a case picks. The colour below is made up to show the
  shape:

  ```jsonc
  "syringe": { "perMl": 1, "presets": [], "step": 1, "color": "#123abc", "marking": "stripes" }
  ```

  A station page that was already open when the app was updated does not
  know of shelves and draws the tray as one list. It does not know of a
  marking either, and draws that label plain. It does not know of what
  is counted one at a time, and shows none of it until it is reloaded. It
  does not take a bag with no presets at all: reload it.
- A criterion can wait for an event to have happened:
  `{ "happened": "<event id>" }` holds once that event has fired in the
  session, whether an instructor fired it, its own time did, or a rule
  did, and from then on. It moves no phase by itself.
- A line of the scenario's script can also be told at the learner
  station. The rules hold only that it is told and when: an entry of
  `events` written `{ "line": "<the line's id>", "when": … }`, as in
  `{ "line": "greeting", "when": { "calledForHelp": true } }`, with
  nothing else but a `note` or a `speaker`. `line` is the author's choice
  and the only thing read as one: a script line is faculty's, and no
  rule's id and no rule left with nothing that happens is ever taken to
  mean it. The words are the script line's own `text`, and a line spoken
  `as` somebody is given to that name in the case's `cast` (added there
  if it is not one already); both are put in each time the case file is
  made (`withScriptLines` in `src/lib/rules/case/lines.ts`, which
  `caseFileFor` calls), where the entry becomes an ordinary rule with the
  id `line-<the line's id>` and a `tell`. So there is one copy of each
  line. Only a `say` or an `if` line can be told: a line with no words,
  or one made a `do` line, is told to nobody while it stays so, and its
  entry is kept. The case format itself has no `line`: an entry whose
  line is not in the script, or that is written with anything else, is
  left as written and does not check out, and neither does a line told
  by more than one entry (to tell it on either of two things, join them
  in one `when`). The editor takes a line's
  entry away with the line or its phase. A host that reads a scenario's
  `rules` as a case file by itself calls `withScriptLines` first; without
  it such a case does not check out there. `line` is new in a saved
  scenario's rules: a version of the app from before it does not know the
  word, so a scenario that tells a script line has no rules to offer
  there (it runs by hand, with the standard tray if a station is wanted)
  until that app is updated. A scenario that tells no script line is
  saved exactly as before.
- Every id a rule names (an event, an expected action, a phase, an item)
  must exist. The editor's **Learner station** step says what does not, as it is
  typed; a scenario whose rules do not compile is offered no rules at run
  time.
- Every number in a rule is clinical content: a dose a response is written
  for, a threshold, a strength. Source each like any other number
  (curriculum.md), and say where it comes from in the entry's `note`.
- The bundled induction-hypotension scenario's rules ship beside it
  (`src/lib/rules/cases/induction-hypotension.json`), not inside it. A copy
  of that scenario can take them over from the editor and change them.

## Teaching content

`expectedProgression`, `correctManagement`, `commonErrors` (string arrays)
and `debrief: { points[], questions[] }` all render in the debrief: as cards
in the walkthrough (each question gets its own card) and in the written
record.
