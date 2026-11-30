'use client';

import { useState, type FormEvent } from 'react';
import type { ResultFlag, ResultItem } from '@/lib/engine/types';
import { formatClock } from '@/lib/format';
import { useControllerStore } from '@/lib/store/controllerStore';

const FLAG_LABELS: Record<ResultFlag, string> = { low: 'Low', high: 'High', critical: 'Critical' };

const BLANK_ROW: ResultItem = { name: '', value: '', unit: '' };

function summary(items: readonly ResultItem[]): string {
  return items.map((i) => `${i.name} ${i.value}${i.unit ? ` ${i.unit}` : ''}`).join(' · ');
}

/**
 * Results for the student display's Extras screen: the ones the scenario
 * prepared (sent by their event, or from here), a form to type one during
 * the session, and what has been sent, each of which can be withdrawn.
 */
export function ResultsList() {
  const { engine, snapshot, releaseResult, addAdhocResult, retractResult } = useControllerStore();
  const [typing, setTyping] = useState(false);
  const [label, setLabel] = useState('');
  const [rows, setRows] = useState<ResultItem[]>([{ ...BLANK_ROW }]);
  if (!engine || !snapshot) return null;

  const prepared = engine.getPreparedResults();
  const sent = [...(snapshot.results ?? [])].reverse();
  const sentIds = engine.getSentResultIds();
  const canSend = label.trim() && rows.some((r) => r.name.trim() && r.value.trim());

  const setRow = (i: number, patch: Partial<ResultItem>) =>
    setRows((current) => current.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    addAdhocResult({ label, items: rows });
    setLabel('');
    setRows([{ ...BLANK_ROW }]);
    setTyping(false);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto text-sm fit:overscroll-contain">
      <p className="text-xs text-faint">Sent results appear on the student display&apos;s Extras screen.</p>

      {prepared.length > 0 && (
        <ul className="space-y-1" aria-label="Prepared results">
          {prepared.map((r) => (
            <li key={r.id} className="flex items-start justify-between gap-2 rounded-ctl bg-panel-2 px-2 py-1.5">
              <div className="min-w-0">
                <div className="font-bold">{r.label}</div>
                <div className="truncate text-xs text-muted">{summary(r.items)}</div>
              </div>
              <button
                className="btn-secondary shrink-0 !py-1 text-xs"
                onClick={() => releaseResult(r.id)}
                aria-label={`${sentIds.has(r.id) ? 'Send again' : 'Send'}: ${r.label}`}
              >
                {sentIds.has(r.id) ? 'Send again' : 'Send'}
              </button>
            </li>
          ))}
        </ul>
      )}

      {typing ? (
        <form onSubmit={submit} className="space-y-2 rounded-ctl bg-panel-2 p-2" aria-label="Type a result">
          <input
            className="input"
            placeholder="Panel, e.g. Arterial blood gas"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            aria-label="Result name"
          />
          {rows.map((row, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_0.8fr_auto] gap-1">
              <input className="input" placeholder="pH" value={row.name} onChange={(e) => setRow(i, { name: e.target.value })} aria-label={`Row ${i + 1} measure`} />
              <input className="input" placeholder="7.30" value={row.value} onChange={(e) => setRow(i, { value: e.target.value })} aria-label={`Row ${i + 1} value`} />
              <input className="input" placeholder="unit" value={row.unit ?? ''} onChange={(e) => setRow(i, { unit: e.target.value })} aria-label={`Row ${i + 1} unit`} />
              <select
                className="input"
                value={row.flag ?? ''}
                onChange={(e) => setRow(i, { flag: (e.target.value || undefined) as ResultFlag | undefined })}
                aria-label={`Row ${i + 1} flag`}
              >
                <option value="">—</option>
                {(Object.keys(FLAG_LABELS) as ResultFlag[]).map((f) => (
                  <option key={f} value={f}>
                    {FLAG_LABELS[f]}
                  </option>
                ))}
              </select>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-ghost !py-1 text-xs" onClick={() => setRows((r) => [...r, { ...BLANK_ROW }])}>
              Add row
            </button>
            <span className="flex-1" />
            <button type="button" className="btn-ghost !py-1 text-xs" onClick={() => setTyping(false)}>
              Cancel
            </button>
            <button type="submit" className="btn-primary !py-1 text-xs" disabled={!canSend}>
              Send result
            </button>
          </div>
        </form>
      ) : (
        <button className="btn-secondary self-start !py-1 text-xs" onClick={() => setTyping(true)}>
          Type a result…
        </button>
      )}

      <div>
        <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Sent</h3>
        {sent.length === 0 ? (
          <p className="text-xs text-faint">Nothing sent yet.</p>
        ) : (
          <ul className="mt-1 space-y-1" aria-label="Sent results">
            {sent.map((r) => (
              <li key={r.releaseId} className="flex items-start justify-between gap-2 rounded-ctl bg-panel-2 px-2 py-1.5">
                <div className="min-w-0">
                  <span className="mr-2 font-mono text-xs tabular-nums text-faint">{formatClock(r.atSec)}</span>
                  <span className="font-bold">{r.label}</span>
                  <div className="truncate text-xs text-muted">{summary(r.items)}</div>
                </div>
                <button
                  className="btn-ghost shrink-0 !py-1 text-xs"
                  onClick={() => retractResult(r.releaseId)}
                  aria-label={`Withdraw: ${r.label} at ${formatClock(r.atSec)}`}
                >
                  Withdraw
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
