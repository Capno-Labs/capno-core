# The rules runtime

A session that marks what learners do and moves the case by criteria,
instead of a faculty member doing both by hand. It wraps the engine
(`src/lib/engine`) and adds nothing to it.

**The faculty controller can run on it.** Given a pack, the controller's
store (`src/lib/store/controllerStore.ts`, with `rulesRun.ts`) drives a
session of this runtime instead of a bare engine: every control is sent to
the session as an instructor's input, and a panel on the run page sets how
much the rules do and shows what they suggest. Without a pack the controller
runs the engine directly, as before. Rules are off unless the instructor
turns them on before the start, and the choice shows only for a scenario
that has rules (`builtin.ts`): its own, written in the editor's Rules
section and carried in the scenario document (`scenario.rules`), or the
ones the app ships for it (`cases/`); induction hypotension ships with
some. What learners do reaches the session from a learner station
(`src/lib/station`, the page at `/station`), which the controller hosts on
a line of its own; without one, all a case does by itself is end at its
length.

> Simulation only — not for clinical use.

## What is here

| Folder | What it is |
|---|---|
| `protocol/` | Everything that crosses the boundary, as zod schemas: what a learner can do, what an instructor can do, what the session says back, and the input log. Plain JSON. |
| `director/` | The rule format and the engine that runs it: detectors (was an expected action done, and in time), transitions, rules, reactions and end conditions. |
| `session/` | `BrainSession`: one running case. It owns an engine, a patient and a director, takes inputs, and steps in fixed tenths of a second. Also the pack format (`pack.ts`), the patient interface (`patient.ts`) and the scripted patient. |
| `case/` | A case as data: the file format a case is written in, the compiler that turns one into a pack and a layout for a learner station, and what such a screen is sent. |
| `testkit/` | Scripted learners and `runSession` / `replaySession`, for tests. The fixture pack is the app's own induction-hypotension scenario with a few rules. |

## A pack

A pack is a case that runs on its own: a plain `Scenario`, the kind of
patient that answers the learner, the lists a learner's actions name things
from (drugs, controls, topics, questions, procedures), and the director's
rules. `parsePack` checks one and `lintPack` says what is wrong with it.
The scenario is never extended in place.

## A case file

A pack is written in the runtime's words. A case file (`case/schema.ts`)
says the same in an author's: what is on the tray and the machine, the
steps and findings a learner can report and ask for, what counts as each
of the scenario's expected actions, and what sets off each of its events.
There is no code in one, and every object is strict, so a misspelt
criterion is an error and not a rule that never fires.

A criterion can wait for one of the scenario's events to have happened
(`happened`, the runtime's `event` condition). It holds once the event
has fired in this session, whoever or whatever fired it: an instructor by
hand, the scenario's own time, or a rule. It reads what the engine has
fired and nothing else, so a session an instructor steered still replays
from its inputs. An event the rules only offered to an instructor, who has
not taken it, has not happened. Nothing moves the phase because of it
unless a rule of the case says so.
It is read as a fact is: a window it opens judges what comes from the
next step on, so an entry taken on the very step the event was fired on
is before the window, whichever came first.

A case can name who else is in the room (`cast`) and give them lines. A
line the case says when something happens (`tell` on an event) and a
finding's answer (`tell`, and each answer it gives `instead`) can each
name a `speaker` from the cast. The session then logs it and sends it as
that person's line ("<name>: <line>"); with nobody named it is logged as
"Told: <line>", as it always was. The compiler refuses a speaker who is
not in the cast. A pack or a case written without speakers compiles,
loads and replays as before: the field is optional everywhere.

A case file can also carry an `opening`: up to twelve lines the learners
are told before the start, each with a `speaker` from the cast when
someone says it. It is not a rule and nothing runs it. The compiler
checks its speakers and puts it in the layout; no rule, list or event of
the pack is made from it, so the session never reads it or logs it, and
a record replays the same with it or without. (A scenario that carries
its own rules carries them whole, opening included, in the record's copy
of the scenario, as it always has.) It is not the scenario's `scene`,
which is faculty's and is never sent to a learner's screen.

A case file can name `devices`: what a learner can put on the patient and
take off again, by id, each `{ label, off, on, putOn, takeOff, start? }`
(how it is named, how its two states read, what the two requests are
called, and `start: "on"` where the case begins with it on; at most six).
The session holds each one's state and a count of its changes. A learner's
`device` action asks for a state and says the count its sender last saw;
the session changes the device once, logs the change, and refuses a
request made from an older count. A criterion can test one,
`{ "device": "<id>", "is": "on" | "off" }`, and that is all a device does
by itself: it moves no vital and earns no mark unless a rule of the case
says so. A case with no `devices` is written, compiled and replayed as it
always was.

A case file can lay the tray out in `shelves`: a list of
`{ id, label, items, note? }`, in the order written, each with a short
`label` and the ids of what is on it. An item is one of the case's
medications, or one of the machine's controls (an infusion is a control:
on a shelf its dial is drawn with the drugs, not with the machine). The
compiler refuses an item the case does not have, and an item on two
shelves. Like the opening, shelves are layout: they go into the layout
and into no rule, list or event of the pack, so a session never reads
them and a record replays the same with them or without. The view sends
them as a list of `{ label, items }`: a shelf's name and the ids of what
is on it, and not the shelf's own id, which is the author's word for it
and which nothing on a station reads. A medication on no shelf is not an
error: a station draws it under a last tab, "Other"
(`src/lib/station/tray.ts`), so a saved case that gains one shelf still
compiles. A case with no shelves compiles to exactly what it did, and
`cases/cases.test.ts` holds the bundled case to its bytes.

