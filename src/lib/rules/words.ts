import type { RulesLevel, SessionMode, Suggestion } from './protocol';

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

/** How much a run coaches, in the order offered: the most help first. */
export const COACHING_ORDER: readonly SessionMode[] = ['guided', 'practice', 'exam'];

export const COACHING_TEXT: Record<SessionMode, { name: string; says: string }> = {
  guided: { name: 'Guided', says: 'A learner station shows every hint the case has, as each comes due.' },
  practice: { name: 'Practice', says: 'A learner station shows only the case’s last-resort hints.' },
  exam: { name: 'Exam', says: 'A learner station shows no hints.' },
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
      // The label is the ending's word, and says which it is where the
      // case has two under one word.
      return label === 'time' ? 'End the case: its time has run' : `End the case (${label})`;
  }
}
