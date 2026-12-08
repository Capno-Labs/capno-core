import { hostMessageSchema, stationMessageSchema, type HostMessage, type StationMessage } from './wire';

/**
 * The line between a learner station and the controller that hosts its
 * session. A station is joined by a secret in its link, not by the
 * session's four-character code, because what it sends changes the session
 * (CLAUDE.md, invariant 3).
 *
 * This is the one-machine line: a BroadcastChannel, which reaches the tabs
 * and windows of one browser profile and works with no network. The name
 * carries the secret and never leaves the machine.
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
 *  which a browser does not send to a server. */
export function stationUrl(origin: string, code: string, secret: string): string {
  return `${origin}/station?code=${encodeURIComponent(code)}#k=${secret}`;
}

/** The secret a station's link carries after the `#`, if it carries one. */
export function secretFromHash(hash: string): string | null {
  const value = new URLSearchParams(hash.replace(/^#/, '')).get('k');
  return isStationSecret(value) ? value : null;
}

const channelName = (code: string, secret: string) => `capno-station:${code.toUpperCase()}:${secret}`;

/** One end of the line: sends one kind of message and hears the other,
 *  each parsed on arrival. Anything that does not parse is dropped. */
export interface LineEnd<Out, In> {
  send(message: Out): void;
  onMessage(handler: (message: In) => void): () => void;
  close(): void;
}

function end<Out, In>(name: string, parse: (raw: unknown) => In | undefined): LineEnd<Out, In> {
  const bc = new BroadcastChannel(name);
  const handlers = new Set<(message: In) => void>();
  bc.onmessage = (ev: MessageEvent<unknown>) => {
    const message = parse(ev.data);
    if (message === undefined) return;
    for (const h of handlers) h(message);
  };
  return {
    send(message) {
      try {
        bc.postMessage(message);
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

/** The controller's end: hears stations, speaks to them. */
export function hostEnd(code: string, secret: string): LineEnd<HostMessage, StationMessage> {
  return end(channelName(code, secret), (raw) => {
    const parsed = stationMessageSchema.safeParse(raw);
    return parsed.success ? parsed.data : undefined;
  });
}

/** A station's end: hears the controller, speaks to it. */
export function stationEnd(code: string, secret: string): LineEnd<StationMessage, HostMessage> {
  return end(channelName(code, secret), (raw) => {
    const parsed = hostMessageSchema.safeParse(raw);
    return parsed.success ? parsed.data : undefined;
  });
}
