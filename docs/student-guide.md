# Student guide — the student patient monitor

> ⚠️ **For simulation and education only. Not a medical device. Never use for clinical care.**

The student display is a simulated OR patient monitor. It mirrors what the
instructor drives from the faculty controller — you watch and respond as a
team; nothing on this screen is interactive except joining and the sound
toggle.

## Joining a session

1. Open **Student Display** from the home page (or go to `/student`).
2. Type the **4-character session code** shown on the instructor's controller
   and press **Join session** (capitalisation doesn't matter).
3. If it says "Waiting for session", the controller isn't reachable yet. After
   about 8 seconds with no answer it changes to **"No controller responded"**
   with a **Retry** button — check the code with your instructor, then retry.
   Once joined, you'll see the monitor in **standby**, or — if your
   instructor has turned it on — the **patient pre-brief** (history,
   allergies, airway exam and plan; read it while you wait). The live monitor
   starts when the instructor presses Start.

## Screens

The monitor has three screens, picked from the tabs under the alarm bar:

- **Vitals** — the bedside monitor: waveforms, heart rate, SpO₂, EtCO₂, blood
  pressure, temperature, the volatile agent and, when connected, the machine
  readings and twitch monitor. Only this screen makes sound.
- **Vent / airway** — laid out like an anesthesia machine's screen: airway
  pressure, flow and CO₂ traces one above the other, each with its numbers
  beside it (peak, mean and plateau pressure and PEEP; tidal and minute
  volume; end-tidal and inspired CO₂), then rate and compliance, the agent,
  inspired oxygen and the twitch monitor, with the oxygen and air flowmeters
  down the left. The pressure and flow traces are drawn from the machine
  readings; inspired oxygen follows the flowmeters, sooner at higher flow.
- **Extras** — blood gas and lab results as they come back.

The small ⧉ button beside each tab opens that screen in a **new window**, so a
lab with several screens can drag one window onto each and make each one
fullscreen. Every window shows the same alarms and clock. While another window
has **Vent / airway** open, the Vitals screen drops its machine-reading tiles so
the numbers are not on two screens; the **Vent tiles** button on the Vitals
screen switches between *auto* (that behaviour), *shown* and *hidden*, and is
remembered on that device. A dot on a tab means another window has that screen
open.

## Reading the monitor

- **Waveforms:** ECG lead II, plethysmograph (pulse oximetry), and capnograph
  (CO₂), sweeping like a real monitor, plus an arterial trace when the patient
  has an arterial line. The rhythm is not labelled — read it from the trace.
- **Capnogram:** drawn on a 0–50 mmHg scale (0–75 when the reading is above
  50). Between breaths it should fall back to zero; "Fi" beside the respiratory rate is the inspired CO₂, and a
  baseline that sits above zero means the patient is rebreathing. Watch the
  shape as well as the number.
- **ST level:** under the heart rate, "ST II" shows the ST-segment level in
  lead II in millimetres — negative is depression, positive is elevation. No
  alarm sounds for it; watch the number and the trace. When a second trace,
  **ECG V5**, is on screen it has its own "ST V5" — check both: ischemia
  often shows in one lead and not the other.
- **Numeric tiles:** HR, blood pressure, SpO₂, EtCO₂ (with respiratory rate),
  temperature, and end-tidal volatile agent (SEV, ISO or DES, with inspired
  fraction, MAC and depth). When the anesthesia machine is connected there
  are three more: airway pressure (peak, with plateau and PEEP), tidal volume
  (with minute volume) and inspired oxygen. When a twitch monitor is
  attached there is a **TOF** tile: the train-of-four ratio as a percentage
  when all four twitches are present, the count (for example 2/4) when fewer
  are, and the post-tetanic count (PTC) when there are none. Its four bars
  are the twitches of the last train; it re-measures every 15 seconds, so it
  shows the last measurement, not a live value. Small arrows
  show whether a value is trending up or down.
- **Elapsed clock:** scenario time since start. A **paused** badge means the
  instructor has frozen the scenario.

**About the blood pressure tile:** most scenarios use a non-invasive cuff
(**NIBP**), just like a real one — the number is the *last measurement*, and
the tile shows its age ("MAP 73 · 2:30 ago"). A reading from two minutes ago
may not reflect the patient *now*; if you want a fresh pressure, ask for the
cuff to be cycled. Scenarios with an arterial line show a continuous **ART**
pressure instead.

**A rhythm on the screen is not a pulse.** The ECG shows electrical activity
only. If the pleth is flat and SpO₂ shows dashes while the ECG still looks
organized, check for a pulse.

**Dashes mean no signal, not zero.** If SpO₂ shows `--`, the oximeter has no
pulse to read; if NIBP shows `--/--`, the cuff found no pressure. Look at the
patient and the rhythm, not for a number.

## Alarms and sound

- The small numbers beside a reading (for example `50–110` next to the heart
  rate) are its alarm limits. They depend on the patient: a monitor set for a
  child has different limits from one set for an adult. A 🔕 in their place
  means that number's alarms are switched off — it will not flash or sound,
  so check whether that is what you want.
- **You can set the alarms yourself**, unless your instructor has locked
  them. Tap a number (HR, SpO₂, EtCO₂, blood pressure, temperature, or the
  machine's airway pressure, tidal volume and inspired oxygen) to open its
  alarm setup: − and + move the **High** and **Low** limit, and
  **Alarms on/off** switches that number's alarms. The change applies to
  every display and is recorded for the debrief, as it would be charted in
  an OR. Alarms — these settings and the Silence key — are all you can
  operate from here.
- A yellow banner is a **warning** alarm; a flashing red banner is **critical**.
  "⏸ alarms paused" means the instructor has paused all alarms.
- **🔕 Silence**, at the top of the monitor, quiets the alarms sounding right
  now (unless your instructor has locked the alarms). They stay in the bar
  with a ✓ while the number is still out of range, and a new alarm — a
  different number, or the same one getting worse — will still sound.
  Silencing an alarm does not fix what caused it.
- Sound is **on by default**. If the top bar shows **🔈 tap for sound**, tap
  anywhere once — the browser needs that before it will play. The speaker
  button cycles full → low → off.
- You'll hear a per-beat pulse tone whose pitch falls as SpO₂ falls (listen
  for the drop, like a real pulse oximeter).
- Alarm sounds follow priority: **critical** is a repeating burst of ten
  quick, high pulses; a **warning** is three slower, lower pulses repeated
  less often.

## Display tips

- Refreshing or tapping can't change the patient. The one thing you can
  operate is the monitor's alarm setup (see Alarms and sound).
- For a projector or wall display, tap the fullscreen button in the top-right
  corner (or F11, ⌃⌘F on Mac), or install Capno as an app (PWA) for a
  chrome-free screen.
- A red **"Connection to controller lost — showing last received data"** banner
  means the instructor's window closed or lost connection; the numbers on
  screen are no longer live. It recovers by itself if the connection returns —
  otherwise the instructor will give you a new code to rejoin.
- **"Session ended"** means the scenario is over, ended by the instructor
  or by the case itself — nothing is wrong.
- When you've joined from a different device than the instructor's, small
  **Local/Cloud** sync dots sit in the bottom corner; a red Cloud dot means
  the display may be behind until the connection recovers.

## Working a case on your own (a solo run)

Your instructor may send you a link to a **solo run** (`/solo/…`). It
opens one page with the monitor across the top and a **learner station**
under it, laid out like a workstation. There is no code to type and
nothing to sign in to.

On a laptop or a tablet on its side the station is one bar, three panels
and one line along the foot, and each keeps its place: what you do in one
panel never moves another. From the left, the **machine** with the gas
flows and the **Airway** beside them, the **tray** of drugs and fluids,
and your **Actions** and **Checks**. On an upright tablet or a phone the
same parts are a page you scroll, the machine first. (A phone held on its
side is too short for both, so there the whole page scrolls.)

1. Read the patient's line, and the **Opening** under it if the case has
   one, and press **Start the case**. Once the case is running, the
   opening is under **Opening** on the station's bar.
2. **The tray.** Tap a drug or a fluid. On a narrow tray its amount opens
   in the tray's own place, with **‹ Tray** to go back; on a wide one it
   opens beside the tiles. Its name, its strength, the amount, the volume
   it is drawn up as and **Give** are in view together. The amount starts
   empty and **Give** waits until you have set one: draw it up on the
   syringe, or count it with − and +. Where a case offers amounts one tap
   away they are marked **Shortcuts**; what will be given is the amount
   between − and +, which **Give** repeats. Going back gives nothing, and
   the shelf is where you left it. If the tray has tabs, each tab is a
   shelf, and changing tab puts away what you had picked.
3. **The machine.** Drag a flowmeter's float, tap a mark, or use − and +;
   a setting counts a second after you let go. Where the panel is short,
   the machine's other controls are behind **Machine settings**, which
   opens them in the panel's place; **‹ Flows and airway** goes back.
4. **Airway.** Where the case has them, what goes on the patient and
   comes off again (a mask, an airway, a tube) is beside the gas flows.
   Each one reads how it stands now and offers the one thing you can do
   with it. One tap puts it on. Taking it off asks once more, in the same
   row: **Keep** is where you just tapped, and the answer that takes it
   off is to its left, so a second tap on the same spot can only keep it.
   While your press is on its way the device says so and takes no other.
5. **Actions and Checks.** Actions are what you report having done;
   Checks are what you look at or ask. They are listed by name, not in
   the order to do them. A button is plain until you press it; then it
   is tinted and marked (… while it can be undone or is being sent, ✓
   once recorded, ✕ if it was not done), and the foot says the same in
   words with the time. **Call out** on the bar
   is for saying what you see, and **Call for help** is always there.
6. **The foot.** A press is held for two seconds with **Undo** before it
   counts. The foot shows the newest thing you were told and the newest
   thing recorded, with how it stands (Undo takes it back, Sending,
   Recorded, Not done). Tap either to read everything before it, each
   line whole with its time; tap again, or elsewhere, to put the list
   away.
7. The case answers by its rules and ends at its own end. **Pause** holds
   the clock; **End** stops the case; afterwards you can run it again.
   Those two, and where the monitor is, are set apart at the end of the
   bar: they act on the run, not on the patient.

**The monitor in a tab of its own.** **Monitor in new tab** moves the
monitor to a second tab, for a second screen or a window beside this one,
and the station takes the whole page. What you were doing stays as it
was, an amount you were setting included. The run, its clock, Pause and
End stay on the first tab: keep it open. **Show monitor here** brings the
monitor back, and it comes back by itself if the other tab is closed or
your browser blocks it. The other tab starts silent until you tap it
once, as any display does.

It is practice. The case runs in your own browser, nothing is sent to
your instructor, and the record of your run stays on your device. If the
page is reloaded the run comes back where it stood; closing the tab ends
it. If the link says the case is not on this device, ask whoever sent it.
