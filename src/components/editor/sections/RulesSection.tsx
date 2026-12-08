'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Scenario, ScenarioRules } from '@/lib/engine/types';
import { BUILT_IN_LIBRARY, compileRulesFor, shippedRulesFor } from '@/lib/rules/builtin';
import { SectionCard, SectionHead } from './SectionHead';

/** What a case's rules start as: nothing but the case ending at its length. */
const BLANK_RULES: ScenarioRules = {
  use: [],
  actions: {},
  events: [],
  ends: [{ outcome: 'time', when: { atScenarioEnd: true } }],
};

const written = (rules: ScenarioRules) => JSON.stringify(rules, null, 2);

/** "1 fluid", "4 drugs". */
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The label an item of the app's library gives itself, if it gives one. */
const itemLabel = (item: unknown): string | undefined =>
  typeof item === 'object' && item !== null && typeof (item as { label?: unknown }).label === 'string'
    ? (item as { label: string }).label
    : undefined;

/**
 * The case's rules: what a learner station offers, what counts as each
 * expected action, and what sets off each event. Optional. They are written
 * here as the case file itself, checked as it is typed against the case's
 * own events, actions and phases and the app's library, so a rule that
 * names something the case does not have is said at once and not found out
 * in the lab.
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

  const start = (rules: ScenarioRules) => {
    setText(written(rules));
    setNotJson(null);
    put(rules);
  };

  const check = useMemo(() => (own || shipped ? compileRulesFor(scenario) : null), [scenario, own, shipped]);
  const library = useMemo(() => Object.entries(BUILT_IN_LIBRARY).map(([id, item]) => ({ id, label: itemLabel(item) })), []);

  return (
    <div className="space-y-4">
      <SectionHead title="Rules">
        What a learner station offers, what counts as each expected action, and what sets off each event. Optional:
        without rules, or with them turned off at the start of a run, the case is faculty-run as always.
      </SectionHead>

      <SectionCard
        title="This case’s rules"
        hint={
          own
            ? 'The case file, as the rules runtime reads it. It is checked as you type.'
            : shipped
              ? 'The app ships rules for this scenario. They run as they are; copy them into this case to change them.'
              : 'This case has none.'
        }
      >
        {own ? (
          <>
            <textarea
              className="input min-h-[420px] font-mono text-xs leading-relaxed"
              value={text}
              onChange={(e) => type(e.target.value)}
              spellCheck={false}
              aria-label="The case’s rules"
              aria-invalid={notJson !== null}
              data-testid="rules-text"
            />
            {notJson && (
              <p className="text-xs text-warn" role="alert">
                Not saved into the case until it is JSON again: {notJson}
              </p>
            )}
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => {
                setText('');
                setNotJson(null);
                put(undefined);
              }}
            >
              Remove the rules from this case
            </button>
          </>
        ) : (
          <div className="flex flex-wrap gap-2">
            {shipped && (
              <button type="button" className="btn-primary btn-sm" onClick={() => start(shipped)} data-testid="copy-shipped-rules">
                Copy the shipped rules into this case
              </button>
            )}
            <button type="button" className={shipped ? 'btn-ghost btn-sm' : 'btn-primary btn-sm'} onClick={() => start(BLANK_RULES)} data-testid="add-rules">
              Start with no rules but the case’s end
            </button>
          </div>
        )}
      </SectionCard>

      {check && (
        <SectionCard
          title="Do they run"
          hint="The rules are compiled against this case as it stands. A case whose rules do not compile is offered none at the start of a run."
        >
          {check.ok ? (
            <div className="space-y-1 text-sm text-ink-2" data-testid="rules-run">
              <p className="font-semibold text-ink">These rules run.</p>
              <p>
                On the learner station: {count(check.view.drugs.length, 'drug')}, {count(check.view.fluids.length, 'fluid')},{' '}
                {count(check.view.controls.length, 'machine control')}, {count(check.view.steps.length, 'step')},{' '}
                {count(check.view.findings.length, 'thing to look up', 'things to look up')},{' '}
                {count(
                  check.view.statements.reduce((n, group) => n + group.topics.length, 0),
                  'thing to say',
                  'things to say',
                )}
                .
              </p>
              <p>
                {check.pack.director.detectors?.length ?? 0} of this case’s {scenario.expectedActions.length} expected actions
                are marked by a rule. The rest are yours to mark.
              </p>
            </div>
          ) : (
            <ul className="list-disc space-y-1 pl-5 text-sm text-ink-2" data-testid="rules-errors">
              {check.errors.slice(0, 20).map((error) => (
                <li key={error}>{error}</li>
              ))}
              {check.errors.length > 20 && <li>And {check.errors.length - 20} more.</li>}
            </ul>
          )}
        </SectionCard>
      )}

      <SectionCard
        title="What a rule can name"
        hint="A rule names things by id. These are this case’s own, and the items of the app’s library a case can use."
      >
        <div className="grid gap-4 text-xs md:grid-cols-2">
          <NameList title="Events" names={scenario.events.map((e) => ({ id: e.id, label: e.label }))} />
          <NameList title="Expected actions" names={scenario.expectedActions.map((a) => ({ id: a.id, label: a.label }))} />
          <NameList title="Phases" names={scenario.phases.map((p) => ({ id: p.id, label: p.label }))} />
          <NameList title="Library items (use)" names={library} />
        </div>
      </SectionCard>

      <p className="max-w-2xl text-xs text-faint">
        Every number in a rule is clinical content: a dose a response is written for, a threshold, a syringe strength.
        Say where each comes from in the entry’s note, as for any other number in the case. The format is in the schema
        reference (docs/scenario.schema.md, “rules”).
      </p>
    </div>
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
