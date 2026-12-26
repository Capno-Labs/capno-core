import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { UploadState } from '@/lib/cloud/sessionCloud';
import type { ArchivedSession } from '@/lib/engine/types';

const now = vi.hoisted(() => ({ state: null as unknown }));
vi.mock('@/lib/cloud/sessionCloud', () => ({ uploadState: () => now.state, uploadAgain: () => true }));

import { savedWhere } from '../controller/savedWhere';
import { NotUploaded, NotUploadedNote } from './NotUploaded';

const session = { sessionId: 'AB12', facultyId: 'ana', program: { id: 'a', name: 'Program A' } } as ArchivedSession;
const draw = (part: typeof NotUploaded, state: UploadState) => {
  now.state = state;
  return renderToStaticMarkup(createElement(part, { session })).replace(/<[^>]+>/g, ' ');
};
beforeEach(() => void (now.state = null));

it.each([
  ['no-program', /does not know which program/],
  ['ended', /run for Program A, and the account that ran it no longer has access there/],
  ['refused', /Program A did not accept it/],
  ['unheard', /no record that it reached/],
] as const)('says “Not uploaded”, why, and that it is here (%s)', (state, why) => {
  const text = draw(NotUploaded, state);
  expect(text).toMatch(/Not uploaded(?! yet)/);
  expect(text).toMatch(why);
  expect(text).toMatch(/The debrief is on this device/);
  expect(text).not.toMatch(/\bsaved\b/i);
  expect(draw(NotUploadedNote, state)).toMatch(/Not uploaded(?! yet)/);
});

it('says “Not uploaded yet” of one that is tried again, and nothing of one that is uploaded', () => {
  expect(draw(NotUploaded, 'waits')).toMatch(/Not uploaded yet/);
  expect(draw(NotUploadedNote, 'waits')).toMatch(/Not uploaded yet/);
  expect([draw(NotUploaded, null), draw(NotUploadedNote, null)]).toEqual(['', '']);
});

const A = { id: 'a', name: 'Program A' };
const B = { id: 'b', name: 'Program B' };
const run = { tryRun: false, started: false, runBy: 'ana', as: 'ana', program: undefined, known: { kind: 'none' } } as const;
it.each([
  ['a database with no programs, as before', run, 'Institution archive enabled', /your institution archive/],
  ['one program', { ...run, program: A, known: { kind: 'programs', programs: [A] } }, 'Institution archive enabled', /archive of Program A/],
  ['several and no choice', { ...run, known: { kind: 'programs', programs: [A, B] } }, 'No program chosen', /not uploaded/],
  ['several, no choice, started', { ...run, started: true, known: { kind: 'programs', programs: [A, B] } }, 'Not uploaded', /No program was set/],
  ['the chosen one gone, one left', { ...run, known: { kind: 'programs', programs: [B] } }, 'No program chosen', /not uploaded/],
  ['started for A, and access to it ended', { ...run, started: true, program: A, known: { kind: 'programs', programs: [B] } }, 'Not uploaded', /for Program A, and your account no longer has access.*no other program/],
  ['started for A, and in no program now', { ...run, started: true, program: A, known: { kind: 'programs', programs: [] } }, 'Not uploaded', /for Program A/],
  ['started for A, and no answer yet', { ...run, started: true, program: A, known: { kind: 'unknown' } }, 'Institution archive not checked yet', /uploads to Program A once your access/],
  ['started for A, in both now', { ...run, started: true, program: A, known: { kind: 'programs', programs: [A, B] } }, 'Institution archive enabled', /archive of Program A/],
  ['started for A by a colleague', { ...run, started: true, as: 'ben', program: A, known: { kind: 'programs', programs: [A] } }, 'Institution archive enabled', /when the account that started/],
  ['in none', { ...run, known: { kind: 'programs', programs: [] } }, 'This device only', /not an instructor in any program/],
  ['not asked yet', { ...run, known: { kind: 'unknown' } }, 'Institution archive not checked yet', /Not uploaded/],
  ['nobody signed in', { ...run, runBy: null, as: null, known: { kind: 'unknown' } }, 'This device only', /Sign in/],
  ['started signed out, where there are programs', { ...run, started: true, runBy: null, known: { kind: 'programs', programs: [A] } }, 'This device only', /program is not known/],
  ['a try', { ...run, tryRun: true }, 'A try: nothing is kept', /uploads nothing/],
] as const)('the Set up tab: %s', (_, state, label, detail) => {
  const said = savedWhere(state as unknown as Parameters<typeof savedWhere>[0]);
  expect(said.label).toBe(label);
  expect(said.detail).toMatch(detail);
});
