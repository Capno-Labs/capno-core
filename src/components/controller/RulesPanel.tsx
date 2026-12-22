'use client';

import { formatClock } from '@/lib/format';
import { RULES_ORDER, RULES_TEXT, suggestionWords } from '@/lib/rules/words';
import { useControllerStore } from '@/lib/store/controllerStore';

/**
 * On a run with a case's rules on: how much the rules do by themselves.
 * Changing the level is the instructor's own input: logged and kept with
 * the session. It stands in the run screen's Set up tab (`RunCockpit`).
 * Not shown on a run without rules, with a learner station or not.
 */
export function RulesLevel() {
  const { rules, snapshot, setRulesLevel } = useControllerStore();
  if (!rules || rules.byHand || !snapshot) return null;
  const { level } = rules;
  const over = snapshot.status === 'ended';
  return (
    <section className="card !p-3" data-testid="rules-panel" aria-label="The rules">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="label">The rules</h2>
        <div className="flex gap-1" role="group" aria-label="How much the rules do">
          {RULES_ORDER.map((l) => (
            <button
              key={l}
              type="button"
              className={`btn-sm ${l === level ? 'btn-primary' : 'btn-ghost'}`}
              aria-pressed={l === level}
              data-level={l}
              title={RULES_TEXT[l].says}
              disabled={over}
              onClick={() => l !== level && setRulesLevel(l)}
            >
              {RULES_TEXT[l].name}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-1 text-xs text-muted">
        {over && rules.endedBy ? 'The case ended by its rules.' : RULES_TEXT[level].says}
      </p>
    </section>
  );
}

/**
 * On a run with a case's rules on, over the case flow: what the rules are
 * suggesting while they only suggest, each a chip the instructor accepts
 * or passes over (an input of theirs, logged), and a word when the run was
 * brought back after a reload. Draws nothing when there is nothing to say,
 * so it takes no room on a run that needs none.
 */
export function RulesSuggestions() {
  const { rules, snapshot, resumed, answerSuggestion } = useControllerStore();
  if (!rules || !snapshot) return null;
  const { level, suggestions } = rules;
  const over = snapshot.status === 'ended';
  const waiting = level === 'suggest' && !over;
  if (!(resumed && !over) && suggestions.length === 0 && !waiting) return null;
  return (
    <section className="card !p-3 fit:shrink-0" data-testid="rules-suggestions" aria-label="What the rules suggest">
      {resumed && !over && (
        <p className="text-xs text-ink-2" data-testid="resumed">
          Brought back after this page was reloaded. The clock did not run while the page was away, and the learner
          station and the student display carry on from here.
        </p>
      )}
      {suggestions.length > 0 && (
        <ul className="space-y-1.5" data-testid="suggestions">
          {suggestions.map((s) => (
            <li
              key={s.id}
              className="flex flex-wrap items-center gap-2 rounded-ctl bg-panel-2 px-2 py-1.5 text-sm"
              data-suggestion={s.id}
            >
              <span className="min-w-0 flex-1 text-ink">
                {suggestionWords(s)}
                <span className="ml-2 font-mono text-xs text-muted">{formatClock(Math.round(s.atSec))}</span>
              </span>
              <button type="button" className="btn-primary btn-sm" onClick={() => answerSuggestion(s.id, true)}>
                Accept
              </button>
              <button type="button" className="btn-ghost btn-sm" onClick={() => answerSuggestion(s.id, false)}>
                Pass over
              </button>
            </li>
          ))}
        </ul>
      )}
      {waiting && suggestions.length === 0 && (
        <p className="text-xs text-muted">The rules suggest; nothing is waiting.</p>
      )}
    </section>
  );
}
