'use client';

import { useEffect } from 'react';
import { RatingPanel } from '@/components/assessment/RatingPanel';
import { useAssessmentStore } from '@/lib/store/assessmentStore';
import { useControllerStore } from '@/lib/store/controllerStore';

/**
 * The case's rating scale on the run screen: filled in while the case runs,
 * with the timed rows' clocks live. The ratings are kept beside the run
 * (assessmentStore) and go into its record when it ends; the debrief has the
 * same panel for finishing them.
 */
export function AssessmentRail() {
  const engine = useControllerStore((s) => s.engine);
  const snapshot = useControllerStore((s) => s.snapshot);
  const { sessionId, record, attend, rate, setSubjects, setRatedBy } = useAssessmentStore();
  const runId = snapshot?.sessionId ?? '';
  useEffect(() => attend(runId), [attend, runId]);

  const assessment = engine?.scenario.assessment;
  if (!engine || !snapshot || !assessment) return null;
  // Until the store is on this run, show nothing rather than another run's ratings.
  if (sessionId !== runId) return null;
  const live = snapshot.status === 'running' || snapshot.status === 'paused';

  return (
    <section className="card flex flex-col gap-2 fit:h-full fit:min-h-0" data-assessment-rail>
      <h2 className="text-sm font-bold uppercase tracking-wider text-muted">
        {assessment.title?.trim() || 'Assessment'}
      </h2>
      <div className="fit:-m-0.5 fit:min-h-0 fit:flex-1 fit:overflow-y-auto fit:overscroll-contain fit:p-0.5">
        <RatingPanel
          assessment={assessment}
          record={record}
          events={engine.getEvents()}
          firedAtSec={(eventId) => engine.getFirings().find((f) => f.eventId === eventId)?.atSec}
          actions={snapshot.actions}
          nowSec={live ? snapshot.elapsedSec : undefined}
          onRate={rate}
          onSubjects={setSubjects}
          onRatedBy={setRatedBy}
        />
      </div>
      <p className="truncate text-[10px] text-faint">Learners never see this. You can finish it at the debrief.</p>
    </section>
  );
}
