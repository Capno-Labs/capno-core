'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { startsBy } from '@/lib/engine/flow';
import type { Scenario } from '@/lib/engine/types';
import { formatClock } from '@/lib/format';
import { actionRule, saysMore, authoredRule, broughtBy, broughtMoves, broughtSaid, choices, describe, moments, triggers, withDone, withItem, withoutActionRule, withoutItem, withTrigger, type Choice, type Criterion, type Draft } from '@/lib/rules/case';
import { cameWith, listedBy, namesOf, standsOn, type ListedItem, type RulesHost } from '@/lib/rules/host';
import { ActionCounts } from './ActionCounts';
import { EndsCard, MovesCard } from './MovesCards';
import { OwnDrugsCard } from './OwnDrugsCard';
import { QuestionsCard } from './QuestionsCard';
import { ruleProblems } from './readiness';
import { SectionCard } from './sections/SectionHead';
import { StandardTrayCard } from './StandardTrayCard';
import { SaidCard, StepsCard } from './StepsAndSaidCards';

const written = (rules: Draft) => JSON.stringify(rules, null, 2);

/** "1 fluid", "4 drugs". */
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The learner-station form: what a learner station offers, what counts as
 * each expected action, and what sets off each event, for one case on one
 * host's library.
 *
 * Most of it is picked from lists: items of the host's library to put on
 * the station, one thing a learner does that counts as an action, one
 * thing that sets off an event. What the lists cannot say (amounts,
 * combinations, rules that answer every time) is written in the case file
 * itself, which is shown below them and is the same thing. Either way the
 * case is checked as it changes against the scenario's own events, actions
 * and phases, so a rule that names something the case does not have is
 * said at once and not found out in the lab.
 *
 * The form keeps no case and knows no library. `draft` is what the author
 * writes and what every edit here is made to; with none, only the check is
 * drawn. `whole` is the case file that draft makes, where the page that
 * holds it adds to what is written (the editor adds the names a case takes
 * from its scenario); with none given, or given as undefined, it is the
 * draft. The library, and whether a case stands, are the host's
 * (`src/lib/rules/host.ts`): one object, the same from one draw to the next.
 *
 * It draws a run of cards and no frame: the page that mounts it lays them
 * out with its own.
 */
