# Faculty guide — running a simulation session

> ⚠️ **For simulation and education only. Not a medical device. Never use for clinical care.**

This guide walks through a complete lab session: setting up the room, connecting
the student display, driving the scenario, assessing learners, and running the
debrief. It covers how the software works — clinical content (drug doses,
treatment sequences) comes from the scenarios themselves, which are reviewed
teaching material.

> **First time here?** The home page's **Try the guided demo →** link opens
> the demo case with a short coach-mark walkthrough of the whole loop —
> connect, start, pace events, drive vitals, mark actions, end into the
> debrief. Skippable at any step (Esc works). To replay it, enter through
> the same **Try the guided demo** link — the controller's top bar then
> shows a **↻ Restart tour** button instead of reopening the tour.

## 1. Lab setup at a glance

Capno has two live views:

- **Faculty controller** — your screen. Runs the simulation, shows the vitals
  sliders and the case flow (events with their learner actions). Students
  should not see it.
- **Student display** — the patient monitor, on a projector, wall display, or
  iPad. It only *shows* what you drive; students can't change anything from it.

Two ways to connect them:

| Setup | How | Requirements |
| --- | --- | --- |
| **One machine** (laptop + projector) | Open the controller in one window and the student display in a second window dragged to the projector. | Nothing — works fully offline. Both windows must be the **same browser** on the **same machine** (different browsers, profiles, or incognito windows will not sync). |
| **Separate devices** (iPad controller → projector PC) | Each device opens its own view; they sync over the network using the session code. | The installation must have Supabase configured — see [DEPLOYMENT.md](DEPLOYMENT.md). |

**Faculty PIN:** if your installation sets `NEXT_PUBLIC_FACULTY_PIN`, the
scenario library, controller, and debrief pages show a "Faculty access" screen
first. Enter the PIN once per browser session and press **Unlock**. This is an
advisory gate to keep students from casually opening the controller on a shared
lab machine — it is *not* security or authentication. If your installation has
institution accounts (below), signing in as faculty bypasses the PIN entirely —
the PIN screen offers an "or sign in with your institution account →" link.

## 1b. Institution accounts (optional)

Installations with a Supabase backend support real sign-in at **/account**
(email and password; accounts are created by your program administrator — see
[DEPLOYMENT.md](DEPLOYMENT.md)). Signing in with a **faculty** or **admin**
account:

- unlocks all faculty views (no PIN needed),
- syncs your saved scenarios to the institution-wide library (other faculty
  see them, and you see theirs), and
- pushes ended sessions to a shared **Institution archive** readable from any
  device you sign in on.

Everything still works offline: saves always land on the device first, and
cloud pushes queue up and send automatically when you're back online. An
account with the default *student* role can sign in but gets no faculty
permissions — the account page says so and everything stays device-local.

## 2. Before the session

1. From the home page, open **Case Library**.
2. Filter by topic or difficulty if the list is long. Each card shows the
   summary, difficulty, topics, and estimated duration.
3. Click **Objectives & setup ▼** on a card to review the learning objectives
   and the room-setup checklist (equipment, briefing notes) before learners
   arrive.
4. Press **▶ Run** to open the controller for that scenario.

The controller loads with the scenario at baseline, **not yet running** — you
have time to connect the student display and brief the room. While a session
is open on the controller it keeps the device's screen awake, as the student
display does, so a tablet does not dim or lock in the middle of a case. Once
the session has ended the device sleeps as it usually would. (A browser
without the screen wake lock keeps its usual sleep behaviour throughout.)

## 3. Connecting the student display

1. The controller shows a 4-character **Session code** in the top bar.
2. On the student device/window, open **Student Display** (`/student`), type
   the code, and press **Join session**. The code is case-insensitive; the
   alphabet avoids confusable characters (no O/0, I/1/L).
3. The monitor appears immediately, mirroring your controller's live preview.

Tips and pitfalls:

- If nothing answers the join within about 8 seconds, the student view changes
  from "Waiting for session" to a **"No controller responded"** screen with a
  **Retry** button. Check the code, and: on one machine, that both windows are
  the same browser profile; across devices, that Supabase is configured on
  both ends. The controller page must be open.
- **Leaving or reloading the controller page ends the session and generates a
  new code** — students will need to rejoin with the new one.
- Monitor sound on the student display is **on by default**: joining with the
  code starts the pulse tone and alarm sounds. A display opened from a join
  link (or reloaded) shows **🔈 tap for sound** until someone taps or presses
  a key — browsers will not play audio before that. The speaker button cycles
  full → low → off, and the choice is remembered on that device.
- **Optional patient pre-brief.** Tick **Show the patient pre-brief until
  Start** in the **Set up** tab (open until you start) and displays show the patient until
  you start: name, age, weight, ASA class, allergies, history, medications,
  airway exam and plan — never the scenario title, objectives or events. The
  monitor takes over the moment you start. It is **off by default**, because
  learners see the patient block exactly as the scenario author wrote it and
  some scenarios keep faculty notes there: read the patient card first. The
  choice carries over to your next session on that page.
- Sound on your own **live monitor preview** is off by default, so the room
  does not hear two monitors. Its speaker button works the same way and is
  remembered separately.
- **Alarm sounds follow priority.** A critical alarm is a repeating burst of
  ten quick, high pulses; a warning is three slower, lower pulses repeated
  less often. Warnings were silent before. The monitor's **🔕 Silence** key
  quiets the alarms sounding now; **pause all alarms** above the preview
  stops every alarm sound until you switch it back (§5).
- **Several screens.** The student monitor has three screens: **Vitals**,
  **Vent / airway** and **Extras** (results). Each tab has a ⧉ button that opens
  that screen in a new window, or open `/student?code=CODE&view=vent` (or
  `vitals`, `extras`) directly on another device. Drag each window to its screen
  and make it fullscreen. Only the Vitals screen plays sound, so the room hears
  one pulse tone. While a Vent / airway screen is open anywhere in the session,
  Vitals screens hide their machine-reading tiles; the **Vent tiles** button on
  a Vitals screen overrides that (shown / hidden / auto).
- **Results (blood gases, labs).** The run screen's **Patient** tab has
  them under the patient's chart. Cases can come with prepared results
  (the MH case has its blood gas): **Send** puts one on the student display's
  Extras screen, timed now, and **Send again** is a repeat draw. **Type a
  result…** sends one you write during the session (a name, then rows of
  measure, value, unit and an optional low / high / critical mark).
  **Withdraw** takes one off the displays if it went out by mistake. Displays
  not showing Extras get a "New result" button, and every send is in the log
  and the debrief timeline. An event can also send results when it fires;
  authors set that in the case editor (Progression → Results for learners).
- For a clean projector image, put the browser in fullscreen (F11, or ⌃⌘F on
  Mac) or install Capno as a PWA (see [DEPLOYMENT.md](DEPLOYMENT.md)).

## 4. Running the session

The top bar keeps what is used all the time: the code, Start/Pause, a menu
(**⋯**) and End. What is set once per run is in the panel's **Set up**
tab: connecting the display (the code, **Copy join
link**, **Open display ↗**), the pre-brief, the case's rules and the learner
station, the solo-run link, and what this run is set to. Set up is the tab
that is open before you start; from Start on, Run is, and Set up stays
one tap away (the station's link and the display's join link stay there for
the whole run).

- The **Code** chip includes small sync dots: **Local** (same-device
  windows) is effectively always green; a **Cloud** dot appears only on
  Supabase installations — green means other devices receive live vitals,
  orange is connecting, red means cross-device displays may be stale.
- **▶ Start** begins the clock; it becomes **⏸ Pause** / **▶ Resume**. Next to
  the clock, a countdown shows time remaining against the scenario's slot
  budget (orange in the final stretch, red once over).
- The **⋯** menu holds what is used now and then:
  - **Copy the session code** and **Copy the display's join link**.
  - **Auto events: off/on** — off (the default) means nothing fires on its
    own; you press every event. On restores the scenario's authored
    auto-fire timeline. Flipping it mid-run is safe: past-due events never
    retro-fire.
  - **+1 min / +5 min** skip uneventful scenario time — vitals ramps,
    scheduled events, and the clock all jump forward together. They are
    offered only while **Auto events** is on and the session has started; in
    a fully manual session you pace every beat yourself.
  - **↺ Reset** discards this attempt and starts the case again. Press it
    and the menu says what is lost; **Discard attempt and restart** does
    it. Everything of the attempt goes: the learner's name, ratings, marks,
    notes (and what was half written), results sent, lines ticked, events
    you added during it, and nothing of it is saved as a record. What you
    set up stays: the session code (displays stay joined), Auto events, the
    pre-brief, learners' alarm setup, and how you like the screen. A record
    already saved is never touched. (On a run with a case's rules on there
    is no Reset.)
- **■ End session** (with a "Confirm end → debrief" step) archives the session
  and opens the debrief report. **End session is how an attempt is kept**:
  to move on to the next learner, end, debrief, then **Run next student**.

