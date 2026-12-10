'use client';

import { useMemo, useState } from 'react';
import { counted, drawn, givable, startingAmount, stepAmount, strength, type Drug, type Fluid } from '@/lib/station/tablet';
import { Syringe } from './Syringe';

type Item = ({ kind: 'drug' } & Drug) | ({ kind: 'fluid' } & Fluid);

const STEP_BUTTON =
  'grid h-[3.25rem] w-[3.25rem] shrink-0 place-items-center rounded-ctl bg-panel-2 text-2xl font-semibold text-ink ring-1 ring-line transition duration-150 ease-brand hover:bg-panel-3 disabled:opacity-40';

/**
 * The drug tray: a syringe for each drug and a bag for each fluid. Tap
 * one, set an amount, give. A drug that is drawn up in a syringe has one
 * to draw the amount up in; every item has the case's own amounts one tap
 * away, where the case offers any, and a stepper. The amount starts from
 * nothing.
 */
export function DrugTray({
  drugs,
  fluids,
  running,
  onGiveDrug,
  onGiveFluid,
}: {
  drugs: readonly Drug[];
  fluids: readonly Fluid[];
  /** Whether the session is taking presses. */
  running: boolean;
  onGiveDrug: (drug: Drug, amount: number) => void;
  onGiveFluid: (fluid: Fluid, amount: number) => void;
}) {
  const items = useMemo<Item[]>(
    () => [...drugs.map((d) => ({ kind: 'drug' as const, ...d })), ...fluids.map((f) => ({ kind: 'fluid' as const, ...f }))],
    [drugs, fluids],
  );
  const [picked, setPicked] = useState<string | null>(null);
  // The amount set for the picked item; picking another starts it afresh.
  const [dose, setDose] = useState<{ id: string; amount: number | null } | null>(null);

  const item = items.find((i) => i.id === picked) ?? items[0];
  if (!item) return <p className="text-sm text-muted">This case has nothing to give.</p>;

  const amount = dose && dose.id === item.id ? dose.amount : startingAmount(item.presets);
  const ready = givable(amount);
  const amountText = ready ? counted(amount, item.unit) : '--';
  const label = (i: Item) => (i.kind === 'drug' ? strength(i) : 'bag');
  const choose = (next: number | null) => setDose({ id: item.id, amount: next });
  const give = () => {
    if (!ready) return;
    if (item.kind === 'drug') onGiveDrug(item, amount);
    else onGiveFluid(item, amount);
  };

  return (
    <>
      <div className="grid flex-1 auto-rows-[minmax(3.5rem,auto)] grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] content-start gap-2 p-0.5 lg:min-h-0 lg:overflow-y-auto">
        {items.map((i) => {
          const on = i.id === item.id;
          return (
            <button
              key={i.id}
              type="button"
              className={`relative flex min-h-14 flex-col justify-center gap-0.5 overflow-hidden rounded-ctl py-1.5 pr-2 text-left transition duration-150 ease-brand ${
                i.kind === 'drug' ? 'bg-panel-2 pl-5' : 'border border-dashed border-line-2 bg-panel pl-3'
              } ${on ? 'ring-2 ring-brand-strong' : 'ring-1 ring-line hover:bg-panel-3'}`}
              aria-pressed={on}
              data-item={i.id}
              onClick={() => setPicked(i.id)}
            >
              {/* The syringe label's colour is the case's data, so it is a style, never a class. */}
              {i.kind === 'drug' && <span aria-hidden className="absolute inset-y-0 left-0 w-2.5" style={{ background: i.color }} />}
              <span className="text-sm font-semibold leading-tight text-ink">{i.label}</span>
              <span className="text-xs text-muted">{label(i)}</span>
            </button>
          );
        })}
      </div>

      <div className="flex shrink-0 flex-col gap-2 border-t border-line pt-3" data-testid="dose">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <strong className="text-lg font-bold tracking-tight text-ink">{item.label}</strong>
          <span className="text-xs text-muted">{label(item)}</span>
          <span className="flex-1" />
          {item.kind === 'drug' && ready && (
            <span className="text-xs text-muted">
              {item.per === undefined ? 'Syringe volume' : 'Given as'}{' '}
              <b className="font-mono text-ink" data-testid="drawn">
                {drawn(item, amount)}
              </b>
            </span>
          )}
        </div>
        {item.presets.length > 0 && (
          <div className="flex gap-2" role="group" aria-label={`Amounts of ${item.label}`}>
            {item.presets.map((p) => (
              <button
                key={p}
                type="button"
                className={`min-h-12 flex-1 rounded-ctl px-1 font-mono text-base font-semibold transition duration-150 ease-brand ${
                  p === amount ? 'bg-brand text-on-brand' : 'bg-panel-2 text-ink ring-1 ring-line hover:bg-panel-3'
                }`}
                aria-pressed={p === amount}
                data-preset={p}
                onClick={() => choose(p)}
              >
                {counted(p, item.unit)}
              </button>
            ))}
          </div>
        )}
        {item.kind === 'drug' && item.per === undefined && (
          <Syringe key={item.id} drug={item} amount={amount} onDraw={choose} onStep={(direction) => choose(stepAmount(amount, item.step, direction))} />
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={STEP_BUTTON}
            aria-label="Lower dose"
            disabled={amount === null}
            onClick={() => choose(stepAmount(amount, item.step, -1))}
          >
            &minus;
          </button>
          <div className="min-w-24 shrink-0 px-1 text-center font-mono text-xl font-semibold text-ink" data-testid="amount">
            {amountText}
          </div>
          <button type="button" className={STEP_BUTTON} aria-label="Raise dose" onClick={() => choose(stepAmount(amount, item.step, 1))}>
            +
          </button>
          <button
            type="button"
            className="btn-primary min-h-[3.25rem] min-w-40 flex-1 px-3 text-base"
            disabled={!running || !ready}
            data-testid="give"
            onClick={give}
          >
            {ready ? `Give ${amountText}` : 'Set an amount'}
          </button>
        </div>
      </div>
    </>
  );
}
