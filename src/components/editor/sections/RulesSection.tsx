'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Scenario, ScenarioRules } from '@/lib/engine/types';
import { formatClock } from '@/lib/format';
import { BUILT_IN_LIBRARY, caseFileFor, shippedRulesFor } from '@/lib/rules/builtin';
import {
  authoredRule,
  blankCase,
  catalog,
  choices,
  describe,
  standing,
  triggers,
  withAction,
  withItem,
  withoutItem,
  withTrigger,
  type CatalogItem,
  type Choice,
  type Criterion,
  type Draft,
} from '@/lib/rules/case';
import { SectionCard, SectionHead } from './SectionHead';

const written = (rules: ScenarioRules) => JSON.stringify(rules, null, 2);

/** "1 fluid", "4 drugs". */
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A case's rules to begin with: the scenario's own timed events at their
 *  own times, and the case ending at its length. The names a case file has
 *  besides are the scenario's, and are not written in its rules. */
function blankRules(scenario: Scenario): ScenarioRules {
  const { id: _id, version: _version, scenario: _scenario, patient: _patient, ...rules } = blankCase(scenario);
  return rules;
}

/** The label an item of the app's library gives itself, if it gives one. */
const itemLabel = (item: unknown): string | undefined =>
  typeof item === 'object' && item !== null && typeof (item as { label?: unknown }).label === 'string'
    ? (item as { label: string }).label
    : undefined;

/**
 * The case's rules: what a learner station offers, what counts as each
 * expected action, and what sets off each event. Optional.
 *
 * Most of it is picked from lists: items of the app's library to put on
 * the station, one thing a learner does that counts as an action, one
 * thing that sets off an event. What the lists cannot say (amounts,
 * combinations, rules that answer every time) is written in the case file
 * itself, which is shown below them and is the same rules. Either way the
 * rules are checked as they change against the case's own events, actions
 * and phases, so a rule that names something the case does not have is
 * said at once and not found out in the lab.
 */
