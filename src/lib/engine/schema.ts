import { z } from 'zod';
import type { Scenario } from './types';
import type { AlarmParam, NmbKey, VentKey } from './types';
import { ALARM_PARAMS, FICO2_MAX, NMB_META, ST_MM_MAX, ST_MM_MIN, VENT_META } from './types';
import { ALARM_PARAM_META, alarmLimitProblems, MIN_PULSE_PRESSURE, maxDbpFor, resolveAlarmLimits } from './vitals';

/**
 * Zod schema mirroring the Scenario type. This is the single source of truth
 * for validating scenario files (bundled library, editor output, and imports).
 * A machine-readable JSON Schema for external tooling lives in
 * docs/scenario.schema.json and is generated from the same shape.
 */

const rhythmSchema = z.enum([
  'sinus',
  'sinus_brady',
  'sinus_tach',
  'pvc',
  'pac',
  'afib',
  'svt',
  'vtach',
  'vfib',
  'pea',
  'asystole',
  'av_block_1',
  'av_block_mobitz1',
  'av_block_mobitz2',
  'av_block_3',
  'junctional',
  'aflutter',
  'torsades',
  'paced',
  'idioventricular',
]);

const capnoShapeSchema = z.enum([
  'normal',
  'bronchospasm',
  'curare_cleft',
  'cardiogenic',
  'leak',
  'esophageal',
]);

const fico2Schema = z.number().min(0).max(FICO2_MAX);

const ventRange = (key: VentKey) => z.number().min(VENT_META[key].min).max(VENT_META[key].max);
const ventSchema = z
  .object({
    fio2: ventRange('fio2'),
    pip: ventRange('pip'),
    pplat: ventRange('pplat'),
    peep: ventRange('peep'),
    vt: ventRange('vt'),
    o2Flow: ventRange('o2Flow'),
    airFlow: ventRange('airFlow'),
  })
  .partial()
  .strict();

const nmbRange = (key: NmbKey) => z.number().min(NMB_META[key].min).max(NMB_META[key].max);
const nmbSchema = z
  .object({
    tofCount: nmbRange('tofCount').int(),
    tofRatio: nmbRange('tofRatio'),
    ptc: nmbRange('ptc').int(),
  })
  .partial()
  .strict();

/** Alarm-limit changes for one vital or machine reading: each limit a number
 *  in its range, or null to switch it off. */
const alarmBandSchema = (param: AlarmParam) => {
  const { min, max } = ALARM_PARAM_META[param];
  const limit = z.number().min(min).max(max).nullable().optional();
  return z.object({ critLow: limit, warnLow: limit, warnHigh: limit, critHigh: limit }).strict();
};

const alarmLimitsSchema = z
  .object({
    hr: alarmBandSchema('hr'),
    sbp: alarmBandSchema('sbp'),
    spo2: alarmBandSchema('spo2'),
    etco2: alarmBandSchema('etco2'),
    rr: alarmBandSchema('rr'),
    temp: alarmBandSchema('temp'),
    paw: alarmBandSchema('paw'),
    mv: alarmBandSchema('mv'),
    fio2: alarmBandSchema('fio2'),
  })
  .partial()
  .strict();

const agentSchema = z.enum(['sevoflurane', 'isoflurane', 'desflurane']);

const pvcFrequencySchema = z.enum(['rare', 'occasional', 'trigeminy', 'bigeminy']);

const ecgSchema = z
  .object({
    stMm: z.number().min(ST_MM_MIN).max(ST_MM_MAX),
    stV5Mm: z.number().min(ST_MM_MIN).max(ST_MM_MAX),
    tWave: z.enum(['normal', 'peaked', 'flat', 'inverted']),
    qrs: z.enum(['normal', 'wide']),
    qt: z.enum(['normal', 'long']),
  })
  .partial()
  .strict();

const numericVitalsPartial = z
  .object({
    hr: z.number().min(0).max(300),
    sbp: z.number().min(0).max(300),
    dbp: z.number().min(0).max(200),
    spo2: z.number().min(0).max(100),
    etco2: z.number().min(0).max(150),
    rr: z.number().min(0).max(80),
    temp: z.number().min(25).max(45),
    depth: z.number().min(0).max(100),
    agentEt: z.number().min(0).max(18),
    agentFi: z.number().min(0).max(18),
  })
  .partial();

// Displayed pressures keep a plausible systolic−diastolic gap; the engine
// clamps this at runtime and authored content is rejected up front. The
// maxDbpFor floor at 0 keeps arrest states (sbp 0 / dbp 0) valid.
const PULSE_PRESSURE_MSG = `pulse pressure must be at least ${MIN_PULSE_PRESSURE} mmHg (dbp ≤ sbp − ${MIN_PULSE_PRESSURE})`;
const pulsePressureOk = (v: { sbp?: number; dbp?: number }) =>
  v.sbp === undefined || v.dbp === undefined || v.dbp <= maxDbpFor(v.sbp);

