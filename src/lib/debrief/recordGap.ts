import type { SimSnapshot } from '../engine/types';

/** Written in the record of a run that came back after its page was reloaded
 *  when the tab had had no room for the last of what was done before. */
export const GAP_NOTE =
  'The browser had no room to keep the last of what was done before the page was reloaded. It is not in this record.';

/** From when on a record may lack what was done, in scenario seconds, or
 *  null: it is whole. What is not in it from there says nothing of the
 *  learner. Read from the log, which no one edits; the note can be deleted. */
export function recordGapAt(snapshot: Pick<SimSnapshot, 'log'>): number | null {
  return snapshot.log.find((entry) => entry.kind === 'note' && entry.label === GAP_NOTE)?.t ?? null;
}
