'use client';

import { useState, type FormEvent } from 'react';
import { formatClock } from '@/lib/format';
import { amendEnded, useRunNotes } from '@/lib/store/afterEnd';
import { useControllerStore } from '@/lib/store/controllerStore';

/**
 * The box for a faculty note, under the monitor on the run screen: one line
 * and Add, always in reach. A note is timestamped with the session clock
 * and goes into the debrief record. The draft is kept here, so it is still
 * there when the instructor looks away to a tab and back. Once a note is
 * added the empty box shows it ("Last note at 0:12: ..."), so it is plain
 * that it was taken, and a screen reader is told. That takes no height:
 * under a monitor scaled to a short window there is none to spare, and a
 * line under the box would push the monitor's top out of sight. The rest
 * are in the Record tab. Written as the case ends by itself, a note goes
 * into the record that was kept. `short`: a hint for a narrow column, where
 * the longer one would be cut off.
 */
export function NoteBox({ short = false }: { short?: boolean }) {
  const { snapshot, addNote, tryRun } = useControllerStore();
  // The session with a learner station takes a note up to this long.
  const longest = useControllerStore((s) => (s.rules ? 2000 : undefined));
  const [text, setText] = useState('');
  const notes = useRunNotes();
  if (!snapshot) return null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (snapshot.status === 'ended') {
      const note = { t: snapshot.elapsedSec, text: text.trim(), postHoc: true };
      if (!note.text || !amendEnded({ kind: 'add-note', note })) return;
    } else {
      addNote(text);
    }
    setText('');
  };
  const last = notes?.at(-1);

  return (
    <form onSubmit={submit} className="relative flex gap-2" aria-label="Faculty note" data-note-box>
      <input
        className="input"
        placeholder={
          last
            ? `Last note at ${formatClock(last.t)}: ${last.text}`
            : tryRun
              ? 'A note, as in a real session. A try keeps none.'
              : short
                ? 'Add a faculty note…'
                : 'Note for the debrief, e.g. asked for cricoid pressure without indication'
        }
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={longest}
        aria-label="New note"
      />
      <button type="submit" className="btn-secondary shrink-0" disabled={!text.trim()}>
        Add
      </button>
      {/* Read out, not seen. The form is its positioned box, so that it
          stays inside the column that scrolls and never lengthens the page. */}
      <p className="sr-only" aria-live="polite" data-last-note>
        {last ? `Note added at ${formatClock(last.t)}: ${last.text}` : ''}
      </p>
    </form>
  );
}

/**
 * The notes taken so far, newest first: in the Record tab, beside the log.
 * Notes are written in the box under the monitor.
 */
export function NotesList() {
  const notes = useRunNotes();
  if (!notes) return null;
  if (notes.length === 0) {
    return (
      <p className="text-xs text-faint">
        No notes yet. Notes typed in the box under the monitor are timestamped and appear in the debrief record.
      </p>
    );
  }
  return (
    <ul className="space-y-1 text-sm" aria-label="Faculty notes">
      {[...notes].reverse().map((n, i) => (
        <li key={i} className="rounded-ctl bg-panel-2 px-2 py-1">
          <span className="mr-2 font-mono text-xs tabular-nums text-faint">{formatClock(n.t)}</span>
          {n.text}
        </li>
      ))}
    </ul>
  );
}
