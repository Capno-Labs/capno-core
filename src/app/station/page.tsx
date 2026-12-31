'use client';

import { useEffect, useRef, useState } from 'react';
import { Station } from '@/components/station/Station';
import { StationNotice } from '@/components/station/StationNotice';
import { tabStorage } from '@/components/station/useStation';
import { isValidSessionCode } from '@/lib/engine';
import { claimDevice, readStationLink } from '@/lib/station/device';
import { saysThisMachine, secretFromHash } from '@/lib/station/line';

/**
 * The learner station: `/station?code=XXXX#k=<secret>`, the link the
 * faculty controller gives for a run. The code says which session; the
 * secret after the `#` is what joins it, because what a station sends
 * changes the session (CLAUDE.md, invariant 3).
 *
 * The secret is moved out of the address bar into the tab's own storage as
 * the page opens, so it is not left where it can be read off the screen or
 * copied with the address; a reload finds it there.
 *
 * The next learner's link can have the same code and another secret (the
 * display's code is handed on from one run to the next). Opened in a tab
 * that already shows a station, a browser changes the part after the `#`
 * and does not load the page again. The page takes that link as it takes
 * the first: the secret is kept and taken out of the address, and the
 * station is made anew for it, with nothing of the one before. The
 * station that was there is closed first, and what it sends goes to the
 * run it was joined to and no other (its line is that run's secret's).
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
    /** Read the link in the address, keep its secret out of sight, and open the station it is for. */
    const open = () => {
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
    };
    // Another link opened in this tab, with only the part after the `#`
    // new: the browser tells the page and loads nothing. A fragment that is
    // no station's secret is not a link, and changes nothing.
    const another = () => {
      if (secretFromHash(window.location.hash) === null) return;
      // Nothing of the station before is drawn while the new one is opened.
      setOpened(null);
      open();
    };
    window.addEventListener('hashchange', another);
    if (!read.current) {
      read.current = true;
      open();
    }
    return () => window.removeEventListener('hashchange', another);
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
  // One station to a run: another run's is made anew, and keeps no dose
  // half chosen, no open panel and no list of the one before.
  return <Station key={`${opened.code}:${opened.secret}`} code={opened.code} secret={opened.secret} device={opened.device} thisMachine={opened.thisMachine} />;
}
