import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { UploadState } from '@/lib/cloud/sessionCloud';
import type { ArchivedSession } from '@/lib/engine/types';

const now = vi.hoisted(() => ({ state: null as unknown, onlyCheck: false, claimant: null as string | null }));
vi.mock('@/lib/cloud/sessionCloud', () => ({
  uploadState: () => now.state,
  uploadAgain: () => true,
  canOnlyCheck: () => now.onlyCheck,
  mayClaim: () => now.claimant,
  lookUp: async () => 'unknown',
  learnArchived: async () => {},
}));

import { programLabel } from '@/lib/cloud/programLabel';
import { savedWhere } from '../controller/savedWhere';
import { NotUploaded, NotUploadedNote } from './NotUploaded';

const session = { sessionId: 'AB12', facultyId: 'ana', program: { id: 'a', name: 'Program A', short: 'prog-a' } } as ArchivedSession;
const draw = (part: typeof NotUploaded, state: UploadState) => {
  now.state = state;
  return renderToStaticMarkup(createElement(part, { session })).replace(/<[^>]+>/g, ' ');
};
beforeEach(() => void Object.assign(now, { state: null, onlyCheck: false, claimant: null }));

it.each([
  ['no-program', /does not know which program/],
  ['ended', /run for Program A \(prog-a\), and the account that ran it no longer has access there/],
  ['refused', /Program A \(prog-a\) did not accept it/],
  ['unheard', /no record that it reached/],
] as const)('says “Not uploaded”, why, and that it is here (%s)', (state, why) => {
  const text = draw(NotUploaded, state);
  expect(text).toMatch(/Not uploaded(?! yet)/);
  expect(text).toMatch(why);
  expect(text).toMatch(/The debrief is on this device/);
  expect(text).not.toMatch(/\bsaved\b/i);
  expect(draw(NotUploadedNote, state)).toMatch(/Not uploaded(?! yet)/);
});

it('says “Upload not confirmed yet” of one that is tried again, and nothing of one that is uploaded', () => {
  expect(draw(NotUploaded, 'waits')).toMatch(/Upload not confirmed yet/);
  expect(draw(NotUploadedNote, 'waits')).toMatch(/Upload not confirmed yet/);
  expect(draw(NotUploaded, 'changes-wait')).toMatch(/Latest changes not confirmed yet.*may or may not have arrived.*tried again by themselves/);
  expect([draw(NotUploaded, null), draw(NotUploadedNote, null)]).toEqual(['', '']);
});

it('says of changes the archive did not take that they are here only, and promises nothing', () => {
  const text = draw(NotUploaded, 'changes-kept');
  expect(text).toMatch(/Latest changes saved on this device only.*did not take them.*not tried again by themselves, and are on this device only.*Export JSON/);
  expect(text).not.toMatch(/Try again|may have arrived/);
  expect(draw(NotUploadedNote, 'changes-kept')).toMatch(/Latest changes saved on this device only/);
});

it('says of one the archive has another copy of, that it was not sent over it', () => {
  expect(draw(NotUploaded, 'differs')).toMatch(/Not the same as the archived copy.*changed elsewhere, this copy is older, or the connection was lost.*not sent over it/);
  expect(draw(NotUploadedNote, 'differs')).toMatch(/Not the same as the archived copy/);
});

it.each([
  [true, /for which program, so it is not sent by itself and cannot be sent to a program now.*Debriefs can check the archive/],
  [false, /does not know which account ran it, so it is not sent by itself\. If you ran it, say so in Debriefs/],
])('promises no other try of one that waits for a word on whose it is (where there are programs: %s)', (programs, why) => {
  now.onlyCheck = programs;
  const text = draw(NotUploaded, 'unclaimed');
  expect(text).toMatch(/Upload not confirmed/);
  expect(text).toMatch(why);
  expect(text).toMatch(/The debrief is on this device\. Export JSON/);
  expect(text).not.toMatch(/tried again|Try again/);
  expect(draw(NotUploadedNote, 'unclaimed')).toMatch(/Upload not confirmed/);
  // Where its debrief asks whose it is, that says it.
  now.claimant = 'ana';
  expect(draw(NotUploaded, 'unclaimed')).toBe('');
});

const A = { id: 'a', name: 'Program A', short: 'prog-a' };
const B = { id: 'b', name: 'Program B' };
const run = { tryRun: false, started: false, runBy: 'ana', as: 'ana', program: undefined, known: { kind: 'none' } } as const;
it.each([
  ['a database with no programs, as before', run, 'Institution archive enabled', /your institution archive/],
  ['one program', { ...run, program: A, known: { kind: 'programs', programs: [A] } }, 'Institution archive enabled', /archive of Program A/],
  ['several and no choice', { ...run, known: { kind: 'programs', programs: [A, B] } }, 'No program chosen', /not uploaded/],
  ['several, no choice, started', { ...run, started: true, known: { kind: 'programs', programs: [A, B] } }, 'Not uploaded', /No program was set/],
  ['the chosen one gone, one left', { ...run, known: { kind: 'programs', programs: [B] } }, 'No program chosen', /not uploaded/],
  ['started for A, and access to it ended', { ...run, started: true, program: A, known: { kind: 'programs', programs: [B] } }, 'Not uploaded', /for Program A \(prog-a\), and your account no longer has access.*no other program/],
  ['started for A, and in no program now', { ...run, started: true, program: A, known: { kind: 'programs', programs: [] } }, 'Not uploaded', /for Program A/],
  ['started for A, and no answer yet', { ...run, started: true, program: A, known: { kind: 'unknown' } }, 'Institution archive not checked yet', /uploads to Program A \(prog-a\) once your access/],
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

const LAB = { id: '11111111-aaaa', name: 'Sample Lab', short: 'sample-lab' };
const OTHER = { id: '22222222-bbbb', name: 'Sample Lab', short: 'sample-lab-2' };
it('two programs of one name are told apart, also when only one is left', () => {
  const says = (program: typeof LAB, programs: (typeof LAB)[]) =>
    savedWhere({ ...run, started: true, program, known: { kind: 'programs', programs } }).detail;
  expect(says(OTHER, [LAB, OTHER])).toContain('archive of Sample Lab (sample-lab-2).');
  expect(says(LAB, [LAB])).toContain('archive of Sample Lab (sample-lab).');
  expect(says(OTHER, [LAB])).toContain('for Sample Lab (sample-lab-2), and your account no longer has access');
});

it.each([
  ['its short name', LAB, 'Sample Lab (sample-lab)'],
  ['its whole id, where no short name was written down', { id: OTHER.id, name: OTHER.name }, 'Sample Lab (ID 22222222-bbbb)'],
  ['that also with no name', { id: OTHER.id, name: '' }, 'Unnamed program (ID 22222222-bbbb)'],
])('a program is written with %s', (_, program, label) => expect(programLabel(program)).toBe(label));

it('two with no short name whose ids begin alike are told apart, also when only one is left', () => {
  const [one, two] = ['1', '2'].map((last) => ({ id: `11111111-0000-4000-8000-00000000000${last}`, name: 'Sample Lab' }));
  expect(programLabel(one)).not.toBe(programLabel(two));
  const says = (programs: (typeof one)[]) =>
    savedWhere({ ...run, started: true, program: two, known: { kind: 'programs', programs } }).detail;
  expect(says([one, two])).toContain(`archive of Sample Lab (ID ${two.id}).`);
  expect(says([one])).toContain(`for Sample Lab (ID ${two.id}), and your account no longer has access`);
});
