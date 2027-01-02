'use client';

import { useMemo } from 'react';
import { flowMarks, flowScale } from '@/lib/station/scale';
import { reading, setting, type Control } from '@/lib/station/tablet';
import { useSlide, type SlideKey } from './useSlide';

/** The tube's scale on the screen, px: the slider's height less the room above the top mark and under the bottom one. */
const SCALE_PX = 140;
/** The same for a short tube (`short`): 82 px less 8 above and 18 under. */
const SHORT_SCALE_PX = 56;
/** How many steps Page Up and Page Down move. */
const PAGE_STOPS = 4;

const STEP_BUTTON =
  'grid h-11 w-11 shrink-0 place-items-center rounded-ctl bg-panel-2 text-xl font-semibold text-ink ring-1 ring-line transition duration-150 ease-brand hover:bg-panel-3 disabled:cursor-not-allowed disabled:opacity-40';

/**
 * A gas flow as a flowmeter tube: a float in the gas's colour against a
 * scale, with the number beneath and − and + for one step at a time. Drag
 * the float, or tap the tube to send it there.
 *
 * The scale is the one the monitor draws its fresh gas tubes to
 * (`src/lib/flowScale.ts`), so a flow set here sits at the same height
 * there. The float is drawn as a bobbin and read at its top edge, as a
 * bobbin is on a machine (docs/curriculum.md, "A learner station's
 * controls").
 *
 * `short`: the same tube at half its height, for a station whose panel is
 * too short for the tall one (under a monitor on a tablet on its side).
 * Layout only: the scale, the steps and what is sent are the same.
 */
export function Flowmeter({
  control,
  value,
  disabled,
  onStep,
  onSet,
  onHold,
  onRelease,
  short = false,
}: {
  /** Drawn at half its height. Absent: as tall as it always was. */
  short?: boolean;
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
  const scale = useMemo(() => flowScale(control), [control]);
  const marks = useMemo(() => flowMarks(control, short ? SHORT_SCALE_PX : SCALE_PX), [control, short]);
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
  const slide = useSlide({ vertical: true, disabled, level, onHold, onRelease, onKey, onMove: (to, held) => onSet(scale.value(to), held) });
  const shown = value === null ? null : reading(control, value);
  const at = `${(level ?? 0) * 100}%`;

  return (
    <div className="flex w-28 flex-col items-center gap-1" data-control={control.id} data-short={short ? '' : undefined}>
      <div className="flex items-center gap-1.5 text-center text-sm font-semibold leading-tight text-ink">
        {/* The marker's colour is the case's data, so it is a style, never a class. */}
        <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: control.dot ?? 'transparent' }} />
        {control.label}
      </div>
      <div
        {...slide.handlers}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={control.label}
        aria-orientation="vertical"
        aria-valuemin={control.min}
        aria-valuemax={control.max}
        aria-valuenow={value ?? control.min}
        aria-valuetext={value === null ? 'not set' : setting(control, value)}
        aria-disabled={disabled}
        className={`relative ${short ? 'h-[82px]' : 'h-[186px]'} w-[100px] touch-pan-y rounded-ctl focus-visible:outline-offset-4 ${disabled ? 'opacity-40' : 'cursor-pointer'}`}
        data-testid={`slider-${control.id}`}
      >
        <div aria-hidden className="absolute bottom-0 right-1 top-0 w-[46px] rounded-full bg-surface ring-1 ring-inset ring-line-2" />
        <div ref={slide.rail} className={`absolute left-0 right-1 ${short ? 'bottom-[18px] top-2' : 'bottom-[34px] top-3'}`}>
          {marks.map((mark) => (
            <div key={mark.value} aria-hidden className="absolute left-0 right-[50px] h-0" style={{ bottom: `${mark.at * 100}%` }}>
              <i className={`absolute right-0 block ${mark.major ? '-top-px h-0.5 w-[11px] bg-ink' : 'top-0 h-px w-1.5 bg-faint'}`} />
              {mark.text !== undefined && <b className="absolute -top-2 right-[15px] font-mono text-xs font-semibold leading-4 text-muted">{mark.text}</b>}
            </div>
          ))}
          {value !== null && (
            <>
              <i
                aria-hidden
                className={`absolute right-[19px] block w-2 rounded-full opacity-30 ${short ? '-bottom-[12px]' : '-bottom-[22px]'}`}
                style={{ height: `calc(${at} + ${short ? 12 : 22}px)`, background: control.dot ?? 'currentColor' }}
              />
              {/* The thumb is the float and the room a finger needs around it; the float hangs from the line it is read at. */}
              <div ref={slide.thumb} className={`absolute right-0 ${short ? 'h-11' : 'h-16'} w-[46px] translate-y-1/2 touch-none ${disabled ? '' : 'cursor-grab'}`} style={{ bottom: at }}>
                <i aria-hidden className="absolute right-[46px] top-1/2 -mt-px block w-2 border-t-2 border-ink" />
                <i
                  aria-hidden
                  className="absolute left-2 right-2 top-1/2 block h-5 border-t-[3px] border-white/90 [clip-path:polygon(0_0,100%_0,100%_55%,72%_100%,28%_100%,0_55%)]"
                  style={{ background: control.dot ?? 'currentColor' }}
                />
              </div>
            </>
          )}
        </div>
      </div>
      <div className="flex items-baseline gap-1">
        <span className="font-mono text-xl font-semibold text-ink" data-testid={`value-${control.id}`}>
          {shown ? shown.text : '--'}
        </span>
        {control.unit && <span className="text-xs text-muted">{shown?.unit ?? control.unit}</span>}
      </div>
      <div className="flex gap-2">
        <button type="button" className={STEP_BUTTON} disabled={disabled} aria-label={`Lower ${control.label}`} onClick={() => onStep(-1)}>
          &minus;
        </button>
        <button type="button" className={STEP_BUTTON} disabled={disabled} aria-label={`Raise ${control.label}`} onClick={() => onStep(1)}>
          +
        </button>
      </div>
    </div>
  );
}