export function LearnerStationForm({
  scenario,
  host,
  draft: own,
  whole = own,
  onChange,
}: {
  scenario: Scenario;
  host: RulesHost;
  draft: Draft | undefined;
  whole?: Draft | undefined;
  onChange: (draft: Draft) => void;
}) {
  const [text, setText] = useState(() => (own ? written(own) : ''));
  const [notJson, setNotJson] = useState<string | null>(null);
  /** What this form last put in the case: anything else came from elsewhere. */
  const applied = useRef(own ? JSON.stringify(own) : '');

  // The case changed somewhere else (another version opened, an undo, the
  // page's own buttons): show what it has now.
  useEffect(() => {
    const now = own ? JSON.stringify(own) : '';
    if (now === applied.current) return;
    applied.current = now;
    setText(own ? written(own) : '');
    setNotJson(null);
  }, [own]);

  const put = (next: Draft) => {
    applied.current = JSON.stringify(next);
    onChange(next);
  };

  /** A change made by picking: the text below follows it. */
  const change = (next: Draft) => {
    setText(written(next));
    setNotJson(null);
    put(next);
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
      put(parsed as Draft);
    } catch (error) {
      setNotJson(error instanceof Error ? error.message : 'This is not JSON yet.');
    }
  };

  const stands = useMemo(() => (whole ? standsOn(host, whole, scenario) : null), [host, whole, scenario]);
  const items = useMemo(() => (own && whole ? listedBy(host, scenario, whole) : []), [host, own, whole, scenario]);
  const file = stands?.file;
  const offered = useMemo(() => (file ? choices(file, scenario) : []), [file, scenario]);
  const setOff = useMemo(() => (file ? triggers(file, scenario) : {}), [file, scenario]);
  // What a row of an action's rule, a move or an ending can be picked from: what a learner does, and the moments the case has a name for.
  const rows = useMemo(() => (file ? [...offered, ...moments(file, scenario)] : []), [file, offered, scenario]);
  const library = useMemo(() => namesOf(host, items), [host, items]);
  // What the case's library items bring of questions and cast: it changes
  // with the items named and with nothing else that is typed.
  const named = whole ? JSON.stringify({ id: whole.id, version: whole.version, scenario: whole.scenario, patient: whole.patient, use: whole.use }) : '';
  const brought = useMemo(() => (named === '' ? undefined : broughtBy(JSON.parse(named) as Draft, host.library)), [host, named]);
  const broughtToSay = useMemo(() => (named === '' ? undefined : broughtSaid(JSON.parse(named) as Draft, host.library)), [host, named]);
  const broughtToMove = useMemo(() => (named === '' ? undefined : broughtMoves(JSON.parse(named) as Draft, host.library)), [host, named]);
  // What stops the rules running, in the words the editor's checklist uses.
  const stopped = useMemo(() => ruleProblems(scenario, stands), [scenario, stands]);

  const used = Array.isArray(own?.use) ? (own.use as unknown[]).filter((u): u is string => typeof u === 'string') : [];
  // Items that came in with one the case uses.
  const along = cameWith(items, used);
  const ownActions = typeof own?.actions === 'object' && own.actions !== null ? (own.actions as Record<string, unknown>) : {};
  const ownEvents = Array.isArray(own?.events) ? (own.events as unknown[]) : [];
  const pageWrote = (eventId: string) =>
    ownEvents.some((e) => typeof e === 'object' && e !== null && (e as { id?: unknown }).id === authoredRule(eventId));
  const kinds = [...new Set(items.map((item) => item.kindLabel))];

  return (
    <>
      {stands && (
        <SectionCard
          title="Do they run"
          hint="The rules are checked against this case as it stands. A case whose rules do not run is offered none at the start of a run."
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
            <div className="space-y-2 text-sm text-ink-2" data-testid="rules-errors">
              <p className="font-semibold text-ink">These rules do not run yet.</p>
              <ul className="space-y-1.5">
                {stopped.problems.map((problem, index) => (
                  <li key={index} className="flex flex-wrap items-start gap-2 rounded-ctl bg-panel-2 p-2.5" data-rule-problem>
                    <span className="min-w-0 flex-1">
                      {problem.where && <span className="font-semibold text-ink">{problem.where}. </span>}
                      {problem.what}
                    </span>
                    {/* Only where the form draws the row: with no draft it draws the check alone. */}
                    {own && problem.selector && (
                      <button
                        type="button"
                        className="btn-ghost btn-sm"
                        aria-label={`Show me: ${problem.where}`}
                        onClick={(e) => showRow(e.currentTarget, problem.selector!)}
                      >
                        Show me
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {stopped.more > 0 && <p>And {stopped.more} more to put right in the rules.</p>}
              {/* Everything the checker said, as it said it: for whoever writes the case file by hand. */}
              {stands.errors.length > 0 && (
                <details className="text-xs" data-testid="rules-errors-raw">
                  <summary className="cursor-pointer text-muted">Advanced: the checker’s own words</summary>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 font-mono text-ink-2">
                    {stands.errors.slice(0, 40).map((error, index) => (
                      <li key={index}>{error}</li>
                    ))}
                    {stands.errors.length > 40 && <li>And {stands.errors.length - 40} more.</li>}
                  </ul>
                </details>
              )}
            </div>
          )}
        </SectionCard>
      )}

      {own && (
        <>
          {/* A pick writes the case file's text from the case as last accepted. While
              the text is unfinished that would write over what was typed, so the
              picks wait; the text itself stays open. */}
          {notJson !== null && (
            <p className="text-sm text-warn" role="status" data-testid="rules-wait">
              Finish the edit under “Advanced: the case file” before changing the tray or other rules here.
            </p>
          )}
          <fieldset disabled={notJson !== null} className="min-w-0 space-y-4" aria-label="Learner station controls">
            <StandardTrayCard host={host} draft={own} items={items} onChange={change} />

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

            <OwnDrugsCard draft={own} file={file} library={host.library} onChange={change} />

            <QuestionsCard scenario={scenario} draft={own} brought={brought} file={file} offered={offered} onChange={change} />

            <StepsCard draft={own} brought={broughtToSay} onChange={change} />

            <SaidCard draft={own} brought={broughtToSay} onChange={change} />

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
                            {rule && file && saysMore(actionRule(own, file, action.id)) && (
                              <span className="text-muted" data-counts-also>
                                {' '}
                                · more is written for it, under More
                              </span>
                            )}
                          </p>
                        </div>
                        <Picker label="Counts when" offered={offered} onPick={(c) => c !== undefined && change(withDone(own, file, action.id, c))} />
                        {mine && (
                          <button type="button" className="btn-ghost btn-sm" onClick={() => change(withoutActionRule(own, action.id))}>
                            Take back
                          </button>
                        )}
                      </div>
                      <details className="mt-2" data-counts-fold>
                        <summary className="cursor-pointer text-xs text-ink-2">More: and/or, from when, until when, wrong if, prompts</summary>
                        <div className="mt-2">
                          <ActionCounts scenario={scenario} draft={own} file={file} actionId={action.id} label={action.label} offered={rows} onChange={change} />
                        </div>
                      </details>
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
                  // Marked, and nothing fires it by itself: the mark holds.
                  const chosen = event.optional === true && by.length === 0 && startsBy(event, scenario.phases) === undefined;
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
                            {by.length > 0
                              ? `Fires ${by.join('; and ')}`
                              : chosen
                                ? 'Fired only when the instructor chooses it. To let a rule fire it, turn that off on the event in Progression.'
                                : 'Fired by the instructor'}
                          </p>
                        </div>
                        {/* An event kept for the instructor to choose is not given a rule. */}
                        {!chosen && (
                          <Picker
                            label="Fires when"
                            offered={offered}
                            atItsTime={event.autoAtSec === undefined ? undefined : `At its own time (${formatClock(event.autoAtSec)})`}
                            onPick={(c) => change(withTrigger(own, event.id, c ?? { atItsTime: event.id }))}
                          />
                        )}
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

            <MovesCard scenario={scenario} draft={own} brought={broughtToMove} file={file} offered={rows} onChange={change} />

            <EndsCard scenario={scenario} draft={own} brought={broughtToMove} file={file} offered={rows} onChange={change} />
          </fieldset>

          <details className="card" data-testid="rules-as-text">
            <summary className="cursor-pointer text-sm font-bold text-ink">Advanced: the case file</summary>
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
                Not saved into the case until it is JSON again: {notJson} The tray and the other choices above wait until
                then, so that nothing typed here is written over.
              </p>
            )}
            <div className="mt-4 grid gap-4 text-xs md:grid-cols-2">
              <NameList title="Events" names={scenario.events.map((e) => ({ id: e.id, label: e.label }))} />
              <NameList title="Expected actions" names={scenario.expectedActions.map((a) => ({ id: a.id, label: a.label }))} />
              <NameList title="Phases" names={scenario.phases.map((p) => ({ id: p.id, label: p.label }))} />
              <NameList title="Library items (use)" names={library} />
            </div>
          </details>
        </>
      )}
    </>
  );
}

/**
 * "Show me" for a problem that is on one of the form's rows: bring the row
 * into view and put the cursor in its picker. The row is looked for in the
 * form the button is in, whatever page mounts it.
 */
function showRow(from: HTMLElement, selector: string): void {
  // The nearest row above the button, so that another form, or anything
  // else on the page that happens to carry the same attribute, is not taken.
  let row: HTMLElement | null = null;
  for (let el = from.parentElement; el && !row; el = el.parentElement) row = el.querySelector<HTMLElement>(selector);
  if (!row) return;
  row.scrollIntoView({ block: 'center', behavior: 'smooth' });
  // A picker with nothing to offer is disabled: the next control on the row then.
  const control = row.querySelector<HTMLElement>('select:not(:disabled), input:not(:disabled), textarea:not(:disabled), button:not(:disabled)');
  control?.focus({ preventScroll: true });
}

/** One item of the library: what it brings, and whether it is in the case. */
function LibraryRow({
  item,
  state,
  onAdd,
  onRemove,
}: {
  item: ListedItem;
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
