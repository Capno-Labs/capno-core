'use client';

import type { Named, StatementGroup } from '@/lib/station/tablet';
import { Sheet } from './Sheet';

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
  return (
    <Sheet title="Call out" testId="call-out-sheet" onClose={onClose}>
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
    </Sheet>
  );
}
