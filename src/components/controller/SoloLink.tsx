'use client';

import { Dialog } from '@/components/ui/Dialog';
import type { SessionMode } from '@/lib/rules/protocol';
import { soloUrl } from '@/lib/station/solo';
import { useEffect, useRef, useState } from 'react';

/**
 * The link of a solo run of a case: copy it to send to a learner, or open
 * it here. It names the case and how much the run coaches, and carries no
 * key: the run it opens is hosted by the page that opens it.
 */
export function SoloLink({ scenarioId, mode }: { scenarioId: string; mode?: SessionMode }) {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const url = () => soloUrl(window.location.origin, scenarioId, mode);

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
      <button className="btn-ghost btn-sm" onClick={copy} title="Copy the solo run link" data-testid="copy-solo-link">
        {copied ? 'Copied ✓' : 'Copy solo link'}
      </button>
      <button className="btn-secondary btn-sm" onClick={() => window.open(url(), '_blank', 'noopener')} data-testid="open-solo">
        Open solo run ↗
      </button>
      <Dialog open={manual} onClose={() => setManual(false)} title="Copy the solo run link">
        <p>This browser blocked automatic copying. Select the link below and copy it.</p>
        <input
          className="input mt-3 font-mono"
          readOnly
          value={manual ? url() : ''}
          aria-label="Solo run link"
          onFocus={(e) => e.currentTarget.select()}
          data-autofocus
        />
      </Dialog>
    </>
  );
}
