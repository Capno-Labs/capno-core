import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FROM_PORTAL_KEY, programHomeForTab } from './useProgramHome';

const PORTAL = 'https://start.example.org';

function tab(entries: Record<string, string> = {}) {
  const map = new Map(Object.entries(entries));
  return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
}

describe('the way back to a program’s home', () => {
  it('is never there where no portal is configured, whatever the tab', () => {
    expect(programHomeForTab(`${PORTAL}/`, tab(), undefined)).toBeNull();
    expect(programHomeForTab('', tab({ [FROM_PORTAL_KEY]: '1' }), '')).toBeNull();
  });

  it('is there in a tab the portal opened, and stays while the studio is used in it', () => {
    const storage = tab();
    expect(programHomeForTab(`${PORTAL}/`, storage, PORTAL)).toBe(`${PORTAL}/`);
    expect(storage.map.get(FROM_PORTAL_KEY)).toBe('1');
    // The next page in the tab was arrived at from the studio itself.
    expect(programHomeForTab('https://studio.example.org/scenarios', storage, PORTAL)).toBe(`${PORTAL}/`);
  });

  it('is not there in a tab opened any other way', () => {
    for (const referrer of ['', 'https://studio.example.org/', 'https://start.example.org.evil.test/', 'http://start.example.org/', 'https://other.example.org/', 'not a url']) {
      const storage = tab();
      expect(programHomeForTab(referrer, storage, PORTAL), referrer).toBeNull();
      expect(storage.map.has(FROM_PORTAL_KEY)).toBe(false);
    }
  });

  it('always leads to the configured portal, never to the page that led here', () => {
    expect(programHomeForTab(`${PORTAL}/somewhere?x=1`, tab(), `${PORTAL}/start`)).toBe(`${PORTAL}/`);
  });

  it('where storage is refused, only on the page the portal opened', () => {
    const refusing = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } };
    expect(programHomeForTab(`${PORTAL}/`, refusing, PORTAL)).toBe(`${PORTAL}/`);
    expect(programHomeForTab('', refusing, PORTAL)).toBeNull();
    expect(programHomeForTab('', null, PORTAL)).toBeNull();
  });

  it('is drawn in the side menu only when there is one', () => {
    const nav = readFileSync(path.join(__dirname, 'SideNav.tsx'), 'utf8').replace(/\s+/g, ' ');
    expect(nav).toContain('const programHome = useProgramHome();');
    expect(nav).toContain('{programHome && ( <a href={programHome}');
  });
});
