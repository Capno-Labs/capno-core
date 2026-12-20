'use client';

import { useEffect, useId, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { TabList, TabPanel } from '@/components/ui/Tabs';
import { labelFill, nameStyle } from '@/lib/station/label';
import { counted, drawn, givable, startingAmount, stepAmount, strength, type Control, type Counted, type Drug, type Fluid } from '@/lib/station/tablet';
import { givables, pickedOn, type Givable, type TrayShelf } from '@/lib/station/tray';
import { Syringe } from './Syringe';

const STEP_BUTTON =
  'grid h-[3.25rem] w-[3.25rem] shrink-0 place-items-center rounded-ctl bg-panel-2 text-2xl font-semibold text-ink ring-1 ring-line transition duration-150 ease-brand hover:bg-panel-3 disabled:opacity-40';

/** The tray as one list: every tile, as many across as fit. */
const LIST =
  'grid flex-1 auto-rows-[minmax(3.5rem,auto)] grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] content-start gap-2 p-0.5 lg:min-h-0 lg:overflow-y-auto';
/**
 * A shelf's tiles, laid out the same way: two across in a narrow column,
 * three in a wider one. A row is as tall as what is in it, and a tile
 * keeps its own 56 px: a shelf can hold a dial, which is taller than a
 * tile, and a shelf has a height to keep to. A row with a floor of its
 * own (the list's) then stays at its floor, and a dial in it is drawn
 * over the row below.
 */
const TILES = 'grid auto-rows-max grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] content-start gap-2 p-0.5';
/**
 * A shelf scrolls inside its own tab, so a long one does not push the dose
 * panel off the screen. On the station's own page on a wide screen it has
 * what is left of the column's height (`SHELF_FILLS`). Where the station
 * is one column (a narrow screen, or beside a solo run's monitor) nothing
 * gives it a height, so it stops at four rows and half of a fifth, the
 * half being what says there is more.
 *
 * With a dose panel open under it, that is too much for a short screen: a
 * shelf then keeps to what its column has left. 22.75rem is the room the
 * panel at its tallest and the card around it take, and `--tray-tabs` is
 * how tall the tabs stand, measured, because they wrap onto a second line
 * when their names are long or many (one line until it is measured).
 * `cqh` is the height of the column the station scrolls in (`Station`
 * names it as the container), and of the screen where there is none. A
 * browser that does not know the unit keeps the four rows and a half.
 *
 * Either way a shelf is never under one row, 3.75rem, which is the row the
 * picked tile is in (`showPick`). When the tabs and the dose panel leave
 * less than that, what the shelf is in scrolls instead (the column, or on
 * the station's own page the tray's card), and nothing is cut off out of
 * reach.
 */
const SHELF = `${TILES} max-h-[18rem] overflow-y-auto`;
const SHELF_DOSING = 'supports-[height:1cqh]:max-h-[clamp(3.75rem,calc(100cqh_-_22.75rem_-_var(--tray-tabs,2.75rem)),18rem)]';
const SHELF_FILLS = 'lg:max-h-none lg:min-h-[3.75rem] lg:flex-1';

/** What a tile reads under the name: a syringe's strength, a bag's where
 *  the case gives it one, and for what is counted one at a time what one
 *  of them is: the case's words for it, or else what one press gives. */
const reads = (item: Givable): string => {
  if (item.kind === 'drug') return strength(item);
  if (item.kind === 'fluid') return item.strength ?? 'bag';
  return item.strength ?? counted(item.step, item.unit);
};

/**
 * A tile's own look, by what it is: a syringe is a filled tile with room
 * for its label's band, a bag a dashed outline, and what is counted one
 * at a time a plain outlined tile. Only a syringe has a colour band.
 */
const TILE_LOOK: Record<Givable['kind'], string> = {
  drug: 'bg-panel-2 pl-5',
  fluid: 'border border-dashed border-line-2 bg-panel pl-3',
  counted: 'border border-line-2 bg-panel pl-3',
};

/** What the dose panel reads beside the name: what the tile reads, and
 *  for what is counted one at a time only the case's own words. With
 *  none, the tile's "1 unit" is what one press gives, and beside an
 *  amount of three it would be read as the amount. */
const beside = (item: Givable): string | undefined => (item.kind === 'counted' ? item.strength : reads(item));

/** A tray with nothing counted one at a time: one list, the same each time it is drawn. */
const NOTHING_COUNTED: readonly Counted[] = [];

/**
 * A name on its label's black bar: the bar is as wide as the name and no
 * wider, a little room each side of it. Any other name is the page's own
 * ink on its own panel, as it always was.
 */
const ON_BAR = 'self-start rounded-sm px-1';

/** How far a picked tile's ring is drawn outside the tile, in px (`ring-2`). */
const RING = 2;
/** A tile's own height, in px (`min-h-14`). */
const TILE = 56;
/** The gap between two rows of a shelf, in px (`gap-2`). */
const GAP = 8;
/**
 * A shelf with more on it than its tab shows says so: a band across its
 * foot reads "More below", and a tap on the band moves the shelf on by a
 * screen. Where a shelf's edge falls between two rows nothing else would
 * tell a learner that the shelf goes on. The band is drawn over the
 * shelf's last `BAND` px (`h-6`) and takes no room of its own, so nothing
 * else on the page moves when it comes or goes. It goes when the shelf is
 * at its end. It is not drawn on a shelf under two rows tall (a short
 * screen with a dose panel open): there it would hide too much of the
 * little that is in view, and a shelf that short is one a learner has
 * already picked from.
 */
const BAND = 24;
const BAND_FITS = 2 * TILE + GAP + BAND;

/** The shelf in view, where the tray has shelves. */
const shelfInView = (tray: Element | null): HTMLElement | null => tray?.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])') ?? null;

