'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { FITTED_WINDOW, fittingScale } from '@/components/controller/fitScale';
import { MonitorOverlayHost } from '@/components/monitor/overlayHost';
import { useMediaQuery } from '@/lib/hooks/useMediaQuery';

/**
 * The monitor preview on the run screen, in a window the screen fits:
 * scaled down as one picture until it fits the height its column has, so
 * that the whole monitor stays in view beside the panel however many rows
 * it has (an arterial line, V5, machine readings and a twitch monitor
 * each add one) and however short the window (a tablet on its side, a
 * laptop). Nothing in it is laid out again: every reading is there,
 * smaller. Under `LEAST_SCALE` it stops shrinking and the column scrolls.
 * In a window the screen does not fit, the page scrolls and the monitor is
 * drawn at its own size.
 *
 * Its column is the nearest box around it marked `data-fit-column`, the
 * box that scrolls; everything else in that box keeps its own height. (It
 * is found from here, not handed down: a parent's ref is not yet set when
 * this measures on its first draw.) The scale is worked out from the monitor's
 * own height, which does not change with the scale, so it settles at once.
 *
 * `layout` names what stands in the column with it. When that changes it is
 * measured again before the change is drawn, and what is new there is watched.
 */
export function FitMonitor({ layout, children }: { layout: string; children: ReactNode }) {
  const fitted = useMediaQuery(FITTED_WINDOW);
  const outer = useRef<HTMLDivElement | null>(null);
  const inner = useRef<HTMLDivElement | null>(null);
  const [fit, setFit] = useState({ scale: 1, natural: 0 });
  // What opens over the monitor (its alarm setup) is drawn here, over the
  // scaled picture and at full size, so that it is pressed with a finger
  // at the size it was made for.
  const [overlay, setOverlay] = useState<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const frame = outer.current;
    const box = frame?.closest<HTMLElement>('[data-fit-column]') ?? null;
    const monitor = inner.current;
    if (!box || !frame || !monitor) return;
    if (!fitted) {
      setFit({ scale: 1, natural: 0 });
      return;
    }
    const measure = () => {
      // The monitor's own height: its layout, which no scale changes.
      const natural = monitor.offsetHeight;
      // What the column holds besides the monitor, as it is laid out now
      // (the monitor takes the frame's height of it), and so the room left.
      const top = box.getBoundingClientRect().top - box.scrollTop;
      const last = box.lastElementChild;
      const bottom = last ? last.getBoundingClientRect().bottom - top : box.scrollHeight;
      const others = bottom - frame.getBoundingClientRect().height;
      const style = getComputedStyle(box);
      const room = box.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) - others;
      const scale = fittingScale(room, natural);
      setFit((was) => (was.scale === scale && was.natural === natural ? was : { scale, natural }));
    };
    measure();
    // Told of a new size before the frame that has it is drawn: the monitor
    // gives way in that same frame, so nothing under it is cut off for one.
    const watch = new ResizeObserver(() => flushSync(measure));
    watch.observe(box);
    watch.observe(monitor);
    for (const child of box.children) if (!child.contains(monitor)) watch.observe(child);
    return () => watch.disconnect();
  }, [fitted, layout]);

  return (
    <div
      ref={outer}
      className="relative overflow-hidden bg-monitor-bg"
      style={fit.scale < 1 ? { height: `${fit.natural * fit.scale}px` } : undefined}
      data-monitor-scale={fit.scale.toFixed(2)}
    >
      <div
        ref={inner}
        style={fit.scale < 1 ? { transform: `scale(${fit.scale})`, transformOrigin: 'top center' } : undefined}
      >
        <MonitorOverlayHost.Provider value={overlay}>{children}</MonitorOverlayHost.Provider>
      </div>
      <div ref={setOverlay} className="pointer-events-none absolute inset-0 z-20 *:pointer-events-auto" data-monitor-overlay />
    </div>
  );
}
