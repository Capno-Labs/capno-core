# The learner station

A touch screen the learners work the case on: they give the drugs, turn the
machine's controls, report each step and say what they see, and the case
answers by its rules (`src/lib/rules`). The page is `/station`.

> Simulation only — not for clinical use.

The rules for what a station is and may do are CLAUDE.md, invariant 3. In
short: the faculty controller hosts the session and is the one authority; a
station sends learner actions from the rules runtime's closed list and
nothing else; it is joined by a secret in its link, not by the session
code; and it is sent names, units and ranges, and its case's opening for
learners when the case has one, never the rules, the marks or the vitals.

| File | What it is |
|---|---|
| `wire.ts` | The messages both ways, as zod schemas, and the one place that sorts what a session says back into what a station is sent and what stays on the controller. |
| `line.ts` | The line itself and the join secret. A BroadcastChannel always (one machine, no network), and Supabase Realtime broadcast when it is configured (any device), on a channel named from a hash of the secret. The controller numbers what it sends, so a station takes each message once over two transports. |
| `outbox.ts` | The station's queue: a message is kept and sent again until the controller acknowledges it by its number. What is waiting is kept in the tab, so a reloaded station sends it again. |
| `tablet.ts` | The station's model: a press is held with Undo before it is sent, a control settles before it is sent (and is not sent at all while a finger is dragging it), and what the controller said back is kept whole, in the order it was said: the conversation the screen shows (`Conversation`), oldest first, under a cap no case comes near (`NOTICES_KEPT`). |
| `scale.ts` | How the graded controls are drawn: where a value sits along a flowmeter tube, a dial or a syringe's barrel, the value a touch means, and where the marks go. Every number on a scale is the case's own; a flowmeter's marks are the monitor's (`src/lib/flowScale.ts`). |
| `solo.ts` | The link of a solo run (`/solo/<case id>`): the case and, for a case that coaches, how much. No key rides in it. |
| `device.ts` | What a station keeps in the tab: its key, its own name, and the number of its next message, so a reload does not start the count again. |

A session is hosted by the faculty controller's page or, with nobody at
the controls, by the room screen (`/room/<case id>`): the same store with
the rules doing everything by themselves, showing the monitor. A solo
run (`/solo/<case id>`) is hosted by one learner's own page the same way
(`src/lib/hooks/useUnattendedRun.ts` is what both pages share), with the
station drawn on that page beside the monitor (`Station`'s `embedded`)
and both ends of the line, and the monitor's broadcast, kept to that
machine. It is practice: the case and its rules are in that browser.

On the screen (`src/components/station`) a gas flow is a flowmeter tube
(`Flowmeter`), any other control a dial laid flat (`Dial`), and a drug's
amount a syringe (`Syringe`); a control is told from another by its unit
alone. All three are touched the same way (`useSlide`): drag, tap a place
on the scale, or use − and +, with the arrow keys, Page Up and Down, Home
and End for a keyboard. They send what − and + send: one `set` when the
control has been still for a moment, and for a drug nothing until Give.
The sources for what is drawn are in `docs/curriculum.md` ("Sources for a
learner station's controls").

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

What is not here yet: a run surviving its tab being closed, and a
station's on-screen lists of what it sent and of what it was told
surviving its reload (the session's log has what was done and what the
case said; the station's lists start again).
