'use client';

import { useState, type FormEvent } from 'react';
import { formatClock } from '@/lib/format';
import { useControllerStore } from '@/lib/store/controllerStore';

/**
 * The box for a faculty note, under the monitor on the run screen: one line
 * and Add, always in reach. A note is timestamped with the session clock
 * and goes into the debrief record. The draft is kept here, so it is still
 * there when the instructor looks away to a tab and back. The last note
 * added is shown under the box, so it is plain that it was taken; the rest
 * are in the Record tab.
 */
export function NoteBox() {
  const { snapshot, addNote } = useControllerStore();
  const [text, setText] = useState('');
  if (!snapshot) return null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    addNote(text);
    setText('');
  };
  const last = snapshot.notes.at(-1);

  return (
    <form onSubmit={submit} className="space-y-1" aria-label="Faculty note" data-note-box>
      <div className="flex gap-2">
        <input
          className="input"
          placeholder="Note for the debrief, e.g. asked for cricoid pressure without indication"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="New note"
        />
        <button type="submit" className="btn-secondary shrink-0" disabled={!text.trim()}>
          Add
        </button>
      </div>
      {last && (
        <p className="truncate text-xs text-muted" data-last-note title={last.text}>
          Last note, at <span className="font-mono tabular-nums">{formatClock(last.t)}</span>: {last.text}
        </p>
      )}
    </form>
  );
}

/**
 * The notes taken so far, newest first: in the Record tab, beside the log.
 * Notes are written in the box under the monitor.
 */
export function NotesList() {
  const notes = useControllerStore((s) => s.snapshot?.notes);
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