/** Whether a shelf has more below what it shows, and room to say so. */
const hasMoreBelow = (shelf: HTMLElement): boolean => shelf.clientHeight >= BAND_FITS && shelf.scrollTop + shelf.clientHeight < shelf.scrollHeight - 1;

/**
 * Scroll the shelf in view just far enough that its picked tile is all in
 * view, ring and all, where it has one, and clear of the band at the
 * shelf's foot while that is drawn. Nothing else on the page moves.
 */
function showPick(tray: Element): void {
  const shelf = shelfInView(tray);
  const tile = shelf?.querySelector('[data-item][aria-pressed="true"]');
  if (!shelf || !tile) return;
  const outer = shelf.getBoundingClientRect();
  const inner = tile.getBoundingClientRect();
  const foot = outer.bottom - (hasMoreBelow(shelf) ? BAND : 0);
  const above = inner.top - RING - outer.top;
  if (above < 0) shelf.scrollTop += above;
  // Never so far that the tile's own top, where its name is, goes out of view.
  else if (inner.bottom + RING > foot) shelf.scrollTop += Math.min(inner.bottom + RING - foot, above);
}

/**
 * The drug tray: a syringe for each drug, a bag for each fluid, and a
 * tile for each thing counted one at a time (a tablet, a vial, a unit of
 * blood). Tap one, set an amount, give. A drug that is drawn up in a
 * syringe has one to draw the amount up in; every item has the case's
 * own amounts one tap away, where the case offers any, and a stepper,
 * which for what is counted moves by one of them. The amount starts from
 * nothing.
 *
 * A syringe's tile carries its label: a band of the colour the case gives
 * it down its left edge, striped where the case marks it so, and its name
 * on a black bar where the case marks it so (`src/lib/station/label.ts`).
 * The band has a hairline along it, so that a white label is seen on a
 * light panel. No words stand on the colour. A name too long for its tile
 * goes on to a second line, in the middle of a word if it must: no letter
 * of a drug's name is cut off. What is counted one at a time has no
 * label band: its tile is outlined, and reads what one of them is.
 *
 * A case can lay the tray out in shelves. The tray then has a row of tabs
 * in place of its heading, one shelf to a tab, and a shelf can hold a
 * control too (an infusion's dial), drawn in its tab. Every tab is on the
 * screen: a row too long for its column goes on to a second line, and is
 * never cut or scrolled, so no shelf is out of sight. There is still one
 * dose panel. Nothing is picked until a tile is tapped, and changing to
 * another shelf puts the pick away: what is in the dose panel always has
 * its tile in view. A shelf longer than its tab scrolls inside it, and
 * says so with a band across its foot (`BAND`). Without shelves the tray
 * is one list with its first item picked, as it was before a case could
 * have them.
 */