const vitalsSchema = numericVitalsPartial
  .required()
  .extend({
    rhythm: rhythmSchema,
    capnoShape: capnoShapeSchema.optional(),
    fico2: fico2Schema.optional(),
    pvcFrequency: pvcFrequencySchema.optional(),
    ecg: ecgSchema.optional(),
    pulseless: z.boolean().optional(),
    vent: ventSchema.optional(),
    agent: agentSchema.optional(),
    nmb: nmbSchema.optional(),
  })
  .refine(pulsePressureOk, { message: PULSE_PRESSURE_MSG, path: ['dbp'] });

// Exported for standalone effect validation (event templates); shape is
// unchanged — the full document boundary remains scenarioSchema. An effect
// that sets only one of sbp/dbp can't be checked statically (the result
// depends on runtime state); the engine clamp covers those.
export const vitalEffectSchema = z.object({
  vitals: numericVitalsPartial
    .refine(pulsePressureOk, { message: PULSE_PRESSURE_MSG, path: ['dbp'] })
    .optional(),
  rhythm: rhythmSchema.optional(),
  capnoShape: capnoShapeSchema.optional(),
  fico2: fico2Schema.optional(),
  pvcFrequency: pvcFrequencySchema.optional(),
  ecg: ecgSchema.optional(),
  pulseless: z.boolean().optional(),
  vent: ventSchema.optional(),
  agent: agentSchema.optional(),
  nmb: nmbSchema.optional(),
  overSec: z.number().min(0).optional(),
  afterSec: z.number().min(0).optional(),
});

const airwaySchema = z.object({
  mallampati: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  mouthOpeningCm: z.number().positive().optional(),
  thyromentalCm: z.number().positive().optional(),
  neckMobility: z.enum(['normal', 'limited', 'immobile']).optional(),
  dentition: z.string().optional(),
  notes: z.string().optional(),
});

const patientSchema = z.object({
  name: z.string().min(1),
  age: z.number().int().min(0).max(120),
  sex: z.enum(['male', 'female']),
  weightKg: z.number().positive(),
  heightCm: z.number().positive(),
  asa: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
    z.literal(5),
    z.literal(6),
  ]),
  allergies: z.array(z.string()),
  medications: z.array(z.string()),
  pmh: z.array(z.string()),
  airway: airwaySchema,
  plan: z.string().optional(),
});

const idSchema = z
  .string()
  .min(1)
  .regex(/^[a-z0-9][a-z0-9_-]*$/, 'ids must be lowercase alphanumeric with - or _');

// Exported for standalone validation of a single event (the run screen's
// live add-event form); shape is unchanged — the full document boundary
// remains scenarioSchema.
export const eventSchema = z.object({
  id: idSchema,
  label: z.string().min(1),
  description: z.string().optional(),
  category: z.enum([
    'physiology',
    'airway',
    'circulation',
    'drug',
    'equipment',
    'surgical',
    'resolution',
    'other',
  ]),
  effects: z.array(vitalEffectSchema),
  autoAtSec: z.number().min(0).optional(),
  phaseHint: z.string().optional(),
  optional: z.boolean().optional(),
  actionIds: z.array(z.string()).optional(),
  releasesResults: z.array(z.string()).optional(),
});

export const resultPanelSchema = z.object({
  id: idSchema,
  label: z.string().min(1),
  items: z
    .array(
      z.object({
        name: z.string().min(1),
        value: z.string().min(1),
        unit: z.string().optional(),
        flag: z.enum(['low', 'high', 'critical']).optional(),
      }),
    )
    .min(1),
  note: z.string().optional(),
});

const expectedActionSchema = z.object({
  id: idSchema,
  label: z.string().min(1),
  description: z.string().optional(),
  phase: z.string().optional(),
  critical: z.boolean(),
  points: z.number().int().min(0),
});

export const assessmentSchema = z.object({
  title: z.string().optional(),
  levels: z
    .array(z.object({ id: idSchema, label: z.string().min(1), value: z.number().optional() }))
    .min(2),
  notApplicable: z.string().min(1).optional(),
  subject: z.enum(['team', 'learner']).optional(),
  rows: z.array(
    z.object({
      id: idSchema,
      label: z.string().min(1),
      group: z.string().optional(),
      descriptors: z.record(z.string(), z.string()).optional(),
      actionIds: z.array(z.string()).optional(),
      timing: z
        .object({
          fromEventId: z.string(),
          within: z.record(z.string(), z.number().min(0)).optional(),
        })
        .optional(),
    }),
  ),
});

