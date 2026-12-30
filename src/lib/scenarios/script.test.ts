import { describe, expect, it } from 'vitest';
import { validateScenario } from '../engine/schema';
import type { Scenario } from '../engine/types';
import { BUILT_IN_SCENARIOS } from './registry';
import { removeEvent, setEventLabel } from './progression';
import {
  addCastMember,
  addCue,
  dropEventFromScripts,
  hasScript,
  moveCue,
  phaseStartedBy,
  removeCastMember,
  removeCue,
  renameEventInScripts,
  scriptAt,
  scriptedEventIds,
  setCastMember,
  setCue,
} from './script';

const apply = (s: Scenario, patch: Partial<Scenario>): Scenario => ({ ...s, ...patch });
const base = () => JSON.parse(JSON.stringify(BUILT_IN_SCENARIOS.find((s) => s.id === 'anaphylaxis'))) as Scenario;

describe('a phase script', () => {
  it('no bundled case has one, so each still opens on the event list', () => {
    for (const s of BUILT_IN_SCENARIOS) expect(hasScript(s), s.id).toBe(false);
  });

  it('a scene, an ending, a move-on line or a script line each make a case scripted', () => {
    expect(hasScript({ ...base(), scene: 'Read this.' })).toBe(true);
    expect(hasScript({ ...base(), endsWhen: 'Handed over.' })).toBe(true);
    expect(hasScript({ ...base(), scene: '  ' })).toBe(false);
    const s = base();
    s.phases[1] = { ...s.phases[1], moveOn: 'Done.' };
    expect(hasScript(s)).toBe(true);
    expect(hasScript(apply(base(), addCue(base(), 0, 'do').patch))).toBe(true);
  });

  it('adds lines with ids unique across the whole case', () => {
    let s = base();
    const first = addCue(s, 0, 'say', { text: 'Hello.' });
    s = apply(s, first.patch);
    const second = addCue(s, 1, 'do', { text: 'Wait.' });
    s = apply(s, second.patch);
    const third = addCue(s, 0, 'sim', { eventId: s.events[0].id });
    s = apply(s, third.patch);
    expect(new Set([first.id, second.id, third.id]).size).toBe(3);
    expect(s.phases[0].script!.map((c) => c.kind)).toEqual(['say', 'sim']);
    expect(s.phases[1].script).toEqual([{ id: second.id, kind: 'do', text: 'Wait.' }]);
    expect(validateScenario(s).ok).toBe(true);
    expect([...scriptedEventIds(s)]).toEqual([s.events[0].id]);
  });

  it('changing a line drops what its new kind has no use for', () => {
    let s = apply(base(), addCue(base(), 0, 'if', { when: 'They ask', text: 'No.', as: 'Surgeon' }).patch);
    s = apply(s, setCue(s, 0, 0, { eventId: s.events[0].id }));
    expect(s.phases[0].script![0]).toMatchObject({ kind: 'if', when: 'They ask', as: 'Surgeon', eventId: s.events[0].id });
    s = apply(s, setCue(s, 0, 0, { kind: 'say' }));
    expect(s.phases[0].script![0]).toEqual({ id: 'line', kind: 'say', text: 'No.', as: 'Surgeon' });
    s = apply(s, setCue(s, 0, 0, { kind: 'do' }));
    expect(s.phases[0].script![0]).toEqual({ id: 'line', kind: 'do', text: 'No.' });
    // An emptied optional field is removed, not kept as ''.
    s = apply(s, setCue(s, 0, 0, { kind: 'say', as: '' }));
    expect('as' in s.phases[0].script![0]).toBe(false);
  });

  it('moves and removes lines, and a script with no line left is absent', () => {
    let s = base();
    for (const text of ['one', 'two', 'three']) s = apply(s, addCue(s, 0, 'do', { text }).patch);
    s = apply(s, moveCue(s, 0, 2, 0));
    expect(s.phases[0].script!.map((c) => c.text)).toEqual(['three', 'one', 'two']);
    expect(moveCue(s, 0, 0, -1)).toEqual({});
    s = apply(s, removeCue(s, 0, 1));
    expect(s.phases[0].script!.map((c) => c.text)).toEqual(['three', 'two']);
    s = apply(s, removeCue(s, 0, 0));
    s = apply(s, removeCue(s, 0, 0));
    expect('script' in s.phases[0]).toBe(false);
  });

  it('never mutates what it is given', () => {
    const s = apply(base(), addCue(base(), 0, 'do', { text: 'x' }).patch);
    const frozen = JSON.stringify(s);
    addCue(s, 0, 'say');
    setCue(s, 0, 0, { text: 'y' });
    moveCue(s, 0, 0, 0);
    removeCue(s, 0, 0);
    expect(JSON.stringify(s)).toBe(frozen);
  });
});

