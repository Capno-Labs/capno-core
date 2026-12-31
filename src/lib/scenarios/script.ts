import type { CastMember, Cue, CueKind, Phase, Scenario } from '../engine/types';
import { lineDropped, linesTold } from '../rules/case/lines';
import { uniquifyId } from './collections';

/**
 * A case's script as pure operations: the instructor's lines, in order, for
 * each phase and for the case as a whole ("at any point"), and the cast.
 *
 * Like the rest of the Progression page (progression.ts), authors never type
 * ids, every function returns the changed keys only, and nothing mutates its
 * input. A script with no lines left is written as absent, never `[]`.
 */

type Patch = Partial<Scenario>;

/** Where a script is: a phase, by its index, or the case-wide list. */
export type ScriptPlace = number | 'anytime';

/** The kinds of line, in the order the editor offers them, with their names. */
export const CUE_KINDS: { kind: CueKind; label: string; add: string }[] = [
  { kind: 'say', label: 'Say', add: 'Say' },
  { kind: 'do', label: 'Do', add: 'Do' },
  { kind: 'sim', label: 'Patient', add: 'Patient change' },
  { kind: 'if', label: 'If', add: 'If they…' },
];

export const CUE_KIND_LABEL: Record<CueKind, string> = Object.fromEntries(
  CUE_KINDS.map(({ kind, label }) => [kind, label]),
) as Record<CueKind, string>;

/** Whether the case has anything a run sheet would: a scene, an ending, a
 *  cast, lines for any point, or a phase with lines or a move-on criterion. */
export function hasScript(s: Pick<Scenario, 'scene' | 'endsWhen' | 'phases' | 'anytime' | 'cast'>): boolean {
  return (
    Boolean(s.scene?.trim()) ||
    Boolean(s.endsWhen?.trim()) ||
    (s.anytime?.length ?? 0) > 0 ||
    (s.cast?.length ?? 0) > 0 ||
    s.phases.some((p) => (p.script?.length ?? 0) > 0 || Boolean(p.moveOn?.trim()))
  );
}

/** The lines at a place (empty when it has none). */
export function scriptAt(s: Pick<Scenario, 'phases' | 'anytime'>, at: ScriptPlace): Cue[] {
  return (at === 'anytime' ? s.anytime : s.phases[at]?.script) ?? [];
}

const allCueIds = (s: Pick<Scenario, 'phases' | 'anytime'>): string[] => [
  ...s.phases.flatMap((p) => (p.script ?? []).map((c) => c.id)),
  ...(s.anytime ?? []).map((c) => c.id),
];

/** A phase with its script replaced; the key is dropped when no line is left. */
function phaseWithScript(phase: Phase, script: Cue[]): Phase {
  const { script: _dropped, ...rest } = phase;
  return script.length > 0 ? { ...rest, script } : rest;
}

/** The patch that puts `script` at a place. */
function withScript(s: Scenario, at: ScriptPlace, script: Cue[]): Patch {
  // `undefined` is how the editor's update removes an optional key.
  if (at === 'anytime') return { anytime: script.length > 0 ? script : undefined };
  return { phases: s.phases.map((p, i) => (i === at ? phaseWithScript(p, script) : p)) };
}

/** Add a line to the end of a script. A `sim` line needs `eventId`. */
export function addCue(
  s: Scenario,
  at: ScriptPlace,
  kind: CueKind,
  init: Partial<Omit<Cue, 'id' | 'kind'>> = {},
): { patch: Patch; id: string } {
  // An id a rule still tells a line by is not given to a new line: the new
  // line would be told at the station without its author having chosen it.
  const id = uniquifyId('line', new Set([...allCueIds(s), ...(s.rules === undefined ? [] : linesTold(s.rules))]));
  const cue: Cue = { text: '', ...init, id, kind };
  return { patch: withScript(s, at, [...scriptAt(s, at), cue]), id };
}

/** Change a line. A key set to undefined (or to '') is removed, except `text`. */
export function setCue(s: Scenario, at: ScriptPlace, cueIndex: number, change: Partial<Omit<Cue, 'id'>>): Patch {
  const script = scriptAt(s, at).map((cue, i) => {
    if (i !== cueIndex) return cue;
    const next: Cue = { ...cue, ...change };
    for (const key of ['as', 'when', 'eventId'] as const) {
      if (next[key] === undefined || next[key] === '') delete next[key];
    }
    // What a kind has no use for does not stay behind when the kind changes.
    if (next.kind !== 'if') delete next.when;
    if (next.kind === 'do' || next.kind === 'sim') delete next.as;
    if (next.kind === 'say' || next.kind === 'do') delete next.eventId;
    return next;
  });
  return withScript(s, at, script);
}

export function moveCue(s: Scenario, at: ScriptPlace, from: number, to: number): Patch {
  const script = [...scriptAt(s, at)];
  if (to < 0 || to >= script.length || from === to) return {};
  const [cue] = script.splice(from, 1);
  script.splice(to, 0, cue);
  return withScript(s, at, script);
}

