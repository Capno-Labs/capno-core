import type { Assessment, AssessmentLevel, AssessmentRow, Scenario } from '../engine/types';
import { uniquifyId } from '../scenarios/collections';

/**
 * A case's rating scale as pure operations, for the editor. Authors never
 * type ids; nothing mutates its input; an emptied optional field is written
 * as absent. Each returns the new scale (the editor's `update` takes
 * `{ assessment }`).
 */

const clean = <T extends object>(value: T, optional: (keyof T)[]): T => {
  const next = { ...value };
  for (const key of optional) {
    const v = next[key];
    if (v === undefined || v === '' || (typeof v === 'object' && v !== null && Object.keys(v).length === 0)) {
      delete next[key];
    }
  }
  return next;
};

// ── The scale as a whole ──────────────────────────────────────────────────

export function setScale(a: Assessment, change: Partial<Pick<Assessment, 'title' | 'notApplicable' | 'subject'>>): Assessment {
  const next = clean({ ...a, ...change }, ['title', 'notApplicable', 'subject']);
  // "The team" is what an absent `subject` means.
  if (next.subject === 'team') delete next.subject;
  return next;
}

// ── Levels ────────────────────────────────────────────────────────────────

export function addLevel(a: Assessment, label = ''): Assessment {
  const id = uniquifyId('level', new Set(a.levels.map((l) => l.id)));
  return { ...a, levels: [...a.levels, { id, label }] };
}

export function setLevel(a: Assessment, index: number, change: Partial<Omit<AssessmentLevel, 'id'>>): Assessment {
  return { ...a, levels: a.levels.map((l, i) => (i === index ? clean({ ...l, ...change }, ['value']) : l)) };
}

export function moveLevel(a: Assessment, from: number, to: number): Assessment {
  if (to < 0 || to >= a.levels.length || from === to) return a;
  const levels = [...a.levels];
  const [level] = levels.splice(from, 1);
  levels.splice(to, 0, level);
  return { ...a, levels };
}

/** Remove a level and everything rows say about it. A scale keeps at least two. */
export function removeLevel(a: Assessment, index: number): Assessment {
  if (a.levels.length <= 2) return a;
  const { id } = a.levels[index];
  const without = (map: Record<string, unknown> | undefined) => {
    if (!map || !(id in map)) return map;
    const { [id]: _dropped, ...rest } = map;
    return rest;
  };
  return {
    ...a,
    levels: a.levels.filter((_, i) => i !== index),
    rows: a.rows.map((row) => {
      const next: AssessmentRow = { ...row };
      const descriptors = without(row.descriptors) as Record<string, string> | undefined;
      if (descriptors && Object.keys(descriptors).length > 0) next.descriptors = descriptors;
      else delete next.descriptors;
      if (row.timing) {
        const within = without(row.timing.within) as Record<string, number> | undefined;
        next.timing = within && Object.keys(within).length > 0 ? { ...row.timing, within } : { fromEventId: row.timing.fromEventId };
      }
      return next;
    }),
  };
}

// ── Rows ──────────────────────────────────────────────────────────────────

export function addRow(a: Assessment, label: string, group?: string): { assessment: Assessment; id: string } {
  const id = uniquifyId('row', new Set(a.rows.map((r) => r.id)));
  const row: AssessmentRow = group ? { id, label, group } : { id, label };
  return { assessment: { ...a, rows: [...a.rows, row] }, id };
}

export function setRow(a: Assessment, index: number, change: Partial<Omit<AssessmentRow, 'id'>>): Assessment {
  return {
    ...a,
    rows: a.rows.map((r, i) => {
      if (i !== index) return r;
      const next = clean({ ...r, ...change }, ['group', 'descriptors', 'timing']);
      if (next.actionIds && next.actionIds.length === 0) delete next.actionIds;
      return next;
    }),
  };
}

/** Set, or with '' clear, what one level looks like for a row. */
export function setDescriptor(a: Assessment, index: number, levelId: string, text: string): Assessment {
  const { [levelId]: _old, ...rest } = a.rows[index].descriptors ?? {};
  return setRow(a, index, { descriptors: text === '' ? rest : { ...rest, [levelId]: text } });
}

/** Time a row from an event, or with undefined stop timing it. */
export function setTimingEvent(a: Assessment, index: number, fromEventId: string | undefined): Assessment {
  const row = a.rows[index];
  return setRow(a, index, { timing: fromEventId === undefined ? undefined : { ...row.timing, fromEventId } });
}