export function DrugTray({
  drugs,
  fluids,
  countedItems = NOTHING_COUNTED,
  shelves = null,
  embedded = false,
  running,
  onGiveDrug,
  onGiveFluid,
  onGiveCounted,
  dial,
}: {
  drugs: readonly Drug[];
  fluids: readonly Fluid[];
  /** The tray's shelves (`trayShelves`), or null for a tray that is one list. */
  shelves?: readonly TrayShelf[] | null;
  /** The station is drawn inside another page, as one column. */
  embedded?: boolean;
  /** Whether the session is taking presses. */
  running: boolean;
  onGiveDrug: (drug: Drug, amount: number) => void;
  onGiveFluid: (fluid: Fluid, amount: number) => void;
  /** How a control on a shelf is drawn: the station's own dial. */
  dial?: (control: Control) => ReactNode;
} & (
  | {
      /** What is counted one container at a time, after the drugs and the
       *  fluids. (Named so as not to hide `counted`, which writes an amount.) */
      countedItems?: readonly Counted[];
      /** How one of them is given. A host that hands the tray anything
       *  counted hands it this too, or the type check fails: a tile with
       *  no way to give it would be a Give button that does nothing. */
      onGiveCounted: (item: Counted, amount: number) => void;
    }
  // A host with nothing counted passes neither, as before there was any.
  | { countedItems?: undefined; onGiveCounted?: undefined }
)) {
  const items = useMemo<Givable[]>(
    () => [
      ...drugs.map((d) => ({ kind: 'drug' as const, ...d })),
      ...fluids.map((f) => ({ kind: 'fluid' as const, ...f })),
      ...countedItems.map((c) => ({ kind: 'counted' as const, ...c })),
    ],
    [drugs, fluids, countedItems],
  );
  const [picked, setPicked] = useState<string | null>(null);
  // The amount set for the picked item; picking another starts it afresh.
  const [dose, setDose] = useState<{ id: string; amount: number | null } | null>(null);
  const [tab, setTab] = useState<string | null>(null);
  // Whether the shelf in view has more below what it shows (`BAND`).
  const [more, setMore] = useState(false);
  const panels = useId();
  const tray = useRef<HTMLDivElement | null>(null);

  const shelf = shelves ? (shelves.find((s) => s.id === tab) ?? shelves[0] ?? null) : null;
  const item = shelf ? pickedOn(shelf, picked) : (items.find((i) => i.id === picked) ?? items[0] ?? null);
  const laidOut = shelf !== null;
  const shelfId = shelf?.id;
  const itemId = item?.id;

  // The pick goes away with its shelf. Whenever the shelf in view does not
  // hold what is picked (the learner changed tab, or the tray was sent
  // other shelves), the pick and its amount are put away, so that coming
  // back to a shelf does not find a drug armed that nobody tapped.
  useEffect(() => {
    if (!shelf || picked === null || pickedOn(shelf, picked)) return;
    setPicked(null);
    setDose(null);
  }, [shelf, picked]);

  // How tall the tabs stand is the shelf's to know (`SHELF_DOSING`): they
  // take a second line when their names do not fit on one.
  useEffect(() => {
    const root = tray.current;
    const row = root?.querySelector('[role="tablist"]');
    if (!root || !row || typeof ResizeObserver === 'undefined') return;
    const measured = new ResizeObserver(() => {
      root.style.setProperty('--tray-tabs', `${row.getBoundingClientRect().height}px`);
      showPick(root);
    });
    measured.observe(row);
    return () => measured.disconnect();
  }, [laidOut]);

  // A tile picked in the last row in view stays in view when the dose
  // panel opens under it and the shelf has less room.
  useEffect(() => {
    if (tray.current && shelfId !== undefined && itemId !== undefined) showPick(tray.current);
  }, [shelfId, itemId]);

  // Whether the shelf in view goes on below what it shows. It is looked at
  // again whenever that can change: the shelf is scrolled, it or another
  // shelf changes size (a tab is chosen, the dose panel opens, the window
  // is turned), or the tray is sent other shelves. A scroll does not
  // bubble, so it is heard on its way down.
  useEffect(() => {
    const root = tray.current;
    if (!root || shelfId === undefined) return;
    const look = () => {
      const shelf = shelfInView(root);
      setMore(shelf !== null && hasMoreBelow(shelf));
    };
    look();
    root.addEventListener('scroll', look, true);
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(look);
    for (const panel of root.querySelectorAll('[role="tabpanel"]')) sized?.observe(panel);
    return () => {
      root.removeEventListener('scroll', look, true);
      sized?.disconnect();
    };
  }, [shelves, shelfId, itemId]);

  // A tap on the band: on by a screen, less the band and one row, so the
  // row that was cut at the foot is whole at the top. At the shelf's end
  // the band goes; if it had the focus, the last thing on the shelf takes
  // it, so the focus is not left on nothing.
  const showMore = (e: MouseEvent<HTMLButtonElement>) => {
    const shelf = shelfInView(tray.current);
    if (!shelf) return;
    shelf.scrollTop += Math.max(TILE, shelf.clientHeight - BAND - TILE);
    if (hasMoreBelow(shelf) || document.activeElement !== e.currentTarget) return;
    const stops = shelf.querySelectorAll<HTMLElement>('button:not([disabled])');
    stops[stops.length - 1]?.focus({ preventScroll: true });
  };

  if (!shelf && !item) return <p className="text-sm text-muted">This case has nothing to give.</p>;

  const amount = item === null ? null : dose && dose.id === item.id ? dose.amount : startingAmount(item.presets);
  const choose = (next: number | null) => item && setDose({ id: item.id, amount: next });
  const give = () => {
    if (!item || !givable(amount)) return;
    if (item.kind === 'drug') onGiveDrug(item, amount);
    else if (item.kind === 'fluid') onGiveFluid(item, amount);
    else onGiveCounted?.(item, amount);
  };
  const tile = (i: Givable) => {
    const on = i.id === item?.id;
    return (
      <button
        key={i.id}
        type="button"
        className={`relative flex min-h-14 flex-col justify-center gap-0.5 overflow-hidden rounded-ctl py-1.5 pr-2 text-left transition duration-150 ease-brand ${TILE_LOOK[i.kind]} ${
          on ? 'ring-2 ring-brand-strong' : 'ring-1 ring-line hover:bg-panel-3'
        }`}
        aria-pressed={on}
        data-item={i.id}
        data-kind={i.kind}
        data-marking={i.kind === 'drug' ? i.marking : undefined}
        onClick={() => setPicked(i.id)}
      >
        {/* The syringe label's colour is the case's data, so it is a style, never a class. */}
        {i.kind === 'drug' && (
          <span aria-hidden className="absolute inset-y-0 left-0 w-2.5 border-r border-line-2" style={{ background: labelFill(i) }} data-label-band />
        )}
        <span
          className={`text-sm font-semibold leading-tight [overflow-wrap:anywhere] ${i.kind === 'drug' && nameStyle(i) ? ON_BAR : 'text-ink'}`}
          style={i.kind === 'drug' ? nameStyle(i) : undefined}
          data-label-name
        >
          {i.label}
        </span>
        <span className="text-xs text-muted">{reads(i)}</span>
      </button>
    );
  };
  const dosing = item && <Dose item={item} amount={amount} running={running} onChoose={choose} onGive={give} />;

  if (!shelf || !shelves) {
    return (
      <>
        <div className={LIST}>{items.map(tile)}</div>
        {dosing}
      </>
    );
  }

  return (
    <div ref={tray} className="contents">
      <TabList
        label="Shelves of the tray"
        tabs={shelves}
        value={shelf.id}
        onChange={setTab}
        panels={panels}
        look="touch"
        className="flex shrink-0 flex-wrap"
      />
      {shelves.map((s) => (
        <TabPanel
          key={s.id}
          panels={panels}
          id={s.id}
          label={s.label}
          active={s.id === shelf.id}
          className={`${SHELF}${item ? ` ${SHELF_DOSING}` : ''}${embedded ? '' : ` ${SHELF_FILLS}`}`}
        >
          {s.items.map((i) =>
            i.kind === 'control' ? (
              <div key={`control-${i.id}`} className="col-span-full">
                {dial?.(i)}
              </div>
            ) : (
              tile(i)
            ),
          )}
        </TabPanel>
      ))}
      {more && (
        // No height of its own, so the dose panel stays where it is: `-mt-2`
        // takes back the gap the tray's card would put before it.
        <div className="relative z-10 -mt-2 h-0 shrink-0">
          <button
            type="button"
            className="absolute inset-x-0 bottom-0 flex h-6 items-center justify-center gap-1 border-t border-line-2 bg-panel text-xs font-semibold text-ink-2 hover:text-ink focus-visible:-outline-offset-2"
            data-testid="shelf-more"
            onClick={showMore}
          >
            More below <span aria-hidden>&darr;</span>
          </button>
        </div>
      )}
      {dosing ??
        (givables(shelf).length > 0 && (
          <div className="flex shrink-0 flex-col gap-2 border-t border-line pt-3" data-testid="dose">
            <p className="text-sm text-muted">Tap a drug or a fluid on this shelf, set an amount, give.</p>
          </div>
        ))}
    </div>
  );
}