Shelves are a list, and the other things a case names by id are records,
for one reason: the order of the tabs is what shelves are for, and a
list is what every store keeps in order. A custom scenario carries its
case file, and one saved to the cloud is kept in a `jsonb` column
(`db/schema.sql`); PostgreSQL's `jsonb` does not keep the order of an
object's keys, so a record of shelves would come back with its tabs in
another order. A record is refused, in words that say shelves are a
list. What a record gave is kept by the one rule of assembly that is the
shelves' own: the shelves of what a case uses come first, in the order
used, then the case's own, and a shelf whose id is already there
replaces the earlier one where it stood. A case can so restate a shelf
it was given, its name or what is on it, without moving its tab. A
shelf may be `manualOnly`: what is on it is laid out with no amount one
tap away (`compile.ts` cuts the layout's `presets` and nothing else: the
medication's entry, the pack and what a rule reads are what they were),
and a shelf so marked stays so when a case restates it. The standard
tray's five shelves are marked. Within
one file a shelf is written once: two of one id in the same list are
refused. `case/case.test.ts` holds each of these, the store included.

A bag, like a syringe, may offer no amount one tap away (`presets: []`):
the stepper is then the only way to one. It may carry a `strength`, a
few words a station shows on its tile in place of "bag". Neither is read
by anything but the screen: what is given from a bag is a volume, and
`fluid` and `total` criteria count it as they did.

What is given one container at a time is `counted`: a tablet, a vial as
it comes, a unit of blood, a premixed bag given whole. It is the third
container a medication can have, beside a syringe and a bag, and a
medication is in one of the three. Its unit is a mass or units, never a
volume; its `step` is what one container holds, so one press of the
stepper is one of them; and it may carry a `strength`, a few words for
what one container is, which a station shows on its tile. To the pack it
is a drug given: `give`, `giveClass` and `total` find it, and `fluid` on
it is refused when the case is compiled, since a bolus of it could never
happen. Its formulary entry carries `counted: true`, read for one thing:
the log writes one of something counted in units as "1 unit". No other
entry carries the flag, so every other log line, "1 units" included, is
what it was, and a record made before anything could be counted replays
to the same lines. A station is sent what is counted as a list of its
own (`counted` in the view), absent for a case that has none, and never
among the drugs or the fluids: a page older than the list drops it and
draws the rest, where a counted thing among the fluids would make that
page refuse the whole view (`case/view.ts`).

A syringe may carry a `marking`, `stripes` or `bar`: how a station draws
its label besides its colour. It goes into the layout and the view with
the rest of the syringe and into nothing of the pack, so no rule can read
it, it is in no log, and a record replays the same with it or without.
The compiler refuses any other word. A station's own reading of a view is
more forgiving on purpose (`case/view.ts`): a marking it does not know is
read as none, so a page older than its host still draws the tray.

`compileCase(file, scenario, options)` turns a case file into a raw pack
and a layout; `loadCase` parses both and checks the one against the
other; `learnerView` is what a learner station is sent to draw itself.
`assembleCase` writes a case out whole, for an editor, and `author.ts` is
the rest of what an editor needs with no screen in it: what a library item
brings, a criterion in plain words, the simple criteria a case offers, the
edits an author makes, and whether the case still stands after each. `tooMuch` refuses
a file that is too deep or too large before it is read.

`host.ts` is whose library a case is written against: the library, the
host's own kinds of patient and paces, and (where a host has them) its own
listing of what an author can pick and its own check of whether a case
stands. The editor's learner-station form
(`src/components/editor/LearnerStationForm.tsx`) reads a library only
through a host, so a page with a library of its own mounts the same form
and hands it that library. `OPEN_HOST` (`builtin.ts`) is this app's: the
built-in library on the scripted patient. A host can name a standard tray
(`standardTray`: library items a new case's station starts with), which
the form puts on or takes off as a whole (`withStandardTray`,
`withoutStandardTray`); this app's is `STATION_TRAY`.

Nothing a case is made of is kept here. The library of items a case can
`use` (a medication, the machine, a set of steps or findings, a problem
with what counts as managing it), the kinds of patient besides the
scripted one, and the paces a case can name are all the host's, passed
in through `options`. The format has no defaults for a strength, an
amount, a range or a criterion: each is the case's own and is reviewed
with it. The tests' library and case are made up, and say so.

The view holds names, units and ranges, the patient's name, age and
weight, and the case's opening for learners when it has one (each line,
with the name of whoever says it). Where the case names shelves it also
holds them: each shelf's name, and the ids of what is on it, which are
ids the view already has. Where the case gives a bag or something
counted a strength it holds that too, as written, and where it gives a
syringe a marking, that one word. It does not hold the scenario's title,
which names the problem the learners are there to find, or its `scene`.
`learnerViewSchema` drops any other key, so a host that parses what it is
about to send cannot send more.

## What it holds to

1. **Deterministic.** No `Date`, `Math.random`, timers, network or browser
   APIs outside tests. Time moves only in `BrainSession.step` (the host
   gives the time that has passed) and `stepOne` (exactly one step, for a
   caller that counts them: time given a tenth of a second at a go does
   not add up exactly over a long run, so whatever puts a session back a
   step at a time uses this, and asks it whether the clock is held). The same
   pack and the same input log reproduce the same archive, byte for byte;
   the tests check this, including under uneven frame times. Like the
   engine, this folder stays framework-free and runs in Node.
   A host can use the same guarantee to survive a reload: `inputs()` is
   everything accepted so far, and `replay` puts it back into a fresh
   session (the faculty controller does this, `src/lib/store/rulesRun.ts`).
   A session saved by the controller keeps its inputs (`ArchivedSession.replay`),
   and `replayArchive.ts` runs a saved session again and says whether it
   comes out the same, which part differs, or why it cannot be run here.
2. **One authority.** A host shows what the session says and reports what
   the learner did. It never decides an outcome. A learner's action is
   untrusted input: parsed in `protocol/`, dropped if it does not fit, and
   refused with a reason if it names something the pack does not have.
3. **An instructor's input is an input too.** It goes in through
   `override`, is carried out by the session, is written in the session
   log as the instructor's, and is kept in the input log, so a session an
   instructor steered still replays. `post` never accepts one; a host
   checks that the sender may overrule before it calls `override`.
   An instructor's mark stands (`mark_action`): while it does, the rules
   neither mark that action nor hint at it, nor fire the event its window
   opens with. They do keep judging it, quietly: what the learners do is
   counted when they do it, and a verdict is kept when one is reached.
   A mark is taken back with `clear_mark`. If it was the instructor's own
   and the rules had not handed over a verdict for the action, the rules
   carry on. If the window opened under the mark, the event it opens with
   is fired then, even when the learners have already done the action;
   after it, a verdict reached under the mark is handed over, once. Hints
   that fell due under the mark are not said late. If it was the
   rules' own mark, or the rules had judged the action before the
   instructor marked it, the action stays unmarked and is the
   instructor's for the rest of the session (`judged` says which it will
   be). The rules never judge an action afresh from the moment a mark is
   cleared: that would count a step done after its deadline. A clearing
   is refused for an action that is not marked, and while the clock is
   not running it is carried out at once.
