import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { OutboxOp } from '@/lib/cloud/outbox';

/** By session id: whether all there is to find out is if it had arrived. */
const here = vi.hoisted(() => ({ onlyCheck: {} as Record<string, boolean> }));
vi.mock('@/lib/cloud/scenarioCloud', () => ({}));
vi.mock('@/lib/cloud/sessionCloud', () => ({
  sessionOf: ({ id }: OutboxOp) => (id in here.onlyCheck ? { sessionId: id, endedAtIso: '2026-05-01T10:00:00.000Z', scenario: { title: `Case ${id}` } } : undefined),
  canOnlyCheck: ({ sessionId }: { sessionId: string }) => here.onlyCheck[sessionId],
  lookUp: async () => 'unknown',
}));
vi.mock('@/lib/scenarios', () => ({ getScenario: (id: string) => (id === 'mine' ? { title: 'A made-up case' } : undefined) }));

import { WaitingUploads } from './UploadsWaiting';

const op = (id: string, kind: OutboxOp['kind'] = 'session'): OutboxOp => ({ kind, id, queuedAtIso: '2026-05-01T10:00:01.000Z', attempts: 1 });
const draw = (unowned: OutboxOp[], others = 0) =>
  renderToStaticMarkup(createElement(WaitingUploads, { unowned, others, email: 'ana@example.invalid', onDone: () => {} }));
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(([, inner]) => inner.replace(/<[^>]+>/g, ''));
beforeEach(() => void (here.onlyCheck = {}));

it('promises no upload of an old session that can go to no program', () => {
  here.onlyCheck = { OLD1: true };
  const html = draw([op('OLD1')]);
  expect(html).toContain('Not confirmed: uploads from before an update');
  expect(html).toMatch(/or for which program, so it cannot be uploaded now/);
  expect(html).toMatch(/Export JSON/);
  expect(buttons(html)).toEqual(['Check the archive']);
  expect(html).not.toMatch(/Upload as mine|they go to your institution/);
});

it('offers the upload, as before, of what can be uploaded: a case, and a session where there are no programs', () => {
  here.onlyCheck = { AB12: false };
  const html = draw([op('AB12'), op('mine', 'scenario')]);
  expect(html).toContain('Whose uploads are these?');
  expect(buttons(html)).toEqual(['Upload as mine', 'Upload as mine']);
  expect(html).not.toMatch(/cannot be uploaded/);
});

it('tells the two apart when both wait, and what is not here can only be removed', () => {
  here.onlyCheck = { OLD1: true, OLD2: true, AB12: false };
  const html = draw([op('OLD1'), op('AB12'), op('OLD2'), op('GONE')], 1);
  expect(buttons(html)).toEqual(['Upload as mine', 'Remove', 'Check the archive', 'Check the archive']);
  expect(html).toMatch(/these sessions, or for which\s+program, so they cannot/);
  expect(html).toContain('1 change waits');
});

it('says nothing with nothing waiting, and only of others when only theirs waits', () => {
  expect(draw([])).toBe('');
  expect(draw([], 2)).toMatch(/Uploads of another account.*2 changes wait/);
});
