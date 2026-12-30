import { describe, expect, it } from 'vitest';
import type { Cue, ExpectedAction, Phase, ScenarioEvent } from '../engine/types';
import { BUILT_IN_SCENARIOS } from './registry';
import { runSheet, type SheetPart } from './runSheet';

const event = (id: string, more: Partial<ScenarioEvent> = {}): ScenarioEvent => ({ id, label: id, category: 'other', effects: [], ...more });
const action = (id: string, phase?: string) => ({ id, label: id, phase, critical: false }) as ExpectedAction;
const say = (id: string): Cue => ({ id, kind: 'say', text: id });
const sim = (id: string, eventId: string): Cue => ({ id, kind: 'sim', text: '', eventId });
const phase = (id: string, script?: Cue[], onEnter?: string): Phase => ({ id, label: id, script, onEnter });
/** The sheet as words: phase → rows as `[lines before it] event: lines / actions`, then what is left of the phase. */
const read = (parts: SheetPart[]) =>
  parts.map((p) => [
    p.phase?.id ?? 'any',
    p.rows.map((r) => `${r.before.length > 0 ? `[${r.before.map((c) => c.id).join(' ')}] ` : ''}${r.event.id}: ${r.lines.map((c) => c.id).join(' ')} / ${r.actions.map((a) => a.id).join(' ')}`),
    `${p.lines.map((c) => c.id).join(' ')} / ${p.actions.map((a) => a.id).join(' ')}`,
  ]);

describe('the run sheet of a case', () => {
  it('puts beside each event the lines that lead up to it and the actions it is linked to', () => {
    const phases = [
      phase('before', [say('hello'), sim('s1', 'sleep'), say('after')]),
      phase('bleed', [say('look'), { id: 'if-help', kind: 'if', when: 'they call', text: 'coming', eventId: 'help' }, sim('s2', 'drop'), say('well')]),
    ];
    const events = [
      event('sleep', { phaseHint: 'before', actionIds: ['check', 'check', 'gone'] }),
      event('drop', { phaseHint: 'bleed', actionIds: ['see'] }),
      event('help', { phaseHint: 'bleed' }),
    ];
    const expectedActions = [action('check', 'before'), action('see', 'bleed'), action('talk', 'bleed'), action('wash')];
    expect(read(runSheet({ phases, expectedActions, anytime: [say('any')] }, events))).toEqual([
      ['before', ['sleep: hello s1 / check'], 'after / '],
      ['bleed', ['drop: look if-help s2 / see', 'help:  / '], 'well / talk'],
      ['any', [], 'any / wash'],
    ]);
  });

  it('finds the phase of an event that names none, or one that is not there, and keeps one added in the run', () => {
    const phases = [phase('p1'), phase('p2', [sim('s', 'by-line')]), phase('p3', undefined, 'by-start')];
    const events = [event('by-start'), event('by-line', { phaseHint: 'nowhere' }), event('adhoc-1')];
    expect(read(runSheet({ phases, expectedActions: [] }, events))).toEqual([
      ['p1', [], ' / '],
      ['p2', ['by-line: s / '], ' / '],
      ['p3', ['by-start:  / '], ' / '],
      ['any', ['adhoc-1:  / '], ' / '],
    ]);
  });

  it('keeps a line in the phase it was written in when its event is in another', () => {
    const phases = [phase('setup'), phase('recovery', [say('leave'), sim('s', 'check'), say('next'), sim('s2', 'wake')])];
    const events = [event('check', { phaseHint: 'setup' }), event('wake', { phaseHint: 'recovery' })];
    const anytime: Cue[] = [{ id: 'if-asked', kind: 'if', when: 'asked', text: 'yes', eventId: 'check' }];
    expect(read(runSheet({ phases, expectedActions: [], anytime }, events))).toEqual([
      ['setup', ['check:  / '], ' / '],
      ['recovery', ['[leave s] wake: next s2 / '], ' / '],
      ['any', [], 'if-asked / '],
    ]);
  });

  it('keeps the lines of one event in the order they were written', () => {
    const maybe: Cue = { id: 'if', kind: 'if', when: 'asked', text: 'yes', eventId: 'e' };
    const phases = [phase('p', [say('a'), maybe, say('b'), sim('s', 'e')])];
    expect(read(runSheet({ phases, expectedActions: [] }, [event('e')]))).toEqual([['p', ['e: a if b s / '], ' / ']]);
  });

  it('reads from the top as the script was written, whatever the lines name', () => {
    const phases = ['p', 'q'].map((id) => phase(id));
    const events = [event('e0', { phaseHint: 'p' }), event('e1', { phaseHint: 'p' }), event('e2', { phaseHint: 'p' }), event('far', { phaseHint: 'q' })];
    const kinds: ((id: string) => Cue)[] = [
      say,
      ...events.map((e) => (id: string) => sim(id, e.id)),
      (id) => ({ id, kind: 'if', when: 'asked', text: 'yes', eventId: 'e2' }),
    ];
    // Every script of five lines there is.
    for (let n = 0; n < kinds.length ** 5; n++) {
      const script = [0, 1, 2, 3, 4].map((i) => kinds[Math.floor(n / kinds.length ** i) % kinds.length](`c${i}`));
      const [p, q] = runSheet({ phases: [{ ...phases[0], script }, phases[1]], expectedActions: [] }, events);
      const shown = [...p.rows.flatMap((r) => [...r.before, ...r.lines]), ...p.lines];
      if (shown.map((c) => c.id).join() !== 'c0,c1,c2,c3,c4') expect(shown).toEqual(script);
      if (p.rows.map((r) => r.event.id).join() !== 'e0,e1,e2') expect(p.rows.map((r) => r.event.id)).toEqual(['e0', 'e1', 'e2']);
      if (q.rows[0].lines.length + q.rows[0].before.length + q.lines.length > 0) expect(q).toEqual('no line of another phase');
    }
  });

  it('keeps the lines around a change that is no longer in the case', () => {
    const phases = [phase('p', [say('a'), sim('s', 'gone'), say('b')])];
    expect(read(runSheet({ phases, expectedActions: [] }, []))).toEqual([['p', [], 'a s b / ']]);
  });

  it.each(BUILT_IN_SCENARIOS.map((s) => [s.id, s] as const))('%s: every event once and in order, every action and phase', (_, scenario) => {
    const before = JSON.stringify(scenario);
    const parts = runSheet(scenario, scenario.events);
    const rows = parts.flatMap((p) => p.rows.map((r) => r.event.id));
    expect([...rows].sort()).toEqual(scenario.events.map((e) => e.id).sort());
    for (const p of parts) {
      const order = p.rows.map((r) => scenario.events.indexOf(r.event));
      expect(order).toEqual([...order].sort((a, b) => a - b));
    }
    const actions = new Set(parts.flatMap((p) => [...p.actions, ...p.rows.flatMap((r) => r.actions)]).map((a) => a.id));
    expect([...actions].sort()).toEqual(scenario.expectedActions.map((a) => a.id).sort());
    expect(parts.flatMap((p) => p.phase?.id ?? [])).toEqual(scenario.phases.map((p) => p.id));
    expect(JSON.stringify(scenario)).toBe(before);
  });
});

