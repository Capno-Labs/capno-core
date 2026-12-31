import { describe, expect, it } from 'vitest';
import type { Cue, Scenario } from '../../engine/types';
import { BUILT_IN_SCENARIOS } from '../../scenarios/registry';
import { removeEvent, removePhase } from '../../scenarios/progression';
import { addCue, removeCue, setCue } from '../../scenarios/script';
import { BUILT_IN_LIBRARY, caseFileFor, compileRulesFor, newRulesFor } from '../builtin';
import { at, learner, runSession } from '../testkit';
import { explain, renamed, standing, type Draft } from './author';
import { canBeTold, lineOf, lineRule, linesTold, linesToldTwice, scriptLines, toldAs, toldLine, withLineTold, withoutLineTold, withScriptLines } from './lines';
import type { Criterion } from './schema';

/**
 * EVERYTHING BELOW IS MADE UP FOR THE TEST, NOT TEACHING CONTENT.
 *
 * The lines, names and criteria here are arbitrary values chosen to be
 * easy to tell apart in a test. None of them is what anyone should say or
 * when.
 *
 * Simulation only — not for clinical use.
 */
const base = (): Scenario => {
  const s = JSON.parse(JSON.stringify(BUILT_IN_SCENARIOS.find((x) => x.id === 'induction-hypotension'))) as Scenario;
  // A case of its own, with no script but the test's.
  s.phases = s.phases.map(({ script: _script, ...phase }) => phase);
  delete s.anytime;
  return { ...s, rules: newRulesFor(s) };
};
const apply = (s: Scenario, patch: Partial<Scenario>): Scenario => {
  const next = { ...s, ...patch } as Scenario;
  for (const key of Object.keys(patch) as (keyof Scenario)[]) if (patch[key] === undefined) delete next[key];
  return next;
};
/** A scenario with one said line, and its id. */
const withLine = (s: Scenario, init: Partial<Cue> = {}, kind: 'say' | 'if' = 'say'): { s: Scenario; id: string } => {
  const added = addCue(s, 0, kind, { text: 'A made-up line.', ...(kind === 'if' ? { when: 'they do a made-up thing' } : {}), ...init });
  return { s: apply(s, added.patch), id: added.id };
};
const help: Criterion = { calledForHelp: true };
const stands = (s: Scenario) => standing(caseFileFor(s) as Draft, s, BUILT_IN_LIBRARY);
const frozen = <T>(value: T): T => {
  const walk = (v: unknown): void => {
    if (v !== null && typeof v === 'object') {
      Object.freeze(v);
      Object.values(v).forEach(walk);
    }
  };
  walk(value);
  return value;
};

