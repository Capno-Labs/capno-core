'use client';

import { useEffect, useRef, useState } from 'react';
import { Station } from '@/components/station/Station';
import { StationNotice } from '@/components/station/StationNotice';
import { tabStorage } from '@/components/station/useStation';
import { isValidSessionCode } from '@/lib/engine';
import { claimDevice, readStationLink } from '@/lib/station/device';
import { saysThisMachine } from '@/lib/station/line';

/**
 * The learner station: `/station?code=XXXX#k=<secret>`, the link the
 * faculty controller gives for a run. The code says which session; the
 * secret after the `#` is what joins it, because what a station sends
 * changes the session (CLAUDE.md, invariant 3).
 *
 * The secret is moved out of the address bar into the tab's own storage as
 * the page opens, so it is not left where it can be read off the screen or
 * copied with the address; a reload finds it there.
 */

type Opened = { code: string; secret: string; device: string; thisMachine: boolean } | 'no-key';

export default function StationPage() {
  // Read once the page is in the browser: the link's fragment never
  // reaches a server, and the first paint is the same either way.
  const [opened, setOpened] = useState<Opened | null>(null);
  // Read once: the first read takes the secret out of the address bar, so
  // a second (a development build runs effects twice) would not find it
  // there, and where the browser refuses storage would find it nowhere.
  const read = useRef(false);

  useEffect(() => {
    if (read.current) return;
    read.current = true;
    const storage = tabStorage();
    const link = readStationLink(window.location.search, window.location.hash, storage, isValidSessionCode);
    if (!link) {
      setOpened('no-key');
      return;
    }
    if (link.fromLink) {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    }
    // A run kept to its own machine says so in the link's query, which
    // stays in the address: a reload keeps to this machine too.
    const thisMachine = saysThisMachine(window.location.search);
    void claimDevice(storage, (bytes) => crypto.getRandomValues(bytes), navigator.locks ?? null).then((device) =>
      setOpened({ code: link.code, secret: link.secret, device, thisMachine }),
    );
  }, []);

  if (opened === null) return null;
  if (opened === 'no-key') {
    return (
      <StationNotice>
        <p className="text-base font-semibold text-ink">This link has no key in it.</p>
        <p>A learner station is opened from the Set up tab of the faculty controller’s run screen.</p>
      </StationNotice>
    );
  }
  return <Station code={opened.code} secret={opened.secret} device={opened.device} thisMachine={opened.thisMachine} />;
}