export function RulesSection({ scenario, update }: { scenario: Scenario; update: (patch: Partial<Scenario>) => void }) {
  const own = scenario.rules;
  const shipped = useMemo(() => shippedRulesFor(scenario.id), [scenario.id]);
  const [text, setText] = useState(() => (own ? written(own) : ''));
  const [notJson, setNotJson] = useState<string | null>(null);
  /** What this section last put in the case: anything else came from elsewhere. */
  const applied = useRef(own ? JSON.stringify(own) : '');

  // The rules changed somewhere else (another version opened, the JSON
  // view): show what the case has now.
  useEffect(() => {
    const now = own ? JSON.stringify(own) : '';
    if (now === applied.current) return;
    applied.current = now;
    setText(own ? written(own) : '');
    setNotJson(null);
  }, [own]);

  const put = (rules: ScenarioRules | undefined) => {
    applied.current = rules ? JSON.stringify(rules) : '';
    update({ rules });
  };

  /** A change made by picking: the text below follows it. */
  const change = (rules: Draft) => {
    setText(written(rules));
    setNotJson(null);
    put(rules);
  };

  const type = (next: string) => {
    setText(next);
    try {
      const parsed: unknown = JSON.parse(next);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        setNotJson('The rules are one object: { … }.');
        return;
      }
      setNotJson(null);
      put(parsed as ScenarioRules);
    } catch (error) {
      setNotJson(error instanceof Error ? error.message : 'This is not JSON yet.');
    }
  };

  // The case file whole: the rules with the names they take from the
  // scenario. The shipped rules, where the case has none of its own.
  const whole = useMemo(() => caseFileFor(scenario) as Draft | undefined, [scenario]);
  const stands = useMemo(() => (whole ? standing(whole, scenario, BUILT_IN_LIBRARY) : null), [whole, scenario]);
  const items = useMemo(() => (own && whole ? catalog(BUILT_IN_LIBRARY, scenario, whole) : []), [own, whole, scenario]);
  const file = stands?.file;
  const offered = useMemo(() => (file ? choices(file, scenario) : []), [file, scenario]);
  const setOff = useMemo(() => (file ? triggers(file, scenario) : {}), [file, scenario]);
  const library = useMemo(() => Object.entries(BUILT_IN_LIBRARY).map(([id, item]) => ({ id, label: itemLabel(item) })), []);

  const used = Array.isArray(own?.use) ? (own.use as unknown[]).filter((u): u is string => typeof u === 'string') : [];
  // Items that came in with one the case uses.
  const along = new Set(items.filter((item) => used.includes(item.id)).flatMap((item) => item.uses));
  const ownActions = typeof own?.actions === 'object' && own.actions !== null ? (own.actions as Record<string, unknown>) : {};
  const ownEvents = Array.isArray(own?.events) ? (own.events as unknown[]) : [];
  const pageWrote = (eventId: string) =>
    ownEvents.some((e) => typeof e === 'object' && e !== null && (e as { id?: unknown }).id === authoredRule(eventId));
  const kinds = [...new Set(items.map((item) => item.kindLabel))];

  return (
    <div className="space-y-4">
      <SectionHead title="Rules">
        What a learner station offers, what counts as each expected action, and what sets off each event. Optional:
        without rules, or with them turned off at the start of a run, the case is faculty-run as always.
      </SectionHead>

      {!own && (
        <SectionCard
          title="This case’s rules"
          hint={
            shipped
              ? 'The app ships rules for this scenario. They run as they are; copy them into this case to change them.'
              : 'This case has none.'
          }
        >
          <div className="flex flex-wrap gap-2">
            {shipped && (
              <button type="button" className="btn-primary btn-sm" onClick={() => change(shipped)} data-testid="copy-shipped-rules">
                Copy the shipped rules into this case
              </button>
            )}
            <button
              type="button"
              className={shipped ? 'btn-ghost btn-sm' : 'btn-primary btn-sm'}
              onClick={() => change(blankRules(scenario))}
              data-testid="add-rules"
            >
              Start with the case’s own timed events
            </button>
          </div>
        </SectionCard>
      )}

      {stands && (
        <SectionCard
          title="Do they run"
          hint="The rules are compiled against this case as it stands. A case whose rules do not compile is offered none at the start of a run."
        >
          {stands.errors.length === 0 && stands.view ? (
            <div className="space-y-1 text-sm text-ink-2" data-testid="rules-run">
              <p className="font-semibold text-ink">These rules run.</p>
              <p>
                On the learner station: {count(stands.view.drugs.length, 'drug')}, {count(stands.view.fluids.length, 'fluid')},{' '}
                {/* Only where the case counts something one at a time: a tablet, a vial, a unit of blood. */}
                {stands.view.counted && stands.view.counted.length > 0 && <>{count(stands.view.counted.length, 'thing counted one at a time', 'things counted one at a time')}, </>}
                {count(stands.view.controls.length, 'machine control')}, {count(stands.view.steps.length, 'step')},{' '}
                {count(stands.view.findings.length, 'thing to look up', 'things to look up')},{' '}
                {count(
                  stands.view.statements.reduce((n, group) => n + group.topics.length, 0),
                  'thing to say',
                  'things to say',
                )}
                .
              </p>
              {stands.view.opening && stands.view.opening.length > 0 && (
                <p data-testid="rules-opening">
                  Learners are shown an opening of {count(stands.view.opening.length, 'line')} before the start, on the station
                  and on the start card of a solo run and of the room screen. It is sent to their screen: write nothing in it
                  that is for faculty only.
                </p>
              )}
              <p>
                A rule marks {scenario.expectedActions.length - stands.unmarked.length} of this case’s{' '}
                {count(scenario.expectedActions.length, 'expected action')} and sets off{' '}
                {scenario.events.length - stands.unfired.length} of its {count(scenario.events.length, 'event')}. The rest
                are yours to mark and fire.
              </p>
            </div>
          ) : (
            <ul className="list-disc space-y-1 pl-5 text-sm text-ink-2" data-testid="rules-errors">
              {stands.errors.slice(0, 20).map((error) => (
                <li key={error}>{error}</li>
              ))}
              {stands.errors.length > 20 && <li>And {stands.errors.length - 20} more.</li>}
            </ul>
          )}
        </SectionCard>
      )}

      {own && (
        <>
          <SectionCard
            title="From the library"
            hint="What goes on the learner station, and what comes with it. Putting an item in brings its medications, controls, steps and criteria."
          >
            {kinds.map((kind) => (
              <div key={kind}>
                <h4 className="label">{kind}</h4>
                <ul className="space-y-1.5">
                  {items
                    .filter((item) => item.kindLabel === kind)
                    .map((item) => (
                      <LibraryRow
                        key={item.id}
                        item={item}
                        state={used.includes(item.id) ? 'in' : along.has(item.id) ? 'with' : 'out'}
                        onAdd={() => change(withItem(own, item.id))}
                        onRemove={() => change(withoutItem(own, item.id))}
                      />
                    ))}
                </ul>
              </div>
            ))}
          </SectionCard>

          <SectionCard
            title="Expected actions: what counts as done"
            hint="One thing a learner does at the station that counts as the action. An action nothing marks is yours to mark."
          >
            <ul className="space-y-2">
              {scenario.expectedActions.map((action) => {
                const rule = file?.actions[action.id];
                const mine = Object.prototype.hasOwnProperty.call(ownActions, action.id);
                return (
                  <li key={action.id} className="rounded-ctl bg-panel-2 p-3" data-action={action.id}>
                    <div className="flex flex-wrap items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-ink">{action.label}</p>
                        <p className="text-xs text-ink-2" data-testid="counts">
                          {rule && file ? `Done when ${describe(rule.done, file, scenario)}` : 'Marked by the instructor'}
                          {rule && <span className="text-muted"> · {mine ? 'this case' : 'from the library'}</span>}
                        </p>
                      </div>
                      <Picker label="Counts when" offered={offered} onPick={(c) => change(withAction(own, action.id, c))} />
                      {mine && (
                        <button type="button" className="btn-ghost btn-sm" onClick={() => change(withAction(own, action.id, undefined))}>
                          Take back
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </SectionCard>

          <SectionCard
            title="Events: what sets each off"
            hint="One thing that fires the event, once. An event nothing sets off is yours to fire."
          >
            <ul className="space-y-2">
              {scenario.events.map((event) => {
                const by = setOff[event.id] ?? [];
                return (
                  <li key={event.id} className="rounded-ctl bg-panel-2 p-3" data-event={event.id}>
                    <div className="flex flex-wrap items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-ink">
                          {event.label}
                          {event.autoAtSec !== undefined && (
                            <span className="ml-2 font-normal text-muted">the scenario times it at {formatClock(event.autoAtSec)}</span>
                          )}
                        </p>
                        <p className="text-xs text-ink-2" data-testid="set-off">
                          {by.length === 0 ? 'Fired by the instructor' : `Fires ${by.join('; and ')}`}
                        </p>
                      </div>
                      <Picker
                        label="Fires when"
                        offered={offered}
                        atItsTime={event.autoAtSec === undefined ? undefined : `At its own time (${formatClock(event.autoAtSec)})`}
                        onPick={(c) => change(withTrigger(own, event.id, c ?? { atItsTime: event.id }))}
                      />
                      {pageWrote(event.id) && (
                        <button type="button" className="btn-ghost btn-sm" onClick={() => change(withTrigger(own, event.id, undefined))}>
                          Leave to the instructor
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="text-xs text-faint">
              A pick here writes one rule for an event: once, when one thing happens. Amounts, combinations and rules that
              answer every time are written in the case file below; they are shown here and left alone.
            </p>
          </SectionCard>

          <details className="card" data-testid="rules-as-text">
            <summary className="cursor-pointer text-sm font-bold text-ink">The case file</summary>
            <p className="mt-1 text-xs text-faint">
              The same rules, as the rules runtime reads them. Anything can be written here; it is checked as you type.
            </p>
            <textarea
              className="input mt-3 min-h-[420px] font-mono text-xs leading-relaxed"
              value={text}
              onChange={(e) => type(e.target.value)}
              spellCheck={false}
              aria-label="The case’s rules"
              aria-invalid={notJson !== null}
              data-testid="rules-text"
            />
            {notJson && (
              <p className="mt-2 text-xs text-warn" role="alert">
                Not saved into the case until it is JSON again: {notJson}
              </p>
            )}
            <div className="mt-4 grid gap-4 text-xs md:grid-cols-2">
              <NameList title="Events" names={scenario.events.map((e) => ({ id: e.id, label: e.label }))} />
              <NameList title="Expected actions" names={scenario.expectedActions.map((a) => ({ id: a.id, label: a.label }))} />
              <NameList title="Phases" names={scenario.phases.map((p) => ({ id: p.id, label: p.label }))} />
              <NameList title="Library items (use)" names={library} />
            </div>
          </details>

          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => {
              setText('');
              setNotJson(null);
              put(undefined);
            }}
            data-testid="remove-rules"
          >
            Remove the rules from this case
          </button>
        </>
      )}

      <p className="max-w-2xl text-xs text-faint">
        Every number in a rule is clinical content: a dose a response is written for, a threshold, a syringe strength.
        Say where each comes from in the entry’s note, as for any other number in the case. The format is in the schema
        reference (docs/scenario.schema.md, “rules”).
      </p>
    </div>
  );
}

/** One item of the library: what it brings, and whether it is in the case. */
function LibraryRow({
  item,
  state,
  onAdd,
  onRemove,
}: {
  item: CatalogItem;
  state: 'in' | 'with' | 'out';
  onAdd: () => void;
  onRemove: () => void;
}) {
  return (
    <li className="flex flex-wrap items-start gap-2 rounded-ctl bg-panel-2 p-3" data-item={item.id} data-state={state}>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-ink">{item.label}</p>
        {item.brings.length > 0 && (
          <p className="text-xs text-ink-2">{item.brings.map((b) => `${b.part}: ${b.what.join(', ')}`).join(' · ')}</p>
        )}
        {item.note && <p className="text-xs text-faint">{item.note}</p>}
        {item.unfit && state === 'out' && <p className="text-xs text-warn">Cannot go in this case: {item.unfit}</p>}
      </div>
      {state === 'in' ? (
        <button type="button" className="btn-ghost btn-sm" onClick={onRemove}>
          Take out
        </button>
      ) : state === 'with' ? (
        <span className="text-xs text-muted">Comes with another item</span>
      ) : (
        <button type="button" className="btn-secondary btn-sm" onClick={onAdd} disabled={item.unfit !== undefined}>
          Put in
        </button>
      )}
    </li>
  );
}

/**
 * A list to pick one criterion from, grouped by what the learner does.
 * `atItsTime`, when given, is one more choice at the top, picked as
 * `undefined`: the event's own time.
 */
function Picker({
  label,
  offered,
  atItsTime,
  onPick,
}: {
  label: string;
  offered: Choice[];
  atItsTime?: string;
  onPick: (criterion: Criterion | undefined) => void;
}) {
  const groups = [...new Set(offered.map((choice) => choice.group))];
  return (
    <select
      className="input w-auto max-w-[16rem] py-1.5 text-xs"
      aria-label={label}
      value=""
      disabled={offered.length === 0 && atItsTime === undefined}
      onChange={(e) => {
        const picked = e.target.value;
        if (picked === '') return;
        if (picked === 'its-time') onPick(undefined);
        else onPick(offered[Number(picked)]?.criterion);
      }}
    >
      <option value="">{offered.length === 0 && atItsTime === undefined ? 'Nothing on the station yet' : `${label}…`}</option>
      {atItsTime !== undefined && <option value="its-time">{atItsTime}</option>}
      {groups.map((group) => (
        <optgroup key={group} label={group}>
          {offered.map((choice, index) =>
            choice.group === group ? (
              <option key={index} value={index}>
                {choice.label}
              </option>
            ) : null,
          )}
        </optgroup>
      ))}
    </select>
  );
}

function NameList({ title, names }: { title: string; names: { id: string; label?: string }[] }) {
  return (
    <div>
      <h4 className="label">{title}</h4>
      {names.length === 0 ? (
        <p className="text-faint">None.</p>
      ) : (
        <ul className="space-y-0.5">
          {names.map((name) => (
            <li key={name.id}>
              <code className="font-mono text-ink">{name.id}</code>
              {name.label && <span className="text-muted"> · {name.label}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
