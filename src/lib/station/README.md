# The learner station

A touch screen the learners work the case on: they give the drugs, turn the
machine's controls, report each step and say what they see, and the case
answers by its rules (`src/lib/rules`). The page is `/station`.

> Simulation only — not for clinical use.

The rules for what a station is and may do are CLAUDE.md, invariant 3. In
short: the faculty controller hosts the session and is the one authority; a
station sends learner actions from the rules runtime's closed list and
nothing else; it is joined by a secret in its link, not by the session
code; and it is sent names, units and ranges, the strength of a bag or
of something counted one at a time (a tablet, a vial, a unit of blood),
a syringe's marking and the shelves its tray is laid out in where the
case has them, its case's opening for learners when the case has one, and
the case's devices where it has any (what goes on the patient and comes
off again: their names and words, and how each stands as the session has
it), never the rules, the marks or the vitals.

A device is drawn by `Devices.tsx` and held by the session, not by the
station: a row reads the state the controller last said, a request says
the state wanted and the revision it was made from (`askDevice` in
`tablet.ts`), and taking one off is asked about first. A station's entries
for its devices are kept for a reload with the rest (`history.ts`); how a
device stands is never read from there.

| File | What it is |
|---|---|
| `wire.ts` | The messages both ways, as zod schemas, and the one place that sorts what a session says back into what a station is sent and what stays on the controller. |
| `line.ts` | The line itself and the join secret. A BroadcastChannel always (one machine, no network), and Supabase Realtime broadcast when it is configured (any device), on a channel named from a hash of the secret. A station drawn on the page that hosts its run (a solo run) speaks inside that page only: a duplicated tab hosts a run by the same name, and what is pressed in one is not the other's. The controller numbers what it sends, so a station takes each message once over two transports. |
| `outbox.ts` | The station's queue: a message is kept and sent again until the controller acknowledges it by its number. What is waiting is kept in the tab, so a reloaded station sends it again. |
| `tablet.ts` | The station's model: a press is held with Undo before it is sent, a control settles before it is sent (and is not sent at all while a finger is dragging it), and what the controller said back is kept whole, in the order it was said: the conversation the screen shows (`Conversation`), oldest first, under a cap no case comes near (`NOTICES_KEPT`). |
| `tray.ts` | How the tray is laid out when the case names shelves: a tab for each, in the case's order, a control a shelf lists drawn in its tab, and a last tab, "Other", for a drug, a fluid or something counted on none. A view is something that arrived, so whatever it says every drug, every fluid and everything counted ends up with exactly one tile. |
| `scale.ts` | How the graded controls are drawn: where a value sits along a flowmeter tube, a dial or a syringe's barrel, the value a touch means, and where the marks go. Every number on a scale is the case's own; a flowmeter's marks are the monitor's (`src/lib/flowScale.ts`). |
| `solo.ts` | The link of a solo run (`/solo/<case id>`): the case and, for a case that coaches, how much. No key rides in it. |
| `device.ts` | What a station keeps in the tab: its key, its own name, and the number of its next message, so a reload does not start the count again. |
| `history.ts` | What a station shows of one attempt, kept in the tab: the lines it was told, the entries it recorded and where it left each control, so a reloaded page shows them again. Its own copy of what it already had: nothing is asked of the controller for it, and nothing read back is sent again. Kept by the session's code, its secret and the tab's name, one attempt at a time, so the next learner finds none of it, on the same code too. A page that cannot bring it back says from when its lists are whole. |

A session is hosted by the faculty controller's page or, with nobody at
the controls, by the room screen (`/room/<case id>`): the same store with
the rules doing everything by themselves, showing the monitor. A solo
run (`/solo/<case id>`) is hosted by one learner's own page the same way
(`src/lib/hooks/useUnattendedRun.ts` is what both pages share), with the
station drawn on that page under the monitor (`Station`'s `embedded`
and `under="monitor"`) and both ends of the line, and the monitor's
broadcast, kept to that machine. It is practice: the case and its rules
are in that browser.

Under a monitor the station is laid out as a workstation
(`src/components/station/Workstation.tsx`): one bar, three panels and one
line along the foot. In a window at least 1024 px wide and 540 px tall the
panels stand side by side and keep their places (the machine with the gas
flows and the devices, the tray, the actions and checks), each scrolling
inside itself if it must, so nothing done in one moves another. In any
other window the same parts are a page that scrolls. A case that offers
a tray of shelves and nothing else shows only the tray. Where a case has devices beside its gas flows and the machine's
panel has not the height for its other controls under them, those are
behind **Machine settings**, which opens them in the panel's place; with
no devices they stay under the flows and the panel scrolls. The monitor has its share of the window
and no more (`StackedMonitor`, which draws it smaller to fit), and it can
be sent to a tab of its own (`useMonitorTab`): the run, its clock, Pause
and End stay on the first page, the station takes all of it, and the
monitor comes back when that tab is closed, is used for something else or
was never opened. Nothing of this is in the station's model or on the
line: it is layout, and the station's own page (`/station`) is laid out
as before.