/**
 * Where the patient will not take a scenario's event and the case has its
 * own version of it (`drawnAs`), the sheet has one row for the two: the
 * version, where the scenario's event stood, with that event's lines.
 */
describe('a scenario’s event and the case’s own version of it, as one row', () => {
  const phases = [
    phase('before', [say('hello'), sim('s1', 'sleep')]),
    phase('bleed', [say('look'), sim('s2', 'drop'), say('well'), sim('s3', 'mend')]),
  ];
  const events = [
    event('sleep', { phaseHint: 'before', actionIds: ['check'] }),
    event('drop', { phaseHint: 'bleed', actionIds: ['see'] }),
    event('mend', { phaseHint: 'bleed' }),
    // The case's own versions, which a compiled case lists after the scenario's events.
    event('drop-here', { phaseHint: 'bleed', actionIds: ['see', 'tell'] }),
  ];
  const expectedActions = [action('check', 'before'), action('see', 'bleed'), action('tell', 'bleed'), action('wash')];
  const scenario = { phases, expectedActions };
  const drawn = new Map([['drop', 'drop-here']]);

  it('without the link they are two rows, as before', () => {
    expect(read(runSheet(scenario, events))).toEqual([
      ['before', ['sleep: hello s1 / check'], ' / '],
      ['bleed', ['drop: look s2 / see', 'mend: well s3 / ', 'drop-here:  / see tell'], ' / '],
      ['any', [], ' / wash'],
    ]);
  });

  it('with it there is one: the version, in the scenario event’s place, with its lines and the actions of both once each', () => {
    const sheet = runSheet(scenario, events, drawn);
    expect(read(sheet)).toEqual([
      ['before', ['sleep: hello s1 / check'], ' / '],
      ['bleed', ['drop-here: look s2 / see tell', 'mend: well s3 / '], ' / '],
      ['any', [], ' / wash'],
    ]);
    const row = sheet[1].rows[0];
    expect(row.standsFor).toBe('drop');
    expect(sheet.flatMap((p) => p.rows).filter((r) => r.standsFor !== undefined)).toHaveLength(1);
  });

  it('every expected action is still on the sheet, once', () => {
    const ids = (parts: SheetPart[]) => parts.flatMap((p) => [...p.rows.flatMap((r) => r.actions), ...p.actions]).map((a) => a.id).sort();
    expect(ids(runSheet(scenario, events, drawn))).toEqual(['check', 'see', 'tell', 'wash']);
  });

  it('a link to an event that is not in the run draws nothing as one', () => {
    expect(read(runSheet(scenario, events, new Map([['gone', 'drop-here']])))).toEqual(read(runSheet(scenario, events)));
  });
});
