'use client';

import { useId, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { ReorderButtons } from '@/components/ui/ReorderButtons';
import type { Cue, CueKind, Scenario, ScenarioEvent } from '@/lib/engine/types';
import { canBeTold, isSaid, MOST_LINE_WORDS, toldAs, type CaseFile, type Choice, type Criterion, type Told } from '@/lib/rules/case';
import { CUE_KINDS, CUE_KIND_LABEL } from '@/lib/scenarios/script';
import { CriterionRows } from './ActionCounts';
import { GrowingText } from './ListEditor';

/**
 * What a script needs to offer "also tell the learner station" on a line
 * that is said: given only for a case that has rules of its own. The words
 * stay in the script; the case's rules hold when the line is told
 * (`src/lib/rules/case/lines.ts`), and the edits are made by the host.
 */
export interface LinesToStation {
  scenario: Scenario;
  /** The case whole, to read a "when" out against. None while the rules do not check out. */
  file: CaseFile | undefined;
  /** What a row of a "when" can be picked from. */
  offered: Choice[];
  /** The case's cast as its own rules write it, for a speaker a rule names while there is no file to read it from. */
  cast: unknown;
  /** How the case tells a line, or undefined when it does not. */
  told: (cueId: string) => Told | undefined;
  /** Tell the line when this holds; undefined stops telling it. */
  onTell: (cueId: string, when: Criterion | undefined) => void;
}

/**
 * "Also tell the learner station" under one line that is said. Nothing is
 * picked for the author: a line is told only once a "when" is chosen, and
 * it is the author's whole choice from what the case has.
 */
function ToldAtStation({ cue, index, station }: { cue: Cue; index: number; station: LinesToStation }) {
  const { scenario, file, offered } = station;
  const told = station.told(cue.id);
  /** The "when" an edit that would have left the line with none was made to: said under it while it stands so. */
  const [kept, setKept] = useState<string | null>(null);
  const groups = [...new Set(offered.map((choice) => choice.group))];
  const name = `Line ${index + 1}`;
  if (told === undefined) {
    return (
      <label className="flex flex-wrap items-center gap-2 text-xs text-ink-2" data-tell-station="off">
        Also tell the learner station
        <select
          className="input w-auto max-w-[18rem] py-1 text-xs"
          aria-label={`${name}: also tell the learner station when`}
          value=""
          disabled={offered.length === 0}
          onChange={(e) => {
            const picked = offered[Number(e.target.value)];
            if (e.target.value !== '' && picked) station.onTell(cue.id, picked.criterion);
          }}
        >
          <option value="">{offered.length === 0 ? 'Once the case’s rules check out' : 'No. Pick when, to tell it…'}</option>
          {groups.map((group) => (
            <optgroup key={group} label={group}>
              {offered.map((choice, at) =>
                choice.group === group ? (
                  <option key={at} value={at}>
                    {choice.label}
                  </option>
                ) : null,
              )}
            </optgroup>
          ))}
        </select>
      </label>
    );
  }
  const words = cue.text.trim();
  const stop = (
    <button type="button" className="btn-ghost btn-sm" aria-label={`${name}: stop telling the learner station`} onClick={() => station.onTell(cue.id, undefined)}>
      Stop telling it
    </button>
  );
  if (!isSaid(cue)) {
    // Made something the instructor does: told to nobody, and what was written for it is kept until the author says.
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-ctl bg-panel p-2 ring-1 ring-line" data-tell-station="held">
        <p className="min-w-0 flex-1 text-xs text-ink-2">
          This line was told to the learner station. It is not told while it is something you do; make it a line you say and it is told
          again, when it was.
        </p>
        {stop}
      </div>
    );
  }
  if (told.entries > 1) {
    // A case file written by hand: which entry is meant is the author's to say there, and neither is shown as the one.
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-ctl bg-panel p-2 ring-1 ring-line" data-tell-station="twice">
        <p className="min-w-0 flex-1 text-xs text-warn">
          The case file tells this line to the learner station in {told.entries} entries, and a line is told by one. It is told to nobody,
          and the case’s rules do not run, until one is kept in the case file. They are left exactly as written.
        </p>
        {stop}
      </div>
    );
  }
  const over = JSON.stringify(told.when);
  // Who the station will show, not who the script says: a rule that names a speaker itself stands over the script.
  const as = toldAs(told, cue, file?.cast ?? station.cast);
  return (
    <div className="space-y-1.5 rounded-ctl bg-panel p-2 ring-1 ring-line" data-tell-station="on">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-xs font-semibold text-ink">
          Also told to the learner station
          <span className="ml-2 font-normal text-muted" data-tell-speaker={as.by}>
            {as.by === 'nobody' && 'Shown with these words.'}
            {as.by === 'script' && `Shown as said by ${as.name}, with these words.`}
            {as.by === 'rule' &&
              (as.name !== undefined
                ? `Shown as said by ${as.name}, with these words. The case file gives this line to ${as.name} (“${as.speaker}”), whoever the script says speaks it.`
                : `Shown with these words. The case file gives this line to “${as.speaker}”, whoever the script says speaks it; who that is shows once the rules check out.`)}
          </span>
        </p>
        {stop}
      </div>
      {words === '' && (
        <p className="text-xs text-warn" data-tell-note="empty">
          Nothing is told until this line has words.
        </p>
      )}
      {words.length > MOST_LINE_WORDS && (
        <p className="text-xs text-warn" data-tell-note="long">
          A line told to the station can be at most {MOST_LINE_WORDS} characters. This one is {words.length}, and the case’s rules do not run
          until it is shorter.
        </p>
      )}
      {told.when === null ? (
        <p className="text-xs text-ink-2">Its “when” is written in the case file in a way this form does not read. It is left exactly as it is.</p>
      ) : file === undefined ? (
        <p className="text-xs text-muted">Its “when” is shown here once the rules check out. The Learner station step says what stops them.</p>
      ) : (
        <CriterionRows
          part="told"
          name="Told when"
          label={name.toLowerCase()}
          criterion={told.when}
          file={file}
          scenario={scenario}
          offered={offered}
          timed
          refused={kept === over ? 'A line told to the station has to say when. Use “Stop telling it” instead; nothing was changed.' : undefined}
          // Null is more rows than a "when" holds, undefined no row left: neither is written.
          onWrite={(criterion) => {
            setKept(criterion === undefined ? over : null);
            if (criterion) station.onTell(cue.id, criterion);
          }}
        />
      )}
    </div>
  );
}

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
  hint,
  roles = [],
  script,
  events,
  onAdd,
  onChange,
  onMove,
  onRemove,
  onOpenEvent,
  station,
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
  /** Given for a case with rules of its own: a line that is said can then also be told at the learner station. */
  station?: LinesToStation;
}) {
  // With rules of the case's own a line can be told to learners, so the script is not said never to reach them.
  const shownHint =
    hint ??
    (station
      ? 'What you say and do in this phase, in order. Only faculty see the script. Learners see a line when you choose “Also tell the learner station” and its condition is met.'
      : 'What you say and do in this phase, in order. Faculty see it on the run screen; learners never do.');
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
        <p className="text-xs text-faint" data-script-hint>{shownHint}</p>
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
                  {station && (canBeTold(cue) || (cue.kind === 'do' && station.told(cue.id) !== undefined)) && <ToldAtStation cue={cue} index={index} station={station} />}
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