4. **The faculty controller's controls are a closed list** (`command`),
   one for each write method of `src/lib/store/controllerStore.ts`. A test
   holds the two together: a control the store gains fails the type check
   until it has a command or a stated reason not to. `return_to_start`
   is one of them: the engine's own return to the scenario's baseline,
   which leaves the clock, the phase, the marks and what has fired, and
   drops a change still on its way from an event fired by hand or by the
   rules. Changes on the scenario's own timeline stay, the later changes
   of a timed event that has already fired included. The rules go on
   reading the numbers after it and answering what the learners do; a
   rule that fires once does not fire again. The capnogram's shape goes
   back to the start's with the rest, the one the session draws for a
   tube in the esophagus included, while the tube stays where it is.
5. **How much the rules decide is an input** (`set_rules`): automatic,
   suggest (each decision waits to be accepted or passed over) or manual.
   **The rules stop when the case has ended, and it has ended only when
   an ending is carried out.** Automatic: at once, as an ending's "when"
   holds. Suggest: the ending is offered and the rules go on until it is
   accepted; passed over, it is not offered again and is not carried out
   later under automatic, while the case's other endings still are.
   Manual: nothing is offered and the rules go on.

   | Level | An ending's "when" holds | After that |
   | --- | --- | --- |
   | automatic | the case ends at once | nothing more is judged |
   | suggest | it is offered, once | the rules go on until it is accepted; passed over, it is gone for the run |
   | manual | nothing is offered | the rules go on |

   What the learners did before an ending was accepted, and no step had
   looked at, is judged as the case ends. Endings are told apart
   by their place in the case's list (`Suggested.at`), so two under one
   word have a count of seconds, an offer and a passing over each.
   **Not yet what a new run does.** A run on the controller still begins
   under the old rule (`NEW_RUNS` in `store/rulesRun.ts`): an app built
   before `endings` was known refuses a record that carries it, so every
   reader learns the word before any run writes it. A session made
   directly (`new BrainSession`) with no rule named is under the new one.
   A session that ran before this (2026-12) stopped its rules the moment
   an ending's "when" held and told endings apart by their word. Its
   inputs give its record only under that rule, so the rule a run began
   under is fixed for it and goes with it: `BrainOptions.endings`,
   `RunPlace.endings` and `KeptRun.endings` for a run put back or moved,
   `SessionReplay.endings` in its record. `carried` is written by every
   run that began under the new rule; absent means the old one, and
   nothing adds it to a record afterwards (`endingCarried.test.ts`,
   `controllerStore.endings.test.ts`, and `testkit/endingBefore.json`,
   which the old code wrote and must not be made again).