Keyboard: **Space** starts/pauses, **N** fires the next event, **/** jumps to
the Flow filter (on a case with a script it opens the event list first). Keys
are ignored while you're typing in any field or a confirmation dialog is open.
N and / keep working after you click a button or drag a slider; Space pressed
on a focused button presses that button. A row of tabs is one stop for the Tab
key: the left and right arrow keys move along it, and Home and End go to its
ends.

**The screen.** The live monitor is on the left, with a box under it for a
faculty note (type an observation and press **Add**). Beside it is one
panel with one row of tabs, the same at every size:

- **Run**: the case. From the start it opens on **Now**: what happened
  last, what the learners should be doing, with the marks, and the next few
  events. **All events** is the Flow panel, the whole case in order, and a
  case with a script has **Script** too (the run sheet, phase by phase).
  Before the start the script, or the events where there is none, is open
  for reading the case through. See §6.
- **Say now**: on a case that gives people in the room lines (a surgeon, a
  nurse), a line that is due stands over the next event, whichever tab is
  open, with who says it. Say it aloud and press **✓ Said**. If more are
  due they follow one at a time, oldest first; the same words due more than
  once are said once. A press in the instant a line appears does not count,
  so a line is not ticked before it is seen. What you ticked stays ticked
  if the page is reloaded, and the next learner starts with none. A learner
  station shows the same line by itself, and a display never does. The line
  is in the log either way.
- **Controls**: the sliders, then rhythm and CO₂ waveform, then the monitor
  setup (machine readings, agent, alarm limits, twitch monitor, V5 lead).
  Everything after the sliders is folded into groups, each showing what it
  is set to — see §5.
- **Learners**, on a run that takes a learner station: what you enter for
  the learners (see *Running a case by its rules*).
- **Patient**: the patient's background (the chart), and the **Results** to
  send to the displays.
- **Record**: the **Log** (everything as it happens, newest first), the
  **Notes** you have written, and the case's **Rating scale** when it has
  one.
- **Set up**: as above.

**The next event stays in view.** Once the case has started, a bar under
the panel names the next event and when it is due, with **Fire** beside it,
whichever tab is open. **N** does the same. Once the case's last event has
fired, nothing is next: an earlier event you passed over (an optional
complication, say) does not come back under **Fire** or **N**. The bar says
how many have not fired, and **Review** opens the event list at the first of
them without firing anything. On a case with a rating scale
the bar also has **Rate**: one tap opens the scale, and the same button
then takes you back to where you were. In a window where the page scrolls,
the bar stays at the foot of the window.

On a wide screen (1440 px or more) the Controls are a column of their own on
the right, so the sliders stay in view whatever tab is open, and the row has
one tab fewer. A tab you leave keeps what you had typed or opened on it.

In any window at least 1024 px wide and 640 px tall (a laptop, a desktop,
an iPad on its side) the controller fits the window: nothing scrolls off
screen, the monitor stays where it is, and the open tab (and the
Controls' column) scrolls on its own. The live monitor is scaled down to
the height it has, as one picture, so the whole of it stays in view
however many rows it has (an arterial line, V5, machine readings and a
twitch monitor each add one); every reading is there, smaller. It is not
made smaller than 60%: past that, its column scrolls. In a smaller window
the page scrolls instead; held upright, a tablet shows the monitor, then
the panel, down one column.

- **Live monitor (what students see)**: an exact preview of the student
  display, with a **pause all alarms** toggle that stops alarm sound and
  flashing on every connected display until you switch it back.
- **Phase of care**: the command bar lists the scenario's phases with
  the current one highlighted. Press **Next phase →** (or any phase, to jump
  or step back) when the case moves on — phases never advance on their own.
  The timer beside them is time in the current phase, shown against the
  phase's target when the scenario sets one. Each change is logged, which is
  what puts phase markers in the debrief timeline.
- **Pace**: beside the session clock, a badge counts down the time left in
  the lab slot (the scenario's time budget, or its estimated run time when no
  budget is set) and turns to "+m:ss over" once you pass it. It is a display
  only — nothing fires or stops because of it.

**What the controller remembers.** Three choices carry over to your next
run in the same browser on the same device. The **ramp** on the Controls is
kept whenever you change it, and so is which of their **folded groups** you
keep open (before the start too). **Critical only** is kept as you last set
it with its own toggle after pressing Start: a case you have just opened is
laid out for reading it through (every action shown) until you press Start,
and what you switch before then is not remembered. Neither is what you
switch between **↺ Reset** and the next Start; Reset leaves Critical only as
you had it. The "non-critical actions hidden — show them" link under the
Flow is a look and not a choice, and shows them for the run in hand only.
Which tab of the panel is open is not kept either: Set up opens before the
start, and Run from it. Nothing about a case or a session is kept this way.
Another browser or device starts from the usual layout.

### Running a case by its rules (optional)

A scenario can ship with rules: what counts as each expected action, and
what sets off each event. *General Anesthesia Induction with
Post-Induction Hypotension* is the first. For such a scenario the
**Set up** tab has **The case's rules**: **Off**, **Suggest** or
**Automatic**, chosen before you start. It is **Off** unless you choose
otherwise, and Off is the controller exactly as described in this guide.
Once they are on, **The rules** at the top of the Set up tab sets how much
they do (and **Turn off**, before the start, turns them off again).
Turning them on or off keeps what you have set up, and asks before it
would lose any of it.

- **Automatic**: the case fires events, marks actions and moves the phase
  by its rules. You can overrule any of it.
- **Suggest**: each of those waits as a chip over the panel's tabs, with
  **Accept** and **Pass over**, whichever tab is open.
- **Manual** (on **The rules** in the Set up tab): the rules decide
  nothing.

With rules on, everything you do on the controller is written in the log
under "Instructor override", and the session keeps a record of every
input: what the learners entered at the station and what you did on the
controller, each with its moment. That record is saved with the debrief
on this device, travels in the session's JSON export, and goes to the
institution archive where its database has the column for it (migration
`0006`, see [DEPLOYMENT.md](DEPLOYMENT.md)). From it the session can be run
again exactly. The record keeps its inputs and its vitals history
for as long as it is on the device. Reset is not
available with rules on; the controller says so if you press it. Skipping
ahead and letting learners set the alarms from their display are not
offered.

Tap the status a row already has to clear it. If the mark was yours, the
rules carry on with that action: they went on judging while your mark
stood, and a verdict they reached meanwhile is applied now. If the mark
was the rules', or the rules had judged the action before you marked it,
the action is left unmarked and is yours for the rest of the run: mark it
yourself, here or at the debrief. The controller says so in a line when
you clear such a mark, and the log keeps the clearing ("mark cleared",
with the mark it had). An action still unmarked at the end counts as
missed. Missed and incorrect both earn nothing, so clearing an
"incorrect" and leaving the action unmarked changes the word in the
debrief and not the score. Clearing does not start the case or let a held
clock run.

**Return to start values** (on the Controls) takes the numbers, the
rhythm and the machine readings back to where the case started, over the
ramp you have chosen. The clock, the phase, the marks and what the
learners have given and set stay. Changes still on their way from an
event that you or the rules fired are dropped; with **Auto events** on,
the scenario's timed events still come at their times, and so do the
later changes of one that has already fired. The rules go on reading the
numbers, may move the case on, and still answer what the learners do; an
event they fire only once does not come again by itself, so to bring a
problem back, fire its event yourself. It is not offered for a patient
that computes its own numbers.

**Coaching.** When a case's rules carry hints for learners, the panel
also has **Coaching**: **Guided** (a learner station shows every hint as
it comes due), **Practice** (only the last-resort hints; this is what a
run uses when nothing is chosen) or **Exam** (no hints). It is set for
the whole run, so choose it before you start. The cases that ship with
the app have no hints, so the choice does not appear for them.

**The learner station.** With rules on, the panel also has **Learner
station**: **Open station** opens it in a new window, and **Copy station
link** copies its link. The station is where learners enter what they do:
they give the drugs from a tray (each drawn up on a syringe graded in
mL), set the machine's controls (the gas flows are flowmeter tubes, the
rest dials; a setting counts once it has been still for a second), report
each step, look things up in the chart, and say what they see ("The problem
is", "It could be", "Reassessed"). The case marks and answers from that,
by its rules. A press is held for two seconds with **Undo** before it
counts. What the case says back (the answer to something looked up, a
line from someone in the room, a press that came to nothing, a hint)
stays on the station in the order it was said, each line with its time:
the list scrolls, and the newest line is at its end. A learner who has
scrolled back to read is not pulled away when a line arrives: **New line
below** takes them to it. The station shows no vital signs, marks or
score: the monitor is the student display's, and the marks are yours.

A case can lay the tray out in **shelves**. The tray then has a row of
tabs, one for each shelf, and a last tab, **Other**, for anything the
case put on none. Every tab is on the screen: when the names do not fit
on one line, the tabs take a second. An infusion a shelf lists is a dial
in that shelf's tab, beside the drugs, instead of with the machine. A
long shelf scrolls inside its tab, so the amount and **Give** stay in
view. Nothing is picked until a learner taps a drug, and changing tab
puts away what was picked: the drug being dosed is always one they can
see. The cases that ship with the app have no shelves, and their tray is
one list as before. For a case of your own the shelves are written in
the case file (section 9, **Learner station**) as `shelves`.

The library has a **standard tray** a case of your own can use: five
shelves, **Standard**, **Emergency**, **Other**, **Fluids** and
**Pumps**, with drugs, two tablets, bags of fluid, blood and infusions
on them. In the
editor's **Learner station** step a new case's rules start with it, and
the **Standard tray** card puts it on or takes it off as a whole (the
five shelves are also listed under **From the library**, "Standard tray
1 of 5" to "5 of 5", where one can be taken out by itself). A syringe's tile
reads its strength: the one its label supplies it in, or the one a
bundled scenario draws it up in. A bag's tile reads what its label says
it holds, or the one word "bag". Some things are counted one at a time
with − and +: a vial of dantrolene or of hydrocortisone, the bag of
magnesium sulfate, a tablet of aspirin or of misoprostol, a unit of red
blood cells, plasma or platelets. Each tile reads what one of them is
("20 mg vial + 60 mL sterile water", "325 mg tablet", "1 unit"), and
the amount is read and logged in micrograms, milligrams, grams or units. A shelf too long for the screen scrolls,
and says "More below" across its foot until its end is in view. A
syringe's label has the colour of its drug's class; a drug that reverses
another (naloxone, sugammadex) has a striped label, and epinephrine and
succinylcholine have their names on a black bar. Nothing on the standard
tray has an amount one tap away: every amount is set with − and +. (The
bundled induction case, which has its own six and not this tray, still
offers its own.)
Nothing on the tray does anything to the patient or earns a mark by
itself: giving a drug is recorded, and what it does in your case is for
your case's rules or for you. Where every strength comes from, and which
class each drug is in, is in
[curriculum.md](curriculum.md#clinical-sources-for-the-standard-tray).

A case can come with an **opening**: a few lines for the learners to read
before the start (where they are, what they are handed), each under the
name of whoever says it. While the station waits to start it shows the
opening above its panels; once the case is running, **Opening** by the
station's clock opens it again. The start card of the room screen and of
a solo run show it too. The cases that ship with the app have none. For
a case of your own it is written in the case file (section 9, **Learner
station**)
as `opening`, and it is sent to the learners' screen as written, so put
nothing in it that is for you alone. What you read aloud yourself is the
scenario's scene, which stays on your screen.

With the cloud realtime backend configured (the same condition as a
student display on another device, section 3), the station can be on any
device: send it the link, or press **QR code** and point the device's
camera at it. Without the backend the station works in another window of
the same browser, on the same machine (a second screen or a touch screen
attached to it). Its link carries this run's key:
anyone with the link can enter actions into this run, so give it to the
learners' screen only. Choosing a rules level again before the start makes
a new key, and the old link stops working.

**Entering for the learners: the Learners tab.** On a run that takes a
learner station, the run screen's panel has one more tab: **Learners**.
It is the same tray, machine,
steps and checks the station has, for you to enter what the learners do
when they have no station, or say it aloud instead of pressing it ("100
of phenylephrine"), or do it with their hands. What you enter there counts
as theirs: the rules judge it and the patient answers exactly as they
would a press at a station, with the same two seconds and **Undo** before
it counts, and what the case says back is shown there too. In the record
it stands as the learners' action, entered by you (an action said aloud or
seen done, not pressed), so a debrief can tell the two apart. It works
beside a station, not instead of one: the learners' station carries on
as before, and nothing you enter is shown on it except what the case says
back. It needs no network and no second window.

**Last entry**, over the tray, is the latest thing the learners did. Under
the tray, **What the learners did** lists each entry once, newest first,
with its time and where it came from: **Station 1** (numbered in the
order they first enter something) or **Entered by instructor**. It has only
what the learners did: a mark you make, an event you fire or a vital you
change is not in it. The log in **Record** and the debrief's timeline show
the same entries with the same time and source. The time is when the entry
counted, after the two seconds for **Undo**; one made while the clock is
paused is listed when it runs again. If a station loses its connection or
is reloaded, or this page is, nothing is listed twice. The same drug given
twice is two entries.

**The last entry, as you end the session.** The clock stops as you confirm
the end, and the learners can begin nothing new. An entry still inside its
two seconds of **Undo** is waited for: it is in the record and judged where
the case has rules, or it is not there if it was taken back. With nothing
under way there is no wait. If an entry does not arrive, because the station
lost its connection for example, a notice under the session controls says
whose it is and when it was begun. **End without it** makes the record with
a note that the entry is missing; **Back to the case** lets the session run
on. If the entry arrives meanwhile, the session ends by itself with it. The
station never says that such an entry was sent: it asks the learner to tell
you. An entry that comes only after the end is not in the record; you and
the learner are both told. A case that ends by its own rules waits for the
last entry the same way, and reloading this page does not take the end back.
One thing it cannot know of: an entry begun at a station that had already
lost its connection. The station shows it as waiting to send. An entry that
is waiting says neither that the action was done nor that it was left out:
ask the learner before you judge that action.

A station's window that is copied (a duplicated tab) is a station of its
own, with its own number in the list.

**A learner station on a case without rules.** Every scenario without rules
offers a **Learner station** too, in **Set up**, before you press Start. It
is off unless you turn it on. Turn on the station before Start; once it is on,
learners can open its link before the start or at any time during the run.
Turning it on or off keeps what you have set up: notes, learners' names,
sliders, alarm limits, results and events you added, also when the page was
reloaded in between. Where something cannot be kept (an alarm a learner changed
at the display), it names it and asks: **Cancel** changes nothing, **Restart
setup** goes ahead without it. The
station then has the standard tray (five shelves of drugs, fluids and
infusions) and **Call for help**, and no machine and no steps. What the
learners give is written in the log once, with its time, and is in the
debrief's timeline under **Learners**. Nothing on the
monitor changes because of it and no action is marked: you run the case and
mark it, as always. The **Learners** tab is there as well, for what they say
aloud. On such a run **Reset**, skipping ahead and learners' alarm setup are
not available, so to start again, end the session and open a new one. The
room screen and a solo run still need a case with rules.

**If the controller's page is reloaded.** A run with rules on, or with a
learner station, comes back
where it stood: the same session code, the same station link, the same
marks and events, with a line over the case flow saying so and a note in the
record. The clock does not run while the page is away. The learner station
and the student display carry on by themselves. This works in the same
browser tab only (a reload, or leaving the page and coming back to this
scenario): closing the tab ends it, and a scenario edited since starts
afresh. **Run next student**, or opening another scenario in that tab, asks
first: save the unfinished session in Debriefs and start a new one, or go
back to it. A run with neither is still lost by
a reload, as before. A learner station that is reloaded also comes back,
and sends again anything it had not got through. If the browser has no room
left to keep the session up to date, a red line beside **End session** says
from what time on a reload would lose what is done; ending the session saves
all of it. A run that did come back without its last part says so in its
record: the debrief is headed **This record is incomplete**, and an action
with no mark reads **not recorded**, not missed, until you set it.

If a change on the rating scale cannot be kept either, a red line under the
scale says so. Reloaded then, that rating is empty, not what it was before
the change, and the line says that something may have been lost: check the
scale before you end the session.

**If the controller's tab is duplicated.** A run that comes back after a
reload is run by one page at a time, and so is one on the room screen. The
duplicate says that the session is open on another page, and records
nothing. **Move it here** takes the session over with everything done so
far: marks, notes, ratings, ticked lines and the same learner station. The
other page stops, and can take it back the same way. If the first page has
been closed meanwhile, the duplicate says at what time its own copy stands,
and goes on from there only if you choose to. Once you
have pressed **End session**, it finishes on that page and cannot be moved,
also while it waits for a learner's last entry. A session
whose scenario was edited after it began, or a page left from before an
update of the app, cannot be moved: the page says so, and the session goes on
where it was. This needs a page opened over HTTPS (or on the computer itself).

**With nobody at the controls: the room screen.** A case with rules can
run by itself, for practice without an instructor. With rules on, **Hand
this run to the room screen** in the panel opens the room screen with the
same session, the same code and the same station link (or open
`/room/<case id>` yourself for a new one). The room screen is this
device's page: it hosts the case, shows the monitor, and runs the rules
by themselves. Open the learner station from it, press **Start the
case**, and leave the page open on the room's screen. The case ends at
its own end, or with **End** on the screen. It shows what a student
display shows and no more: not the case's name, not a mark. The record
is saved on this device, with every input, for you to debrief from
**Debriefs**. While the page is closed the case does not run; reloaded,
it comes back where it stood. A case without rules cannot run this way,
and the screen says so.

**One learner on their own device: the solo run.** For a case with rules
the panel also has **Solo run**: **Copy solo link** copies a link to send
to a learner, and **Open solo run** opens it here. The link opens
`/solo/<case id>`: one page with the monitor and a learner station on it
(side by side on a wide screen, the station beneath the monitor on a
narrow one), hosted by the learner's own browser with the rules running
by themselves. The learner presses **Start the case**, works it, and can
**Pause**, **End** and run it again. It needs no account, and once the
page has loaded it needs no network: nothing of the run is sent anywhere.

It is practice, not an exam. The case, its rules and its marks are all in
the learner's browser, where a learner who looks can read them, and the
record of the run stays on the learner's device: nothing comes back to
you. The page is not behind the faculty PIN. A link opens a case the
learner's device has, which is the cases that come with the app; a case
saved in your browser opens only in your browser, and the panel says
which it is. When the case's rules carry hints, the link coaches at the
level chosen under **Coaching**.

Without a station, and with nothing entered under **Learners**, the rules
have almost nothing to act on: you still fire every event and mark every
action by hand, and the one thing the case does
by itself is end at its own length (15 minutes for this scenario; a chip
to accept under **Suggest**).
Every number in the rules comes from the scenario or a published source:
see [curriculum.md](curriculum.md#clinical-sources-for-a-scenarios-rules).

## 5. Driving vitals

The **Controls** (a tab of the panel, or a column of their own on a wide
screen) have a slider per parameter (HR, SBP/DBP, SpO₂, EtCO₂, RR,
Temp, and end-tidal agent — shown on the monitor under the agent's tag (SEV,
ISO or DES); the inspired concentration follows it, and anesthetic depth is
set by scenario events, not a slider). A slider commits when you release it, and
the value changes over the selected **ramp** speed — **Instant / 3 s / 10 s**
(3 s until you choose another; your choice is remembered on this device). A
short ramp keeps the change readable on the monitor without
stalling a timed session; Instant is for corrections.

Under the sliders stay the cuff line (**Cycle NIBP now**, **Place
A-line**) and, on a case with start values, **Return to start values**.
Everything after them is folded into seven groups: **Rhythm** (with pulse
and PVC frequency), **ECG complex**, **CO₂ waveform**, **Machine and agent**,
**Alarm limits**, **Twitch monitor** and **ECG leads**. Folded, a group
shows what it is set to in one line — "Sinus Tachycardia", "ST II −1.5 mm ·
T inverted", "count 2 at 4:10" — so the card reads the patient's state at a
glance and is short enough to keep the sliders in view. Press a group's
line to open or close it. The groups you keep open stay open in your next
run on this device; they all start folded.

In the **Rhythm** group the rhythms this case itself uses (the one it
starts in, then each one its events change to) come first, under **In this
case**; every other rhythm follows under **Other rhythms**.

**Rhythm** buttons switch the ECG: Sinus Rhythm, Sinus Bradycardia, Sinus
Tachycardia, Sinus with PVCs, Sinus with PACs, Atrial Fibrillation, Atrial
Flutter, SVT, Junctional Rhythm, First-degree AV Block, AV Block Mobitz I and
Mobitz II, Complete Heart Block, Ventricular Paced, Idioventricular Rhythm,
Ventricular Tachycardia, Torsades de Pointes, Ventricular Fibrillation, PEA,
Asystole. Three of them are slow by definition, so selecting one above its
range brings the heart rate down once: Junctional to 50, Complete Heart Block
to 45, Idioventricular to 35. Re-dial the rate afterwards for an accelerated
variant. In complete block the escape beats are narrow (junctional) unless
you set **QRS** to Wide (ventricular escape). Mobitz II is always drawn wide,
as it usually is in life.

**Pulse** is separate from the rhythm. **Absent** keeps the rhythm on the ECG
and takes the pulse away: that is PEA with any organized rhythm, or pulseless
VT. The pleth and arterial trace go flat, SpO₂ shows dashes, the pulse tone
stops and the cuff fails to read — but the heart rate still counts and the
only alarm is the oximeter's "SpO₂ NO PULSE", which is exactly how PEA is
missed. It does not move the pressures: dial those yourself. Pulse stays
absent when you change rhythm, so switch it back to **Present** for return of
circulation. VF, torsades and asystole never have a pulse; the PEA button
remains as a ready-made wide-complex PEA.

**ECG complex** controls change how each beat is drawn, whatever the rhythm:
**ST II** steps the ST segment in half-millimetre steps (negative is
depression, positive is elevation) and follows the selected ramp, so a 10 s
ramp lets it develop gradually; **T** (normal, peaked, flattened, inverted),
**QRS** (narrow, wide) and **QT** (normal, prolonged) switch at once. The
monitor prints the level as "ST II −2.0" under the heart rate. These are
display only — they change no numbers and raise no alarm, so learners have to
see them. They apply to the sinus rhythms, AF, SVT and the normal beats
around ectopics; in VT, VF, PEA and asystole they are not drawn and the
readout shows dashes.

**V5 lead.** Press **Add V5 lead** to put a second ECG trace under lead II on
every display (a scenario can also start with it). It has its own **ST V5**
stepper and readout, independent of lead II — so you can show ischemia in V5
that lead II misses, which is the usual case: lead II alone picks up only
about a third of intraoperative ischemia, V5 about three-quarters, and the
two together four-fifths (London et al., *Anesthesiology* 1988). T-wave, QRS
and QT settings apply to both leads.

**Machine readings.** Press **Show machine readings** to add three tiles to
every display — airway pressure (peak, with plateau and PEEP beneath), tidal
volume (with minute volume) and inspired oxygen — and steppers for each: tap
− or +, or type a number. A scenario can also start with them. They start
from values sized to the patient (tidal volume from predicted body weight,
PEEP 5, peak 18, plateau 16, oxygen 50% from 2 L/min of fresh gas) and follow
the selected ramp. They read only what you set: raising peak pressure does
not lower the saturation, so move the vitals that go with it.

**Oxygen and air flows.** Inspired oxygen is the one reading you do not set
directly: it follows the **O₂ flow** and **Air flow** steppers, as on the
machine. Turn the air off and the oxygen up and the reading climbs to 100% —
in about three minutes at 10 L/min, a quarter of an hour at 2 L/min, which is
the point of turning the flow up. The line under the steppers shows the
reading now and where it is heading. The Vent / airway screen shows the two
flowmeters. For a supply fault (a crossed pipeline, an empty cylinder) press
**Hold FiO₂**: an FiO₂ stepper appears, the reading goes where you put it
whatever the flowmeters say, and **Follow the flowmeters** ends the fault. A
scenario event that states an FiO₂ does the same thing.

A guide to which numbers to move:

- **Peak up, plateau unchanged** — airway resistance: bronchospasm, a kinked
  or plugged tube.
- **Peak and plateau both up** — a stiffer chest or lung: mainstem
  intubation, pneumothorax, atelectasis, pulmonary edema, pneumoperitoneum.
- **Peak near zero, tidal volume zero** — a disconnection (set EtCO₂ to 0 as
  well: the capnogram is the best monitor of one).
- **Inspired oxygen falling** — a failed or crossed oxygen supply; the
  saturation follows later. Hold the FiO₂ (above) so that turning the oxygen
  flow up does not fix it.

The machine alarms on airway pressure above 40 or below 8 cmH₂O, minute
volume under 3 or over 12 L/min, and inspired oxygen under 20%. Those are
the starting limits: select the Paw, VT or O₂ tile to change them or switch
that alarm off, as for any other number (see **Alarm setup, on the monitor**
below). They are the same in every patient category, so for a small child
lower the minute-volume limit — a neonate's sits well under 3 L/min.

**Twitch monitor.** Press **Attach twitch monitor** to add a TOF tile to every
display; a scenario can also start with one. You set the block — the
train-of-four **Count** (0–4), the **Ratio** when the count is 4, and the
post-tetanic count (**PTC**) when it is 0 — and the tile shows it the next
time the monitor stimulates, every 15 seconds, or at once with **Stimulate
now**. Like the cuff, it shows the last measurement, so a relaxant or a
reversal does not register the instant you set it. The selected ramp applies:
set Count 0 → 4 over 10 s and the tile steps through 1, 2 and 3 on the way.
Taking the count under 4 resets the ratio to 0, so set the ratio after the
fourth twitch returns. The tile shows the ratio as a percentage with four
twitches and the count alone with fewer; four bars show the twitches of the
last train, sloping when there is fade. The controller names the depth of
block beside the last reading (learners do not see this):

| Reading | Depth (ASA 2023) |
|---|---|
| Count 0, PTC 0 | Complete |
| Count 0, PTC 1 or more | Deep |
| Count 1–3 | Moderate |
| Count 4, ratio under 40% | Shallow |
| Ratio 40% to under 90% | Minimal |
| Ratio 90% or more | Acceptable recovery — the threshold to confirm before extubation |

For reversal, the sugammadex label gives 2 mg/kg once the second twitch has
returned, 4 mg/kg at a post-tetanic count of 1–2 with no twitches, and
16 mg/kg about 3 minutes after rocuronium 1.2 mg/kg; the ASA suggests
neostigmine as an alternative only at minimal block. The sim does not model
either drug: fire or set the reading the reversal produces. The bars are drawn
relative to the first twitch, so a depolarising block — four equal, smaller
twitches — cannot be shown. There are no alarms on the twitch monitor.

**Alarms** buttons (Adult, Pediatric, Neonatal) choose the monitor's patient
category, and with it the alarm limits for heart rate, blood pressure,
breathing rate and (neonates) saturation — so a child's heart rate of 130
does not alarm. The limits in force are printed small beside each number on
every display (for example `50–110` on the HR tile). A scenario can start in
a category and change single limits for its case (a parturient's heart rate);
switching category during a session uses that category's own limits, and
switching back to the scenario's category restores the scenario's changes.
The category is yours to choose, as on a real monitor: it does not follow the
patient's age.

**Alarm setup, on the monitor.** Select a number on the monitor preview — HR,
SpO₂, EtCO₂, blood pressure, temperature, or the machine's airway pressure,
tidal volume and inspired oxygen — to open its alarm setup, as on a real
monitor. (EtCO₂ opens with the breathing rate, which shares its tile; the VT
tile sets the minute-volume limits, printed on it as `MV 3–12`.) A machine
reading has one limit a side and no separate critical value, and inspired
oxygen has a low limit only. Where the run screen has scaled the monitor
down to fit a short window, the alarm setup still opens over it at its
full size, so its buttons are as large as ever.

- **High** and **Low** set that number's limits with − and +. A limit taken
  to the end of its range reads **off**.
- The red **crit** value beside each is the critical limit. You do not set
  it; it moves only if you take a limit past it.
- **🔔 Alarms on / 🔕 Alarms off** switches that number's limit alarms. While
  off, every display shows 🔕 beside the number in place of its limits, and
  it neither flashes nor sounds. The oximeter's "NO PULSE" and the rhythm
  alarms are not limit alarms and still sound.

Changes show on every display at once and are written to the log (the
debrief shows when an alarm was switched off). Switching category returns to
that category's limits; Reset returns to the scenario's. A scenario can also
start with an alarm switched off — the monitor someone left that way.

**🔕 Silence**, at the top of the monitor, is the monitor's own key. It
acknowledges the alarms active at that moment:

- They stop sounding and flashing. Each stays in the alarm bar with a ✓, and
  its tile keeps its colour, for as long as the number is out of range.
- A **new** alarm still sounds: another number, the same number going from
  warning to critical, or a different rhythm.
- When a silenced number comes back into range the alarm is reset, so if it
  goes out again it sounds again.
- A silenced **cuff** pressure alarm disappears altogether and returns with
  the next cuff reading if that is still out of range — a real monitor
  treats intermittent measurements this way.

The log records what was silenced ("Alarms silenced: HR HIGH 150, SpO₂ low
88"). **pause all alarms**, above the preview, is different and yours alone:
it stops all alarm sound and flashing until you switch it back, for a pause
to teach or a noisy room.

**Learners can operate the alarms too.** On a student display the Silence key
and the same selectable numbers are there, so learners silence alarms, set
limits and switch alarms off themselves, as they would on a real monitor.
Their changes apply to every display, and the log marks each one "on a
student display" — the debrief shows who silenced what, and when. That is
all a display can change: not vitals, not events, not the session, and not
your pause. Untick **Learners can do the same on their display** under the
Alarms buttons to keep the alarms to yourself; the choice carries over to
the next case.

**Agent** buttons (SEV, ISO, DES) say which volatile the end-tidal number
refers to. The agent tile shows it as a multiple of the patient's MAC,
adjusted for age: the same concentration is more MAC in an older patient.

**CO₂ waveform** buttons change the capnogram's shape: Normal, Bronchospasm
(shark fin), Curare cleft, Cardiogenic oscillations (ripples in time with the
heart as a slow breath tails off — clearest at low respiratory rates) and
Cuff / circuit leak (the trace peaks early and sags). Those change the picture
only. **Esophageal intubation** changes the reading too: the EtCO₂ number and
the trace start under 10 mmHg, shrink with each breath and are gone by the
seventh, and the low-CO₂ alarm follows — the point being that a few small
waves are not a tracheal tube: the trace has to be sustained for at least
seven breaths. Select Normal again when the tube is re-sited. **Inspired
CO₂** raises the baseline the trace returns to between breaths, for
rebreathing; it follows the selected ramp, shows as "Fi" beside the
respiratory rate, and alarms above 4 mmHg. It does not move EtCO₂ — in real
rebreathing that climbs too, so raise it yourself. The leak shape likewise
changes only the picture; lower EtCO₂ yourself for the low reading a leak
gives. The trace is drawn on a 0–50 mmHg scale, which becomes 0–75 once the
reading passes 50.

**NIBP behaves like a real cuff.** In the default cuff mode, the sliders set
the patient's *true* pressure, but the monitor shows the **last measured**
reading, which updates only when the cuff cycles — the panel shows "Cuff last
read S/D at M:SS", and the student's NIBP tile shows how old the reading is.
Press **Cycle NIBP now** to take a reading on demand (e.g. when a learner asks
to cycle the cuff). A stale BP during a fast deterioration is a deliberate
teaching point, not a bug. Scenarios with an arterial line show continuous
pressure instead (the tile reads **ART**).

**The monitor measures, as a real one does.** The sliders set the patient's
*true* values; the display shows what a monitor would make of them.

- **Heart rate is counted from the beats on screen**, so the HR tile can read
  a beat or so either side of your slider in sinus rhythm, and wanders several
  beats in atrial fibrillation. Alarms and the debrief still use your value.
- **No pulse, no saturation.** In VF, PEA and asystole the SpO₂ tile shows
  `--` and the banner reads **SpO₂ NO PULSE**, whatever saturation the
  scenario holds underneath. The number returns with a perfusing rhythm.
- **A cuff cannot read a very low pressure.** If the cuff cycles while
  systolic is under 30 mmHg — the bottom of an oscillometric cuff's range —
  the NIBP tile shows `--/--` and the banner reads **NIBP NO READING** until a
  later cycle finds a pressure.
- **Pulses breathe.** The pleth and arterial traces rise and fall slightly
  with each breath, in step with the capnogram. The swing is fixed and small —
  it does not change with volume status.
- **No two breaths are identical.** Each capnogram breath varies by a few
  percent in length, and its plateau peaks at or just under the EtCO₂ number.
  The RR and EtCO₂ tiles still show your values.

## 6. Running the case: Now, and every event

**Now** is made for one person running a case alone. It holds only what you
need at this moment, and it follows the events that have fired, so it keeps
up even if you never press the phase button. From the top:

- what happened last, and how long ago;
- on a case with a script, the lines still to say or do (tap one when it is
  done), and what to wait for before moving on;
- **Learners should**: the actions that belong to this moment. Many events
  are the patient's response to a treatment, so an action shows before the
  event that answers it: mark the action, then fire the response;
- **They may go on to**: the actions of the next phase, so that a team that
  treats the crisis before the case expects it can be marked. Folded to one
  line while there is something under Learners should, and open when there is
  not;
- **Earlier, still to mark**: what was passed over and has no mark yet;
- **After the next one**: the events that follow. A tap fires one, so you
  can pass over the next or run the case out of order. It is empty once the
  case's last event has fired: what you passed over is in All events;
- **Only when you choose**: the events the case's author marked as yours
  to choose, tagged **Optional**. A tap fires one. Fire and N never offer it
  by themselves;
- **Added in this run**: only in a case whose every event is yours to
  choose, the events you added during the run;
- **Marked**: folded, with everything you have marked. Open it to change a
  mark.

What you mark stays where it is for a moment, so a slip is corrected in
place, and then folds away. Marking never fires an event. When an event
fires, Now goes back to its top. If one fires by itself just as you tap, a tap
on a row that has just moved is not taken: it was meant for what stood there
before. A quick second press of Fire or N is not taken either.

A case can end by its own rules while you are on this screen. Now then says
so, and nothing in Now, the script or All events can be fired or marked any
more. The marks are there to read; you change them in the debrief.

**Run sheet**, at the top of Now, puts the whole case in Now's place, to run
it from: a row for each event, with what it changes on the monitor and the
actions to watch for beside it. The screen makes room for it. The monitor is
on the left, with your tools, what has just happened and the note box under
it, and the sheet has the rest.

On a case that runs by rules, each event says whose it is to start, in the
sheet, the script, All events and Now:

- **You fire**: yours. These are the only events the bar's **Fire** button
  and the N key hold.
- **By the case**: a rule of the case fires it when its condition is met. It
  is not in the bar. **Fire now** on its row starts it early, if you want to.
- **The case suggests it**: the case will offer it, or is offering it now.
  You accept it or pass it over where it is offered; N never accepts one.
- **In the patient**: this patient works the change out itself, from what the
  learners do, so there is nothing to fire. The row keeps its place, its
  lines and its actions to mark, and prints no numbers it cannot promise.
  Where the case has its own version of such an event, the two are one row.

When nothing is yours to fire, the bar says what the case waits for. It says
"if its condition is met", because the case may never come to it. At
**Manual** every event is yours, as on a case with no rules. Whose an event
is can change while the case runs (at a change of level, or once a rule has
fired), and the screen follows.

- **The monitor** is laid out for you: larger numbers, no boxes. It shows the
  same signals, readings, limits and alarms as the learners' monitor, which
  stays as it was. Tap a number to set its alarm, **Silence** to silence what
  is sounding, the bell to pause all alarms, and **Cycle cuff** for a new
  reading.
- **The tools** take the place of the tabs. **Events** and **Vitals** change
  one vital sign (below); **Rhythm** and **Airway** open Controls at that
  part; **Results** and **Reference** (the chart) open Patient; **Log action**
  opens Learners, on a run that takes their entries (otherwise **Note** goes
  to the note box). **More** has the log, the notes, the whole Patient tab,
  Set up (with the learner station), the script, all events and
  **Focused view**. A tool pressed again, or **Run sheet** over what it
  opened, goes back to the sheet.
- **Events** has six quick changes: bradycardia, tachycardia, a pressure drop,
  desaturation, a CO₂ rise and slow breathing. **Vitals** has the six vital
  signs, each with a target and a time of your own. Either way nothing changes
  until you press **Start**; before that you read what it replaces, what goes
  on, and what the case still has to come. Only that vital sign changes. A
  pressure drop goes on dropping while you slow the heart rate.
  - What you start is **manual**: the case no longer moves it, and the top bar
    says so in every view. If the case changes it later, that part is skipped
    and the log says so; what the case does to the others still happens.
  - The way back is ready at once, in the same place: **Start HR recovery**
    takes it to where it was, over 30 seconds. Change the target or the time
    first if you like; what you set stays for the rest of the run. Nothing
    recovers until you press it.
  - **Hold** stops that vital sign where it is. **Use case plan** gives it
    back to the case, and it goes to where the case has it by now.
  - Once a case's rules are on, or a learner station is joined, a number you
    change here is set and not kept: the case can change it again, and the
    panel says so.
- **Activity** is the last few things that happened: one line in a short
  window, up to four in a taller one. Routine cuff readings are left out of
  it, and alarms are not. **Timeline** opens the log in Record: its recent
  entries, cuff readings among them. The debrief has all of it.

- **The live row** is the event that fired last (the next one, before any
  has). It is open, with its line to say. Where it asks nothing of the
  learners the next row is open too. Every other row is one line: tap it to
  open it. The next one shows the line that leads up to it.
- **To mark an action**, tap it: it is marked observed. **⋯** beside it opens
  all four marks. On an action already marked a tap opens them too, so a
  mark is not changed by one stray tap; press the mark it has to clear it.
- **"2 earlier to mark"** counts what was passed over with no mark, and opens
  those rows.
- Nothing on the sheet fires an event or moves the case: that is **Fire**
  under it, or **N**. A line ticked as said is not a mark.
- The sheet follows the case. Once you scroll it, or open a row other than
  the live one and the next, it stays where you are reading, whatever fires;
  **Back to live** returns to what is happening.

**Focused view** puts Now back, and what you marked is there too. Every run
starts on Now, also when you read the sheet before the start. Displays and learner stations are not sent the sheet.

**All events** is the **Flow** panel, the whole case: every event —
deteriorations, treatment responses, complications — in narrative order, with
a caption where the case moves into a new phase and a colour dot for the
event's category. It reads as done / now / later:

- **Next up** — the first unfired event is the large card, with its
  description and the actions to watch for. Tap it or press **N** to fire it,
  so the whole sequence is one press after another. An event you pass over
  stays next until you fire it, or until the case's last event has fired;
  after that there is no Next up, unless you choose one with **⤒**. An event
  you add live is then not next either, unless you add it with **Add & make
  next**.
  An event tagged **Optional** is never next by itself: tap it to fire it, or
  make it next with **⤒**.
- **Later** — every other unfired event is a one-line row. A tap still fires
  it, so you can run the case out of order; **⤒** makes it the next event
  (the one N fires) instead, and the small arrow opens its description and
  actions without firing.
- **Done** — once a fired event's actions are marked it leaves the list for
  the **Done** line at the top, which counts the finished events and tallies
  their marks. (A fired event stays open, in place, while any of its actions
  are still waiting.) Because finished events collect there, the events in
  play and **Next up** stay at the top of the panel all session. Tap **Done**
  to list the finished events; tap one to reopen it and change a mark. Firing
  it again is the **Fire again** button inside, so a stray tap can't repeat a
  deterioration.
- The panel follows along: when an event fires — by tap, N, or its auto timer
  — the list scrolls to keep it and the new next event in view.
- **Show all** opens every event at once. It is on before you start, so you
  can read the case through, and switches off when the session first runs.
  Type **/** to jump to the filter; a filter opens whatever it matches.
