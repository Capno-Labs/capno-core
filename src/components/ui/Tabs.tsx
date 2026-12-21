'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { tabForKey, tabStop } from './tabKeys';

/**
 * Tabs: a row of tabs and the panels they show, one at a time.
 *
 * Every panel stays mounted. The ones not chosen are hidden, not taken off
 * the page, so what a panel holds (a filter typed, a card opened, a draft
 * half written) is still there on the way back. A panel that needs to know
 * it is hidden asks `useTabPanel()`.
 *
 * Hand-built like the other parts in this folder, with no dependency. The
 * row is one stop for the Tab key; Left and Right move along it and choose
 * as they go, Home and End go to the ends (`tabKeys.ts` holds the rule).
 *
 * `Tabs` is the whole thing for the common case. `TabList` and `TabPanel`
 * are its two halves, for a screen that lays the row and the panels out
 * itself; they are tied by `panels`, one id from `useId()`.
 */

/** How a row of tabs is drawn. */
export type TabsLook = 'pills' | 'underline' | 'touch';

export interface TabItem<T extends string = string> {
  id: T;
  /** The tab's text, and the name of the panel it shows. */
  label: string;
}

const LOOKS: Record<TabsLook, { list: string; tab: string; on: string; off: string }> = {
  // Filled pills that share the row's width.
  pills: {
    list: 'gap-1',
    tab: 'min-h-9 flex-1 rounded-ctl px-2 py-1.5 text-xs font-semibold transition',
    on: 'bg-brand text-on-brand',
    off: 'bg-panel-2 text-muted hover:bg-panel-3',
  },
  // Headings in a line, the chosen one underlined.
  underline: {
    list: 'gap-4',
    tab: 'border-b-2 pb-0.5 text-sm font-bold uppercase tracking-wider transition-colors duration-150',
    on: 'border-brand text-ink',
    off: 'border-transparent text-faint hover:text-ink-2',
  },
  // Pills for a finger: 44 px tall, each as wide as its words, and wider
  // where the row has room to share out. A row with too little room is the
  // row's own to lay out (the learner station's tray lets it wrap onto a
  // second line, so no tab is out of sight). A pill is never wider than
  // its row: a name too long for a narrow screen is cut short with an
  // ellipsis. The focus ring is drawn inside the pill, where nothing
  // beside it can cover it.
  touch: {
    list: 'gap-1.5',
    tab: 'min-h-11 max-w-full shrink-0 grow truncate rounded-ctl px-2.5 text-sm font-semibold transition duration-150 ease-brand focus-visible:-outline-offset-2',
    on: 'bg-brand text-on-brand',
    off: 'bg-panel-2 text-ink ring-1 ring-inset ring-line hover:bg-panel-3',
  },
};

/** The id of the panel a tab shows. */
export function tabPanelId(panels: string, id: string): string {
  return `${panels}-panel-${id}`;
}

/** The row of tabs. */
export function TabList<T extends string>({
  label,
  tabs,
  value,
  onChange,
  panels,
  look = 'pills',
  className = 'flex',
}: {
  /** What the row is for, read out by a screen reader. */
  label: string;
  tabs: readonly TabItem<T>[];
  /** The chosen tab. */
  value: T;
  onChange: (id: T) => void;
  /** The id the panels were given (`useId()`), so each tab names its panel. */
  panels: string;
  look?: TabsLook;
  /** The row's own layout. It must say how the row is displayed (`flex`). */
  className?: string;
}) {
  const buttons = useRef(new Map<T, HTMLButtonElement>());
  const ids = tabs.map((t) => t.id);
  const stop = tabStop(ids, value);
  const style = LOOKS[look];

  const onKey = (e: KeyboardEvent<HTMLButtonElement>, from: T) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const to = tabForKey(e.key, ids, from);
    if (to === null) return;
    e.preventDefault();
    onChange(to);
    buttons.current.get(to)?.focus();
  };

  return (
    <div role="tablist" aria-label={label} className={`${style.list} ${className}`}>
      {tabs.map((tab) => {
        const chosen = tab.id === value;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              if (el) buttons.current.set(tab.id, el);
              else buttons.current.delete(tab.id);
            }}
            type="button"
            role="tab"
            aria-selected={chosen}
            aria-controls={tabPanelId(panels, tab.id)}
            tabIndex={tab.id === stop ? 0 : -1}
            data-tab={tab.id}
            className={`${style.tab} ${chosen ? style.on : style.off}`}
            onClick={() => onChange(tab.id)}
            onKeyDown={(e) => onKey(e, tab.id)}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Takes the focus back from whatever in `within` holds it and is no longer
 * shown. Not every browser does this by itself (an iPad's leaves the focus
 * where it was when a tab is tapped), and a field that still has the focus,
 * unseen, would go on taking the keys typed and the page's shortcuts with
 * them. `TabPanel` calls it when it is hidden; a screen that hides a pane
 * by some other means calls it too.
 */
export function releaseHiddenFocus(within: HTMLElement | null): void {
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement) || !within?.contains(focused)) return;
  // Nothing under `display: none` has a box.
  if (focused.getClientRects().length === 0) focused.blur();
}

