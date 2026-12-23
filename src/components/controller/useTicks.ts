import { useSyncExternalStore } from 'react';
import { onTicks, readTicks, writeTicks, type TickList } from '@/lib/store/keptTicks';

const NONE: ReadonlySet<string> = new Set();

/** The lines ticked off in this session, and how to tick some, or untick
 *  those that are ticked. Every place that asks sees the same ticks. */
export function useTicks(list: TickList, sessionId: string | undefined): readonly [ReadonlySet<string>, (...ids: string[]) => void] {
  const ticked = useSyncExternalStore(
    onTicks,
    () => (sessionId === undefined ? NONE : readTicks(list, sessionId)),
    () => NONE,
  );
  const tick = (...ids: string[]) => {
    if (sessionId === undefined) return;
    const next = new Set(ticked);
    for (const id of ids) if (!next.delete(id)) next.add(id);
    writeTicks(list, sessionId, next);
  };
  return [ticked, tick];
}
