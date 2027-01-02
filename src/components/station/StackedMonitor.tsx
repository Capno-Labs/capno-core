'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** The share of the window's height the monitor has above the station. */
const SHARE = 0.38;
/** It is never given less room than this, nor more than this (px). */
const LEAST_ROOM = 176;
const MOST_ROOM = 440;
/** Under this it stops shrinking: its numbers would be too small to read
 *  from where a learner sits, so it takes the height it needs instead. */
const LEAST_SCALE = 0.55;

/** The room the monitor has in a window of this height. */
export function monitorRoom(windowHeight: number): number {
  return Math.round(Math.min(MOST_ROOM, Math.max(LEAST_ROOM, windowHeight * SHARE)));
}

/**
 * The monitor above the learner station (a solo run): drawn across the
 * whole width and no taller than its share of the window, so the station
 * under it keeps the rest.
 *
 * It is scaled down as one picture until it fits, as the run screen's
 * preview is (`FitMonitor`): nothing in it is laid out again, and every
 * reading is there, smaller. Unlike a plain scale it is drawn wider first
 * by as much as it is shrunk, so the picture still reaches both edges and
 * the traces keep the width.
 *
 * The scale only ever goes down for a given window: drawn wider, the
 * monitor can lose a row of tiles and come out shorter, and a scale that
 * followed that back up would never settle. A new size of window starts
 * again from full size.
 */
export function StackedMonitor({ children }: { children: ReactNode }) {
  const outer = useRef<HTMLDivElement | null>(null);
  const inner = useRef<HTMLDivElement | null>(null);
  // The window it was last measured for, and the scale found for it.
  const [fit, setFit] = useState({ scale: 1, height: 0, room: 0, width: 0 });

  const measure = () => {
    const box = outer.current;
    const monitor = inner.current;
    if (!box || !monitor) return;
    const room = monitorRoom(window.innerHeight);
    const width = box.clientWidth;
    // The monitor's own height, which no scale changes.
    const natural = monitor.offsetHeight;
    setFit((was) => {
      const fresh = was.room !== room || was.width !== width;
      const from = fresh ? 1 : was.scale;
      const scale = natural * from > room + 1 ? Math.max(LEAST_SCALE, Math.min(from, room / natural)) : from;
      const height = Math.round(natural * scale);
      return was.scale === scale && was.height === height && !fresh ? was : { scale, height, room, width };
    });
  };

  // Before each paint: a scale that made the monitor wider is checked
  // against the height it then has, and settles in a step or two.
  useLayoutEffect(measure);

  useEffect(() => {
    const monitor = inner.current;
    if (!monitor) return;
    const watch = new ResizeObserver(measure);
    watch.observe(monitor);
    window.addEventListener('resize', measure);
    return () => {
      watch.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  const scaled = fit.scale < 1;
  return (
    <div
      ref={outer}
      className="relative w-full overflow-hidden bg-monitor-bg"
      style={scaled ? { height: `${fit.height}px` } : undefined}
      data-testid="solo-monitor-fit"
      data-monitor-scale={fit.scale.toFixed(2)}
    >
      <div
        ref={inner}
        style={scaled ? { width: `${100 / fit.scale}%`, transform: `scale(${fit.scale})`, transformOrigin: 'top left' } : undefined}
      >
        {children}
      </div>
    </div>
  );
}