/**
 * What a panel can know of itself. A panel inside another tabs' panel (a
 * row of tabs within a tab) answers for both: it is on screen only while
 * its own tab and the one around it are both chosen, and `show` chooses
 * both.
 */
export interface TabPanelState {
  /** False while another tab is chosen, here or around it, and this panel is hidden. */
  active: boolean;
  /** Choose this panel's tab, and the tab of any panel around it, so the panel is on screen. */
  show: () => void;
}

// Outside any tabs a panel is simply on screen.
const PanelContext = createContext<TabPanelState>({ active: true, show: () => {} });

/**
 * For what is drawn inside a panel: whether the panel is on screen, and a
 * way to bring it there. A hidden panel has no size and takes no focus, so
 * anything that measures the page or moves focus checks `active` first.
 */
export function useTabPanel(): TabPanelState {
  return useContext(PanelContext);
}

/** One panel. It keeps its children mounted while it is hidden. */
export function TabPanel({
  panels,
  id,
  label,
  active,
  onShow,
  className = '',
  children,
}: {
  panels: string;
  id: string;
  /** The panel's name: its tab's text. */
  label: string;
  active: boolean;
  /** Chooses this panel's tab; what `useTabPanel().show` calls. */
  onShow?: () => void;
  /** The panel's layout while it is on screen. */
  className?: string;
  children: ReactNode;
}) {
  const outer = useContext(PanelContext);
  const latest = useRef(onShow);
  latest.current = onShow;
  const outerShow = useRef(outer.show);
  outerShow.current = outer.show;
  const show = useCallback(() => {
    outerShow.current();
    latest.current?.();
  }, []);
  const shown = active && outer.active;
  const state = useMemo(() => ({ active: shown, show }), [shown, show]);
  const panel = useRef<HTMLDivElement | null>(null);

  // Focus does not stay behind in a panel that has just been hidden.
  useEffect(() => {
    if (!active) releaseHiddenFocus(panel.current);
  }, [active]);

  return (
    <div
      ref={panel}
      role="tabpanel"
      id={tabPanelId(panels, id)}
      aria-label={label}
      data-tab-panel={id}
      // The class does the hiding: a display class on the panel would
      // otherwise win over the `hidden` attribute, which is here for
      // anything that reads the page and not its styles.
      hidden={!active}
      className={active ? className : 'hidden'}
    >
      <PanelContext.Provider value={state}>{children}</PanelContext.Provider>
    </div>
  );
}

/** A row of tabs with its panels under it. */
export function Tabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
  look = 'pills',
  listClassName,
  panelClassName,
}: {
  label: string;
  tabs: readonly (TabItem<T> & { panel: ReactNode })[];
  value: T;
  onChange: (id: T) => void;
  look?: TabsLook;
  listClassName?: string;
  /** Each panel's layout while it is on screen. */
  panelClassName?: string;
}) {
  const panels = useId();
  return (
    <>
      <TabList
        label={label}
        tabs={tabs}
        value={value}
        onChange={onChange}
        panels={panels}
        look={look}
        className={listClassName}
      />
      {tabs.map((tab) => (
        <TabPanel
          key={tab.id}
          panels={panels}
          id={tab.id}
          label={tab.label}
          active={tab.id === value}
          onShow={() => onChange(tab.id)}
          className={panelClassName}
        >
          {tab.panel}
        </TabPanel>
      ))}
    </>
  );
}
