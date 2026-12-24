'use client';

import { create } from 'zustand';
import { createSyncChannels, type SyncChannel, type TransportHealth } from '../sync';
import type { DisplaySnapshot } from '../sync/displaySnapshot';
import {
  parseDisplayPresence,
  PRESENCE_HEARTBEAT_MS,
  PresenceTracker,
  sameViews,
  type MonitorView,
} from '../sync/displayPresence';
import { newRequestId, type MonitorRequest } from '../sync/monitorRequest';

/**
 * Student display store — a mirror. Joins a session by code and renders
 * whatever snapshot the faculty controller last broadcast. It never changes
 * simulation state: besides `hello`, the one thing it sends is a request to
 * operate the monitor's alarm setup, which the controller checks and
 * applies; the result comes back in the next snapshot. It also tells the
 * session's other displays which views this window has open, and hears
 * theirs (displayPresence.ts), so a lab can spread the views over screens.
 *
 * Liveness: the controller broadcasts a snapshot every 500 ms whether the
 * sim is running or not, so a local watchdog can detect a dead controller
 * (crashed tab, network loss) without any protocol additions.
 */

/** No snapshot within this window after `hello` → the code is likely wrong. */
const JOIN_TIMEOUT_MS = 8000;
/** No snapshot for this long while live (≈8 missed broadcasts) → stale. */
const STALE_AFTER_MS = 4000;

export type StudentPhase = 'idle' | 'joining' | 'live' | 'stale' | 'ended' | 'join_failed';

interface StudentState {
  sessionId: string;
  snapshot: DisplaySnapshot | null;
  phase: StudentPhase;
  /** Per-transport sync state for the health indicator. */
  syncHealth: TransportHealth[];
  /** `thisMachine`: the link said the run is kept to its own machine (a try),
   *  so this display listens and speaks on this machine's channel only. */
  join: (sessionId: string, thisMachine?: boolean) => void;
  /** Whether the session joined is one kept to its own machine: what a
   *  retry and every window opened from this one go by. */
  thisMachine: boolean;
  /** Join the same session again, as it was joined: on the same channels. */
  rejoin: () => void;
  leave: () => void;
  /** Ask the session to operate the monitor's alarm setup. */
  requestMonitor: (request: MonitorRequest) => void;
  /** Views the session's other displays have open. */
  otherViews: MonitorView[];
  /** Tell the other displays which views this window shows. */
  setOwnViews: (views: MonitorView[]) => void;
}

let channel: SyncChannel | null = null;
let watchdog: ReturnType<typeof setInterval> | null = null;
let joinedAtMs = 0;
let lastSnapshotAtMs = 0;
let lastPresenceAtMs = 0;
/** This window, to the other displays. New on every join. */
let displayId = '';
let ownViews: MonitorView[] = ['vitals'];
const presence = new PresenceTracker();

function announce() {
  lastPresenceAtMs = Date.now();
  channel?.send({ type: 'display', displayId, views: ownViews });
}

function clearWatchdog() {
  if (watchdog) {
    clearInterval(watchdog);
    watchdog = null;
  }
}

export const useStudentStore = create<StudentState>((set, get) => ({
  sessionId: '',
  thisMachine: false,
  snapshot: null,
  phase: 'idle',
  syncHealth: [],
  otherViews: [],

  join: (sessionId, thisMachine = false) => {
    const code = sessionId.trim().toUpperCase();
    if (!code) return;
    get().leave();
    channel = createSyncChannels(code, { here: thisMachine });
    channel.onStatus(() => set({ syncHealth: channel ? channel.getHealth() : [] }));
    channel.onMessage((m) => {
      if (m.type === 'snapshot') {
        lastSnapshotAtMs = Date.now();
        // Already cut down to the monitor fields by the channel, whatever
        // was sent (a controller tab from before displays were sent less
        // still sends the whole session snapshot).
        set({ snapshot: m.snapshot, phase: 'live' });
      }
      if (m.type === 'bye') set({ phase: 'ended' });
      if (m.type === 'display') {
        const heard = parseDisplayPresence(m);
        if (!heard || heard.displayId === displayId) return;
        const isNew = !presence.has(heard.displayId) && heard.views.length > 0;
        presence.record(heard, Date.now());
        const open = presence.openViews();
        if (!sameViews(open, get().otherViews)) set({ otherViews: open });
        // A display that just appeared hears about this one at once, not
        // up to a heartbeat later.
        if (isNew) announce();
      }
    });
    joinedAtMs = Date.now();
    displayId = newRequestId();
    presence.clear();
    set({
      sessionId: code,
      thisMachine,
      snapshot: null,
      phase: 'joining',
      syncHealth: channel.getHealth(),
      otherViews: [],
    });
    watchdog = setInterval(() => {
      const now = Date.now();
      if (now - lastPresenceAtMs >= PRESENCE_HEARTBEAT_MS) announce();
      if (presence.prune(now)) set({ otherViews: presence.openViews() });
      const { phase } = get();
      if (phase === 'joining' && Date.now() - joinedAtMs > JOIN_TIMEOUT_MS) {
        set({ phase: 'join_failed' });
      } else if (phase === 'live' && Date.now() - lastSnapshotAtMs > STALE_AFTER_MS) {
        // Keep the last snapshot on screen; recovery is automatic because
        // any later snapshot flips the phase back to live.
        set({ phase: 'stale' });
      }
    }, 1000);
    // Ask the controller for an immediate snapshot (covers late join/refresh).
    channel.send({ type: 'hello' });
    announce();
  },

  setOwnViews: (views) => {
    if (sameViews(views, ownViews)) return;
    ownViews = views;
    announce();
  },

  requestMonitor: (request) => {
    channel?.send({ type: 'monitor', id: newRequestId(), request });
  },

  leave: () => {
    clearWatchdog();
    // Tell the other displays this window's views are gone, rather than
    // leaving them to time it out.
    channel?.send({ type: 'display', displayId, views: [] });
    channel?.close();
    channel = null;
    presence.clear();
    set({ sessionId: '', thisMachine: false, snapshot: null, phase: 'idle', syncHealth: [], otherViews: [] });
  },

  rejoin: () => {
    // Read before joining, which leaves first.
    const { sessionId, thisMachine } = get();
    if (sessionId) get().join(sessionId, thisMachine);
  },
}));
