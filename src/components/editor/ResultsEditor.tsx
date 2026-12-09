'use client';

import { Icon } from '@/components/ui/Icon';
import type { ResultFlag, ResultItem, ResultPanel, Scenario, ScenarioEvent } from '@/lib/engine/types';

const FLAGS: { value: '' | ResultFlag; label: string }[] = [
  { value: '', label: 'In range' },
  { value: 'low', label: 'Low' },
  { value: 'high', label: 'High' },
  { value: 'critical', label: 'Critical' },
];

/** A fresh id no result in the case has; kept when the label changes, so
 *  events that send the result keep pointing at it. */
function nextResultId(results: readonly ResultPanel[]): string {
  const taken = new Set(results.map((r) => r.id));
  let n = results.length + 1;
  while (taken.has(`result-${n}`)) n += 1;
  return `result-${n}`;
}

/**
 * The case's prepared results — blood gases and labs faculty can send to the
 * student display's Extras screen, by an event or from the run screen.
 * Writes `results`, and removing one also unlinks it from every event.
 */
export function ResultsEditor({
  scenario,
  update,
}: {
  scenario: Scenario;
  update: (patch: Partial<Scenario>) => void;
}) {
  const results = scenario.results ?? [];
  // An empty list is written as absent, never [].
  const write = (next: ResultPanel[]) => update({ results: next.length > 0 ? next : undefined });
  const patch = (index: number, change: Partial<ResultPanel>) =>
    write(
      results.map((r, i) => {
        if (i !== index) return r;
        const next = { ...r, ...change };
        if (!next.note) delete next.note;
        return next;
      }),
    );
  const patchItem = (index: number, at: number, change: Partial<ResultItem>) =>
    patch(index, {
      items: results[index].items.map((item, j) => {
        if (j !== at) return item;
        const next = { ...item, ...change };
        if (!next.unit) delete next.unit;
        if (!next.flag) delete next.flag;
        return next;
      }),
    });
  const remove = (index: number) => {
    const id = results[index].id;
    update({
      results: results.length > 1 ? results.filter((_, i) => i !== index) : undefined,
      events: scenario.events.map((e) => {
        if (!e.releasesResults?.includes(id)) return e;
        const left = e.releasesResults.filter((r) => r !== id);
        const next: ScenarioEvent = { ...e, releasesResults: left };
        if (left.length === 0) delete next.releasesResults;
        return next;
      }),
    });
  };

  return (
    <div className="space-y-3">
      {results.map((r, index) => (
        <fieldset key={r.id} className="space-y-2 rounded-ctl bg-panel-2 p-3">
          <legend className="sr-only">{r.label || 'Untitled result'}</legend>
          <div className="flex gap-2">
            <input
              className="input"
              value={r.label}
              placeholder="Arterial blood gas"
              onChange={(e) => patch(index, { label: e.target.value })}
              aria-label="Result name"
            />
            <button
              type="button"
              className="btn-ghost btn-sm shrink-0"
              onClick={() => remove(index)}
              aria-label={`Remove ${r.label || 'result'}`}
            >
              <Icon name="trash" size={14} />
            </button>
          </div>
          {r.items.map((item, at) => (
            <div key={at} className="grid grid-cols-[1fr_1fr_0.8fr_0.9fr_auto] gap-1">
              <input className="input" value={item.name} placeholder="pH" onChange={(e) => patchItem(index, at, { name: e.target.value })} aria-label={`Row ${at + 1} measure`} />
              <input className="input" value={item.value} placeholder="7.30" onChange={(e) => patchItem(index, at, { value: e.target.value })} aria-label={`Row ${at + 1} value`} />
              <input className="input" value={item.unit ?? ''} placeholder="unit" onChange={(e) => patchItem(index, at, { unit: e.target.value })} aria-label={`Row ${at + 1} unit`} />
              <select
                className="input"
                value={item.flag ?? ''}
                onChange={(e) => patchItem(index, at, { flag: (e.target.value || undefined) as ResultFlag | undefined })}
                aria-label={`Row ${at + 1} flag`}
              >
                {FLAGS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn-ghost btn-sm"
                disabled={r.items.length === 1}
                onClick={() => patch(index, { items: r.items.filter((_, j) => j !== at) })}
                aria-label={`Remove row ${at + 1}`}
              >
                <Icon name="close" size={14} />
              </button>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => patch(index, { items: [...r.items, { name: '', value: '' }] })}
            >
              <Icon name="plus" size={14} /> Add a row
            </button>
            <input
              className="input flex-1"
              value={r.note ?? ''}
              placeholder="Note under the values (optional)"
              onChange={(e) => patch(index, { note: e.target.value })}
              aria-label="Result note"
            />
          </div>
        </fieldset>
      ))}
      <button
        type="button"
        className="btn-secondary"
        onClick={() => write([...results, { id: nextResultId(results), label: '', items: [{ name: '', value: '' }] }])}
      >
        <Icon name="plus" size={16} /> Add a result
      </button>
    </div>
  );
}