describe('a script line told to the learner station', () => {
  it('is one rule holding only its id and when; the words stay in the script', () => {
    const { s, id } = withLine(base());
    const before = frozen(s.rules!);
    expect(toldLine(before, id)).toBeUndefined();
    const rules = withLineTold(before, id, help);
    expect(rules.events).toEqual([...(before.events as unknown[]), { line: id, when: help }]);
    expect({ ...rules, events: before.events }).toEqual(before);
    expect(JSON.stringify(rules)).not.toContain('A made-up line.');
    expect(toldLine(rules, id)).toEqual({ when: help, entries: 1 });
    expect(lineOf((rules.events as unknown[]).at(-1))).toBe(id);
  });

  it('is filled from the script in the case file, and the case stands', () => {
    const { s, id } = withLine(base());
    const told = { ...s, rules: withLineTold(s.rules!, id, help) };
    const file = caseFileFor(told) as { events: unknown[]; cast?: unknown };
    expect(file.events.at(-1)).toEqual({ id: lineRule(id), when: help, tell: 'A made-up line.' });
    expect(file.cast).toBeUndefined();
    expect(stands(told).errors).toEqual([]);
    // The scenario's own rules are not written to.
    expect((told.rules!.events as unknown[]).at(-1)).toEqual({ line: id, when: help });
  });

  it('a line spoken as somebody is given to that name in the cast, one name for the same role', () => {
    const one = withLine(base(), { as: 'Surgeon' });
    const two = withLine(one.s, { as: 'Surgeon', text: 'Another made-up line.' }, 'if');
    const three = withLine(two.s, { as: 'Circulating nurse', text: 'A third.' });
    let rules = three.s.rules!;
    for (const id of [one.id, two.id, three.id]) rules = withLineTold(rules, id, help);
    const s = { ...three.s, rules };
    const file = caseFileFor(s) as { events: { id?: string; tell?: string; speaker?: string }[]; cast: Record<string, string> };
    expect(file.cast).toEqual({ 'as-surgeon': 'Surgeon', 'as-circulating-nurse': 'Circulating nurse' });
    expect(file.events.slice(-3).map((e) => [e.tell, e.speaker])).toEqual([
      ['A made-up line.', 'as-surgeon'],
      ['Another made-up line.', 'as-surgeon'],
      ['A third.', 'as-circulating-nurse'],
    ]);
    expect(stands(s).errors).toEqual([]);
  });

  it('uses a name the cast already has, and never takes an id the cast has for another', () => {
    const { s, id } = withLine(base(), { as: 'Surgeon' });
    const named = { ...s, rules: { ...withLineTold(s.rules!, id, help), cast: { boss: 'Surgeon' } } };
    const file = caseFileFor(named) as { events: { speaker?: string }[]; cast: Record<string, string> };
    expect(file.cast).toEqual({ boss: 'Surgeon' });
    expect(file.events.at(-1)!.speaker).toBe('boss');

    const taken = { ...s, rules: { ...withLineTold(s.rules!, id, help), cast: { 'as-surgeon': 'Somebody else' } } };
    const other = caseFileFor(taken) as { events: { speaker?: string }[]; cast: Record<string, string> };
    expect(other.cast).toEqual({ 'as-surgeon': 'Somebody else', 'as-surgeon-2': 'Surgeon' });
    expect(other.events.at(-1)!.speaker).toBe('as-surgeon-2');
    expect(stands(taken).errors).toEqual([]);
  });

  it('follows the script: reworded there, it is reworded at the station', () => {
    const { s, id } = withLine(base());
    const told = { ...s, rules: withLineTold(s.rules!, id, help) };
    const reworded = apply(told, setCue(told, 0, 0, { text: 'Said another way.', as: 'Surgeon' }));
    expect(reworded.rules).toBe(told.rules);
    const file = caseFileFor(reworded) as { events: unknown[] };
    expect(file.events.at(-1)).toEqual({ id: lineRule(id), when: help, tell: 'Said another way.', speaker: 'as-surgeon' });
  });

  it('is said to the station when its "when" holds, once, with the speaker\'s name', () => {
    const { s, id } = withLine(base(), { as: 'Surgeon' });
    const told = { ...s, rules: withLineTold(s.rules!, id, help) };
    const built = compileRulesFor(told);
    if (!built.ok) throw new Error(built.errors.join('; '));
    const twice = learner(at(5, { type: 'call_help' }), at(20, { type: 'call_help' }));
    const run = runSession({ pack: built.pack, learner: twice(), maxSec: 30 });
    expect(run.outs.flatMap((o) => (o.type === 'told' ? [{ say: o.say, speaker: o.speaker }] : []))).toEqual([{ say: 'A made-up line.', speaker: 'as-surgeon' }]);
    // The name the station shows beside it is the role the line is spoken as.
    expect(built.pack.cast).toEqual({ 'as-surgeon': { label: 'Surgeon' } });
  });

  it('a line with no words yet is told to nobody, and the rules keep their shape', () => {
    const { s, id } = withLine(base(), { text: '   ' });
    const told = { ...s, rules: withLineTold(s.rules!, id, help) };
    const file = caseFileFor(told) as { events: unknown[] };
    expect(file.events.some((e) => lineOf(e) === id)).toBe(false);
    expect(file.events).toHaveLength((told.rules!.events as unknown[]).length - 1);
    // The script says its line needs words; the rules say nothing more, and their shape is sound.
    const checked = stands(told);
    expect(checked.errors).toEqual(['scenario.phases.0.script.0.text: a script line needs its words']);
    expect(checked.file).toBeDefined();
    // The rule itself is kept for when the line has words.
    expect(toldLine(told.rules!, id)).toEqual({ when: help, entries: 1 });
  });

  it('changes only the "when" of a line told already, and keeps what else is written with it', () => {
    const { s, id } = withLine(base());
    const noted = { ...s.rules!, events: [...(s.rules!.events as unknown[]), { line: id, when: help, note: 'why' }] };
    const end: Criterion = { atScenarioEnd: true };
    const changed = withLineTold(noted, id, end);
    expect((changed.events as unknown[]).at(-1)).toEqual({ line: id, when: end, note: 'why' });
    expect(changed.events).toHaveLength((noted.events as unknown[]).length);
  });

  it('stops being told when its rule is taken away, and nothing else goes', () => {
    const { s, id } = withLine(base());
    const before = frozen(s.rules!);
    const rules = withLineTold(before, id, help);
    expect(withoutLineTold(rules, id)).toEqual(before);
    expect(withoutLineTold(before, id)).toBe(before);
    // With no other event rule, the case writes none.
    expect(withoutLineTold({ events: [{ line: id, when: help }] }, id)).toEqual({});
  });

  it('goes with its line when the line is removed', () => {
    const { s, id } = withLine(base());
    const told = { ...s, rules: withLineTold(s.rules!, id, help) };
    const removed = apply(told, removeCue(told, 0, 0));
    expect(removed.rules).toEqual(s.rules);
    expect(scriptLines(removed)).toEqual([]);
    // A line that was never told leaves the rules as they were.
    expect('rules' in removeCue(s, 0, 0)).toBe(false);
  });

  it('goes with its phase when the phase is removed, and its id is not handed to a new line', () => {
    const first = withLine(base());
    const added = addCue(first.s, 1, 'say', { text: 'In the second phase.' });
    const two = apply(first.s, added.patch);
    const told = { ...two, rules: withLineTold(two.rules!, added.id, help) };
    const without = apply(told, removePhase(told, 1));
    expect(linesTold(without.rules!)).toEqual([]);
    expect(stands(without).errors).toEqual([]);

    // A rule left naming a line that is gone (a case file written by hand) keeps its id out of use.
    const orphan = { ...first.s, rules: withLineTold(first.s.rules!, added.id, help) };
    expect(scriptLines(orphan).map((c) => c.id)).not.toContain(added.id);
    const next = addCue(orphan, 0, 'say');
    expect(next.id).not.toBe(added.id);
    expect(toldLine(orphan.rules!, next.id)).toBeUndefined();
  });

  it('made something the instructor does, it is told to nobody and its rule is kept, note and all', () => {
    const { s, id } = withLine(base());
    const noted = { ...s, rules: { ...s.rules!, events: [...(s.rules!.events as unknown[]), { line: id, when: help, note: 'why' }] } };
    const done = apply(noted, setCue(noted, 0, 0, { kind: 'do' }));
    expect(done.rules).toBe(noted.rules);
    const file = caseFileFor(done) as { events: unknown[] };
    expect(file.events.some((e) => lineOf(e) === id)).toBe(false);
    expect(JSON.stringify(file)).not.toContain('A made-up line.');
    expect(stands(done).errors).toEqual([]);
    // Said again, it is told as it was.
    const again = apply(done, setCue(done, 0, 0, { kind: 'say' }));
    expect((caseFileFor(again) as { events: unknown[] }).events.at(-1)).toEqual({ id: lineRule(id), when: help, note: 'why', tell: 'A made-up line.' });
  });

  it('follows an event it waits for when the event takes a new id', () => {
    const { s, id } = withLine(base());
    const event = s.events[0].id;
    const rules = withLineTold(s.rules!, id, { happened: event });
    expect(toldLine(renamed(rules, 'event', event, 'another-id'), id)).toEqual({ when: { happened: 'another-id' }, entries: 1 });
  });

  it('only a line that is said can be told, and only one whose id leaves room for the rule\'s', () => {
    expect(canBeTold({ kind: 'say', id: 'a' })).toBe(true);
    expect(canBeTold({ kind: 'if', id: 'a' })).toBe(true);
    expect(canBeTold({ kind: 'do', id: 'a' })).toBe(false);
    expect(canBeTold({ kind: 'sim', id: 'a' })).toBe(false);
    const long = 'x'.repeat(60);
    expect(canBeTold({ kind: 'say', id: long })).toBe(false);
    const rules = base().rules!;
    expect(withLineTold(rules, long, help)).toBe(rules);
    expect(withLineTold({ ...rules, events: 'not a list' }, 'a', help)).toEqual({ ...rules, events: 'not a list' });
  });
});

