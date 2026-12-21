import { RHYTHM_LABELS, type Rhythm, type Scenario } from '@/lib/engine/types';

const isRhythm = (v: unknown): v is Rhythm => typeof v === 'string' && Object.hasOwn(RHYTHM_LABELS, v);

/**
 * The rhythms a case itself names: the one it starts in, then each one an
 * event, a phase or anything else in it changes to, in the order the case
 * gives them, once each. The vitals card offers these before the others,
 * so the rhythm an instructor is most likely to want is not one of twenty.
 *
 * It reads every field named `rhythm` in the case, wherever it is, rather
 * than a list of places: a rhythm a case's rules or a new kind of event
 * names is then found too. A value that is not a rhythm is passed over.
 * Framework-free, so it tests in Node.
 */
export function caseRhythms(scenario: Pick<Scenario, 'baselineVitals' | 'events'> & object): Rhythm[] {
  const found: Rhythm[] = [];
  const seen = new Set<unknown>();
  const visit = (node: unknown) => {
    if (node === null || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'rhythm' && isRhythm(value)) {
        if (!found.includes(value)) found.push(value);
      } else visit(value);
    }
  };
  // The rhythm the case starts in comes first, wherever it sits in the file.
  visit(scenario.baselineVitals);
  visit(scenario);
  return found;
}

/** Every rhythm, this case's own first and the rest in the card's usual order. */
export function rhythmsInOrder(own: readonly Rhythm[]): { own: Rhythm[]; others: Rhythm[] } {
  const all = Object.keys(RHYTHM_LABELS) as Rhythm[];
  return { own: [...own], others: all.filter((r) => !own.includes(r)) };
}