- Firing an event applies its vital effects over the event's built-in ramp and
  logs it to the timeline.
- **Auto events are off by default** — nothing fires on its own, and scripted
  deteriorations show their authored time as "suggested ~M:SS" so you keep the
  pace. Flip **Auto events** in the top bar's **⋯** menu to restore the authored timeline
  (cards then show a live "auto M:SS" countdown, orange when imminent);
  firing an auto event early cancels its scheduled copy.

## 7. Assessing learners

**Now** (§6) brings each action up when its moment comes. All of them, at
any time, are in **All events**: actions linked to an event (the
treatments that event responds to) sit directly under that event;
everything else — vigilance, communication, planning — is in **Also watch
for** at the end of the list, grouped by phase. A group opens once the case
has reached its phase (from the phase you've selected or the events you've
fired), and you can open any group yourself. ● marks a critical action, and
the **Critical only** toggle (which arms itself when the scenario starts,
unless you switched it off with the toggle during your last run)
trims the action rows to the critical ones with bigger, labelled tap targets.
As the team works, tap a status on each action:

- **✓ observed**
- **◐ delayed** — done, but later than it should have been
- **✗ incorrect** — attempted, but not correctly
- **— missed**

A marked action folds to one line showing its status and time; tap the line
to bring the buttons back, and tap the active status again to clear it (with
a case's rules on, *Running a case by its rules* says what clearing does
there). Marks
are timestamped into the timeline. **Don't stress about perfect live marking** — every status can be
amended on the session record afterwards, before you start the debrief.