describe('a script line is faculty\'s until its author says otherwise', () => {
  /** A faculty-only line `example`, and an ordinary rule that happens to be called `line-example`: it fires an event and moves the case. */
  const start = (): { s: Scenario; event: string; phase: string } => {
    const s = base();
    const [event] = s.events.map((e) => e.id);
    const phase = s.phases[1].id;
    s.phases[0] = { ...s.phases[0], script: [{ id: 'example', kind: 'say', text: 'FOR FACULTY ONLY, made up.', as: 'Surgeon' }] };
    s.rules = { ...s.rules!, events: [...(s.rules!.events as unknown[]), { id: 'line-example', fire: event, when: help, then: { phase } }] };
    return { s, event, phase };
  };
  const reopened = (s: Scenario): Scenario => JSON.parse(JSON.stringify(s)) as Scenario;
  /** What a learner is told in a run where help is called, or null where the case's rules do not run. */
  const heard = (s: Scenario): string[] | null => {
    const built = compileRulesFor(s);
    if (!built.ok) return null;
    const run = runSession({ pack: built.pack, learner: learner(at(5, { type: 'call_help' }))(), maxSec: 30 });
    return run.outs.flatMap((o) => (o.type === 'told' ? [o.say] : []));
  };
  const leaks = (s: Scenario) => JSON.stringify(caseFileFor(s)).includes('FOR FACULTY ONLY') || (heard(s) ?? []).some((say) => say.includes('FOR FACULTY ONLY'));
  const eventAt = (s: Scenario, id: string) => s.events.findIndex((e) => e.id === id);
  const phaseAt = (s: Scenario, id: string) => s.phases.findIndex((p) => p.id === id);

  it('a rule left with only an id and a "when" by other edits never tells it: the event removed, then the phase', () => {
    const { s, event, phase } = start();
    expect(heard(s)).toEqual([]);
    const noEvent = apply(s, removeEvent(s, eventAt(s, event)));
    expect(leaks(noEvent)).toBe(false);
    const neither = apply(noEvent, removePhase(noEvent, phaseAt(noEvent, phase)));
    // What is left of the rule is not read as a choice, in the draft or saved and opened again.
    for (const after of [neither, reopened(neither)]) {
      expect(toldLine(after.rules!, 'example')).toBeUndefined();
      expect(linesTold(after.rules!)).toEqual([]);
      expect(leaks(after)).toBe(false);
      expect(heard(after) ?? []).toEqual([]);
    }
  });

  it('nor in the other order: the phase removed, then the event', () => {
    const { s, event, phase } = start();
    const noPhase = apply(s, removePhase(s, phaseAt(s, phase)));
    expect(leaks(noPhase)).toBe(false);
    const neither = apply(noPhase, removeEvent(noPhase, eventAt(noPhase, event)));
    for (const after of [neither, reopened(neither)]) {
      expect(toldLine(after.rules!, 'example')).toBeUndefined();
      expect(leaks(after)).toBe(false);
      expect(heard(after) ?? []).toEqual([]);
    }
  });

  it('a rule written by hand with that id and nothing that happens tells nothing either', () => {
    const { s } = start();
    const bare = { ...s, rules: { ...s.rules!, events: [...(base().rules!.events as unknown[]), { id: 'line-example', when: help }] } };
    expect(toldLine(bare.rules, 'example')).toBeUndefined();
    expect(withScriptLines(bare.rules, bare)).toBe(bare.rules);
    expect(leaks(bare)).toBe(false);
    // It says nothing that happens, so the rules do not run.
    expect(heard(bare)).toBeNull();
  });

  it('chosen by its author it is told, beside the ordinary rule of that id, which keeps its id', () => {
    const { s } = start();
    const chosen = reopened({ ...s, rules: withLineTold(s.rules!, 'example', help) });
    expect(toldLine(chosen.rules!, 'example')).toEqual({ when: help, entries: 1 });
    const file = caseFileFor(chosen) as { events: { id?: string; tell?: string; speaker?: string }[] };
    expect(file.events.filter((e) => e.id === 'line-example')).toHaveLength(1);
    expect(file.events.at(-1)).toEqual({ id: 'line-example-2', when: help, tell: 'FOR FACULTY ONLY, made up.', speaker: 'as-surgeon' });
    expect(heard(chosen)).toEqual(['FOR FACULTY ONLY, made up.']);
    // Stopped, it is faculty's again.
    const stopped = { ...chosen, rules: withoutLineTold(chosen.rules!, 'example') };
    expect(stopped.rules).toEqual(s.rules);
    expect(heard(stopped)).toEqual([]);
  });
});

