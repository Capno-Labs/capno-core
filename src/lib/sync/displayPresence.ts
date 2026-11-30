/**
 * Which monitor views the session's displays have open.
 *
 * A student display can show the vitals monitor, the ventilator view or the
 * extras (results) view, and a lab can open one window per screen. Each
 * display tells the others which views it has open (`display` messages), so
 * the vitals view can drop the machine readings when a ventilator view is
 * already on another screen.
 *
 * The message carries no simulation state and asks nothing of the
 * controller, which ignores it. Anyone holding the session code can send one,
 * so it is parsed here before it is believed, and at worst it hides or shows
 * the vitals view's vent tiles.
 *
 * Framework-free; the clock is passed in so it tests in Node.
 */

export const MONITOR_VIEWS = ['vitals', 'vent', 'extras'] as const;
export type MonitorView = (typeof MONITOR_VIEWS)[number];

/** A display repeats its message this often… */
export const PRESENCE_HEARTBEAT_MS = 2000;
/** …and is forgotten after this long without one (three missed beats). */
export const PRESENCE_EXPIRY_MS = 6000;

export interface DisplayPresence {
  displayId: string;
  views: MonitorView[];
}

export function isMonitorView(value: unknown): value is MonitorView {
  return typeof value === 'string' && (MONITOR_VIEWS as readonly string[]).includes(value);
}

/** The view named in a URL parameter, or the vitals monitor. */
export function viewFromParam(raw: string | null | undefined): MonitorView {
  return isMonitorView(raw) ? raw : 'vitals';
}

/** A received presence, or null when it is not one. Unknown views are dropped. */
export function parseDisplayPresence(raw: unknown): DisplayPresence | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { displayId, views } = raw as Record<string, unknown>;
  if (typeof displayId !== 'string' || displayId.length === 0 || displayId.length > 64) return null;
  if (!Array.isArray(views)) return null;
  const known = [...new Set(views.filter(isMonitorView))];
  return { displayId, views: known };
}

/** The other displays' views, by display, each with when it was last heard. */
export class PresenceTracker {
  private readonly seen = new Map<string, { views: MonitorView[]; atMs: number }>();

  /** Record a display's message. A display with no views open has left. */
  record(presence: DisplayPresence, nowMs: number): void {
    if (presence.views.length === 0) this.seen.delete(presence.displayId);
    else this.seen.set(presence.displayId, { views: presence.views, atMs: nowMs });
  }

  has(displayId: string): boolean {
    return this.seen.has(displayId);
  }

  /** Forget displays not heard from recently. Returns whether any were dropped. */
  prune(nowMs: number): boolean {
    let dropped = false;
    for (const [id, entry] of this.seen) {
      if (nowMs - entry.atMs > PRESENCE_EXPIRY_MS) {
        this.seen.delete(id);
        dropped = true;
      }
    }
    return dropped;
  }

  /** Every view some other display has open, in the standard order. */
  openViews(): MonitorView[] {
    const open = new Set<MonitorView>();
    for (const entry of this.seen.values()) for (const view of entry.views) open.add(view);
    return MONITOR_VIEWS.filter((view) => open.has(view));
  }

  clear(): void {
    this.seen.clear();
  }
}

/** Same members, ignoring order. */
export function sameViews(a: readonly MonitorView[], b: readonly MonitorView[]): boolean {
  return a.length === b.length && a.every((view) => b.includes(view));
}

/**
 * Whether the vitals view shows the machine readings. `auto` hides them while
 * another display has the ventilator view open, so the same numbers are not
 * on two screens; `show` and `hide` are the window's own choice.
 */
export type VentOnVitals = 'auto' | 'show' | 'hide';

export const VENT_ON_VITALS_KEY = 'capno:display-vent-on-vitals:v1';

export function parseVentOnVitals(raw: string | null): VentOnVitals {
  return raw === 'show' || raw === 'hide' ? raw : 'auto';
}

export function nextVentOnVitals(mode: VentOnVitals): VentOnVitals {
  return mode === 'auto' ? 'show' : mode === 'show' ? 'hide' : 'auto';
}

export function ventShownOnVitals(mode: VentOnVitals, otherViews: readonly MonitorView[]): boolean {
  if (mode === 'show') return true;
  if (mode === 'hide') return false;
  return !otherViews.includes('vent');
}
