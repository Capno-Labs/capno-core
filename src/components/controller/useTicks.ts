import { useEffect, useState } from 'react';
import { readTicks, writeTicks, type TickList } from '@/lib/store/keptTicks';

const NONE: ReadonlySet<string> = new Set();

/** The lines ticked off in this session, and how to tick or untick one. */
export function useTicks(list: TickList, sessionId: string | undefined): readonly [ReadonlySet<string>, (id: string) => void] {
  const [ticks, setTicks] = useState<{ sessionId: string | undefined; ids: ReadonlySet<string> }>({ sessionId: undefined, ids: NONE });
  // Read once the page is up: the server that drew it has no such storage.
  useEffect(() => {
    if (sessionId) setTicks({ sessionId, ids: readTicks(list, sessionId) });
  }, [list, sessionId]);
  const ids = sessionId !== undefined && ticks.sessionId === sessionId ? ticks.ids : NONE;
  const tick = (id: string) => {
    if (!sessionId) return;
    const next = new Set(ids);
    if (!next.delete(id)) next.add(id);
    writeTicks(list, sessionId, next);
    setTicks({ sessionId, ids: next });
  };
  return [ids, tick];
}
