'use client';

import { useRef, useState } from 'react';
import { Icon, type IconName } from '@/components/ui/Icon';

export interface RunTool {
  id: string;
  label: string;
  icon: IconName;
  /** What it opens, in a few words. */
  title: string;
  /** What it opens is on the screen now: pressed again, it goes back to the sheet. */
  on?: boolean;
  /** The id of the panel it opens: how the tour finds the way to a hidden one. */
  panel?: string;
  onPress: () => void;
}

/** The place of More, and of the way back from it: the last one, always. */
const TURN = -1;

/** The second tap of a doubled one, by when something else can stand there. */
const DOUBLED_MS = 400;

/**
 * The run screen's tools in two rows of four under the monitor, beside the
 * run sheet: shortcuts to what its tabs hold. The last one turns the grid to
 * the rest of them and back, in the same place, so that nothing around it
 * moves and nothing has to open over the monitor's column, which scrolls.
 */
export function RunTools({ first, more }: { first: readonly RunTool[]; more: readonly RunTool[] }) {
  const [rest, setRest] = useState(false);
  const pressed = useRef({ place: Number.NaN, at: -Infinity });
  /** A quick second press of the same place was meant for what stood there. One of another place is meant. */
  const press = (place: number, then: () => void) => {
    const at = performance.now();
    if (pressed.current.place === place && at - pressed.current.at < DOUBLED_MS) return;
    pressed.current = { place, at };
    then();
  };
  const turn: RunTool = {
    id: 'more',
    label: rest ? 'Back' : 'More',
    icon: rest ? 'arrow-left' : 'more',
    title: rest ? 'The first tools' : 'The rest of the tools',
    on: !rest && more.some((tool) => tool.on),
    onPress: () => setRest(!rest),
  };
  const tools = [...(rest ? more : first), turn];

  return (
    <div role="group" aria-label="Tools" className="grid grid-cols-4 gap-1.5" data-run-tools>
      {tools.map((tool, i) => (
        <button
          // By place, and More always in the last one: someone working by key
          // keeps the focus as the grid turns.
          key={tool === turn ? TURN : i}
          type="button"
          data-tool={tool.id}
          title={tool.title}
          aria-controls={tool.panel}
          aria-pressed={tool === turn ? undefined : (tool.on ?? false)}
          onClick={() =>
            press(tool === turn ? TURN : i, () => {
              if (tool !== turn) setRest(false);
              tool.onPress();
            })
          }
          className={`flex h-11 min-w-0 flex-col items-center justify-center gap-0.5 rounded-ctl px-1 text-[11px] font-semibold leading-none ring-1 ring-inset transition roomy:h-[52px] roomy:gap-1 roomy:text-xs ${tool === turn ? 'col-start-4 row-start-2' : ''} ${
            tool.on ? 'bg-brand text-on-brand ring-brand' : 'bg-panel text-ink ring-line-2 hover:bg-panel-3'
          }`}
        >
          <Icon name={tool.icon} size={17} className={tool.on ? '' : 'text-brand-strong'} />
          <span className="max-w-full truncate leading-tight">{tool.label}</span>
        </button>
      ))}
    </div>
  );
}
