// Browser security headers, sent with every response (next.config.mjs).
//
// Plain JavaScript on purpose: next.config.mjs loads this file directly, before
// any build step exists. Keep it dependency-free.
//
// What the policy does: scripts, styles, fonts, workers and the manifest load
// from this origin only; no plugin content; the pages cannot be framed by
// another site; a form can only post back here; an injected <base> tag cannot
// re-point relative URLs.
//
// What it does not do:
// - It does not stop inline scripts. Next.js writes its hydration data as
//   inline scripts, and a per-request nonce would force every page to be
//   rendered on demand, which the offline-first build (static pages cached by
//   the service worker) cannot do. So 'unsafe-inline' stays in script-src, and
//   the escaping React does is still what stands between user text and script.
// - It does not limit where a page may send data over HTTPS. Faculty can point
//   the AI features at an endpoint of their own choosing, and institutions
//   bring their own Supabase project, so connect-src allows any https:/wss:
//   host. It does limit where code comes from.

/** @returns {string | null} the origin of a URL-shaped setting, or null. */
export function originOf(value) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  try {
    const { origin } = new URL(value);
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
}

/** Settings whose origin the browser must be able to reach, whatever its scheme. */
const CONNECT_ENV = ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_LLM_GATEWAY_URL'];

/**
 * @param {{ env?: Record<string, string | undefined>, dev?: boolean }} [options]
 * @returns {string}
 */
export function contentSecurityPolicy({ env = {}, dev = false } = {}) {
  const connect = new Set([
    "'self'",
    'https:',
    'wss:',
    // A model server on the faculty member's own machine (an AI base URL set
    // in Settings). Browsers already allow this from an https page.
    'http://localhost:*',
    'http://127.0.0.1:*',
    'ws://localhost:*',
    'ws://127.0.0.1:*',
  ]);
  // A self-hosted backend may be plain http on a lab network; name it exactly.
  for (const name of CONNECT_ENV) {
    const origin = originOf(env[name]);
    if (!origin) continue;
    connect.add(origin);
    connect.add(origin.replace(/^http/, 'ws')); // Realtime runs over a websocket
  }

  const directives = {
    'default-src': ["'self'"],
    // 'unsafe-eval' is what the dev server's hot reload needs; never in a build.
    'script-src': ["'self'", "'unsafe-inline'", ...(dev ? ["'unsafe-eval'"] : [])],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:'],
    'font-src': ["'self'", 'data:'],
    'media-src': ["'self'", 'data:', 'blob:'],
    'connect-src': [...connect],
    'worker-src': ["'self'"],
    'manifest-src': ["'self'"],
    'frame-src': ["'none'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
  };
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(' ')}`)
    .join('; ');
}

/**
 * `CSP_MODE` is the operator's switch for the one header that can break a
 * page: `enforce` (default), `report-only` (the browser logs what it would
 * have blocked and blocks nothing), or `off` (for a deployment whose reverse
 * proxy sets its own policy). The other headers are always sent.
 *
 * @param {{ env?: Record<string, string | undefined>, dev?: boolean }} [options]
 * @returns {{ key: string, value: string }[]}
 */
export function securityHeaders({ env = {}, dev = false } = {}) {
  const mode = (env.CSP_MODE ?? 'enforce').trim().toLowerCase();
  const headers = [
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    // For browsers that predate frame-ancestors.
    { key: 'X-Frame-Options', value: 'DENY' },
    // Another site learns which site a link came from, never which page.
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    // Nothing here uses these. Fullscreen (student display, debrief
    // walkthrough) and the screen wake lock (every screen a session runs
    // on: the controller, the displays, the station) are left at their
    // defaults.
    {
      key: 'Permissions-Policy',
      value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()',
    },
  ];
  if (mode !== 'off') {
    headers.push({
      key:
        mode === 'report-only'
          ? 'Content-Security-Policy-Report-Only'
          : 'Content-Security-Policy',
      value: contentSecurityPolicy({ env, dev }),
    });
  }
  return headers;
}