describe('a line told by more than one entry of a case file', () => {
  const notHelp: Criterion = { not: help };
  /** A faculty line told by two entries, as only a case file written by hand has it: on help, and while there is none. */
  const twice = (second: Record<string, unknown> = {}): { s: Scenario; id: string } => {
    const { s, id } = withLine(base(), { text: 'FOR FACULTY ONLY, made up.' });
    const events = [...(s.rules!.events as unknown[]), { line: id, when: help }, { line: id, when: notHelp, ...second }];
    return { s: JSON.parse(JSON.stringify({ ...s, rules: { ...s.rules!, cast: { nurse: 'Nurse' }, events } })) as Scenario, id };
  };
  const heard = (s: Scenario): string[] | null => {
    const built = compileRulesFor(s);
    if (!built.ok) return null;
    return runSession({ pack: built.pack, learner: learner(at(5, { type: 'call_help' }))(), maxSec: 30 }).outs.flatMap((o) => (o.type === 'told' ? [o.say] : []));
  };

  it.each([
    ['with different conditions', {}],
    ['with different speakers', { speaker: 'nurse' }],
  ])('is told to nobody and the rules do not run, %s, saved and opened again', (_name, second) => {
    const { s, id } = twice(second);
    // Neither entry is made a rule, and the draft is exactly as written.
    const file = caseFileFor(s) as { events: unknown[] };
    expect(file.events.slice(-2)).toEqual((s.rules!.events as unknown[]).slice(-2));
    expect(JSON.stringify(file)).not.toContain('FOR FACULTY ONLY');
    expect(heard(s)).toBeNull();
    // The form is told there are two, and the check says so of the line by its words.
    expect(toldLine(s.rules!, id)).toMatchObject({ entries: 2 });
    expect([...linesToldTwice(s.rules!)]).toEqual([id]);
    const checked = stands(s);
    const places = checked.errors.map((error) => explain(error, checked.file, s));
    expect(places.length).toBeGreaterThan(0);
    for (const place of places) {
      expect(place.where).toBe('The script line “FOR FACULTY ONLY, made up.”, told to the learner station');
      expect(place.what).toContain('more than one entry');
    }
    // No edit of the form's picks one of them.
    expect(withLineTold(s.rules!, id, help)).toBe(s.rules);
  });

  it('runs again once the author keeps one, and "Stop telling it" takes both away', () => {
    const { s, id } = twice();
    const kept = { ...s, rules: { ...s.rules!, events: (s.rules!.events as unknown[]).slice(0, -1) } };
    expect(heard(kept)).toEqual(['FOR FACULTY ONLY, made up.']);
    const stopped = { ...s, rules: withoutLineTold(s.rules!, id) };
    expect(linesTold(stopped.rules)).toEqual([]);
    expect(heard(stopped)).toEqual([]);
  });

  it('one entry can still wait on either of two things', () => {
    const { s, id } = withLine(base());
    const either = { ...s, rules: withLineTold(s.rules!, id, { any: [help, { atScenarioEnd: true }] }) };
    expect(heard(either)).toEqual(['A made-up line.']);
  });
});