describe('lines for any point in the case', () => {
  it('are added, changed, moved and removed like a phase\'s, with ids unique across both', () => {
    let s = apply(base(), addCue(base(), 0, 'do', { text: 'in a phase' }).patch);
    const any = addCue(s, 'anytime', 'if', { when: 'They ask', text: 'Yes.' });
    s = apply(s, any.patch);
    expect(any.id).not.toBe(s.phases[0].script![0].id);
    s = apply(s, addCue(s, 'anytime', 'say', { text: 'second' }).patch);
    s = apply(s, moveCue(s, 'anytime', 1, 0));
    expect(scriptAt(s, 'anytime').map((c) => c.text)).toEqual(['second', 'Yes.']);
    s = apply(s, setCue(s, 'anytime', 1, { eventId: s.events[0].id }));
    expect(validateScenario(s).ok).toBe(true);
    expect(hasScript({ ...base(), anytime: s.anytime })).toBe(true);
    s = apply(s, removeCue(s, 'anytime', 0));
    s = apply(s, removeCue(s, 'anytime', 0));
    expect(s.anytime).toBeUndefined();
    expect(s.phases[0].script).toHaveLength(1);
  });
});

describe('the cast', () => {
  it('is added to, changed and removed; emptied fields and an empty cast are absent', () => {
    let s = apply(base(), addCastMember(base(), 'Surgeon'));
    s = apply(s, setCastMember(s, 0, { playedBy: 'A learner', brief: 'Impatient.' }));
    expect(s.cast).toEqual([{ role: 'Surgeon', playedBy: 'A learner', brief: 'Impatient.' }]);
    expect(hasScript(s)).toBe(true);
    s = apply(s, setCastMember(s, 0, { playedBy: '' }));
    expect(s.cast).toEqual([{ role: 'Surgeon', brief: 'Impatient.' }]);
    expect(validateScenario(s).ok).toBe(true);
    s = apply(s, removeCastMember(s, 0));
    expect(s.cast).toBeUndefined();
  });
});

describe('an event the script accounts for', () => {
  const wired = (): Scenario => {
    const s = base();
    const id = s.events[0].id;
    s.phases[1] = { ...s.phases[1], onEnter: id, script: [{ id: 'a', kind: 'sim', text: '', eventId: id }] };
    s.anytime = [{ id: 'b', kind: 'if', when: 'They ask', text: 'Yes.', eventId: id }];
    return s;
  };

  it('counts as scripted when a line fires it or a phase starts with it', () => {
    const s = base();
    s.phases[1] = { ...s.phases[1], onEnter: s.events[0].id };
    s.anytime = [{ id: 'b', kind: 'sim', text: '', eventId: s.events[1].id }];
    expect([...scriptedEventIds(s)].sort()).toEqual([s.events[0].id, s.events[1].id].sort());
    expect(phaseStartedBy(s.phases, s.events[0].id)?.id).toBe(s.phases[1].id);
    expect(phaseStartedBy(s.phases, s.events[1].id)).toBeUndefined();
    // A case begins in its first phase, so that one fires nothing.
    expect(phaseStartedBy(s.phases.slice(1), s.events[0].id)).toBeUndefined();
  });

  it('renamed: the phase that starts with it and every line follow', () => {
    const s = wired();
    const next = apply(s, setEventLabel(s, 0, 'A new name', true));
    expect(next.phases[1].onEnter).toBe('a-new-name');
    expect(next.phases[1].script![0].eventId).toBe('a-new-name');
    expect(next.anytime![0].eventId).toBe('a-new-name');
    expect(validateScenario(next).ok).toBe(true);
    expect(renameEventInScripts(s, 'not-in-the-script', 'x')).toEqual({});
  });

  it('removed: the phase starts with nothing, patient lines go, "if" lines keep their words', () => {
    const s = wired();
    const next = apply(s, removeEvent(s, 0));
    expect('onEnter' in next.phases[1]).toBe(false);
    expect('script' in next.phases[1]).toBe(false);
    expect(next.anytime).toEqual([{ id: 'b', kind: 'if', when: 'They ask', text: 'Yes.' }]);
    expect(validateScenario(next).ok).toBe(true);
    expect(dropEventFromScripts(s, 'not-in-the-script')).toEqual({});
  });
});
