import type { Scenario } from '@/lib/engine/types';
import { DEFAULT_VITALS } from '@/lib/engine/vitals';
import { NEW_SCENARIO_ID } from '@/lib/scenarios/scenarioId';

/**
 * The words a new case begins with (`blankScenario`): they are there so the
 * form is never empty and the case can be saved from the first minute, and
 * they are nobody's content. A case that still has one is told so on the
 * checklist, and is asked about before it is approved.
 *
 * Only these four are looked for. The rest of what a new case starts with
 * (a phase called "Main phase", a patient, a line of setup, one scoring
 * category) reads as something a case could mean, and is not flagged.
 */
export const STARTING_TEXT = {
  title: 'New scenario',
  summary: 'Describe the scenario in one or two sentences.',
  objective: 'State the first learning objective.',
  action: 'Example expected action',
} as const;

/** A new case: sound from the first minute, so it can be saved and run at once. */
export function blankScenario(): Scenario {
  return {
    id: NEW_SCENARIO_ID,
    version: '1.0.0',
    title: STARTING_TEXT.title,
    summary: STARTING_TEXT.summary,
    tags: { topics: ['general'], difficulty: 'beginner', trainingLevels: ['resident_junior'] },
    learningObjectives: [STARTING_TEXT.objective],
    setup: ['Standard OR setup with anesthesia machine and monitor.'],
    patient: {
      name: 'Alex Doe',
      age: 45,
      sex: 'male',
      weightKg: 80,
      heightCm: 175,
      asa: 2,
      allergies: [],
      medications: [],
      pmh: [],
      airway: { mallampati: 1 },
    },
    baselineVitals: { ...DEFAULT_VITALS },
    phases: [{ id: 'main', label: 'Main phase' }],
    events: [],
    expectedActions: [
      { id: 'example-action', label: STARTING_TEXT.action, critical: false, points: 10 },
    ],
    expectedProgression: [],
    correctManagement: [],
    commonErrors: [],
    debrief: { points: [], questions: [] },
    rubric: [{ id: 'management', label: 'Management', actionIds: ['example-action'] }],
    estimatedMinutes: 15,
  };
}

export interface StartingText {
  /** The dot path of the field, as the checklist places one. */
  path: string;
  /** The words still standing there. */
  text: string;
}

const same = (a: string | undefined, b: string) => a?.trim() === b;

/** Every field of a case that still holds one of `STARTING_TEXT`'s words. */
export function startingText(s: Scenario): StartingText[] {
  const out: StartingText[] = [];
  if (same(s.title, STARTING_TEXT.title)) out.push({ path: 'title', text: STARTING_TEXT.title });
  if (same(s.summary, STARTING_TEXT.summary)) out.push({ path: 'summary', text: STARTING_TEXT.summary });
  s.learningObjectives.forEach((objective, i) => {
    if (same(objective, STARTING_TEXT.objective)) out.push({ path: `learningObjectives.${i}`, text: STARTING_TEXT.objective });
  });
  s.expectedActions.forEach((action, i) => {
    if (same(action.label, STARTING_TEXT.action)) out.push({ path: `expectedActions.${i}.label`, text: STARTING_TEXT.action });
  });
  return out;
}
