import type { RulesLevel, Suggestion } from './protocol';

/**
 * How much a case's rules do by themselves, as the controller says it, and
 * a suggestion of the rules' in an instructor's words. No screen in here.
 */

/** The levels in the order they are offered: how a case runs by itself first. */
export const RULES_ORDER: readonly RulesLevel[] = ['automatic', 'suggest', 'manual'];

export const RULES_TEXT: Record<RulesLevel, { name: string; says: string }> = {
  automatic: { name: 'Automatic', says: 'The case marks, fires events and moves on by its rules. You can overrule any of it.' },
  suggest: { name: 'Suggest', says: 'The case offers each mark and event. You accept it or pass it over.' },
  manual: { name: 'Manual', says: 'You mark and fire everything. The rules decide nothing.' },
};

/** What a suggestion would do, as a sentence for a chip. */
export function suggestionWords(suggestion: Suggestion): string {
  const { what, label } = suggestion;
  switch (what.kind) {
    case 'mark':
      return `Mark ${what.status}: ${label}`;
    case 'event':
      return `Fire: ${label}`;
    case 'phase':
      return `Move to ${label}`;
    case 'signal':
      return `Tell the patient: ${label}`;
    case 'end':
      return what.outcome === 'time' ? 'End the case: its time has run' : `End the case (${what.outcome})`;
  }
}
