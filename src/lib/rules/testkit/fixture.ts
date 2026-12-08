import inductionHypotension from '../../../scenarios/induction-hypotension.json';

/**
 * A scripted pack to test against: no model, so the vitals are the scenario's
 * baseline and whatever its authored events ramp them to — what a faculty
 * member does by hand in the faculty controller, here done by the director's rules.
 *
 * A test fixture, not teaching content. Everything clinical in it is
 * the app's reviewed induction-hypotension scenario, unmodified: its timed
 * `post-induction-hypotension` event, its `phenylephrine-effect` response,
 * and the numbers in its own action labels (a mean pressure below 65,
 * phenylephrine 100 mcg). No timing windows are set.
 *
 * Raw, as authored: run it through `parsePack` before use.
 */
export const SCRIPTED_FIXTURE_PACK = {
  id: 'test-scripted-hypotension',
  version: '0.0.0',
  scenario: inductionHypotension,
  patient: 'scripted',
  // The scenario's own timeline: the pressure starts to fall at 180 s.
  autoEvents: true,
  formulary: {
    phenylephrine: { label: 'Phenylephrine', class: 'vasopressor', unit: 'mcg' },
    ephedrine: { label: 'Ephedrine', class: 'vasopressor', unit: 'mg' },
  },
  director: {
    detectors: [
      {
        actionId: 'administer-vasopressor',
        opens: { fact: 'map', lt: 65 },
        done: { action: 'drug', where: { class: 'vasopressor' } },
      },
    ],
    rules: [
      {
        id: 'phenylephrine-response',
        when: { action: 'drug', where: { agent: 'phenylephrine' } },
        do: [{ fireEvent: 'phenylephrine-effect' }],
      },
    ],
    end: [{ outcome: 'time', when: { fact: 'elapsedSec', gte: 480 } }],
  },
};
