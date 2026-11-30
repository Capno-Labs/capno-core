'use client';

/**
 * The extras screen: results the session releases to learners (blood gases,
 * labs). Nothing is released yet in this version, so it shows the empty
 * state a learner sees before any result arrives.
 */
export function ExtrasView() {
  return (
    <div className="relative flex flex-1 flex-col items-center justify-center gap-2 rounded-lg bg-monitor-panel/50 p-6 text-center ring-1 ring-monitor-grid">
      <p className="text-lg font-bold uppercase tracking-widest text-monitor-ink/80">No results yet</p>
      <p className="max-w-md text-sm text-monitor-ink/60">
        Blood gases and lab results appear here when they come back.
      </p>
    </div>
  );
}