/** Set, or with undefined clear, the seconds within which a level is proposed. */
export function setWithin(a: Assessment, index: number, levelId: string, seconds: number | undefined): Assessment {
  const row = a.rows[index];
  if (!row.timing) return a;
  const { [levelId]: _old, ...rest } = row.timing.within ?? {};
  const within = seconds === undefined ? rest : { ...rest, [levelId]: seconds };
  const timing = Object.keys(within).length > 0 ? { fromEventId: row.timing.fromEventId, within } : { fromEventId: row.timing.fromEventId };
  return { ...a, rows: a.rows.map((r, i) => (i === index ? { ...r, timing } : r)) };
}

export function moveRow(a: Assessment, from: number, to: number): Assessment {
  if (to < 0 || to >= a.rows.length || from === to) return a;
  const rows = [...a.rows];
  const [row] = rows.splice(from, 1);
  rows.splice(to, 0, row);
  return { ...a, rows };
}

export function removeRow(a: Assessment, index: number): Assessment {
  return { ...a, rows: a.rows.filter((_, i) => i !== index) };
}

/** The headings in use, in first-seen order. */
export function groupsOf(a: Pick<Assessment, 'rows'>): string[] {
  return [...new Set(a.rows.flatMap((r) => (r.group ? [r.group] : [])))];
}

/** Rows gathered under their headings, in first-seen order; rows with no
 *  heading come first, under ''. Each keeps its index in `rows`. */
export function rowsByGroup(a: Pick<Assessment, 'rows'>): { group: string; rows: { row: AssessmentRow; index: number }[] }[] {
  const order = ['', ...groupsOf(a)];
  return order
    .map((group) => ({
      group,
      rows: a.rows.flatMap((row, index) => ((row.group ?? '') === group ? [{ row, index }] : [])),
    }))
    .filter((g) => g.rows.length > 0);
}

// ── Keeping the scale true to the rest of the case ────────────────────────

type Patch = Partial<Scenario>;

const patchIfChanged = (s: Pick<Scenario, 'assessment'>, rows: AssessmentRow[]): Patch =>
  s.assessment && rows.some((r, i) => r !== s.assessment!.rows[i]) ? { assessment: { ...s.assessment, rows } } : {};

/** Rows that named action `from` now name `to`. */
export function renameActionInAssessment(s: Pick<Scenario, 'assessment'>, from: string, to: string): Patch {
  if (!s.assessment) return {};
  return patchIfChanged(
    s,
    s.assessment.rows.map((r) =>
      r.actionIds?.includes(from) ? { ...r, actionIds: r.actionIds.map((x) => (x === from ? to : x)) } : r,
    ),
  );
}

/** An action is gone: rows lose it as evidence. */
export function dropActionFromAssessment(s: Pick<Scenario, 'assessment'>, actionId: string): Patch {
  if (!s.assessment) return {};
  return patchIfChanged(
    s,
    s.assessment.rows.map((r) => {
      if (!r.actionIds?.includes(actionId)) return r;
      const actionIds = r.actionIds.filter((x) => x !== actionId);
      const { actionIds: _dropped, ...rest } = r;
      return actionIds.length > 0 ? { ...r, actionIds } : rest;
    }),
  );
}

/** Rows timed from event `from` are now timed from `to`. */
export function renameEventInAssessment(s: Pick<Scenario, 'assessment'>, from: string, to: string): Patch {
  if (!s.assessment) return {};
  return patchIfChanged(
    s,
    s.assessment.rows.map((r) => (r.timing?.fromEventId === from ? { ...r, timing: { ...r.timing, fromEventId: to } } : r)),
  );
}

/** An event is gone: rows timed from it are no longer timed. */
export function dropEventFromAssessment(s: Pick<Scenario, 'assessment'>, eventId: string): Patch {
  if (!s.assessment) return {};
  return patchIfChanged(
    s,
    s.assessment.rows.map((r) => {
      if (r.timing?.fromEventId !== eventId) return r;
      const { timing: _dropped, ...rest } = r;
      return rest;
    }),
  );
}

/**
 * A scale as a saved instrument: everything that is the program's tool, and
 * nothing that ties it to one case (the actions that are a row's evidence,
 * the event a row is timed from).
 */
export function asInstrument(a: Assessment): Assessment {
  return {
    ...a,
    rows: a.rows.map(({ actionIds: _a, timing: _t, ...row }) => row),
  };
}
