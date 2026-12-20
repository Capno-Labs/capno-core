import { describe, expect, it } from 'vitest';

import { accountPortalOrigin, accountPortalUrl, openedFromPortal, passwordResetUrl, programHomeUrl } from './accountPortal';

describe('account portal links', () => {
  it('render nothing when unconfigured', () => {
    expect(accountPortalOrigin(undefined)).toBeNull();
    expect(accountPortalUrl('/invites', '')).toBeNull();
    expect(passwordResetUrl(undefined)).toBeNull();
  });

  it('reduce the portal URL to its origin', () => {
    expect(accountPortalOrigin('https://start.example.org/some/path?x=1')).toBe(
      'https://start.example.org',
    );
    expect(accountPortalUrl('/invites', 'https://start.example.org/')).toBe(
      'https://start.example.org/invites',
    );
  });

  it('keep the full reset URL', () => {
    expect(passwordResetUrl('https://start.example.org/reset')).toBe(
      'https://start.example.org/reset',
    );
  });

  it('ignore anything that is not https (http only on localhost)', () => {
    for (const bad of ['javascript:alert(1)', 'http://start.example.org', '/reset', 'not a url']) {
      expect(accountPortalOrigin(bad)).toBeNull();
      expect(passwordResetUrl(bad)).toBeNull();
    }
    expect(accountPortalOrigin('http://localhost:3005')).toBe('http://localhost:3005');
  });

  it('give the portal’s first page as a program’s home, and only when configured', () => {
    expect(programHomeUrl('https://start.example.org/start')).toBe('https://start.example.org/');
    expect(programHomeUrl(undefined)).toBeNull();
    expect(programHomeUrl('javascript:alert(1)')).toBeNull();
  });

  it('say a page came from the portal only for its exact origin', () => {
    const portal = 'https://start.example.org';
    expect(openedFromPortal('https://start.example.org/', portal)).toBe(true);
    expect(openedFromPortal('https://start.example.org/invites', portal)).toBe(true);
    for (const r of ['', 'https://start.example.org.evil.test/', 'https://evil.test/?https://start.example.org', 'http://start.example.org/', 'x']) {
      expect(openedFromPortal(r, portal), r).toBe(false);
    }
    expect(openedFromPortal('https://start.example.org/', undefined)).toBe(false);
  });
});