On the screen (`src/components/station`) a gas flow is a flowmeter tube
(`Flowmeter`), any other control a dial laid flat (`Dial`), and a drug's
amount a syringe (`Syringe`); a control is told from another by its unit
alone. All three are touched the same way (`useSlide`): drag, tap a place
on the scale, or use − and +, with the arrow keys, Page Up and Down, Home
and End for a keyboard. They send what − and + send: one `set` when the
control has been still for a moment, and for a drug nothing until Give.
The sources for what is drawn are in `docs/curriculum.md` ("Sources for a
learner station's controls").

A case can lay its tray out in shelves (`DrugTray`, from `tray.ts`). The
tray then has a row of tabs where its heading was, built on the app's one
tabs part (`src/components/ui/Tabs.tsx`, its `touch` look: 44 px tall, the
chosen tab in the brand colour, the arrow keys moving along the row). The
tabs are as wide as their words and share what room is left. A row too
long for its column goes on to a second line: every tab is on the screen,
and none is cut or scrolled out of sight, because a shelf a learner cannot
see is a drug they will not find. (A screen 1024 px wide gives the row 344
px: four short names fit on one line, five or longer ones take two.) Every
shelf stays on the page behind its tab, and a long one scrolls inside its
tab, so the one dose panel stays in view: on the station's own page it has
what is left of the column, and where the station's own page is one
column (a narrow screen) it stops at four and a half rows, or at what the
column has left once a dose panel is open under it, measured with the tabs
as tall as they stand. It is never under one row, the one the picked
tile is in: past that the column scrolls, or on the station's own page
the tray's card does. A shelf with more below what its tab shows says so:
a band across its foot reads "More below", and a tap on it moves the
shelf on by a screen. The band is drawn over the shelf's last 24 px and
takes no room, it goes at the shelf's end, and a tile is brought clear of
it when it is picked. It is not drawn on a shelf under two rows tall,
where it would hide too much. Without it a shelf whose edge falls between
two rows would look finished. Nothing is picked until a tile is tapped. Whenever the
shelf in view does not hold what is picked (the learner changed shelf, or
the tray was sent other shelves) the pick and its amount are put away, and
coming back does not bring them back: what is in the dose panel always has
its tile in view, and no drug stands ready that nobody tapped. A control
on a shelf is drawn in its tab as a dial and left out of the machine's
column. A bag reads its strength on its tile where the case gives it one,
and "bag" where not. With no shelves the tray is one list under its
heading with its first item picked, as it was before a case could have
them.

What is counted one container at a time (a tablet, a vial, a unit of
blood) has a tile of its own kind: outlined, with no colour band, reading
what one of them is in the case's words, or what one press gives where
the case has none ("1 unit"). Picked, it has the stepper and Give and no
syringe: one press of + is one of them, the amount reads in its own unit
(a mass or units), and the record at the foot writes it so ("2 units",
and one as "1 unit"). It is sent as a `give` like any other, with no
route. A view lists what is counted apart from the drugs and the fluids,
and on a tray with no shelves it comes after them. A station page opened
before the app knew of it shows none of it until it is reloaded, and
draws the rest of the tray as before.

A syringe's tile carries its label (`label.ts`): a band of the colour the
case gives it down the tile's left edge, with a hairline along it so that
a white label is seen on a light panel. A case may give a syringe one
marking. `stripes` draws diagonal white stripes across the band, and
along the colour on the barrel in the dose panel; `bar` draws the drug's
name in white on a black bar, on the tile and in the dose panel. No words
are ever written on the colour, so a name is the page's own ink on its
own panel, or white on black, whatever colour a case picks and in either
theme. A marking the page does not know is drawn as none. A name too long
for its tile goes on to a second line, in the middle of a word if it
must, so no letter of a drug's name is cut off.

The record at the foot shows the last four things done, each line whole.
A line that does not fit goes on to a second line and is never cut short:
a name can end in its strength ("Epinephrine 100 mcg/mL"), and cut off
after that the strength would stand where the amount given is read.
In a workstation the foot is one line (`RecordFoot`): the newest thing
the station was told and the newest entry, with how the entry stands in
words (Undo takes it back, Sending, Recorded, Not done, or not confirmed),
and a tap on either opens everything before it, each line whole with its
time. The actions and checks there (`Acts`) are listed by name and carry
the same standing as a mark on the button. An entry the page cannot say
was taken is never called recorded, at the foot, in the list, on a button
or on a device's row.

A workstation's tray, a solo run's, is not laid out that way: a dose is
set in the tray's own panel (`DrugTray`'s `dose="beside"`, which a
workstation always passes): beside the tiles where the tray is wide,
and in the tiles' place where it is not, with one tap back to the shelf
as it was left. Going back gives nothing.

A case's opening for learners comes with the view, so a station has it
before the start. While it waits to start, the station draws it in a
card above the panels (`Opening`); once the case runs, an **Opening**
button by the clock opens it again in a sheet (`Sheet`, which the Call
out list uses too). A solo run's start card and the room screen's draw
the same lines (`useUnattendedRun` hands them the opening the station is
sent). It is layout: the station's model does not hold it, and it is not
part of the conversation.

The conversation is drawn by `Conversation`. Its lines are read out by a
region (`role="log"`) that is on the page before anything is said, so
the first line is read out too. The list follows a line that arrives
only while it stands at its end: scrolled back, it stays, and a button
takes the learner to the line that came. A sheet (`Sheet`) has the
keyboard while it is open: Tab stays inside it, and closing it puts the
keyboard back on the button that opened it.

The controller's side is `src/lib/store/controllerStore.ts` (`fromStation`,
`heard`, `tickStations`) and `rulesRun.ts` (`post`).

The controller's side also keeps the run in its tab (`src/lib/store/keptRun.ts`)
and brings it back after a reload by replaying its inputs
(`RulesRun`'s `resume`, `src/lib/store/resumeRun.ts`): the same session,
code and station key, and the count of what each station has sent.

A station's on-screen lists of what it sent and of what it was told
come back after its reload from the tab's own copy (`history.ts`); where
the browser kept none, the page says from when its lists are whole, and
to ask before a step is repeated: it does not say that what went before
reached the session, which a page with nothing kept cannot know.

What is not here yet: a run surviving its tab being closed.