describe('what the case file leaves alone', () => {
  it('rules that tell no script line are handed back as they are: the same case file as before', () => {
    const s = base();
    expect(withScriptLines(s.rules!, s)).toBe(s.rules);
    const { id: _id, version: _version, patient: _patient, scenario: _scenario, ...rest } = caseFileFor(s) as Record<string, unknown>;
    expect(rest).toEqual(s.rules);
    for (const bundled of BUILT_IN_SCENARIOS) if (bundled.rules !== undefined) expect(withScriptLines(bundled.rules, bundled)).toBe(bundled.rules);
  });

  it('a rule with that id that says a line of its own is an ordinary rule', () => {
    const { s, id } = withLine(base());
    const own = { id: lineRule(id), when: help, tell: 'Its own words.' };
    const rules = { ...s.rules!, events: [...(s.rules!.events as unknown[]), own] };
    expect(lineOf(own)).toBeUndefined();
    expect(toldLine(rules, id)).toBeUndefined();
    expect(withScriptLines(rules, s)).toBe(rules);
    // Removing the line does not take the author's own rule with it.
    const there = { ...s, rules };
    expect('rules' in removeCue(there, 0, 0)).toBe(false);
  });

  it('a speaker the rule names itself is kept', () => {
    const { s, id } = withLine(base(), { as: 'Surgeon' });
    const rules = { ...s.rules!, cast: { nurse: 'Nurse' }, events: [...(s.rules!.events as unknown[]), { line: id, when: help, speaker: 'nurse' }] };
    const file = withScriptLines(rules, s) as { events: unknown[]; cast: unknown };
    expect(file.events.at(-1)).toEqual({ id: lineRule(id), when: help, speaker: 'nurse', tell: 'A made-up line.' });
    expect(file.cast).toEqual({ nurse: 'Nurse' });
  });

  it('who a told line is shown as said by is the rule\'s own speaker where it names one, whatever the script says', () => {
    const cast = { nurse: 'Nurse' };
    const named = { ...base().rules!, cast, events: [{ line: 'a', when: help, speaker: 'nurse' }] };
    const told = toldLine(named, 'a')!;
    expect(told).toEqual({ when: help, entries: 1, speaker: 'nurse' });
    // The script says Surgeon, then somebody else, then nobody: the station shows Nurse each time.
    for (const as of ['Surgeon', 'Somebody else', undefined]) expect(toldAs(told, { as }, cast)).toEqual({ by: 'rule', speaker: 'nurse', name: 'Nurse' });
    // A speaker the cast does not have is named by its id and given no name.
    expect(toldAs(told, { as: 'Surgeon' }, {})).toEqual({ by: 'rule', speaker: 'nurse' });
    expect(toldAs(told, { as: 'Surgeon' }, undefined)).toEqual({ by: 'rule', speaker: 'nurse' });
    expect(toldAs(told, { as: 'Surgeon' }, 'not a cast')).toEqual({ by: 'rule', speaker: 'nurse' });
    // With no speaker of its own, the line follows the script.
    const plain = { when: help, entries: 1 };
    expect(toldAs(plain, { as: ' Surgeon ' }, cast)).toEqual({ by: 'script', name: 'Surgeon' });
    expect(toldAs(plain, { as: 'Anaesthetist' }, cast)).toEqual({ by: 'script', name: 'Anaesthetist' });
    expect(toldAs(plain, { as: '  ' }, cast)).toEqual({ by: 'nobody' });
    expect(toldAs(plain, {}, cast)).toEqual({ by: 'nobody' });
  });

  it('what the editor says of a speaker is what the compiled case gives the station', () => {
    const { s, id } = withLine(base(), { as: 'Surgeon' });
    const rules = { ...s.rules!, cast: { nurse: 'Nurse' }, events: [...(s.rules!.events as unknown[]), { line: id, when: help, speaker: 'nurse' }] };
    for (const as of ['Surgeon', 'Somebody else', '']) {
      const edited = apply({ ...s, rules }, setCue({ ...s, rules }, 0, 0, { as }));
      const built = compileRulesFor(edited);
      if (!built.ok) throw new Error(built.errors.join('; '));
      const file = stands(edited).file!;
      const shown = toldAs(toldLine(edited.rules!, id)!, scriptLines(edited)[0], file.cast);
      const rule = file.events.find((e) => 'id' in e && e.id === lineRule(id)) as { speaker?: string };
      expect(shown).toEqual({ by: 'rule', speaker: rule.speaker, name: built.pack.cast![rule.speaker!].label });
      expect(shown).toMatchObject({ name: 'Nurse' });
    }
  });

  it('a rule whose line is gone is left as written, and the check says where to look', () => {
    const s = base();
    const orphan = { ...s, rules: { ...s.rules!, events: [...(s.rules!.events as unknown[]), { line: 'gone', when: help }] } };
    const file = caseFileFor(orphan) as { events: unknown[] };
    expect(file.events.at(-1)).toEqual({ line: 'gone', when: help });
    const { errors, file: sound } = stands(orphan);
    // The format has no such word, and the entry says nothing that happens: both are said of the same place.
    expect(errors.length).toBeGreaterThan(0);
    for (const error of errors) {
      const problem = explain(error, sound, orphan);
      expect(problem.where).toBe('A script line told to the learner station');
      expect(problem.what).toContain('“gone”');
    }
    expect(compileRulesFor(orphan).ok).toBe(false);
  });

  it('only the word for it is read as the choice: never a rule\'s id, and never an entry written with more', () => {
    expect(lineOf({ line: 'a', when: help })).toBe('a');
    expect(lineOf({ line: 'a', when: help, note: 'why', speaker: 'nurse' })).toBe('a');
    for (const not of [
      { id: 'line-a', when: help },
      { id: 'line-a', when: help, then: { phase: 'p' } },
      { line: 'a', when: help, id: 'line-a' },
      { line: 'a', when: help, fire: 'e' },
      { line: 'a', when: help, then: { phase: 'p' } },
      { line: 'a', when: help, on: help },
      { line: 'a' },
      { line: '', when: help },
      { line: 7, when: help },
    ]) {
      expect(lineOf(not), JSON.stringify(not)).toBeUndefined();
    }
  });

  it('a told line that is too long is said by its words, at its own place though a line before it has none', () => {
    const empty = withLine(base(), { text: '' });
    const long = withLine(empty.s, { text: 'x'.repeat(401) });
    let rules = long.s.rules!;
    for (const id of [empty.id, long.id]) rules = withLineTold(rules, id, help);
    const s = { ...long.s, rules };
    const checked = stands(s);
    const about = checked.errors.filter((e) => e.startsWith('events.'));
    expect(about).toHaveLength(1);
    expect(explain(about[0], checked.file, s).where).toBe(`The script line “${'x'.repeat(48)}…”, told to the learner station`);
  });

  it('a "when" not written as the format writes one is shown as such and left alone', () => {
    const { s, id } = withLine(base());
    const rules = { ...s.rules!, events: [...(s.rules!.events as unknown[]), { line: id, when: { nonsense: 1 } }] };
    expect(toldLine(rules, id)).toEqual({ when: null, entries: 1 });
  });
});
