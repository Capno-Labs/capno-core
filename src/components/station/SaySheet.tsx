'use client';

import { useEffect } from 'react';
import type { Named, StatementGroup } from '@/lib/station/tablet';

/**
 * What the team says aloud, chosen from a list: one tap to open, one to
 * say it. A sheet over the right of the screen; a tap beside it, Close or
 * Escape puts it away with nothing said.
 */
export function SaySheet({
  groups,
  onSay,
  onClose,
}: {
  groups: readonly StatementGroup[];
  onSay: (group: StatementGroup, topic: Named) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-poster-ink/70" onClick={onClose}>
      <section
        className="flex h-full w-full max-w-md flex-col gap-3 overflow-y-auto bg-panel p-4 shadow-pop ring-1 ring-line"
        role="dialog"
        aria-modal="true"
        aria-label="Call out"
        data-testid="call-out-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold tracking-tight text-ink">Call out</h2>
          <button type="button" className="btn-ghost min-h-11 px-4" onClick={onClose} autoFocus>
            Close
          </button>
        </div>
        {groups.map((group) => (
          <div key={group.kind}>
            <h3 className="label">{group.heading}</h3>
            <div className="grid grid-cols-2 gap-2">
              {group.topics.map((topic) => (
                <button
                  key={topic.id}
                  type="button"
                  className="min-h-12 rounded-ctl bg-panel-2 px-3 py-1.5 text-left text-sm font-semibold text-ink ring-1 ring-line transition duration-150 ease-brand first-letter:uppercase hover:bg-panel-3"
                  data-say={`${group.kind}:${topic.id}`}
                  onClick={() => onSay(group, topic)}
                >
                  {topic.label}
                </button>
              ))}
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
