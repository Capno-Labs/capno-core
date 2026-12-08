'use client';

import { Dialog } from '@/components/ui/Dialog';
import { stationUrl } from '@/lib/station/line';
import { useEffect, useRef, useState } from 'react';

/**
 * The link a learner station joins a run by: copy it, or open it on this
 * machine. The link carries the run's join secret after the `#`, so it is
 * handed to the learners' device and to nothing else.
 */
export function StationLink({ code, secret }: { code: string; secret: string }) {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const url = () => stationUrl(window.location.origin, code, secret);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url());
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable (permissions / non-secure context) — show the
      // link so it can be selected and copied by hand.
      setManual(true);
    }
  };

  return (
    <>
      <button className="btn-ghost btn-sm" onClick={copy} title="Copy the learner station link" data-testid="copy-station-link">
        {copied ? 'Copied ✓' : 'Copy station link'}
      </button>
      <button
        className="btn-secondary btn-sm"
        onClick={() => window.open(url(), '_blank', 'noopener')}
        data-testid="open-station"
      >
        Open station ↗
      </button>
      <Dialog open={manual} onClose={() => setManual(false)} title="Copy the learner station link">
        <p>This browser blocked automatic copying. Select the link below and copy it.</p>
        <input
          className="input mt-3 font-mono"
          readOnly
          value={manual ? url() : ''}
          aria-label="Learner station link"
          onFocus={(e) => e.currentTarget.select()}
          data-autofocus
        />
      </Dialog>
    </>
  );
}
