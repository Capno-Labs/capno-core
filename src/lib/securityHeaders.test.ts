import { describe, expect, it } from 'vitest';
import nextConfig from '../../next.config.mjs';
import { contentSecurityPolicy, originOf, securityHeaders } from './securityHeaders.mjs';

function directives(policy: string): Record<string, string[]> {
  return Object.fromEntries(
    policy.split('; ').map((d) => {
      const [name, ...sources] = d.split(' ');
      return [name, sources];
    }),
  );
}

function header(list: { key: string; value: string }[], key: string): string | undefined {
  return list.find((h) => h.key === key)?.value;
}

describe('contentSecurityPolicy', () => {
  const csp = directives(contentSecurityPolicy());

  it('loads code from this origin only', () => {
    expect(csp['default-src']).toEqual(["'self'"]);
    // No host, scheme or wildcard source: nothing but this origin and inline.
    expect(csp['script-src']).toEqual(["'self'", "'unsafe-inline'"]);
    expect(csp['worker-src']).toEqual(["'self'"]);
    expect(csp['object-src']).toEqual(["'none'"]);
  });

  it('cannot be framed, re-based, or made to post a form elsewhere', () => {
    expect(csp['frame-ancestors']).toEqual(["'none'"]);
    expect(csp['frame-src']).toEqual(["'none'"]);
    expect(csp['base-uri']).toEqual(["'self'"]);
    expect(csp['form-action']).toEqual(["'self'"]);
  });

  it("allows 'unsafe-eval' for the dev server and never in a build", () => {
    expect(csp['script-src']).not.toContain("'unsafe-eval'");
    expect(directives(contentSecurityPolicy({ dev: true }))['script-src']).toContain(
      "'unsafe-eval'",
    );
  });

  it('lets the studio reach https and wss hosts, and a model server on this machine', () => {
    // Faculty-set AI endpoints and an institution's own Supabase project.
    expect(csp['connect-src']).toEqual(
      expect.arrayContaining(["'self'", 'https:', 'wss:', 'http://localhost:*']),
    );
    // Plain http to anywhere else stays blocked.
    expect(csp['connect-src']).not.toContain('http:');
    expect(csp['connect-src']).not.toContain('*');
  });

  it('names a plain-http backend exactly, with its websocket', () => {
    const selfHosted = directives(
      contentSecurityPolicy({
        env: {
          NEXT_PUBLIC_SUPABASE_URL: 'http://10.0.0.5:8000/',
          NEXT_PUBLIC_LLM_GATEWAY_URL: 'https://start.example.org/api/llm/v1',
        },
      }),
    );
    expect(selfHosted['connect-src']).toEqual(
      expect.arrayContaining([
        'http://10.0.0.5:8000',
        'ws://10.0.0.5:8000',
        'https://start.example.org',
        'wss://start.example.org',
      ]),
    );
  });

  it('ignores a setting that is not a URL', () => {
    const odd = contentSecurityPolicy({
      env: { NEXT_PUBLIC_SUPABASE_URL: 'not a url; script-src *' },
    });
    expect(odd).toBe(contentSecurityPolicy());
  });
});

describe('originOf', () => {
  it('reduces a URL to its origin and rejects everything else', () => {
    expect(originOf('https://abc.supabase.co/rest/v1')).toBe('https://abc.supabase.co');
    expect(originOf('')).toBeNull();
    expect(originOf(undefined)).toBeNull();
    expect(originOf('nonsense')).toBeNull();
    expect(originOf('data:text/plain,hi')).toBeNull();
  });
});

describe('securityHeaders', () => {
  it('sends the full set by default, with the policy enforced', () => {
    const list = securityHeaders();
    expect(header(list, 'X-Content-Type-Options')).toBe('nosniff');
    expect(header(list, 'X-Frame-Options')).toBe('DENY');
    expect(header(list, 'Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(header(list, 'Permissions-Policy')).toContain('camera=()');
    expect(header(list, 'Content-Security-Policy')).toBe(contentSecurityPolicy());
    expect(header(list, 'Content-Security-Policy-Report-Only')).toBeUndefined();
  });

  it('leaves fullscreen and the wake lock usable (the controller, the displays, the debrief)', () => {
    const policy = header(securityHeaders(), 'Permissions-Policy') ?? '';
    expect(policy).not.toMatch(/fullscreen|screen-wake-lock/);
  });

  it('CSP_MODE=report-only blocks nothing; off sends no policy; the rest stays', () => {
    const reportOnly = securityHeaders({ env: { CSP_MODE: 'report-only' } });
    expect(header(reportOnly, 'Content-Security-Policy')).toBeUndefined();
    expect(header(reportOnly, 'Content-Security-Policy-Report-Only')).toBe(
      contentSecurityPolicy(),
    );

    const off = securityHeaders({ env: { CSP_MODE: 'off' } });
    expect(off.some((h) => h.key.startsWith('Content-Security-Policy'))).toBe(false);
    expect(header(off, 'X-Frame-Options')).toBe('DENY');
  });

  it('an unknown CSP_MODE enforces rather than silently dropping the policy', () => {
    const list = securityHeaders({ env: { CSP_MODE: 'yes please' } });
    expect(header(list, 'Content-Security-Policy')).toBeDefined();
  });
});

describe('next.config.mjs', () => {
  it('applies the headers to every route', async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    const everywhere = rules.filter((r: { source: string }) => r.source === '/:path*');
    const keys = everywhere.flatMap((r: { headers: { key: string }[] }) =>
      r.headers.map((h) => h.key),
    );
    expect(keys).toEqual(
      expect.arrayContaining([
        'Content-Security-Policy',
        'X-Content-Type-Options',
        'X-Frame-Options',
        'Referrer-Policy',
        'Permissions-Policy',
      ]),
    );
  });
});
