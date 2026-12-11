'use client';

import { useId } from 'react';
import { Icon } from '@/components/ui/Icon';
import { ReorderButtons } from '@/components/ui/ReorderButtons';
import type { Cue, CueKind, ScenarioEvent } from '@/lib/engine/types';
import { CUE_KINDS, CUE_KIND_LABEL } from '@/lib/scenarios/script';
import { GrowingText } from './ListEditor';

/** The kinds a line can be switched between. A patient-change line is tied
 *  to its event, so it is added and removed, not converted. */
const SPOKEN_KINDS = CUE_KINDS.filter((k) => k.kind !== 'sim');

/**
 * A phase's script: the instructor's lines in the order they come up, as a
 * paper run sheet lists them. Presentational: the operations are pure
 * (lib/scenarios/script.ts) and are applied by ProgressionSection.
 */
export function ScriptEditor({
  phaseName,
  title = 'Script',
  hint = 'What you say and do in this phase, in order. Faculty see it on the run screen; learners never do.',
  roles = [],
  script,
  events,
  onAdd,
  onChange,
  onMove,
  onRemove,
  onOpenEvent,
}: {
  /** What these lines belong to, for the controls' accessible names. */
  phaseName: string;
  title?: string;
  hint?: string;
  /** The cast's roles, offered when choosing who a line is spoken as. */
  roles?: string[];
  script: Cue[];
  /** The case's events, for the lines that fire one. */
  events: ScenarioEvent[];
  onAdd: (kind: CueKind) => void;
  onChange: (index: number, change: Partial<Omit<Cue, 'id'>>) => void;
  onMove: (from: number, to: number) => void;
  onRemove: (index: number) => void;
  /** Open an event's own card, to set what it changes. */
  onOpenEvent: (eventId: string) => void;
}) {
  const eventName = (id: string | undefined) => events.find((e) => e.id === id)?.label || 'Untitled change';
  const rolesId = useId();

  const eventSelect = (cue: Cue, index: number, optional: boolean) => (
    <span className="flex min-w-0 flex-1 items-center gap-1.5">
      <select
        className="input min-w-0 flex-1"
        aria-label={optional ? `Line ${index + 1}: change to fire with it` : `Line ${index + 1}: change it fires`}
        value={cue.eventId ?? ''}
        onChange={(e) => onChange(index, { eventId: e.target.value === '' ? undefined : e.target.value })}
      >
        {optional && <option value="">No change to the patient</option>}
        {events.map((e) => (
          <option key={e.id} value={e.id}>
            {optional ? `Fire: ${e.label || 'Untitled change'}` : e.label || 'Untitled change'}
          </option>
        ))}
      </select>
      {cue.eventId && (
        <button
          type="button"
          className="btn-ghost btn-sm shrink-0"
          title={`Open “${eventName(cue.eventId)}” to set what it changes`}
          onClick={() => onOpenEvent(cue.eventId!)}
        >
          Edit
        </button>
      )}
    </span>
  );

  return (
    <div className="space-y-2" data-script-editor>
      <div>
        <h4 className="label !mb-0">{title}</h4>
        <p className="text-xs text-faint">{hint}</p>
      </div>
      {roles.length > 0 && (
        <datalist id={rolesId}>
          {roles.map((role) => (
            <option key={role} value={role} />
          ))}
        </datalist>
      )}

      {script.length > 0 && (
        <ol className="space-y-2">
          {script.map((cue, index) => (
            <li key={cue.id} id={`cue-${cue.id}`} className="scroll-mt-40 rounded-ctl bg-panel-2/60 p-2 ring-1 ring-line">
              <div className="flex items-start gap-2">
                {cue.kind === 'sim' ? (
                  <span className="chip mt-1 shrink-0" title="A change to the patient: on the run screen this line is the button that fires it">
                    {CUE_KIND_LABEL.sim}
                  </span>
                ) : (
                  <select
                    className="input w-20 shrink-0 !px-2"
                    aria-label={`Line ${index + 1}: kind`}
                    value={cue.kind}
                    onChange={(e) => onChange(index, { kind: e.target.value as CueKind })}
                  >
                    {SPOKEN_KINDS.map((k) => (
                      <option key={k.kind} value={k.kind}>
                        {k.label}
                      </option>
                    ))}
                  </select>
                )}

                <div className="min-w-0 flex-1 space-y-1.5">
                  {cue.kind === 'sim' && (
                    <>
                      <div className="flex items-center gap-1.5">{eventSelect(cue, index, false)}</div>
                      <GrowingText
                        value={cue.text}
                        ariaLabel={`Line ${index + 1}: note`}
                        placeholder="Note for this point, if any (for example: First)"
                        onChange={(text) => onChange(index, { text })}
                      />
                    </>
                  )}
                  {cue.kind === 'if' && (
                    <GrowingText
                      value={cue.when ?? ''}
                      ariaLabel={`Line ${index + 1}: if the learners`}
                      placeholder="If they… (what the learners do or ask)"
                      onChange={(when) => onChange(index, { when })}
                    />
                  )}
                  {(cue.kind === 'say' || cue.kind === 'if') && (
                    <div className="flex items-start gap-1.5">
                      <input
                        className="input w-28 shrink-0"
                        value={cue.as ?? ''}
                        aria-label={`Line ${index + 1}: speaking as`}
                        placeholder="As (optional)"
                        list={roles.length > 0 ? rolesId : undefined}
                        title="Who you speak as, for example Surgeon. Leave empty for yourself."
                        onChange={(e) => onChange(index, { as: e.target.value })}
                      />
                      <GrowingText
                        value={cue.text}
                        ariaLabel={`Line ${index + 1}: words`}
                        placeholder={cue.kind === 'if' ? '…then say or do this' : 'What you say'}
                        onChange={(text) => onChange(index, { text })}
                      />
                    </div>
                  )}
                  {cue.kind === 'do' && (
                    <GrowingText
                      value={cue.text}
                      ariaLabel={`Line ${index + 1}: what to do`}
                      placeholder="What you do, or a note to yourself"
                      onChange={(text) => onChange(index, { text })}
                    />
                  )}
                  {cue.kind === 'if' && events.length > 0 && (
                    <div className="flex items-center gap-1.5">{eventSelect(cue, index, true)}</div>
                  )}
                </div>

                <ReorderButtons
                  name={`line ${index + 1} of ${phaseName}`}
                  index={index}
                  count={script.length}
                  onMove={(to) => onMove(index, to)}
                  onRemove={() => onRemove(index)}
                />
              </div>
            </li>
          ))}
        </ol>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {CUE_KINDS.map((k) => (
          <button
            key={k.kind}
            type="button"
            className="btn-secondary btn-sm"
            data-add-cue={k.kind}
            title={
              k.kind === 'sim'
                ? 'A change to the patient at this point. On the run screen the line is the button that fires it.'
                : undefined
            }
            onClick={() => onAdd(k.kind)}
          >
            <Icon name="plus" size={14} /> {k.add}
          </button>
        ))}
      </div>
    </div>
  );
}
