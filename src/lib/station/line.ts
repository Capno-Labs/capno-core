import type { RealtimeChannel } from '@supabase/supabase-js';
import { z } from 'zod';
import { getSupabase, supabaseConfigured } from '../sync/supabase';
import { hostMessageSchema, stationMessageSchema, type HostMessage, type StationMessage } from './wire';

/**
 * The line between a learner station and the controller that hosts its
 * session. A station is joined by a secret in its link, not by the
 * session's four-character code, because what it sends changes the session
 * (CLAUDE.md, invariant 3).
 *
 * The line runs over whatever transports there are, as the displays' sync
 * channel does:
 *
 * - a BroadcastChannel, always: the tabs and windows of one browser
 *   profile on one machine, with no network. Its name carries the secret
 *   and never leaves the machine;
 * - the page itself, for a station drawn on the page that hosts its run
 *   (a solo run): that page's own, and no other window's;
 * - Supabase Realtime broadcast, when it is configured: any device. Its
 *   channel is named from a hash of the secret, so the secret itself is
 *   not sent to the server. Nothing is stored there.
 *
 * A station in another window can hear a message twice. The controller numbers
 * what it sends and a station takes each number once; what a station
 * sends is numbered by the station already (`seq`), and a repeated
 * `hello` only has the controller say the same again.
 */

const SECRET_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
export const SECRET_LENGTH = 22;

/** A new join secret, from the random bytes the caller supplies. */
export function stationSecret(random: Uint8Array): string {
  return Array.from(random.slice(0, SECRET_LENGTH), (n) => SECRET_ALPHABET[n % SECRET_ALPHABET.length]).join('');
}

export function isStationSecret(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.length === SECRET_LENGTH && [...value].every((c) => SECRET_ALPHABET.includes(c));
}

/** The station's link: the code in the query, the secret after the `#`,
 *  which a browser does not send to a server. `thisMachine`: the run is
 *  told to its own machine only (a try of a draft), and the link says so,
 *  so that the station it opens keeps to this machine too. */
export function stationUrl(origin: string, code: string, secret: string, thisMachine = false): string {
  return `${origin}/station?code=${encodeURIComponent(code)}${thisMachine ? `&${THIS_MACHINE}=1` : ''}#k=${secret}`;
}

/** The word in a station's or a display's link for a run kept to its own machine. */
export const THIS_MACHINE = 'here';

/** Whether a link's query says its run is kept to this machine. */
export const saysThisMachine = (search: string): boolean => new URLSearchParams(search).get(THIS_MACHINE) === '1';

/**
 * A station's end of the line, in a window of its own, of a run that is
 * told to its own machine only: this machine's channel between windows and
 * no other, whatever is configured. Nothing it sends leaves the machine.
 */
export function stationEndOnThisMachine(code: string, secret: string): LineEnd<StationMessage, HostMessage> {
  return stationEndOver(fixedTransports([broadcastTransport(localName(code, secret))]));
}

