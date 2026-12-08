# The rules runtime

A session that marks what learners do and moves the case by criteria,
instead of a faculty member doing both by hand. It wraps the engine
(`src/lib/engine`) and adds nothing to it.

**Nothing in the app uses this yet.** It is here with its tests so that the
controller and a learner station can be built on it. Until then the faculty
controller runs the engine directly, as before.

> Simulation only — not for clinical use.

## What is here

| Folder | What it is |
|---|---|
| `protocol/` | Everything that crosses the boundary, as zod schemas: what a learner can do, what an instructor can do, what the session says back, and the input log. Plain JSON. |
| `director/` | The rule format and the engine that runs it: detectors (was an expected action done, and in time), transitions, rules, reactions and end conditions. |
| `session/` | `BrainSession`: one running case. It owns an engine, a patient and a director, takes inputs, and steps in fixed tenths of a second. Also the pack format (`pack.ts`), the patient interface (`patient.ts`) and the scripted patient. |
| `testkit/` | Scripted learners and `runSession` / `replaySession`, for tests. The fixture pack is the app's own induction-hypotension scenario with a few rules. |

## A pack

A pack is a case that runs on its own: a plain `Scenario`, the kind of
patient that answers the learner, the lists a learner's actions name things
from (drugs, controls, topics, questions, procedures), and the director's
rules. `parsePack` checks one and `lintPack` says what is wrong with it.
The scenario is never extended in place.

## What it holds to

1. **Deterministic.** No `Date`, `Math.random`, timers, network or browser
   APIs outside tests. Time moves only in `BrainSession.step`. The same
   pack and the same input log reproduce the same archive, byte for byte;
   the tests check this, including under uneven frame times. Like the
   engine, this folder stays framework-free and runs in Node.
2. **One authority.** A host shows what the session says and reports what
   the learner did. It never decides an outcome. A learner's action is
   untrusted input: parsed in `protocol/`, dropped if it does not fit, and
   refused with a reason if it names something the pack does not have.
3. **An instructor's input is an input too.** It goes in through
   `override`, is carried out by the session, is written in the session
   log as the instructor's, and is kept in the input log, so a session an
   instructor steered still replays. `post` never accepts one; a host
   checks that the sender may overrule before it calls `override`.
4. **The faculty controller's controls are a closed list** (`command`),
   one for each write method of `src/lib/store/controllerStore.ts`. A test
   holds the two together: a control the store gains fails the type check
   until it has a command or a stated reason not to.
5. **How much the rules decide is an input** (`set_rules`): automatic,
   suggest (each decision waits to be accepted or passed over) or manual.
6. **The patient is a plug-in.** The session knows it only through
   `Patient` and `PatientKind`. The scripted patient here computes nothing:
   the vitals are the scenario's baseline and what its authored events
   ramp them to. A host may offer other kinds to `parsePack`. A kind
   declares the vitals it computes; a command that would write one is
   refused, and an instructor who wants that number elsewhere holds it
   (`hold_vital`) until it is released.
7. **Scoring and the record are the engine's.** Marks go through
   `engine.markAction`; the archive is an `ArchivedSession` scored by
   `scoreSession`. Coaching cues never enter the snapshot.
8. **No clinical numbers here.** A scripted pack's clinical content is its
   scenario's own reviewed events and text. Timing windows and coaching
   text are teaching decisions that belong to whoever reviews a pack.

## What a host must do for a learner's device

The session hands a host everything, including the marks and a log that
says what was right. What a learner's device may be sent is the host's to
filter: names, units and ranges, never the rules, the marks or the vitals
(CLAUDE.md, invariant 3). `openWindows()`, `suggestions()`, `heldVitals()`
and the `suggested` output are for an instructor's screen only.

## Running the tests

```bash
npx vitest run src/lib/rules
```