6. **The patient is a plug-in.** The session knows it only through
   `Patient` and `PatientKind`. The scripted patient here computes nothing:
   the vitals are the scenario's baseline and what its authored events
   ramp them to. A host may offer other kinds to `parsePack`. A kind
   declares the vitals it computes; a command that would write one is
   refused, and an instructor who wants that number elsewhere holds it
   (`hold_vital`) until it is released. `return_to_start` is refused for
   a kind that declares any number, and for any patient from the first
   step on which it writes anything to the monitor (a number, a machine
   reading, a rhythm, a shape): the baseline would be written over on the
   next step. `returnsToStart` says which, on the session and on the
   store, and the controller offers the control by it. The faculty controller's store
   gives a host what that patient reports of itself and the numbers being
   held (`patient`), takes something to tell it (`signalPatient`, the
   `signal` action), and lets a held number go (`releaseVital`). No
   screen of the app draws them: its own cases run the scripted patient.
   A host can also keep a run's learner stations to its own machine
   (`stationsHere`): the line then runs over no server, whatever is
   configured, and a reload does not change that. It can keep the run's
   monitor to its own machine's displays the same way (`displaysHere`);
   with both, a run sends nothing over the network, which is how a solo
   run (`src/app/solo`) is hosted.
7. **Scoring and the record are the engine's.** Marks go through
   `engine.markAction`, and a mark taken back through
   `engine.clearActionMark`, which writes the log line for it; the
   archive is an `ArchivedSession` scored by `scoreSession`. Coaching
   cues never enter the snapshot.
8. **No clinical numbers here.** A scripted pack's clinical content is its
   scenario's own reviewed events and text. Timing windows and coaching
   text are teaching decisions that belong to whoever reviews a pack.
9. **How much a session coaches is fixed when it is built** (`mode`):
   `guided` shows every hint, `practice` only the last, `exam` none (a
   hint can also be for one situation only, its own `when`), and
   a rule or a reaction can be for some of the three only. The faculty
   controller's store takes it with the case (`practice` when it is not
   said), brings a reloaded run back at the level it ran at, and writes
   it in the record's `replay`, because the inputs give the same record
   only under it. The controller offers the choice before the start, and
   only for a case it changes anything in (`coaches`).

## What a host must do for a learner's device

The session hands a host everything, including the marks and a log that
says what was right. What a learner's device may be sent is the host's to
filter: names, units and ranges, the strength of a bag or of something
counted one at a time, a syringe's marking, the shelves the tray is laid
out in, and the case's opening for learners,
never the rules, the marks or the vitals (CLAUDE.md, invariant 3). `openWindows()`, `suggestions()`, `heldVitals()`,
`facts()` and the `suggested` output are for an instructor's screen only.

## Running the tests

```bash
npx vitest run src/lib/rules
```
