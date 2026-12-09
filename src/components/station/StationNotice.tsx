import type { ReactNode } from 'react';

export const SAFETY = 'Simulation only — not for clinical use';

/** The safety line every screen of a learner station carries. */
export function SafetyLine({ className = '' }: { className?: string }) {
  return (
    <p className={`font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-faint ${className}`}>{SAFETY}</p>
  );
}

/** A learner station with nothing to draw yet: a few words in the middle
 *  of the screen. */
export function StationNotice({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center p-6" data-testid="station-notice">
      <div className="card w-full max-w-md space-y-3 text-center">
        <p className="label">Learner station</p>
        <div className="space-y-2 text-sm text-ink-2">{children}</div>
        <SafetyLine />
      </div>
    </main>
  );
}
