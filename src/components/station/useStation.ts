'use client';

import { useEffect, useState } from 'react';
import type { LearnerView } from '@/lib/rules/case/view';
import { keepNextSeq, keepWaitingInputs, nextSeq, waitingInputs, type TabStorage } from '@/lib/station/device';
import { keepStationHistory, stationHistory } from '@/lib/station/history';
import { type LineEnd, stationEnd, stationEndOnThisMachine } from '@/lib/station/line';
import { Outbox } from '@/lib/station/outbox';
import { StationTablet } from '@/lib/station/tablet';
import type { HostMessage, SessionState, StationMessage } from '@/lib/station/wire';

/** A station asks the controller how to draw itself this often until it
 *  has been told, and again while a running session has gone quiet. */
export const HELLO_MS = 2000;
/**
 * A running session tells its stations the clock each second. One that
 * has said nothing for this long has gone: the page says so and stops
 * taking presses. A session that is not running sends nothing, so quiet
 * means nothing then.
 */
export const STALE_MS = 5000;

/** One station's line to the controller, and the model of what was pressed. */
export interface Linked {
  model: StationTablet;
  outbox: Outbox;
  /** How to draw the station; null until the controller has said. */
  view: LearnerView | null;
  /** Whether the session is running; null before the controller has said. */
  state: SessionState | null;
  elapsedSec: number;
  /** A running session has gone quiet. */
  lost: boolean;
}

/** The tab's own storage, or null where the browser refuses it. */
export function tabStorage(): TabStorage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** `here`: the station is drawn on the page that hosts its run, so its end
 *  of the line stays in this page. `pad`: it is not on a line at all,
 *  but at the instructor's pad on the run screen, which opens this end
 *  (`learnerPad` of the controller store). */
export function useStation(
  code: string,
  secret: string,
  device: string,
  here: boolean | 'machine' = false,
  pad?: () => LineEnd<StationMessage, HostMessage> | null,
): Linked | null {
  const [linked, setLinked] = useState<Linked | null>(null);
  const [, redraw] = useState(0);

  useEffect(() => {
    const storage = tabStorage();
    // What the station shows of this attempt is kept in the tab as it
    // changes, for the page that comes back after a reload (`history.ts`).
    // The instructor's pad keeps none: its list is the session's own log.
    let keptAs = '';
    let made: StationTablet | null = null;
    const keep = () => {
      if (pad || !made || !made.settled) return;
      const history = made.history();
      const as = JSON.stringify(history);
      if (as === keptAs) return;
      keptAs = as;
      keepStationHistory(storage, code, secret, device, history);
    };
    const changed = () => {
      keep();
      redraw((n) => n + 1);
    };
    // A pad with no run to enter into is not replaced by a line: nothing is drawn.
    // 'machine': a window of its own, on a run kept to its machine (a try).
    const line = pad ? pad() : here === 'machine' ? stationEndOnThisMachine(code, secret) : stationEnd(code, secret, here);
    if (!line) return;
    const setTimer = (run: () => void, ms: number) => window.setTimeout(run, ms);
    const clearTimer = (timer: unknown) => window.clearTimeout(timer as number);
    const firstNumber = nextSeq(storage);
    const waiting = waitingInputs(storage, code, secret);
    const outbox = new Outbox({
      device,
      send: (message) => line.send(message),
      setTimer,
      clearTimer,
      changed,
      // A reloaded tab has the same name: it goes on from its last number.
      startAt: firstNumber,
      numbered: (next) => keepNextSeq(storage, next),
      // And sends again what it had not had acknowledged.
      waiting,
      kept: (waiting) => keepWaitingInputs(storage, code, secret, waiting),
      acknowledged: (message) => model.delivered(message.actions),
    });
    const model: StationTablet = new StationTablet({
      device,
      // Every press takes a number at least, so the next number is one no press has had.
      firstPress: firstNumber,
      send: (actions) => outbox.enqueue(actions),
      setTimer,
      clearTimer,
      changed,
      ...(pad
        ? {}
        : {
            restored: stationHistory(storage, code, secret, device),
            stillWaiting: new Set(
              waiting.flatMap((message) =>
                (message.actions as readonly Partial<{ type: string; utteranceId: string }>[]).flatMap((a) =>
                  a.type !== 'utterance' && typeof a.utteranceId === 'string' ? [a.utteranceId] : [],
                ),
              ),
            ),
          }),
    });
    made = model;
    keep();
    const now: Linked = { model, outbox, view: null, state: null, elapsedSec: 0, lost: false };
    let heardAt = Date.now();

    const unlisten = line.onMessage((message) => {
      heardAt = Date.now();
      now.lost = false;
      if (message.t === 'view') now.view = message.view;
      else if (message.t === 'tick') {
        now.state = message.state;
        now.elapsedSec = message.elapsedSec;
        model.setClock(message.elapsedSec);
        model.heard(message.elapsedSec, message.state === 'running' || message.state === 'paused');
        if (message.state !== 'running') model.handsOff();
      } else if (message.t === 'out') model.receive(message.outs);
      else if (message.t === 'devices') model.setDevices(message.devices);
      else outbox.acknowledge(message.device, message.seq);
      changed();
    });

    // A hello asks the controller to say the view and the clock again.
    const hello = () => line.send({ t: 'hello', device });
    hello();
    const beat = window.setInterval(() => {
      const lost = now.state === 'running' && Date.now() - heardAt > STALE_MS;
      if (lost !== now.lost) {
        now.lost = lost;
        changed();
      }
      if (!now.view || lost) hello();
    }, HELLO_MS);
    setLinked(now);
    // Leaving or reloading the page is not Undo: what is still held goes on
    // its way, and is kept to be sent again by the page that comes back.
    const leaving = () => model.sendAll();
    window.addEventListener('pagehide', leaving);

    return () => {
      window.removeEventListener('pagehide', leaving);
      leaving();
      window.clearInterval(beat);
      unlisten();
      model.close();
      outbox.close();
      line.close();
    };
  }, [code, secret, device, here, pad]);

  return linked;
}
