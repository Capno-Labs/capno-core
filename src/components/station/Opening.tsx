import type { OpeningLine } from '@/lib/rules/case/view';

/**
 * A case's opening as a learner reads it: the lines the case writes for
 * learners to have before the start, in order, each with the name of
 * whoever says it ("<name>: <line>", as a line said during the case is
 * shown). The same on every screen that draws it: a learner station while
 * it waits to start and again from its Opening button, and the start
 * cards of a solo run and of the room screen.
 *
 * It is the one thing a learner's screen is sent to read and not to press
 * (CLAUDE.md, invariant 3). It is not the scenario's `scene`, which is
 * faculty's and is drawn on the faculty run screen only.
 */
export function OpeningLines({ lines, testId }: { lines: readonly OpeningLine[]; testId?: string }) {
  return (
    <ol className="space-y-2 text-base text-ink" data-testid={testId}>
      {lines.map((line, i) => (
        <li key={i} className="select-text">
          {line.speaker && <span className="font-semibold">{line.speaker}: </span>}
          {line.say}
        </li>
      ))}
    </ol>
  );
}

/** The opening on a start card, under its own label. Nothing for a case
 *  that has none: the card is then as it always was. */
export function OpeningBlock({ lines, testId }: { lines: readonly OpeningLine[]; testId: string }) {
  if (lines.length === 0) return null;
  return (
    <section className="space-y-2 rounded-ctl bg-panel-2 p-3" aria-label="Opening" data-testid={testId}>
      <h2 className="label !mb-0">Opening</h2>
      <OpeningLines lines={lines} />
    </section>
  );
}