/** Remove a line. The rule that told it to the learner station, if the case has one, goes with it. */
export function removeCue(s: Scenario, at: ScriptPlace, cueIndex: number): Patch {
  const gone = scriptAt(s, at)[cueIndex];
  return { ...withScript(s, at, scriptAt(s, at).filter((_, i) => i !== cueIndex)), ...(gone === undefined ? {} : lineGone(s, gone.id)) };
}

/** The case's rules without the ones that told these lines, when they had any. */
export function linesGone(s: Pick<Scenario, 'rules'>, cueIds: readonly string[]): Patch {
  if (s.rules === undefined) return {};
  const rules = cueIds.reduce(lineDropped, s.rules);
  return rules === s.rules ? {} : { rules };
}
const lineGone = (s: Pick<Scenario, 'rules'>, cueId: string) => linesGone(s, [cueId]);

const renameIn = (script: Cue[], from: string, to: string): Cue[] =>
  script.map((c) => (c.eventId === from ? { ...c, eventId: to } : c));

/**
 * What changes when event `from` becomes `to`: every line that fired it, in
 * a phase or case-wide, and every phase that starts with it. Only the keys
 * that changed.
 */
export function renameEventInScripts(s: Pick<Scenario, 'phases' | 'anytime'>, from: string, to: string): Patch {
  const patch: Patch = {};
  if (s.phases.some((p) => p.onEnter === from || p.script?.some((c) => c.eventId === from))) {
    patch.phases = s.phases.map((p) => {
      const touched = p.onEnter === from || p.script?.some((c) => c.eventId === from);
      if (!touched) return p;
      return {
        ...p,
        ...(p.onEnter === from ? { onEnter: to } : {}),
        ...(p.script ? { script: renameIn(p.script, from, to) } : {}),
      };
    });
  }
  if (s.anytime?.some((c) => c.eventId === from)) patch.anytime = renameIn(s.anytime, from, to);
  return patch;
}

/** A script with event `eventId` gone: a patient-change line that fired it
 *  goes with it, and an "if" line keeps its words and loses the link. */
const dropIn = (script: Cue[], eventId: string): Cue[] =>
  script.flatMap((c): Cue[] => {
    if (c.eventId !== eventId) return [c];
    if (c.kind === 'sim') return [];
    const { eventId: _dropped, ...rest } = c;
    return [rest];
  });

/**
 * What changes when event `eventId` is removed: the lines that fired it, and
 * any phase that started with it now starts with nothing. Only the keys that
 * changed.
 */
export function dropEventFromScripts(s: Pick<Scenario, 'phases' | 'anytime'>, eventId: string): Patch {
  const patch: Patch = {};
  if (s.phases.some((p) => p.onEnter === eventId || p.script?.some((c) => c.eventId === eventId))) {
    patch.phases = s.phases.map((p) => {
      let next = p;
      if (next.onEnter === eventId) {
        const { onEnter: _dropped, ...rest } = next;
        next = rest;
      }
      if (next.script?.some((c) => c.eventId === eventId)) next = phaseWithScript(next, dropIn(next.script, eventId));
      return next;
    });
  }
  if (s.anytime?.some((c) => c.eventId === eventId)) {
    const anytime = dropIn(s.anytime, eventId);
    patch.anytime = anytime.length > 0 ? anytime : undefined;
  }
  return patch;
}

/** Ids of the events the script accounts for: fired by a line, or by a
 *  phase when it starts. */
export function scriptedEventIds(s: Pick<Scenario, 'phases' | 'anytime'>): Set<string> {
  const lines = [...s.phases.flatMap((p) => p.script ?? []), ...(s.anytime ?? [])];
  return new Set([
    ...lines.flatMap((c) => (c.eventId ? [c.eventId] : [])),
    ...s.phases.flatMap((p) => (p.onEnter ? [p.onEnter] : [])),
  ]);
}

/** The phase that fires event `eventId` when it starts, if one does. Never the first: a case begins in it. */
export function phaseStartedBy(phases: readonly Phase[], eventId: string): Phase | undefined {
  return phases.find((p, i) => i > 0 && p.onEnter === eventId);
}

// ── Cast ──────────────────────────────────────────────────────────────────

/** The patch that sets the cast; an empty cast is written as absent. */
const withCast = (cast: CastMember[]): Patch => ({ cast: cast.length > 0 ? cast : undefined });

export function addCastMember(s: Scenario, role = ''): Patch {
  return withCast([...(s.cast ?? []), { role }]);
}

/** Change a cast member. `playedBy` and `brief` set to '' are removed. */
export function setCastMember(s: Scenario, index: number, change: Partial<CastMember>): Patch {
  return withCast(
    (s.cast ?? []).map((member, i) => {
      if (i !== index) return member;
      const next: CastMember = { ...member, ...change };
      for (const key of ['playedBy', 'brief'] as const) {
        if (next[key] === undefined || next[key] === '') delete next[key];
      }
      return next;
    }),
  );
}

export function removeCastMember(s: Scenario, index: number): Patch {
  return withCast((s.cast ?? []).filter((_, i) => i !== index));
}