**Faculty notes** (the box under the monitor): type an observation and press
**Add** — it's timestamped and appears in the debrief report. The empty box
then shows the note you just added ("Last note at 0:12: …"), so you can see
it was taken without looking away from the monitor. The notes you
have written are in the **Record** tab, beside the **Log**, which shows
everything as it happens, newest first. On a case with a rating scale, the
scale is there too: fill it in during the run or finish it at the debrief.

## 8. Ending the session and debriefing

Press **■ End session → Confirm end → debrief**. The session is archived on
this device and the session record opens. Take a minute here before the
learners look at the screen: fix any marks you could not make live, then
press **Start debrief**.

**The walkthrough.** **Start debrief** opens the debrief as full-screen cards,
one at a time, for you to click through with the room. The order is the
PEARLS debriefing framework (Eppich & Cheng, 2015):

1. **Setting the scene** — what the debrief is for and how it will run.
2. **Reactions** — "How are you feeling?" Let everyone speak before any
   teaching.
3. **Description** — the learners summarise the case, then a **Key moments**
   card lists the fired events, rhythm changes, alarms and recoveries from
   the log to settle the facts (in cuff mode BP points follow the NIBP
   readings the monitor actually showed).
4. **Analysis** — the case's learning objectives; "What went well? What would
   you change?"; the critical actions that were done; **one card for each
   critical action that was missed, delayed or incorrect**, showing when the
   event that called for it fired and when it was marked, with the question
   "What were you seeing at this point? What was going through your mind?";
   the scenario's own discussion questions, one per card; its key teaching
   points; correct management and common errors for reference.
