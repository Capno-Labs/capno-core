'use client';

import { useMemo, useState } from 'react';
import { labelFill } from '@/lib/station/label';
import { barrel, evenMarks } from '@/lib/station/scale';
import { counted, drawn, drawnUp, type Drug } from '@/lib/station/tablet';
import { useSlide, useWidth, type SlideKey } from './useSlide';

/** How many steps Page Up and Page Down move. */
const PAGE_STOPS = 5;

/**
 * The amount of a drug as a syringe lying on the tray: the tip on the
 * left, the plunger drawn back to the right, the barrel graded in mL with
 * a mark at every step the case gives the drug. Draw the plunger back, or
 * tap a place on the barrel. With the plunger at the tip nothing is drawn
 * up.
 *
 * The barrel is the size the case gives the syringe. It is a drawing and
 * not a limit: + can go past its end, and the amount is then drawn in as
 * many barrels as it takes. Nothing is sent from here: an amount is given
 * with Give.
 */
export function Syringe({
  drug,
  amount,
  onDraw,
  onStep,
}: {
  drug: Drug;
  /** The amount drawn up, in the drug's unit; null for nothing. */
  amount: number | null;
  onDraw: (amount: number | null) => void;
  /** One press of − or +, from the keyboard. */
  onStep: (direction: 1 | -1) => void;
}) {
  // While the plunger is held the barrel keeps its length, so the scale does not move under the finger.
  const [heldAt, setHeldAt] = useState<number | null>(null);
  const holds = heldAt ?? barrel(drug, amount);
  const level = amount === null ? 0 : Math.min(1, amount / holds);
  const onKey = (key: SlideKey) => {
    if (key === 'up') onStep(1);
    else if (key === 'down') onStep(-1);
    else if (key === 'home') onDraw(null);
    else if (key === 'end') onDraw(drawnUp(holds, drug.step));
    else onDraw(drawnUp((amount ?? 0) + (key === 'pageUp' ? 1 : -1) * PAGE_STOPS * drug.step, drug.step));
  };
  const slide = useSlide({
    level,
    onHold: () => setHeldAt(holds),
    onRelease: () => setHeldAt(null),
    onKey,
    onMove: (to, held) => {
      if (held) setHeldAt(holds);
      onDraw(drawnUp(to * holds, drug.step));
    },
  });
  const width = useWidth(slide.rail, 240);
  const marks = useMemo(() => evenMarks({ min: 0, max: holds / drug.perMl, step: drug.step / drug.perMl }, width, 34), [drug, holds, width]);
  const at = `${level * 100}%`;

  return (
    <div
      {...slide.handlers}
      role="slider"
      tabIndex={0}
      aria-label={`Amount of ${drug.label}`}
      aria-valuemin={0}
      aria-valuemax={holds}
      aria-valuenow={amount ?? 0}
      aria-valuetext={amount === null ? 'nothing drawn up' : `${counted(amount, drug.unit)}, ${drawn(drug, amount)}`}
      className="relative h-[84px] cursor-pointer touch-pan-y overflow-hidden rounded-ctl focus-visible:outline-offset-0"
      data-testid="syringe"
    >
      <div ref={slide.rail} className="absolute inset-y-0 left-[30px] right-14">
        <i aria-hidden className="absolute -left-[26px] top-[25px] block h-2 w-[18px] rounded-l-sm bg-line-2" />
        <i aria-hidden className="absolute -left-2 -right-3.5 top-2.5 block h-[38px] rounded-md bg-surface ring-[1.5px] ring-inset ring-line-2" />
        <i aria-hidden className="absolute -right-[19px] top-[3px] block h-[52px] w-[5px] rounded-sm bg-line-2" />
        <i aria-hidden className="absolute -left-1.5 top-[13px] block h-8 rounded-l bg-brand-strong opacity-25" style={{ width: `calc(${at} + 6px)` }} />
        {/* The syringe label's colour is the case's data, so it is a style, never a class. Striped where the
            case marks it so, with a hairline under it so that a white label is seen on a light barrel. */}
        <i
          aria-hidden
          className="absolute -left-1.5 top-[13px] block h-[5px] rounded-tl border-b border-line-2"
          style={{ width: `calc(${at} + 6px)`, background: labelFill(drug) }}
        />
        {marks.map((mark) => (
          <div key={mark.value} aria-hidden className="absolute top-12 w-0" style={{ left: `${mark.at * 100}%` }}>
            <i className={`absolute block ${mark.major ? '-left-px -top-[15px] h-[15px] w-0.5 bg-ink' : '-top-[9px] left-0 h-[9px] w-px bg-faint'}`} />
            {mark.text !== undefined && (
              <b className="absolute -left-[22px] top-[5px] w-11 text-center font-mono text-xs font-semibold leading-[14px] text-muted">{mark.text}</b>
            )}
          </div>
        ))}
        {/* The plunger: its stopper's leading edge is the amount, and its rod runs out of the back of the barrel. */}
        <div ref={slide.thumb} className="absolute top-0 -ml-[22px] h-[58px] w-16 cursor-grab touch-none" style={{ left: at }}>
          <i aria-hidden className="absolute left-[34px] top-5 block h-[9px] w-[2000px] bg-faint opacity-55" />
          <i aria-hidden className="absolute left-[22px] top-3 block h-[34px] w-3 rounded-sm bg-ink shadow-card" />
        </div>
      </div>
      <span aria-hidden className="absolute right-0 top-[60px] font-mono text-xs font-semibold leading-[14px] text-faint">
        mL
      </span>
    </div>
  );
}
