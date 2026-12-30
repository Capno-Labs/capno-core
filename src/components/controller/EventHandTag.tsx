import type { EventHand } from '@/lib/engine/flow';

/** The words for whose an event is to start, on an instructor's screen. */
export const HAND_WORDS: Record<EventHand, string> = {
  you: 'You fire',
  case: 'By the case',
  suggests: 'The case suggests it',
  patient: 'In the patient',
};

const HAND_TITLE: Record<EventHand, string> = {
  you: 'Yours to fire: Fire and N hold it in its turn',
  case: 'A rule of the case fires it when its condition is met. Fire and N pass it over',
  suggests: 'The case offers it when its condition is met. Accept or pass it over where it is offered',
  patient: 'This patient works the change out itself. Nothing fires it',
};

/**
 * Whose an event is to start, beside its name on a run with rules: small,
 * and second to what the instructor reads and says. A case run by hand
 * draws none, where every event is the instructor's.
 */
export function EventHandTag({ hand }: { hand: EventHand }) {
  return (
    <span
      data-hand={hand}
      className="shrink-0 rounded-ctl px-1 py-0.5 text-[10px] font-semibold text-muted ring-1 ring-line"
      title={HAND_TITLE[hand]}
    >
      {HAND_WORDS[hand]}
    </span>
  );
}
