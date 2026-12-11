'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { AssessmentTable } from '@/components/assessment/AssessmentTable';
import { FacultyGate } from '@/components/FacultyGate';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import type { Scenario } from '@/lib/engine/types';
import { getScenario } from '@/lib/scenarios';

/**
 * A case's rating scale as a blank sheet to print: one per team or learner,
 * filled in by hand. Print CSS, like the debrief record; nothing is sent
 * anywhere.
 */
function BlankTool() {
  const id = useSearchParams().get('id') ?? '';
  // undefined: not looked up yet (the case library is in this browser).
  const [scenario, setScenario] = useState<Scenario | null | undefined>(undefined);
  useEffect(() => setScenario(getScenario(id) ?? null), [id]);

  if (scenario === undefined) return null;
  const assessment = scenario?.assessment;
  if (!scenario || !assessment) {
    return (
      <EmptyState
        icon="file"
        title="Nothing to print."
        body={
          scenario
            ? `“${scenario.title}” has no rating scale. Add one in the case editor, under Assessment, and save the case.`
            : 'That case is not on this device.'
        }
        action={
          <Button variant="primary" href="/scenarios" arrow>
            Case library
          </Button>
        }
      />
    );
  }
  const byLearner = assessment.subject === 'learner';

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <header className="no-print card flex flex-wrap items-center justify-between gap-3 !p-5">
        <div className="min-w-0">
          <p className="truncate text-xl font-bold tracking-tight">{assessment.title?.trim() || 'Assessment'}</p>
          <p className="mt-0.5 text-xs text-muted">
            A blank sheet for “{scenario.title}”. Print one for each {byLearner ? 'learner' : 'team'}.
          </p>
        </div>
        <Button variant="primary" icon="print" onClick={() => window.print()}>
          Print
        </Button>
      </header>
      <article className="print-report card space-y-4 !p-6" data-blank-tool>
        <header>
          <h1 className="text-xl font-bold">{assessment.title?.trim() || 'Assessment'}</h1>
          <p className="mt-0.5 text-sm">{scenario.title} · simulation only, not a clinical record</p>
        </header>
        <p className="flex flex-wrap gap-x-10 gap-y-3 text-sm">
          <span>{byLearner ? 'Learner' : 'Team / learners'}: ______________________________</span>
          <span>Date: ______________</span>
          <span>Rated by: ______________________</span>
        </p>
        <AssessmentTable assessment={assessment} />
      </article>
    </div>
  );
}

export default function AssessmentPrintPage() {
  return (
    <FacultyGate>
      <Suspense fallback={null}>
        <BlankTool />
      </Suspense>
    </FacultyGate>
  );
}
