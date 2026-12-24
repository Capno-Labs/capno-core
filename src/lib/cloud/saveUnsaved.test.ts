import { beforeEach, describe, expect, it, vi } from 'vitest';

const queued: string[] = [];
let eligible = true;
let stored: Record<string, 'saved' | 'gone'> = {};
const dropped: string[] = [];
/** Who was signed in when it was run. */
const ran: Record<string, string> = { A: 'ana', B: 'ben' };

vi.mock('./outbox', () => ({
  uploadsAs: () => (eligible ? 'ana' : null),
  drain: vi.fn(),
  enqueue: (_kind: string, id: string) => queued.push(id),
  unqueue: vi.fn(),
  nameRows: vi.fn(),
}));
vi.mock('./sessionCloud', () => ({ sessionWasPushed: (s: { sessionId: string }) => s.sessionId === 'P' }));
vi.mock('../store/sessionArchive', () => ({
  dropUnsaved: (id: string) => dropped.push(id),
  listSessions: () => [],
  getSession: (id: string) => (stored[id] === 'saved' ? { sessionId: id, facultyId: ran[id] } : undefined),
  saveUnsaved: () => ['A', 'B'],
  unsaved: (id: string) => (id === 'C' ? { kind: 'new', where: 'tab' } : null),
}));

import { pushSaved, saveSessionAgain, takeSavedCopy } from './saveUnsaved';

beforeEach(() => {
  queued.length = dropped.length = 0;
  eligible = true;
  stored = {};
});

describe('sessions saved late', () => {
  it('are all sent to the institution, whichever was asked for', () => {
    stored = { A: 'saved', B: 'saved' };
    expect(saveSessionAgain('A')).toBe(true);
    expect(queued).toEqual(['A', 'B']);
    expect(saveSessionAgain('C')).toBe(false);
  });

  it('run with nobody signed in: not sent under whoever is in by now', () => {
    stored = { N: 'saved', P: 'saved' };
    pushSaved(['N', 'P']); // P was uploaded before
    expect(queued).toEqual(['P']);
  });

  it('are not, when nobody is signed in to send them', () => {
    eligible = false;
    pushSaved(['A']);
    expect(queued).toEqual([]);
  });
});

describe('the saved copy chosen over this one', () => {
  it('is sent again: the institution may have been sent this one', () => {
    stored = { A: 'saved' };
    takeSavedCopy('A');
    expect(dropped).toEqual(['A']);
    expect(queued).toEqual(['A']);
  });

  it('sends nothing when there is none left', () => {
    takeSavedCopy('A');
    expect(dropped).toEqual(['A']);
    expect(queued).toEqual([]);
  });
});
