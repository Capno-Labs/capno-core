'use client';

import type { ReleasedResult, ResultFlag } from '@/lib/engine/types';

// A value outside its range is drawn in the caution orange, a critical one
// in the critical-alarm red. Not the warning yellow: on a dark monitor it is
// too close to the EtCO₂ amber, which nothing else may look like.
const FLAG_CLASS: Record<ResultFlag, string> = {
  low: 'text-orange-300',
  high: 'text-orange-300',
  critical: 'text-red-300',
};
const FLAG_MARK: Record<ResultFlag, string> = { low: 'L', high: 'H', critical: '!!' };
const FLAG_NAME: Record<ResultFlag, string> = { low: 'low', high: 'high', critical: 'critical' };

function formatClock(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = Math.floor(totalSec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * The extras screen: results the session has released to learners (blood
 * gases, labs), newest first, each stamped with the scenario time it came
 * back. Values outside their range carry the lab's L / H / !! mark.
 */
export function ExtrasView({ results }: { results: readonly ReleasedResult[] }) {
  if (results.length === 0) {
    return (
      <div className="relative flex flex-1 flex-col items-center justify-center gap-2 rounded-lg bg-monitor-panel/50 p-6 text-center ring-1 ring-monitor-grid">
        <p className="text-lg font-bold uppercase tracking-widest text-monitor-ink/80">No results yet</p>
        <p className="max-w-md text-sm text-monitor-ink/60">
          Blood gases and lab results appear here when they come back.
        </p>
      </div>
    );
  }
  const newestFirst = [...results].reverse();
  return (
    <div className="relative flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto rounded-lg bg-monitor-panel/50 p-3 ring-1 ring-monitor-grid">
      {newestFirst.map((r, i) => (
        <section
          key={r.releaseId}
          className={`rounded-md bg-monitor-bg/60 p-3 ring-1 ${i === 0 ? 'ring-monitor-ink/40' : 'ring-monitor-grid'}`}
          aria-label={`${r.label}, back at ${formatClock(r.atSec)}`}
        >
          <header className="mb-2 flex items-baseline justify-between gap-3">
            <h2 className="text-base font-bold uppercase tracking-wider text-monitor-ink md:text-lg">{r.label}</h2>
            <span className="font-mono text-sm tabular-nums text-monitor-ink/60">{formatClock(r.atSec)}</span>
          </header>
          <dl className="grid gap-x-6 gap-y-1 font-mono grid-cols-[repeat(auto-fill,minmax(14rem,1fr))]">
            {r.items.map((item, j) => (
              <div key={j} className="flex items-baseline justify-between gap-3 border-b border-monitor-grid/60 py-1">
                <dt className="text-sm text-monitor-ink/70">{item.name}</dt>
                <dd className={`text-xl font-bold tabular-nums md:text-2xl ${item.flag ? FLAG_CLASS[item.flag] : 'text-monitor-ink'}`}>
                  {item.value}
                  {item.unit && <span className="ml-1 text-xs font-normal text-monitor-ink/60">{item.unit}</span>}
                  {item.flag && (
                    <span className="ml-1.5 text-xs" aria-label={FLAG_NAME[item.flag]}>
                      {FLAG_MARK[item.flag]}
                    </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
          {r.note && <p className="mt-2 text-xs text-monitor-ink/60">{r.note}</p>}
        </section>
      ))}
    </div>
  );
}
