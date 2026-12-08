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
| `outbox.ts` | The station's queue: a message is kept and sent again until the controller acknowledges it by its number. |
| `tablet.ts` | The station's model: a press is held with Undo before it is sent, a control settles before it is sent, and what the controller said back is kept for the record. |
| `device.ts` | What a station keeps in the tab: its key, its own name, and the number of its next message, so a reload does not start the count again. |

The controller's side is `src/lib/store/controllerStore.ts` (`fromStation`,
`heard`, `tickStations`) and `rulesRun.ts` (`post`).

What is not here yet: coming back to a session after the controller's page
is reloaded, and a station's unsent presses surviving its own reload.
