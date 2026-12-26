'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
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
 * In a column narrower than `leastWidth` the monitor is laid out at that
 * width all the same, and scaled to the column's: its tiles keep their
 * places, and no reading goes to a second row.
 */
export function FitMonitor({ children, leastWidth = 0 }: { children: ReactNode; leastWidth?: number }) {
  const fitted = useMediaQuery(FITTED_WINDOW);
  const outer = useRef<HTMLDivElement | null>(null);
  const inner = useRef<HTMLDivElement | null>(null);
  const [fit, setFit] = useState({ scale: 1, natural: 0, width: 0, left: 0 });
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
      setFit({ scale: 1, natural: 0, width: 0, left: 0 });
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
      const across = frame.clientWidth;
      const width = across < leastWidth ? leastWidth : 0;
      const scale = Math.min(fittingScale(room, natural), width ? across / width : 1);
      const left = width ? (across - width * scale) / 2 : 0;
      setFit((was) =>
        was.scale === scale && was.natural === natural && was.width === width && was.left === left ? was : { scale, natural, width, left },
      );
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    watch.observe(monitor);
    for (const child of box.children) if (!child.contains(monitor)) watch.observe(child);
    return () => watch.disconnect();
  }, [fitted, leastWidth]);

  return (
    <div
      ref={outer}
      className="relative overflow-hidden bg-monitor-bg"
      style={fit.scale < 1 ? { height: `${fit.natural * fit.scale}px` } : undefined}
      data-monitor-scale={fit.scale.toFixed(2)}
    >
      <div
        ref={inner}
        style={
          fit.width
            ? { width: `${fit.width}px`, transform: `translateX(${fit.left}px) scale(${fit.scale})`, transformOrigin: 'top left' }
            : fit.scale < 1
              ? { transform: `scale(${fit.scale})`, transformOrigin: 'top center' }
              : undefined
        }
      >
        <MonitorOverlayHost.Provider value={overlay}>{children}</MonitorOverlayHost.Provider>
      </div>
      <div ref={setOverlay} className="pointer-events-none absolute inset-0 z-20 *:pointer-events-auto" data-monitor-overlay />
    </div>
  );
}