/** The secret a station's link carries after the `#`, if it carries one. */
export function secretFromHash(hash: string): string | null {
  const value = new URLSearchParams(hash.replace(/^#/, '')).get('k');
  return isStationSecret(value) ? value : null;
}

/** Whether a station on another device can reach the controller. */
export function stationsReachOtherDevices(): boolean {
  return supabaseConfigured();
}

/** What names the line on the server: the first half of the secret's
 *  SHA-256, in hex. Knowing it joins the channel; it does not give the
 *  secret back. */
export async function secretTag(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return Array.from(new Uint8Array(digest).slice(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Something that carries plain JSON both ways between the ends of a line. */
export interface Transport {
  send(raw: unknown): void;
  onMessage(handler: (raw: unknown) => void): () => void;
  close(): void;
}

/** Tabs and windows of one browser on one machine, with nothing in between. */
export function broadcastTransport(name: string): Transport {
  const bc = new BroadcastChannel(name);
  const handlers = new Set<(raw: unknown) => void>();
  bc.onmessage = (ev: MessageEvent<unknown>) => {
    for (const h of handlers) h(ev.data);
  };
  return {
    send(raw) {
      try {
        bc.postMessage(raw);
      } catch {
        // Channel already closed — ignore.
      }
    },
    onMessage(handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    close() {
      handlers.clear();
      bc.close();
    },
  };
}

/** The ends in this page, by the name of their line. */
const inPage = new Map<string, Set<(raw: unknown) => void>>();

/**
 * This page and nothing else. A browser that duplicates a tab copies the
 * run it keeps, with its code and its secret, so two pages can host a run
 * by one name: what is pressed at the station drawn on one of them is that
 * page's, and is not to reach the other. Delivered a moment later and as a
 * copy, as a BroadcastChannel does.
 */
export function pageTransport(name: string): Transport {
  const ends = inPage.get(name) ?? new Set<(raw: unknown) => void>();
  inPage.set(name, ends);
  const handlers = new Set<(raw: unknown) => void>();
  const hear = (raw: unknown) => {
    for (const h of handlers) h(raw);
  };
  ends.add(hear);
  return {
    send(raw) {
      const copy = JSON.stringify(raw);
      queueMicrotask(() => {
        for (const end of [...ends]) if (end !== hear) end(JSON.parse(copy));
      });
    },
    onMessage(handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    close() {
      handlers.clear();
      ends.delete(hear);
      if (ends.size === 0 && inPage.get(name) === ends) inPage.delete(name);
    },
  };
}

/** Any device, through Supabase Realtime broadcast: ephemeral, nothing is
 *  written. Null when Supabase is not configured. */
export function realtimeTransport(name: string): Transport | null {
  const supabase = getSupabase();
  if (!supabase) return null;
  const handlers = new Set<(raw: unknown) => void>();
  const channel: RealtimeChannel = supabase.channel(name, { config: { broadcast: { self: false } } });
  channel.on('broadcast', { event: 'line' }, (payload) => {
    for (const h of handlers) h(payload.payload);
  });
  // supabase-js reconnects and rejoins on its own. A message sent while it
  // is away is lost here, and the line's ends make up for it: a station
  // sends until it is acknowledged, and asks again for what it is missing.
  channel.subscribe();
  return {
    send(raw) {
      void channel.send({ type: 'broadcast', event: 'line', payload: raw }).catch(() => undefined);
    },
    onMessage(handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    close() {
      handlers.clear();
      void supabase.removeChannel(channel);
    },
  };
}

const localName = (code: string, secret: string) => `capno-station:${code.toUpperCase()}:${secret}`;
const remoteName = (code: string, tag: string) => `capno-station:${code.toUpperCase()}:${tag}`;

/** The transports of a line, as they come: the local one at once, the
 *  remote one when its name has been worked out. */
export interface Transports {
  each(use: (transport: Transport) => void): void;
  /** Called with each transport there is and each that joins later. */
  onJoin(use: (transport: Transport) => void): void;
  close(): void;
}

/** The controller's transports on this machine: the station on its own page,
 *  and those in other windows. */
const hostTransports = (code: string, secret: string): Transport[] => [
  pageTransport(localName(code, secret)),
  broadcastTransport(localName(code, secret)),
];

/** The transports a line runs over by default. `local` are those on this
 *  machine. */
export function lineTransports(code: string, secret: string, local = [broadcastTransport(localName(code, secret))]): Transports {
  const live: Transport[] = [...local];
  const joiners = new Set<(transport: Transport) => void>();
  let closed = false;
  if (supabaseConfigured()) {
    void secretTag(secret)
      .then((tag) => {
        if (closed) return;
        const remote = realtimeTransport(remoteName(code, tag));
        if (!remote) return;
        live.push(remote);
        for (const join of joiners) join(remote);
      })
      .catch(() => undefined);
  }
  return {
    each: (use) => live.forEach(use),
    onJoin(use) {
      joiners.add(use);
      live.forEach(use);
    },
    close() {
      closed = true;
      joiners.clear();
      for (const transport of live.splice(0)) transport.close();
    },
  };
}

/** Fixed transports, for a test or a host that brings its own. */
export function fixedTransports(transports: readonly Transport[]): Transports {
  return {
    each: (use) => transports.forEach(use),
    onJoin: (use) => transports.forEach(use),
    close: () => transports.forEach((t) => t.close()),
  };
}

/** One end of the line: sends one kind of message and hears the other,
 *  each parsed on arrival. Anything that does not parse is dropped. */
export interface LineEnd<Out, In> {
  send(message: Out): void;
  onMessage(handler: (message: In) => void): () => void;
  close(): void;
}

const id = z.string().min(1).max(64);

/** What the controller puts on the line: its own name for this hosting of
 *  the session, and a count, so a station takes each message once
 *  whichever transports carried it. */
const hostEnvelopeSchema = z.object({ h: id, n: z.number().int().positive(), m: hostMessageSchema }).strict();

/** How many of a controller's latest numbers a station remembers. */
const REMEMBERED = 512;

/** The controller's end: hears stations, speaks to them. */
export function hostEndOver(transports: Transports, host: string): LineEnd<HostMessage, StationMessage> {
  const handlers = new Set<(message: StationMessage) => void>();
  let n = 0;
  transports.onJoin((transport) =>
    transport.onMessage((raw) => {
      const parsed = stationMessageSchema.safeParse(raw);
      if (!parsed.success) return;
      for (const h of handlers) h(parsed.data);
    }),
  );
  return {
    send(message) {
      n += 1;
      const envelope = { h: host, n, m: message };
      transports.each((transport) => transport.send(envelope));
    },
    onMessage(handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    close() {
      handlers.clear();
      transports.close();
    },
  };
}

/** A station's end: hears the controller, each message once, and speaks to it. */
export function stationEndOver(transports: Transports): LineEnd<StationMessage, HostMessage> {
  const handlers = new Set<(message: HostMessage) => void>();
  const taken = new Map<string, Set<number>>();
  transports.onJoin((transport) =>
    transport.onMessage((raw) => {
      const parsed = hostEnvelopeSchema.safeParse(raw);
      if (!parsed.success) return;
      const { h, n, m } = parsed.data;
      const seen = taken.get(h) ?? new Set<number>();
      taken.set(h, seen);
      if (seen.has(n)) return;
      seen.add(n);
      // The oldest numbers are let go: a repeat arrives close behind the
      // first, not hundreds of messages later.
      if (seen.size > REMEMBERED) seen.delete(seen.values().next().value as number);
      for (const handler of handlers) handler(m);
    }),
  );
  return {
    send(message) {
      transports.each((transport) => transport.send(message));
    },
    onMessage(handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    close() {
      handlers.clear();
      taken.clear();
      transports.close();
    },
  };
}

/** A name for one hosting of a session, to count its messages under. */
function hostName(): string {
  return stationSecret(crypto.getRandomValues(new Uint8Array(SECRET_LENGTH))).slice(0, 12);
}

/**
 * The controller's end of a run's line. With `here`, the line runs over
 * this machine's transports and no other, whatever is configured: a station
 * on another device cannot reach the run, with its link or without.
 */
export function hostEnd(code: string, secret: string, here = false): LineEnd<HostMessage, StationMessage> {
  const local = hostTransports(code, secret);
  return hostEndOver(here ? fixedTransports(local) : lineTransports(code, secret, local), hostName());
}

/**
 * A station's end of the line its link names. With `here`, the station is
 * drawn on the page that hosts its run, and its end stays in that page: it
 * has nothing to reach on another device, or in another window.
 */
export function stationEnd(code: string, secret: string, here = false): LineEnd<StationMessage, HostMessage> {
  return stationEndOver(here ? fixedTransports([pageTransport(localName(code, secret))]) : lineTransports(code, secret));
}
