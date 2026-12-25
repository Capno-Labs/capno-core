'use client';

import type { Draft } from '@/lib/rules/case';
import { standardTray, withoutStandardTray, withStandardTray, type ListedItem, type RulesHost } from '@/lib/rules/host';
import { SectionCard } from './sections/SectionHead';

/**
 * The learner-station form's card for the host's standard tray: whether
 * this case's station has it, and one button to put it on or take it off.
 * The tray is the host's (`RulesHost.standardTray`), the same for every
 * case; what an author should know of it besides is the host's to say
 * (`standardTrayNote`). A host with none draws nothing here. What is on each shelf is listed under "From the library",
 * where one shelf can still be put in or taken out by itself.
 */
export function StandardTrayCard({
  host,
  draft,
  items,
  onChange,
}: {
  host: RulesHost;
  draft: Draft;
  /** The library as the form lists it, for the shelves' names. */
  items: ListedItem[];
  onChange: (draft: Draft) => void;
}) {
  const tray = standardTray(host, draft);
  if (!tray) return null;
  // A shelf's own name where the library names it "… : Name".
  const name = (id: string) => (items.find((item) => item.id === id)?.label ?? id).replace(/^.*:\s+/, '');
  const shelves = [...new Set(host.standardTray ?? [])].map(name);
  return (
    <SectionCard
      title="Standard tray"
      hint="The standard tray: the same shelves for every case. Rules begun here start with it on. Rules copied or written elsewhere keep the tray they were written with, and have this one only if it is put on."
    >
      <div className="flex flex-wrap items-start gap-2 rounded-ctl bg-panel-2 p-3" data-testid="standard-tray" data-state={tray.state}>
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-semibold text-ink">
            {tray.state === 'on'
              ? 'This case’s station has the standard tray.'
              : tray.state === 'part'
                ? 'This case’s station has part of the standard tray.'
                : 'This case’s station does not have the standard tray.'}
          </p>
          <p className="text-xs text-ink-2">
            {tray.state === 'part' ? `Not on it: ${tray.missing.map(name).join(', ')}.` : `Its shelves: ${shelves.join(', ')}.`}
          </p>
          {host.standardTrayNote && (
            <p className="mt-1 text-xs text-ink-2" data-testid="standard-tray-note">
              {host.standardTrayNote}
            </p>
          )}
        </div>
        {tray.unreadable && (
          <p className="basis-full text-xs text-warn" role="status" data-testid="standard-tray-waits">
            What this case names from the library is not written as a list, so the tray cannot be put on or taken off here
            yet. Put that right under “Advanced: the case file” (“use”); nothing there is changed meanwhile.
          </p>
        )}
        {!tray.unreadable && tray.state !== 'on' && (
          <button type="button" className="btn-secondary btn-sm" onClick={() => onChange(withStandardTray(host, draft))}>
            {tray.state === 'part' ? 'Put the rest on' : 'Put the standard tray on'}
          </button>
        )}
        {!tray.unreadable && tray.state !== 'off' && (
          <button type="button" className="btn-ghost btn-sm" onClick={() => onChange(withoutStandardTray(host, draft))}>
            Take the standard tray off
          </button>
        )}
      </div>
    </SectionCard>
  );
}