5. **Summary** — take-aways. Type them as the learners say them: each is
   saved to the record under faculty notes.

Move with **→ / ←** (Space, Enter and a presenter clicker's Page keys also
work), jump with the phase names along the top, **F** for full screen, **Esc**
to close. **N** shows a short **facilitator cue** for the current card — it
stays hidden otherwise, since the room is reading the same screen. Skip
freely: the cards are a guide, not a script. Everything on them comes from
the case you authored and what you marked; the app writes no clinical
content of its own and shows no score — the debrief is a conversation about
the case, not a grade.

**The record.** Under the walkthrough is the written record, organized as a
narrative: session header (add **Learners** names via *edit* —
comma-separated), learning objectives, **What happened** (the full
timeline), **Key clinical turning points**, **What the learner did** (actions
by status, with amend dropdowns — changes save immediately and carry into
the walkthrough), **Missed or delayed critical actions**, your **Faculty
notes** (editable here: fix or remove a note, or **+ Add note** — additions
are chipped "added at debrief" so the record stays honest), the scenario's
**Debrief guide** (discussion points and suggested questions), and a
**Reference** section (correct management, common errors).

**The same report in two tabs.** A change made in one shows in the other, and
each is added to what the other saved. If both change the same thing (a mark,
a rating, the names), the second is not saved over the first: the report shows
the newer version and keeps what you typed, for you to save over it or let go.
A note changed in both is kept as two. The same holds when two tabs save at the
same moment, for example a run that ends in one while you edit a debrief in the
other: both are kept, and a session you deleted stays deleted.

