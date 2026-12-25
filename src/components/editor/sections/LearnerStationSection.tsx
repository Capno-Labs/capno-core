'use client';

import { useMemo } from 'react';
import type { Scenario, ScenarioRules } from '@/lib/engine/types';
import { caseFileFor, OPEN_HOST, shippedRulesFor } from '@/lib/rules/builtin';
import { blankCase, type Draft } from '@/lib/rules/case';
import { LearnerStationForm } from '../LearnerStationForm';
import { SectionCard, SectionHead } from './SectionHead';

/** A case's rules to begin with: the scenario's own timed events at their
 *  own times, and the case ending at its length. The names a case file has
 *  besides are the scenario's, and are not written in its rules. */
function blankRules(scenario: Scenario): ScenarioRules {
  const { id: _id, version: _version, scenario: _scenario, patient: _patient, ...rules } = blankCase(scenario);
  return rules;
}

/**
 * The editor's Learner station step (the rail's name for it; its section
 * id is still `rules`, the scenario's key): what a learner station offers,
 * what counts as each expected action, and what sets off each event. These
 * are the case's rules. Optional.
 *
 * The cards are the learner-station form (`LearnerStationForm`), on the
 * app's own library. This section is what the editor adds around it: a
 * case's rules are kept on its scenario (`scenario.rules`), less the names
 * a case file takes from the scenario; the app ships rules for some
 * scenarios, which can be copied in; and a case can have none.
 */
export function LearnerStationSection({ scenario, update }: { scenario: Scenario; update: (patch: Partial<Scenario>) => void }) {
  const own = scenario.rules;
  const shipped = useMemo(() => shippedRulesFor(scenario.id), [scenario.id]);
  // The case file whole: the rules with the names they take from the
  // scenario. The shipped rules, where the case has none of its own.
  const whole = useMemo(() => caseFileFor(scenario) as Draft | undefined, [scenario]);
  const put = (rules: ScenarioRules | undefined) => update({ rules });

  return (
    <div className="space-y-4">
      <SectionHead title="Learner station">
        What the learner station offers, what counts as each expected action, and what sets off each event: the case’s
        rules. Optional: without rules, or with them turned off at the start of a run, the case is faculty-run as always.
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
              <button type="button" className="btn-primary btn-sm" onClick={() => put(shipped)} data-testid="copy-shipped-rules">
                Copy the shipped rules into this case
              </button>
            )}
            <button
              type="button"
              className={shipped ? 'btn-ghost btn-sm' : 'btn-primary btn-sm'}
              onClick={() => put(blankRules(scenario))}
              data-testid="add-rules"
            >
              Start with the case’s own timed events
            </button>
          </div>
        </SectionCard>
      )}

      <LearnerStationForm scenario={scenario} host={OPEN_HOST} draft={own} whole={whole} onChange={put} />

      {own && (
        <button type="button" className="btn-ghost btn-sm" onClick={() => put(undefined)} data-testid="remove-rules">
          Remove the rules from this case
        </button>
      )}

      <p className="max-w-2xl text-xs text-faint">
        Every number in a rule is clinical content: a dose a response is written for, a threshold, a syringe strength.
        Say where each comes from in the entry’s note, as for any other number in the case. The format is in the schema
        reference (docs/scenario.schema.md, “rules”).
      </p>
    </div>
  );
}
