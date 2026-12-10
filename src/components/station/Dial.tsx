'use client';

import { useMemo } from 'react';
import { evenMarks, evenScale } from '@/lib/station/scale';
import { reading, setting, type Control } from '@/lib/station/tablet';
import { useSlide, useWidth, type SlideKey } from './useSlide';

/** How many steps Page Up and Page Down move. */
const PAGE_STOPS = 4;

const STEP_BUTTON =
  'grid h-11 w-11 shrink-0 place-items-center rounded-ctl bg-panel-2 text-xl font-semibold text-ink ring-1 ring-line transition duration-150 ease-brand hover:bg-panel-3 disabled:cursor-not-allowed disabled:opacity-40';

/**
 * A control as a dial laid out flat: a graded scale across the panel with
 * a mark at every stop of the control's own range, the number beside its
 * name, and − and + for one step at a time. Drag along it, or tap a place
 * on it. A control that reads nothing yet has no pointer until it is set.
 *
 * Every mark is a value the case's own range and step give; the scale adds
 * none.
 */
export function Dial({
  control,
  value,
  disabled,
  onStep,
  onSet,
  onHold,
  onRelease,
}: {
  control: Control;
  /** What it reads; null before anyone has set it. */
  value: number | null;
  disabled: boolean;
  /** One press of − or +. */
  onStep: (direction: 1 | -1) => void;
  /** Dragged or tapped to a value. `held`: the finger is still down. */
  onSet: (value: number, held: boolean) => void;
  onHold: () => void;
  onRelease: () => void;
}) {
  const scale = useMemo(() => evenScale(control), [control]);
  const level = value === null ? null : scale.level(value);
  const onKey = (key: SlideKey) => {
    if (key === 'up') onStep(1);
    else if (key === 'down') onStep(-1);
    else if (key === 'home') onSet(control.min, false);
    else if (key === 'end') onSet(control.max, false);
    else {
      const direction = key === 'pageUp' ? 1 : -1;
      const from = value ?? (direction > 0 ? control.min : control.max);
      onSet(from + direction * PAGE_STOPS * control.step, false);
    }
  };
  const slide = useSlide({ disabled, level, onHold, onRelease, onKey, onMove: (to, held) => onSet(scale.value(to), held) });
  const width = useWidth(slide.rail, 200);
  const marks = useMemo(() => {
    const text = (at: number) => reading(control, at).text;
    // Room for the widest number on the scale, in the scale's small type.
    const widest = Math.max(...[control.min, control.min + control.step, control.max].map((value) => text(value).length));
    return evenMarks(control, width, widest * 7.5 + 10, text);
  }, [control, width]);
  const shown = value === null ? null : reading(control, value);
  const unit = shown?.unit ?? reading(control, control.min).unit;
  const at = `${(level ?? 0) * 100}%`;

  return (
    <div className="flex flex-col gap-0.5 border-t border-line pt-2" data-control={control.id}>
      <div className="flex min-h-11 items-center gap-2">
        {/* The marker's colour is the case's data, so it is a style, never a class. */}
        <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: control.dot ?? 'transparent' }} />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold leading-tight text-ink">{control.label}</div>
          {unit && <div className="text-xs text-muted">{unit}</div>}
        </div>
        <div className="w-14 shrink-0 text-right font-mono text-xl font-semibold text-ink" data-testid={`value-${control.id}`}>
          {shown ? shown.text : '--'}
        </div>
        <button type="button" className={STEP_BUTTON} disabled={disabled} aria-label={`Lower ${control.label}`} onClick={() => onStep(-1)}>
          &minus;
        </button>
        <button type="button" className={STEP_BUTTON} disabled={disabled} aria-label={`Raise ${control.label}`} onClick={() => onStep(1)}>
          +
        </button>
      </div>
      <div
        {...slide.handlers}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={control.label}
        aria-valuemin={control.min}
        aria-valuemax={control.max}
        aria-valuenow={value ?? control.min}
        aria-valuetext={value === null ? 'not set' : setting(control, value)}
        aria-disabled={disabled}
        className={`relative h-[52px] touch-pan-y rounded-ctl focus-visible:outline-offset-0 ${disabled ? 'opacity-40' : 'cursor-pointer'}`}
        data-testid={`slider-${control.id}`}
      >
        <div ref={slide.rail} className="absolute inset-y-0 left-[22px] right-[22px]">
          <i aria-hidden className="absolute -left-2.5 -right-2.5 top-3 block h-2.5 rounded-full bg-panel-3 ring-1 ring-inset ring-line-2" />
          {value !== null && (
            <i
              aria-hidden
              className={`absolute -left-2.5 top-3 block h-2.5 rounded-full opacity-85 ${control.dot ? '' : 'bg-brand'}`}
              style={{ width: `calc(${at} + 10px)`, ...(control.dot ? { background: control.dot } : {}) }}
            />
          )}
          {marks.map((mark) => (
            <div key={mark.value} aria-hidden className="absolute top-[27px] w-0" style={{ left: `${mark.at * 100}%` }}>
              <i className={`absolute top-0 block ${mark.major ? '-left-px h-[9px] w-0.5 bg-ink' : 'left-0 h-[5px] w-px bg-faint'}`} />
              {mark.text !== undefined && (
                <b className="absolute -left-6 top-[11px] w-12 text-center font-mono text-xs font-semibold leading-[14px] text-muted">{mark.text}</b>
              )}
            </div>
          ))}
          {value !== null && (
            <div ref={slide.thumb} className={`absolute -top-1.5 h-[46px] w-14 -translate-x-1/2 touch-none ${disabled ? '' : 'cursor-grab'}`} style={{ left: at }}>
              <i aria-hidden className="absolute left-[17px] top-1.5 block h-[34px] w-[22px] rounded-md bg-ink shadow-card">
                <i className="absolute bottom-1.5 left-2.5 top-1.5 block w-0.5 rounded-full bg-panel" />
              </i>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