**Ratings stay on the device that ran the session.** The institution archive
does not store them. A debrief opened from there says so in place of the
rating scale; it does not mean that nobody was rated. **Export JSON** keeps the
ratings with the session.

**🖨 Export PDF** opens the browser's print dialog — choose "Save as PDF". The
amend controls are hidden in print.

**▶ Run next student** relaunches the same scenario fresh **on the same
session code**: connected student displays flip from "Session ended" back to
the live monitor by themselves — nobody re-types a code between back-to-back
lab slots. Each run still archives as its own debrief. Open it in the same
tab (a normal click): running two controller tabs on one code would have both
drive the student displays at once.

Past sessions live under **Debrief** (or the **Past sessions** button
in the library).

The studio does not show a score. Actions still carry point values, and a
score is still calculated and saved with each session (done = full points,
delayed = half, incorrect/missed = zero) so that JSON exports and the
institution archive keep the same shape; it is simply not part of the
debrief.

> **Sessions are stored in the browser** (localStorage) on the faculty device
> — clearing browser data deletes them. The Debrief page has **⬇ Export all
> (JSON)** / per-session **Export** and **⬆ Import JSON** to back up session
> history or move it to another machine; each report also has its own
> **⬇ Export JSON** next to Export PDF. A session leaves
> the device only when you delete it: nothing is dropped to make room. From
> 50 sessions the page reminds you to make a backup. Exporting leaves the
> originals where they are.
>
> **When the device is full.** If the browser cannot store a session as it
> ends (its storage is full, or blocked), the report says **This session is
> not saved on this device**. You do not have to deal with it between
> learners: it waits in that tab, and the next student can start there. A
> reload keeps it, unless the report says it is on that page only; closing
> the tab loses it. A computer's browser asks before it closes such a tab; a
> tablet's often does not, so leave the tab open there. When you have time, export
> it as JSON, or delete debriefs you no longer need under Debriefs in the
> same tab: what then fits is saved by itself, and **Save again** tries at
> any time. The same is said when only your latest changes to a report could
> not be stored. If another tab changed or deleted the session since, you
> choose which copy to keep. A room screen or a solo run says so where the
> case ends.
>
> A session's short id can come up again: an imported backup may hold another
> learner's session with the id of one that waits here. They stay two records.
> The one that waits gets a new id, and nothing you write goes into the other.
>
> If what is stored cannot be read, Debriefs says so and changes nothing: you
> can download it as it is, and only you can delete it to start again.
>
> On installations with institution
> accounts, ended sessions also sync to the shared **Institution archive** on
> the Debrief page (read-only from other devices; amendments happen on the
> device that ran the session and re-sync automatically,
> unless the debrief says otherwise).
>
> **Several instructors on one device.** What waits to upload belongs to the
> account that made it: a session, to the account that started the run (with
> Start, or with the first event or mark), even if a colleague set it up or has
> signed in by the time it ends. If nobody was signed in when it started, it
> stays on the device: open its debrief and press **I ran it: upload it** to
> send it under your account. If you sign out before it is sent, it stays on the
> device and uploads when you sign in there again, never under a colleague's
> account; their own sessions upload meanwhile. A change a colleague makes to
> your session goes with it. A change they make to a backup of your session,
> opened on another device, stays on that device. Debriefs says when something waits for another
> account. After an update it may ask **Whose uploads are these?** about
> changes that waited since before: press **Upload as mine** only for your own.
> Where your institution has programs, a session from before the update does
> not say which program it was run for, so it can no longer be uploaded. It
> stays on this device, marked **Upload not confirmed**, and **Export JSON**
> makes a copy. It may have arrived before the update: **Check the archive**
> looks for it, and changes nothing here or there. An upload you ask for looks
> first too: if the session is already in the archive, nothing is replaced
> until you confirm **Replace archived copy**. Changes to a debrief
> upload by themselves while the archive still has the copy they were made to.
> If it was changed from another device since, or you opened an older backup,
> the debrief says **Not the same as the archived copy**: your change stays on
> this device until you confirm. If the archive no longer has the session, or
> takes no change to it from your account, it says **Latest changes saved on
> this device only**: **Export JSON** keeps a copy.
>
> **Which program a session goes to.** Where your institution has programs, a
> session is uploaded only to the program it was started for. **Set up** shows
> it before you start; with more than one, choose it there. The short name in
> brackets tells programs with the same name apart. **Run next student**
> keeps the choice for the same case. For another case, or after signing in
> again, you choose again. If you lose access to the program shown, nothing is
> put in its place: choose another, or the debrief stays on the device. Joining or leaving a
> program later never sends a session to another one. A debrief marked **Not
> uploaded** is on this device only, and says why: no program was set when it
> started, or you no longer have access to that program. It stays here until
> you delete it. **Export JSON** makes a copy. If your access comes back, press
> **Try again** on the debrief.
>
> **Deleting from the Institution archive.** Each archive row has a **⋯** menu
> with **Delete from archive**. It removes the session from the shared archive
> for everyone and cannot be undone. The instructor who ran the session can do
> it, and so can an administrator (on a hosted installation, the owner of your
> organisation); anyone else is told it was not deleted. **Delete debrief** on
> a session stored on the device removes the device copy first and then asks
> whether to delete the archive copy too. Deleting needs a connection. It does
> not reach copies on other devices or exported JSON files: a device that
> uploaded the session will not upload it again, but a copy imported from a
> JSON file on another device can be, if it is amended there.