const cueSchema = z.object({
  id: idSchema,
  kind: z.enum(['say', 'do', 'sim', 'if']),
  text: z.string(),
  as: z.string().optional(),
  when: z.string().optional(),
  eventId: z.string().optional(),
});

export const scenarioSchema = z
  .object({
    id: idSchema,
    version: z.string().min(1),
    title: z.string().min(1),
    summary: z.string().min(1),
    tags: z.object({
      topics: z.array(z.string()).min(1),
      difficulty: z.enum(['beginner', 'intermediate', 'advanced']),
      trainingLevels: z
        .array(
          z.enum([
            'medical_student',
            'srna',
            'saa',
            'resident_junior',
            'resident_senior',
            'crna',
            'caa',
            'attending',
          ]),
        )
        .min(1),
    }),
    learningObjectives: z.array(z.string()).min(1),
    setup: z.array(z.string()),
    scene: z.string().optional(),
    endsWhen: z.string().optional(),
    anytime: z.array(cueSchema).optional(),
    cast: z
      .array(
        z.object({
          role: z.string().min(1),
          playedBy: z.string().optional(),
          brief: z.string().optional(),
        }),
      )
      .optional(),
    patient: patientSchema,
    baselineVitals: vitalsSchema,
    phases: z
      .array(
        z.object({
          id: idSchema,
          label: z.string().min(1),
          description: z.string().optional(),
          targetDurationSec: z.number().positive().optional(),
          script: z.array(cueSchema).optional(),
          moveOn: z.string().optional(),
          onEnter: z.string().optional(),
        }),
      )
      .min(1),
    events: z.array(eventSchema),
    expectedActions: z.array(expectedActionSchema).min(1),
    expectedProgression: z.array(z.string()),
    correctManagement: z.array(z.string()),
    commonErrors: z.array(z.string()),
    debrief: z.object({
      points: z.array(z.string()),
      questions: z.array(z.string()),
    }),
    rubric: z.array(
      z.object({ id: idSchema, label: z.string().min(1), actionIds: z.array(z.string()) }),
    ),
    estimatedMinutes: z.number().positive(),
    targetDurationSec: z.number().positive().optional(),
    monitoring: z
      .object({
        artLine: z.boolean().optional(),
        nibpIntervalSec: z.number().min(15).max(1800).optional(),
        v5: z.boolean().optional(),
        alarmProfile: z.enum(['adult', 'pediatric', 'neonatal']).optional(),
        alarmLimits: alarmLimitsSchema.optional(),
        alarmsOff: z.array(z.enum(ALARM_PARAMS)).optional(),
      })
      .optional(),
    results: z.array(resultPanelSchema).optional(),
    // The case's rules: carried, not read here. An object, and no more is
    // asked of it: the rules runtime checks it when it compiles it
    // (src/lib/rules/builtin.ts), and an editor shows what it finds.
    rules: z.record(z.string(), z.unknown()).optional(),
    assessment: assessmentSchema.optional(),
  })
  .superRefine((s, ctx) => {
    // Alarm limits must still make sense once laid over their profile.
    if (s.monitoring?.alarmLimits) {
      for (const problem of alarmLimitProblems(resolveAlarmLimits(s.monitoring))) {
        ctx.addIssue({
          code: 'custom',
          path: ['monitoring', 'alarmLimits', problem.vital],
          message: problem.message,
        });
      }
    }
    // Referential integrity: rubric action ids and action phases must exist.
    const actionIds = new Set(s.expectedActions.map((a) => a.id));
    const phaseIds = new Set(s.phases.map((p) => p.id));
    s.rubric.forEach((cat, ci) =>
      cat.actionIds.forEach((aid, ai) => {
        if (!actionIds.has(aid)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['rubric', ci, 'actionIds', ai],
            message: `rubric references unknown action "${aid}"`,
          });
        }
      }),
    );
    s.expectedActions.forEach((a, i) => {
      if (a.phase && !phaseIds.has(a.phase)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['expectedActions', i, 'phase'],
          message: `action references unknown phase "${a.phase}"`,
        });
      }
    });
    // Script lines: ids unique across the case, a line says something or
    // fires something, and the event it names exists.
    const knownEvents = new Set(s.events.map((e) => e.id));
    const cueIds = new Set<string>();
    s.phases.forEach((phase, pi) => {
      if (phase.onEnter !== undefined && !knownEvents.has(phase.onEnter)) {
        ctx.addIssue({
          code: 'custom',
          path: ['phases', pi, 'onEnter'],
          message: `phase starts with unknown event "${phase.onEnter}"`,
        });
      }
    });
    const scripts: [path: (string | number)[], lines: z.infer<typeof cueSchema>[]][] = [
      ...s.phases.map((phase, pi): [(string | number)[], z.infer<typeof cueSchema>[]] => [
        ['phases', pi, 'script'],
        phase.script ?? [],
      ]),
      [['anytime'], s.anytime ?? []],
    ];
    scripts.forEach(([where, lines]) =>
      lines.forEach((cue, ci) => {
        const at = [...where, ci];
        if (cueIds.has(cue.id)) {
          ctx.addIssue({ code: 'custom', path: [...at, 'id'], message: `duplicate script line id "${cue.id}"` });
        }
        cueIds.add(cue.id);
        if (cue.kind === 'sim' && !cue.eventId) {
          ctx.addIssue({ code: 'custom', path: [...at, 'eventId'], message: 'a patient-change line names the event it fires' });
        }
        if (cue.kind !== 'sim' && !cue.text.trim()) {
          ctx.addIssue({ code: 'custom', path: [...at, 'text'], message: 'a script line needs its words' });
        }
        if (cue.kind === 'if' && !cue.when?.trim()) {
          ctx.addIssue({ code: 'custom', path: [...at, 'when'], message: 'an "if" line says what the learners do' });
        }
        if (cue.eventId && !knownEvents.has(cue.eventId)) {
          ctx.addIssue({ code: 'custom', path: [...at, 'eventId'], message: `script line names unknown event "${cue.eventId}"` });
        }
      }),
    );
    // The rating scale: ids unique, and everything a row names exists.
    if (s.assessment) {
      const levelIds = new Set<string>();
      s.assessment.levels.forEach((level, li) => {
        if (levelIds.has(level.id)) {
          ctx.addIssue({ code: 'custom', path: ['assessment', 'levels', li, 'id'], message: `duplicate level id "${level.id}"` });
        }
        levelIds.add(level.id);
      });
      const rowIds = new Set<string>();
      s.assessment.rows.forEach((row, ri) => {
        const at = ['assessment', 'rows', ri];
        if (rowIds.has(row.id)) {
          ctx.addIssue({ code: 'custom', path: [...at, 'id'], message: `duplicate row id "${row.id}"` });
        }
        rowIds.add(row.id);
        for (const key of Object.keys(row.descriptors ?? {})) {
          if (!levelIds.has(key)) {
            ctx.addIssue({ code: 'custom', path: [...at, 'descriptors', key], message: `row describes unknown level "${key}"` });
          }
        }
        (row.actionIds ?? []).forEach((aid, ai) => {
          if (!actionIds.has(aid)) {
            ctx.addIssue({ code: 'custom', path: [...at, 'actionIds', ai], message: `row references unknown action "${aid}"` });
          }
        });
        if (row.timing) {
          if (!knownEvents.has(row.timing.fromEventId)) {
            ctx.addIssue({
              code: 'custom',
              path: [...at, 'timing', 'fromEventId'],
              message: `row is timed from unknown event "${row.timing.fromEventId}"`,
            });
          }
          for (const key of Object.keys(row.timing.within ?? {})) {
            if (!levelIds.has(key)) {
              ctx.addIssue({ code: 'custom', path: [...at, 'timing', 'within', key], message: `row sets a time limit for unknown level "${key}"` });
            }
          }
        }
      });
    }
    const resultIds = new Set<string>();
    (s.results ?? []).forEach((r, i) => {
      if (resultIds.has(r.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['results', i, 'id'],
          message: `duplicate result id "${r.id}"`,
        });
      }
      resultIds.add(r.id);
    });
    const eventIds = new Set<string>();
    s.events.forEach((e, i) => {
      if (eventIds.has(e.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['events', i, 'id'],
          message: `duplicate event id "${e.id}"`,
        });
      }
      eventIds.add(e.id);
      (e.actionIds ?? []).forEach((aid, ai) => {
        if (!actionIds.has(aid)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['events', i, 'actionIds', ai],
            message: `event references unknown action "${aid}"`,
          });
        }
      });
      (e.releasesResults ?? []).forEach((rid, ri) => {
        if (!resultIds.has(rid)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['events', i, 'releasesResults', ri],
            message: `event releases unknown result "${rid}"`,
          });
        }
      });
    });
  });

export type ScenarioInput = z.input<typeof scenarioSchema>;

/** Parse and validate an untrusted scenario object. Throws ZodError. */
export function parseScenario(data: unknown): Scenario {
  return scenarioSchema.parse(data) as Scenario;
}

/** Validate without throwing; returns a list of human-readable problems. */
export function validateScenario(data: unknown): { ok: boolean; errors: string[] } {
  const result = scenarioSchema.safeParse(data);
  if (result.success) return { ok: true, errors: [] };
  return {
    ok: false,
    errors: result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
  };
}