/** The dose panel: the picked item, its amounts one tap away, its syringe
 *  when it is drawn up in one, the stepper, and Give. What is counted one
 *  at a time has no syringe and no volume: its stepper moves by one of
 *  them, and the amount reads in its own unit. */
function Dose({
  item,
  amount,
  running,
  onChoose,
  onGive,
}: {
  item: Givable;
  amount: number | null;
  running: boolean;
  onChoose: (next: number | null) => void;
  onGive: () => void;
}) {
  const ready = givable(amount);
  const amountText = ready ? counted(amount, item.unit) : '--';
  return (
    <div className="flex shrink-0 flex-col gap-2 border-t border-line pt-3" data-testid="dose">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <strong
          className={`text-lg font-bold tracking-tight ${item.kind === 'drug' && nameStyle(item) ? 'rounded-sm px-1.5' : 'text-ink'}`}
          style={item.kind === 'drug' ? nameStyle(item) : undefined}
        >
          {item.label}
        </strong>
        {beside(item) !== undefined && <span className="text-xs text-muted">{beside(item)}</span>}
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
              onClick={() => onChoose(p)}
            >
              {counted(p, item.unit)}
            </button>
          ))}
        </div>
      )}
      {item.kind === 'drug' && item.per === undefined && (
        <Syringe key={item.id} drug={item} amount={amount} onDraw={onChoose} onStep={(direction) => onChoose(stepAmount(amount, item.step, direction))} />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={STEP_BUTTON}
          aria-label="Lower dose"
          disabled={amount === null}
          onClick={() => onChoose(stepAmount(amount, item.step, -1))}
        >
          &minus;
        </button>
        <div className="min-w-24 shrink-0 px-1 text-center font-mono text-xl font-semibold text-ink" data-testid="amount">
          {amountText}
        </div>
        <button type="button" className={STEP_BUTTON} aria-label="Raise dose" onClick={() => onChoose(stepAmount(amount, item.step, 1))}>
          +
        </button>
        <button
          type="button"
          className="btn-primary min-h-[3.25rem] min-w-40 flex-1 px-3 text-base"
          disabled={!running || !ready}
          data-testid="give"
          onClick={onGive}
        >
          {ready ? `Give ${amountText}` : 'Set an amount'}
        </button>
      </div>
    </div>
  );
}
