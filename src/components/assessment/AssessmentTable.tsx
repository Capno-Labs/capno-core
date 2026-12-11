import { Fragment } from 'react';
import { rowsByGroup } from '@/lib/assessment/edit';
import { clock, ratingFor } from '@/lib/assessment/rating';
import type { Assessment, AssessmentRecord } from '@/lib/engine/types';

const CELL = 'border border-neutral-400 px-2 py-1.5 align-top';

/**
 * A rating scale as a table for paper: one row per thing rated, one column
 * per level, each cell a box to tick with that level's description. With a
 * `record` the boxes are ticked as rated (for one learner when `subject` is
 * given, otherwise the team); without one it is the blank tool to print and
 * fill in by hand.
 */
export function AssessmentTable({
  assessment,
  record,
  subject,
}: {
  assessment: Assessment;
  record?: AssessmentRecord;
  subject?: string;
}) {
  const columns = assessment.levels.length + (assessment.notApplicable ? 1 : 0);
  const box = (on: boolean) => (
    <span aria-hidden className="mr-1.5 inline-block font-mono">
      {on ? '☒' : '☐'}
    </span>
  );
  return (
    <table className="w-full border-collapse text-left text-xs leading-snug" data-assessment-table>
      <thead>
        <tr>
          <th className={`${CELL} w-[26%] font-bold`}>{assessment.title?.trim() || 'Rated'}</th>
          {assessment.levels.map((level) => (
            <th key={level.id} className={`${CELL} font-bold`}>
              {level.label}
            </th>
          ))}
          {assessment.notApplicable && <th className={`${CELL} w-[9%] font-bold`}>{assessment.notApplicable}</th>}
        </tr>
      </thead>
      <tbody>
        {rowsByGroup(assessment).map(({ group, rows }) => (
          <Fragment key={group}>
            {group && (
              <tr>
                <th colSpan={columns + 1} className={`${CELL} font-bold uppercase tracking-wide`}>
                  {group}
                </th>
              </tr>
            )}
            {rows.map(({ row }) => {
              const rating = record ? ratingFor(record, row.id, subject) : undefined;
              return (
                <tr key={row.id} className="break-inside-avoid">
                  <th className={`${CELL} font-semibold`}>
                    {row.label}
                    {rating?.sinceEventSec !== undefined && (
                      <span className="mt-0.5 block font-normal">Time taken: {clock(rating.sinceEventSec)}</span>
                    )}
                    {rating?.note && <span className="mt-0.5 block font-normal">{rating.note}</span>}
                  </th>
                  {assessment.levels.map((level) => (
                    <td key={level.id} className={CELL}>
                      {box(rating?.levelId === level.id)}
                      {row.descriptors?.[level.id] ?? ''}
                    </td>
                  ))}
                  {assessment.notApplicable && <td className={CELL}>{box(rating?.notApplicable === true)}</td>}
                </tr>
              );
            })}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}