## 9. Authoring scenarios (brief)

The **case editor** (**Build a case** on the home page, or **New case** /
**Edit** in the library) is a set of forms; you never need to read or write
JSON, except for the finer points of the optional **Learner station** step:

- The editor is seven steps, in the order a case is written: **Basics** (title,
  who it is for, objectives, room setup), **Patient**, **Starting state**
  (the vitals at time zero, with a preview of the monitor), **Progression**
  (phases, what happens, what learners should do, faculty notes), **Debrief**,
  **Learner station** (optional, below) and **Review & publish** (saved versions,
  publishing, scoring, case ID). Each step shows a count of things to fix or
  worth a look.
- In **Progression**, an event you fire by hand has a switch, **Only when I
  choose it**, for a complication or a worse turn you may leave out. **Fire**
  and **N** pass it over, and the case goes on to its next event. An event
  with a timer, one a phase starts with, and one the case's rules can fire
  do not have the switch, because they fire by themselves; if an imported
  case has both, the checklist says so and can take the mark off. The learner
  actions linked to such an event still count when you leave it out: the
  checklist names those that no other event asks for.
- **Learner station** holds a case's rules, for a case that learners work at a learner station (section
  4, "Running a case by its rules"): what the station offers, what counts
  as each expected action, and what sets off each event. A case without
  rules is faculty-run, and most cases need none. Start with the standard
  tray and the case's own timed events, or, for the bundled
  induction-hypotension scenario, **Copy the shipped rules into this
  case** to change them. **Standard tray** says whether the case's
  station has the standard tray (the same five shelves for every case),
  and puts it on or takes it off as a whole. Rules begun in the editor
  start with it on; the shipped rules, copied in, keep the tray they were
  written with. Learners set amounts with − and + on standard shelves,
  even if you rename a shelf or add a drug of your own to it. To offer
  shortcuts (amounts one tap away), put the item only on a custom shelf.
  Grading choices stay the same: the amounts offered under **Expected
  actions** do not depend on the tray. Then pick:
  **From the library** puts items on the station (a medication with its
  syringe, the anesthesia machine, a set of steps or findings, or a whole
  problem with its criteria); **Expected actions** lets you choose the one
  thing a learner does that counts as each action, and **More** under
  each one says the rest: several things joined by "and" or "or", from
  when the action is looked for, when it is no longer possible (a moment
  of the case, or a number of seconds since the start: with a time, what
  is done before that second counts, and at it or after does not), what
  makes it wrong, and the prompts the case gives learners while it
  waits. A prompt has a
  level, the seconds waited first and its words: level 1 is a nudge and
  level 2 more direct, both given on guided runs only; level 3 is a
  rescue, given on guided and practice runs; an exam run gives none.
  Nothing is filled in for you: a second row is added only once you
  have picked whether both must hold ("and") or either one is enough
  ("or"). The line beside the action says when more than "done when" is
  written for it, and a note written with it is shown under **More**. An
  action a library item already marks shows the library's word; a change
  makes it this case's own and keeps the rest of what the library said,
  and **Take back** returns the library's. **Events** lets you
  choose the one thing that sets each off, or its own time. **Do they
  run** says "These rules run" with what the station will have, or lists
  what stops them in plain words; a problem that is on one of the rows
  below has a **Show me** button that goes to it, and the checker's own
  words are under **Advanced** there for whoever writes the case file by
  hand. What the lists cannot say (an amount, a combination,
  a rule that answers every time, a condition such as "while the pressure
  is low") is written in **Advanced: the case file**, the same rules as JSON,
  checked as you type; it also lists the ids a rule can name. Rules that do not run do
  not stop the case being saved; they are simply not offered at the start
  of a run. Every number in a rule is clinical content: say where each
  comes from in the entry's note. The format is in
  [scenario.schema.md](scenario.schema.md).
- **Learner station → Questions and answers** is where you write what learners can ask
  for at the station and what they are told: the question as its button
  reads, the answer, and who gives it (nobody named, one of the case's
  cast, or one of the scenario's cast, who is then named in the case; the
  name is shown to learners beside the answer). A question can have up to
  eight other answers, each told instead while one thing is so, picked
  from the same list as what counts as an action; the first whose
  condition holds is the one told. The list is in the order the station
  shows: questions a library item brings first, shown and left as they
  are, then the case's own (one written in place of a library question
  keeps that question's place, and says which it replaced). A field left empty says so beside it, and the
  rules do not run until it has its words. The card starts empty and
  suggests no wording: every question and answer is yours, and an answer
  that states a clinical fact is clinical content like any other.
- **Learner station → Steps learners report** is the list of steps a
  learner reports with one press: each is its button's words, which is
  also how the log names it. Steps a library item brings come first,
  shown and left as they are, then the case's own, which you can reword
  or remove. A step something in the case waits for says so before you
  remove it. **Learner station → Call-outs: what learners can say** is
  what learners can say that the case looks for. The station shows one
  heading for each kind of statement (naming the problem, what it could
  be, the plan, looking again), with the things to say under it, and the
  log reads the heading, then the thing said; so a heading is written as
  the start of a sentence. A library item's headings are shown and left
  as they are, and a case adds headings of the kinds they leave. A
  heading is added with its kind, its words and the first thing to say
  under it, and keeps at least one: to take the last one off, remove the
  heading. Under a heading of the case's you can type a new thing to
  say, or offer one the case already has words for, its own or the
  library's. Removing a thing the case wrote takes its words out of the
  case once no heading of the case's offers it. Both cards start empty
  and suggest no wording, and a field left empty says so beside it;
  anything written in the case file in a way the cards do not read is
  said to be so and left exactly as it is.
- **Learner station → When the case moves on** and **When the case
  ends** are where a case goes from one phase to another, or ends, by
  itself. A move names the phase it is from, the phase it goes to and
  when; it is tried only while the case is in the phase it is from, in
  the order listed. An ending has a short word and when; the first that
  holds ends the case. The word is what you are shown when the ending is
  offered to you ("time" is shown as "its time has run"). "When" is rows
  joined by "and" or "or", as for an action: what a learner does, a
  moment the case has a name for, a number of seconds since the start,
  or **one of the scenario's events has happened**, whether you fired
  it, its own time came or a rule set it off (an event a rule only
  offers you, and you have not taken, has not happened). An event that
  has happened stays so: move the case back and a move that waits for it
  happens again. The same choice is under an action's **More**, so an
  action can be looked for only from an event on. Two events with the
  same label are told apart by their place ("the second ..."). Moves and
  endings a library item brings are shown and left as they are, and the
  case's own run on after them. A move or an ending has to say when: to
  take its last row away, remove it. With none, the case's own or a
  library item's, the phases and the end are yours. Under **Suggest**
  each move and ending waits for you to accept it; one you pass over is
  not offered again, and once an ending's "when" holds the rules mark and
  fire nothing more, whether or not you accept it. Both cards start with
  nothing picked and suggest no word.
- **Learner station → A drug or fluid of your own** is for something the
  library does not have. You give its name, how it is held (a syringe, a
  bag, or counted one at a time), its unit, what one press of − or +
  changes, for a syringe how much one mL holds and its label colour, and
  a shelf: one of the case's own, or a new one you name. A shelf the
  library brings (the standard tray's) is not offered there: to add to
  one, write that shelf in the case file. With no shelf it is on the
  tray's last tab, "Other". It also asks for a
  **source**: where the strength and amounts come from. A drug can be
  added and the case saved without one; the card and the checklist then
  say "No source yet" until it is written, and nothing is blocked. The
  source is for whoever runs or reviews the case and is never sent to a
  learner's screen. Changing the unit or how it is held empties the
  numbers already typed, so none is carried into a meaning it was not
  typed for. The card starts empty and suggests nothing: every
  name and number is yours, and is clinical content like any other. A
  drug added here offers no amount one tap away (learners set it with −
  and +) and belongs to no class of the library's, so a rule written for
  a class does not count it. It also never takes a name a rule of the
  case still waits for: after a drug is removed, the rule that marked it
  says it does not run until you change the rule, and a new drug is not
  marked in the old one's place. A shelf that is full (32 things) is
  shown as full and takes no more. **Remove** takes it off the case and its
  shelf (one written in the case file in place of a library drug gives
  way to the library's again, on the shelf it was on); a rule of the case that waits for it then stops the rules
  running until the rule is changed, and the card says so first (where the library's takes its place, the card
  says to look at those rules afterwards instead).
- In **Starting state** the numbers every case sets come first; depth and
  agent, the CO₂ waveform, the anesthesia machine, the twitch monitor, ECG
  detail and alarm limits are in closed groups that say whether anything in
  them is set. A number outside its range is reported under the field and is
  not stored.
- **Progression** is one page. Each phase is a card: what happens in it on
  the left, what learners should do about it on the right. An event reads as
  a sentence when closed ("Automatically at 4:00 · BP 92/52 · HR 104, over
  1:30") and opens into its form. Add a **timed change**, a **faculty-fired
  change**, or from the **…** menu a template, a return to the starting
  vitals, or a log note. Type an expected action and press Enter to add it;
  mark it **Critical**, or open **Details** for a note, its phase and points.
- **A line of the script can also be told at the learner station.** On a
  case with rules of its own (the **Learner station** step), each line you
  say, and each "if" line, has **Also tell the learner station** under it.
  Pick when: what a learner does, a moment the case has a name for, or one
  of the events having happened. From then on the line is shown on the
  station when that holds, once, with the name you speak it as if you gave
  one, and it is written in the record. Nothing is picked for you, and a
  line you have not picked a "when" for stays yours alone, as every line
  was. The words are the script's: reword the line and the station's copy
  is reworded; remove the line and it is no longer told. Make it
  something you do and it is told to nobody while it stays so, and what
  you picked is kept for when you say it again. The "when" is rows joined
  by "and" or "or", as for a move or an ending, and a told line has to
  say when; **Stop telling it** makes the line yours alone again. A line told this way is read by learners, so
  write it for them. On the run screen a line told with a speaker also
  stands over the bar for whoever plays that part to say.
- In an event's changes, a **blank field means "no change"** — only fill in
  what the event should move. Times are typed as minutes:seconds. Less common
  changes (temperature, depth, agent, CO₂ waveform, machine, twitch monitor,
  ECG detail) are under **More changes**.
- You never type ids. Phases, events and actions get one from their name;
  renaming something that is already saved keeps its id, and removing an
  action also removes its event links and rubric membership. Rubric
  categories are under **Review & publish → Scoring**.
- **Your edits are kept as you work.** Every change is stored as a draft on
  this device a moment later, and the editor picks it up again if you reload,
  close the tab or come back another day (with a **Discard them** button). A
  draft is not in the library, a session or the cloud until you save a
  version; the library marks such cases **unsaved edits**. **Undo / Redo**
  (toolbar, or Ctrl/⌘ Z and Ctrl/⌘ Shift Z) step back through this visit's
  changes, including an import, a restored version or a loaded AI draft.
- **New cases get their own ID.** The ID is created from the title the first
  time you save, so two new cases never overwrite each other. **New case** in
  the library starts blank or from a copy of any case; **Duplicate** in a
  case's menu makes a copy with its own ID and history. Typing an ID that
  already belongs to another case asks before saving over it.
- **💾 Save version** (or Ctrl/⌘ S) stores the scenario on this device with
  version history.
  Signed-in faculty also see a cloud status after saving ("syncing… / synced
  to cloud / cloud sync pending"), and the library badges each custom
  scenario **cloud / sync pending / local only**. **Review & publish**
  shows the institution copy's review state (**draft / review / published**)
  and, for faculty who may approve, an **Approve & publish** button: it
  publishes the saved version as the approved one, and sessions run from then
  on are recorded against that exact version. Saving an edit over a
  published scenario returns it to draft until it is approved again.
- **Review & publish** opens with a **Readiness** checklist: everything that
  must be fixed before the case can be saved or run (**Must fix**) and
  anything that is probably unintended (**Worth a look**, which never stops
  you saving), each in plain words with a **Show me** button that opens the
  field. The same items are listed at the top of the page they belong to,
  and the count in the toolbar opens the checklist.
- **Scoring** on that page is optional: points for each action (a new action
  starts at 0) and, if you report scores by category, the rubric categories.
- **▶ Try it** opens the run screen on the case exactly as it stands in the
  editor, unsaved changes included, so you can rehearse it (enabled once
  nothing is marked Must fix). A try keeps nothing: no version of the case
  is saved, ending it makes no debrief and uploads nothing, and it is shown
  on this device only (a student display or a learner station in another
  window of this browser still joins it). The run screen says "Trying your
  draft" while it is one, and **End the try** brings you back to the editor
  with your unsaved changes picked up again (the editor says so; Undo
  starts afresh from there). To run the case for a record, save a
  version and start it from the case library.
- **Review & publish → Advanced** holds the case ID, the version label and
  the case as a file: **Export JSON / Import JSON** move scenario files
  between machines, and **Edit JSON** shows the whole case as text in place
  of the form. JSON edits only take effect when you press **Apply JSON**.

See [scenario.schema.md](scenario.schema.md) for the full field reference, or
export a built-in scenario as a working example. Clinical content in the five
built-ins is reviewed material — have new clinical content reviewed by faculty
before using it for assessment.

## 9b. Importing an existing run sheet

**📄 Import run sheet** in the library turns an instructor guide you already
teach from into a scenario draft — without rewriting it.

1. **Paste** the run sheet text (Word: select all, copy, paste), or upload a
   `.txt`/`.md` file. When your institution runs the hosted import service
   and you are signed in, you can upload the `.docx`/`.pdf` directly.
2. Capno finds the scenarios the sheet describes (one draft per
   "Scenario N"), and lifts objectives, equipment/setup, phase headings,
   instructor cue lines (as events), the assessment table (as expected
   actions and rubric categories) and the debrief prompts — each shown
   next to the source text it came from.
3. **Review**: every field carries a status — *from source* (quoted
   verbatim), *suggested* (an inference such as patient sex from a
   pronoun), *not in source*, or *confirmed*. Accept what is right, edit
   what is not, enter what the sheet leaves out. **Edit** on a phase, event,
   action or rubric category opens the same form the case editor uses.
   Vital signs, doses, patient demographics and event effects are **never**
   filled in for you. If the sheet states no starting vitals, **Use the
   studio's default adult values** enters them all as *confirmed* in one
   click; edit any that your case starts differently.
4. **Save to library** is enabled only when the review queue is empty. The
   scenario lands in the library tagged `imported`, opens in the editor,
   and follows the normal save / version / approval path.

Imported rubric rows keep their wording and carry no point values; the
session record shows your marks beside each row's descriptors.

## 10. Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Student sees "No controller responded" after joining | Wrong code; controller not open; different browser/profile on one machine; Supabase not configured across devices; or the code changed after a controller reload. Press **Retry** after fixing. |
| "Connection to controller lost — showing last received data" on the monitor | The controller tab was closed, reloaded, or lost network. Reopen it — students rejoin with the new code. |
| "Session ended" on the monitor | You pressed **■ End session**, or the case ended by itself — this is normal; students can join the next session's code. |
| Cloud sync dot is red or orange | Cross-device sync is degraded — remote displays may be stale until it recovers (it reconnects on its own). Same-device windows are unaffected. |
| No monitor sound | Check the device volume, then the speaker button on the monitor: **🔈 tap for sound** means the browser is waiting for a tap; 🔇 means it was turned off there. Your own preview is off by default. |
| Alarm tone on a mild abnormality | Warnings now sound (three low pulses). Press **🔕 Silence** on the monitor, use **pause all alarms**, or correct the vital. |
| BP "stuck" while sliders move | That's NIBP cuff mode working as intended — press **Cycle NIBP now** or wait for the next cuff cycle. |
| HR tile is a beat off the slider, or bounces in AF | The monitor counts rate from the beats it draws (§5). Alarms and the debrief use the slider value. |
| SpO₂ or NIBP shows dashes | No pulse to measure (VF, PEA, asystole), or the cuff cycled at a systolic under 30 mmHg (§5). |
| PIN screen on a machine that shouldn't have one | `NEXT_PUBLIC_FACULTY_PIN` is set for this installation; the PIN is advisory only. Signed-in faculty accounts bypass it. |
| "Device storage is full" when saving or ending a session | The browser's storage quota is exhausted — export scenarios/sessions as JSON, delete old ones, and save again. A debrief that says it is not saved must be saved again or exported before the tab closes. |
| Past sessions missing | Archives are per-device browser storage — check the machine the session was run on, restore from a JSON export, or (with institution accounts) open the Institution archive. |
