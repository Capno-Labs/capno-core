import { beforeEach, describe, expect, it, vi } from 'vitest';

const queued: string[] = [];
let eligible = true;
let stored: Record<string, 'saved' | 'gone'> = {};
const dropped: string[] = [];

vi.mock('./outbox', () => ({
  cloudEligible: () => eligible,
  drain: vi.fn(),
  enqueue: (_kind: string, id: string) => queued.push(id),
  unqueue: vi.fn(),
}));
vi.mock('./sessionCloud', () => ({}));
vi.mock('../store/sessionArchive', () => ({
  dropUnsaved: (id: string) => dropped.push(id),
  listSessions: () => [],
  getSession: (id: string) => (stored[id] === 'saved' ? { sessionId: id } : undefined),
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
    expect(saveSessionAgain('A')).toBe(true);
    expect(queued).toEqual(['A', 'B']);
    expect(saveSessionAgain('C')).toBe(false);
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
