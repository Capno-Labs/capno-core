'use client';

import { Icon } from '@/components/ui/Icon';
import type { MonitorView, VentOnVitals } from '@/lib/sync/displayPresence';

const VIEW_LABELS: Record<MonitorView, string> = {
  vitals: 'Vitals',
  vent: 'Vent / airway',
  extras: 'Extras',
};

const VENT_MODE_LABELS: Record<VentOnVitals, string> = {
  auto: 'Vent tiles: auto',
  show: 'Vent tiles: shown',
  hide: 'Vent tiles: hidden',
};

const VENT_MODE_TITLES: Record<VentOnVitals, string> = {
  auto: 'Machine readings show here unless another screen has the Vent / airway view open — tap to always show',
  show: 'Machine readings always show here — tap to always hide',
  hide: 'Machine readings never show here — tap for automatic',
};

interface MonitorTabsProps {
  view: MonitorView;
  onSelect: (view: MonitorView) => void;
  /** Open a view in a window of its own (for another screen). */
  onOpenWindow: (view: MonitorView) => void;
  /** Views other displays in the session have open, marked on their tabs. */
  otherViews: readonly MonitorView[];
  ventMode: VentOnVitals;
  onVentMode: () => void;
  /** Results this window has not shown yet (badge on the Extras tab). */
  unseenResults?: number;
  /** The newest unseen result, announced on the other screens until read. */
  newResultLabel?: string;
}

/**
 * The student display's screens: one tab each, any of which can also open
 * in its own window so a lab can put each view on a screen. Kept small and
 * low-contrast so it reads as part of the monitor, not an app bar.
 */
export function MonitorTabs({
  view,
  onSelect,
  onOpenWindow,
  otherViews,
  ventMode,
  onVentMode,
  unseenResults = 0,
  newResultLabel,
}: MonitorTabsProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2" role="toolbar" aria-label="Monitor screens">
      <div role="tablist" aria-label="Monitor view" className="flex flex-wrap gap-1">
        {(Object.keys(VIEW_LABELS) as MonitorView[]).map((v) => {
          const selected = v === view;
          const elsewhere = otherViews.includes(v);
          return (
            <div key={v} className="flex items-stretch overflow-hidden rounded ring-1 ring-monitor-grid">
              <button
                role="tab"
                aria-selected={selected}
                onClick={() => onSelect(v)}
                className={`px-3 py-1 text-xs font-bold uppercase tracking-wider ${
                  selected ? 'bg-monitor-panel text-monitor-ink' : 'text-monitor-ink/60 hover:text-monitor-ink'
                }`}
                title={elsewhere ? `${VIEW_LABELS[v]} — also open on another screen` : VIEW_LABELS[v]}
              >
                {VIEW_LABELS[v]}
                {v === 'extras' && unseenResults > 0 && (
                  <span
                    aria-label={`${unseenResults} new`}
                    className="ml-1.5 rounded-full bg-monitor-ink px-1.5 text-[10px] text-monitor-bg"
                  >
                    {unseenResults}
                  </span>
                )}
                {elsewhere && (
                  <span aria-label="open on another screen" className="ml-1.5 text-monitor-ink">
                    ●
                  </span>
                )}
              </button>
              <button
                onClick={() => onOpenWindow(v)}
                className="border-l border-monitor-grid px-1.5 text-monitor-ink/50 hover:bg-monitor-panel hover:text-monitor-ink"
                title={`Open ${VIEW_LABELS[v]} in a new window`}
                aria-label={`Open ${VIEW_LABELS[v]} in a new window`}
              >
                <Icon name="external" size={12} />
              </button>
            </div>
          );
        })}
      </div>
      {newResultLabel && view !== 'extras' && (
        <button
          onClick={() => onSelect('extras')}
          className="rounded bg-monitor-panel px-2 py-1 text-xs font-bold uppercase tracking-wider text-monitor-ink ring-1 ring-monitor-ink/50 motion-safe:animate-pulse"
          title="Show the Extras screen"
        >
          New result: {newResultLabel}
        </button>
      )}
      {view === 'vitals' && (
        <button
          onClick={onVentMode}
          className="rounded px-2 py-1 text-xs uppercase tracking-wider text-monitor-ink/60 ring-1 ring-monitor-grid hover:text-monitor-ink"
          title={VENT_MODE_TITLES[ventMode]}
        >
          {VENT_MODE_LABELS[ventMode]}
        </button>
      )}
    </div>
  );
}
