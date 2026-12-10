# The learner station

A touch screen the learners work the case on: they give the drugs, turn the
machine's controls, report each step and say what they see, and the case
answers by its rules (`src/lib/rules`). The page is `/station`.

> Simulation only — not for clinical use.

The rules for what a station is and may do are CLAUDE.md, invariant 3. In
short: the faculty controller hosts the session and is the one authority; a
station sends learner actions from the rules runtime's closed list and
nothing else; it is joined by a secret in its link, not by the session
code; and it is sent names, units and ranges, never the rules, the marks
or the vitals.

| File | What it is |
|---|---|
| `wire.ts` | The messages both ways, as zod schemas, and the one place that sorts what a session says back into what a station is sent and what stays on the controller. |
| `line.ts` | The line itself and the join secret. A BroadcastChannel always (one machine, no network), and Supabase Realtime broadcast when it is configured (any device), on a channel named from a hash of the secret. The controller numbers what it sends, so a station takes each message once over two transports. |
| `outbox.ts` | The station's queue: a message is kept and sent again until the controller acknowledges it by its number. What is waiting is kept in the tab, so a reloaded station sends it again. |
| `tablet.ts` | The station's model: a press is held with Undo before it is sent, a control settles before it is sent, and what the controller said back is kept for the record. |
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

The controller's side is `src/lib/store/controllerStore.ts` (`fromStation`,
`heard`, `tickStations`) and `rulesRun.ts` (`post`).

The controller's side also keeps the run in its tab (`src/lib/store/keptRun.ts`)
and brings it back after a reload by replaying its inputs
(`RulesRun`'s `resume`, `src/lib/store/resumeRun.ts`): the same session,
code and station key, and the count of what each station has sent.

What is not here yet: a run surviving its tab being closed, and a
station's on-screen record of what it sent surviving its reload (the
session has it; the station's list starts again).
