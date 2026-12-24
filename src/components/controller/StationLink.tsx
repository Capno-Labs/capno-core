'use client';

import { StationQr } from '@/components/controller/StationQr';
import { Dialog } from '@/components/ui/Dialog';
import { stationUrl } from '@/lib/station/line';
import { useEffect, useRef, useState } from 'react';

/**
 * The link a learner station joins a run by: copy it, or open it on this
 * machine. The link carries the run's join secret after the `#`, so it is
 * handed to the learners' device and to nothing else.
 */
export function StationLink({
  code,
  secret,
  otherDevices,
  thisMachine = false,
}: {
  code: string;
  secret: string;
  otherDevices: boolean;
  /** The run is told to its own machine only (a try): the link opens a station that keeps to it. */
  thisMachine?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  const [qr, setQr] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const url = () => stationUrl(window.location.origin, code, secret, thisMachine);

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
      {otherDevices && (
        <button className="btn-ghost btn-sm" onClick={() => setQr(true)} data-testid="show-station-qr">
          QR code
        </button>
      )}
      <Dialog open={qr} onClose={() => setQr(false)} title="Open the learner station on another device">
        <p>Point the device’s camera at the code. It opens the station for this run and nothing else.</p>
        <div className="mt-3 flex justify-center">{qr && <StationQr text={url()} size={260} />}</div>
        <p className="mt-3 text-xs text-faint">
          The code carries this run’s key, like the link. Show it to the learners’ device only, and close this when it
          has been scanned.
        </p>
      </Dialog>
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
