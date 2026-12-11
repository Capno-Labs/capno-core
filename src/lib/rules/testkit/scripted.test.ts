import { describe, expect, it } from 'vitest';
import { map, scoreSession, type ActionStatus } from '../../engine';
import { validateArchivedSession } from '../../store/sessionExport';
import { lintPack, parsePack, STEP_SEC, type Pack, type Patient, type PatientKind } from '../session';
import { learner, num, once, replaySession, runSession, SCRIPTED_FIXTURE_PACK as FIXTURE, type RunResult } from './index';

const fixture = () => JSON.parse(JSON.stringify(FIXTURE));

function load(raw: unknown = FIXTURE): Pack {
  const parsed = parsePack(raw);
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.pack;
}

const pack = load();
const event = (id: string) => pack.scenario.events.find((e) => e.id === id)!;
const fall = event('post-induction-hypotension');
const response = event('phenylephrine-effect');
const RUN_SEC = 480;

const statusOf = (run: RunResult, actionId: string): ActionStatus | undefined =>
  run.archive.snapshot.actions.find((a) => a.actionId === actionId)?.status;
const at = (run: RunResult, sec: number) => run.trace.find((s) => s.t === sec)!;
const labels = (run: RunResult) => run.archive.snapshot.log.map((l) => l.label);

const silent = learner();
const treats = learner(once((c) => num(c.facts, 'map', 999) < 65, { type: 'drug', agent: 'phenylephrine', doseMg: 0.1 }));

describe('a scripted patient left alone', () => {
  const run = runSession({ pack, learner: silent(), maxSec: RUN_SEC });

  it('holds the scenario’s baseline until the authored event fires', () => {
    const { sbp, dbp, hr } = pack.scenario.baselineVitals;
    expect(at(run, fall.autoAtSec! - 1)).toMatchObject({ sbp, dbp, hr });
  });

  it('follows the scenario’s own timed event to its authored targets, and no further', () => {
    const target = fall.effects[0];
    const settled = fall.autoAtSec! + target.overSec! + 1;
    expect(run.archive.snapshot.firedEventIds).toEqual([fall.id]);
    for (const sec of [settled, RUN_SEC - 1]) {
      expect(at(run, sec).sbp).toBeCloseTo(target.vitals!.sbp!, 5);
      expect(at(run, sec).dbp).toBeCloseTo(target.vitals!.dbp!, 5);
    }
  });

  it('marks the untreated action missed', () => {
    expect(statusOf(run, 'administer-vasopressor')).toBe('missed');
  });
});

describe('a scripted patient given the vasopressor', () => {
  const run = runSession({ pack, learner: treats(), maxSec: RUN_SEC });
  const doseSec = run.inputLog[0].step * STEP_SEC;

  it('is treated once the mean pressure is seen below 65', () => {
    expect(run.inputLog).toHaveLength(1);
    expect(doseSec).toBeGreaterThan(fall.autoAtSec!);
    expect(at(run, Math.ceil(doseSec)).map).toBeLessThan(65);
  });

  it('fires the scenario’s authored response and reaches its targets in the authored time', () => {
    const target = response.effects[0];
    expect(run.archive.snapshot.firedEventIds).toEqual([fall.id, response.id]);
    const settled = at(run, Math.ceil(doseSec + target.overSec!) + 1);
    expect(settled.sbp).toBeCloseTo(target.vitals!.sbp!, 5);
    expect(settled.dbp).toBeCloseTo(target.vitals!.dbp!, 5);
    expect(settled.hr).toBeCloseTo(target.vitals!.hr!, 5);
    expect(settled.map).toBe(map({ sbp: target.vitals!.sbp!, dbp: target.vitals!.dbp! }));
  });

  it('writes the dose in the drug’s own unit and marks the action', () => {
    expect(labels(run)).toContain('Phenylephrine 100 mcg IV');
    expect(statusOf(run, 'administer-vasopressor')).toBe('done');
  });

  it('gives the same response whatever the dose: a wrong dose is for a rule to mark', () => {
    const tenfold = learner(once((c) => num(c.facts, 'map', 999) < 65, { type: 'drug', agent: 'phenylephrine', doseMg: 1 }));
    const big = runSession({ pack, learner: tenfold(), maxSec: RUN_SEC });
    expect(big.trace).toEqual(run.trace);
    expect(labels(big)).toContain('Phenylephrine 1000 mcg IV');
  });

  it('produces a record the app’s own archive and scoring code accept', () => {
    const valid = validateArchivedSession(JSON.parse(JSON.stringify(run.archive)));
    expect(valid.ok, valid.ok ? '' : valid.errors.join('; ')).toBe(true);
    expect(run.archive.score).toEqual(scoreSession(run.archive.scenario, run.archive.snapshot.actions));
    expect(run.archive.scenario).toEqual(pack.scenario);
  });

  it('is reproduced exactly from its input log', () => {
    const again = replaySession({ pack, inputLog: run.inputLog, totalSteps: Math.round(RUN_SEC / STEP_SEC) });
    expect(JSON.stringify(again.archive)).toBe(JSON.stringify(run.archive));
    expect(again.trace).toEqual(run.trace);
  });
});

describe('what a scripted patient keeps', () => {
  it('a ledger of each drug given, under the names the model patient uses', () => {
    const seen: Record<string, unknown>[] = [];
    const run = runSession({
      pack,
      learner: (ctx) => {
        if (Math.abs(ctx.t - 10) < 1e-9 || Math.abs(ctx.t - 40) < 1e-9) {
          ctx.post({ type: 'drug', agent: 'ephedrine', doseMg: 5 });
        }
        if (Math.abs(ctx.t - 70) < 1e-9) seen.push({ ...ctx.facts });
      },
      maxSec: 80,
    });
    expect(seen[0]).toMatchObject({
      'ephedrine.totalMg': 10,
      'ephedrine.doses': 2,
      'phenylephrine.totalMg': 0,
      'phenylephrine.doses': 0,
    });
    expect(seen[0]['ephedrine.totalMgPerKg']).toBeCloseTo(10 / pack.scenario.patient.weightKg, 9);
    expect(seen[0]['ephedrine.secSinceLast']).toBeCloseTo(30, 5);
    expect(seen[0]['phenylephrine.secSinceLast']).toBeUndefined();
    expect(labels(run).filter((l) => l === 'Ephedrine 5 mg IV')).toHaveLength(2);
  });

  it('nothing for a drug the pack’s formulary does not list: it is not given and not logged', () => {
    const run = runSession({
      pack,
      learner: learner(once((c) => c.t >= 5, { type: 'drug', agent: 'propofol', doseMg: 100 }))(),
      maxSec: 20,
    });
    expect(labels(run).some((l) => /propofol/i.test(l))).toBe(false);
    expect(at(run, 15)).toMatchObject({ sbp: pack.scenario.baselineVitals.sbp });
  });
});

describe('the pack lint for a scripted patient', () => {
  const errors = (raw: unknown, patients: readonly PatientKind[] = []) => {
    const parsed = parsePack(raw, patients);
    return parsed.ok ? '' : parsed.errors.join('; ');
  };

  it('accepts the fixture and reports the expected actions nothing watches', () => {
    expect(errors(FIXTURE)).toBe('');
    expect(lintPack(pack).unobserved).toHaveLength(pack.scenario.expectedActions.length - 1);
  });

  it('refuses a rule testing a fact only a model could supply', () => {
    const raw = fixture();
    raw.director.detectors.push({ actionId: 'preoxygenate', done: { fact: 'etO2Pct', gt: 80 } });
    expect(errors(raw)).toMatch(/"etO2Pct".*scripted patient cannot supply/);
  });

  it('refuses a ledger fact for a drug outside the formulary', () => {
    const raw = fixture();
    raw.director.rules.push({ id: 'x', when: { fact: 'propofol.totalMg', gt: 0 }, do: [{ log: 'x' }] });
    expect(errors(raw)).toMatch(/"propofol.totalMg"/);
  });

  it('refuses physiology settings: there is no physiology to configure', () => {
    expect(errors({ ...fixture(), physiology: { raasBlocker: true } })).toMatch(/no physiology/);
  });

  it('needs a pack to say which patient it runs, and the host to offer it', () => {
    const { patient: _dropped, ...unnamed } = fixture();
    expect(errors(unnamed)).toMatch(/patient/);
    expect(errors({ ...fixture(), patient: 'model' })).toMatch(/"model" is not a patient this host runs \(scripted\)/);
  });
});

/**
 * A stand-in for a physiology model, to test the seam a real one plugs into:
 * it owns the heart rate and the systolic pressure and writes made-up values
 * (a count of steps, not physiology) every step.
 */
function countingPatient(): PatientKind {
  return {
    id: 'counting',
    ownedVitals: ['hr', 'sbp'],
    usesFormulary: false,
    parseSpec: (raw) => ({ ok: true, spec: raw }),
    create: (): Patient => {
      let steps = 0;
      return {
        apply: (action) => (action.type === 'drug' ? 'the counting patient takes no drugs' : {}),
        step: () => void steps++,
        project: () => ({ vitals: { hr: 60 + (steps % 10), sbp: 120 } }),
        facts: () => ({ steps }),
        traceSample: () => ({ steps }),
        glotticExposure: () => 0,
      };
    },
  };
}

describe('a patient that computes its own vitals', () => {
  const errors = (raw: unknown) => {
    const parsed = parsePack(raw, [countingPatient()]);
    return parsed.ok ? '' : parsed.errors.join('; ');
  };
  const counting = () => {
    const { formulary: _none, autoEvents: _off, ...rest } = fixture();
    return { ...rest, patient: 'counting', director: { end: rest.director.end } };
  };

  it('writes them into the session every step, over the scenario’s baseline', () => {
    const parsed = parsePack(counting(), [countingPatient()]);
    if (!parsed.ok) throw new Error(parsed.errors.join('; '));
    const run = runSession({ pack: parsed.pack, learner: silent(), maxSec: 30 });
    expect(run.trace.map((s) => s.steps)).toEqual(Array.from({ length: 30 }, (_, i) => (i + 1) * 10));
    const vitals = run.archive.snapshot.vitals;
    expect(vitals.sbp).toBe(120);
    expect(vitals.hr).toBe(60);
    expect(vitals.spo2).toBe(parsed.pack.scenario.baselineVitals.spo2);
  });

  it('says nothing happened when it cannot carry an action out', () => {
    const parsed = parsePack(counting(), [countingPatient()]);
    if (!parsed.ok) throw new Error(parsed.errors.join('; '));
    const run = runSession({
      pack: parsed.pack,
      learner: learner(once((c) => c.t >= 2, { type: 'drug', agent: 'ephedrine', doseMg: 5 }, { type: 'call_help' }))(),
      maxSec: 10,
    });
    expect(labels(run).some((l) => /ephedrine/i.test(l))).toBe(false);
    expect(labels(run)).toContain('Called for help');
  });

  it('may not have a rule fire an authored event that writes what it computes', () => {
    const raw = counting();
    raw.director.rules = [{ id: 'bad', when: { fact: 'steps', gt: 5 }, do: [{ fireEvent: 'phenylephrine-effect' }] }];
    expect(errors(raw)).toMatch(/"phenylephrine-effect" sets hr, sbp, which the counting patient computes/);
  });

  it('may not have a phase start with an authored event that writes what it computes', () => {
    const raw = counting();
    const scenario = JSON.parse(JSON.stringify(raw.scenario)) as typeof raw.scenario;
    scenario.phases[1] = { ...scenario.phases[1]!, onEnter: 'phenylephrine-effect' };
    expect(errors({ ...raw, scenario })).toMatch(/"phenylephrine-effect" sets hr, sbp, which the counting patient computes/);
  });

  it('may not run the scenario’s timed events where they would do the same', () => {
    expect(errors({ ...counting(), autoEvents: true })).toMatch(/post-induction-hypotension.*counting patient computes/);
  });

  it('may not be given a formulary it would ignore', () => {
    expect(errors({ ...counting(), formulary: FIXTURE.formulary })).toMatch(/formulary/);
  });
});

/**
 * A stand-in for a patient a rule can tell things: it owns the heart rate
 * and adds a made-up 10 to it for each "poke" (not physiology).
 */
function pokedPatient(): PatientKind {
  return {
    id: 'poked',
    ownedVitals: ['hr'],
    usesFormulary: false,
    parseSpec: (raw) => ({ ok: true, spec: raw }),
    signalNames: () => ['poke'],
    create: (): Patient => {
      const pokes: number[] = [];
      return {
        apply: () => ({}),
        step: () => undefined,
        project: () => ({ vitals: { hr: 60 + pokes.reduce((sum, p) => sum + p, 0) } }),
        facts: () => ({ pokes: pokes.length }),
        traceSample: () => ({ pokes: pokes.length }),
        glotticExposure: () => 0,
        signal: (_name, value) => void pokes.push(value ?? 10),
      };
    },
  };
}

describe('a rule telling the patient something has happened', () => {
  const poked = (rules: unknown[], reactions: unknown[] = []) => {
    const { formulary: _none, autoEvents: _off, ...rest } = fixture();
    return { ...rest, patient: 'poked', director: { end: rest.director.end, rules, reactions } };
  };
  const errors = (raw: unknown, kinds: PatientKind[] = [pokedPatient()]) => {
    const parsed = parsePack(raw, kinds);
    return parsed.ok ? '' : parsed.errors.join('; ');
  };
  const run = (raw: unknown, script = silent()) => {
    const parsed = parsePack(raw, [pokedPatient()]);
    if (!parsed.ok) throw new Error(parsed.errors.join('; '));
    return { pack: parsed.pack, result: runSession({ pack: parsed.pack, learner: script, maxSec: 30 }) };
  };
  const later = [{ id: 'poke', when: { fact: 'elapsedSec', gte: 10 }, do: [{ signal: 'poke' }] }];
  const onHelp = [{ id: 'on-help', on: { action: 'call_help' }, do: [{ signal: 'poke', value: 25 }, { log: 'Poked' }] }];
  const callsHelp = () => learner(once((c) => c.t >= 5, { type: 'call_help' }))();

  it('reaches the patient once, when the rule fires, and the patient answers', () => {
    const { result } = run(poked(later));
    expect(result.trace.find((s) => s.t === 9)!.pokes).toBe(0);
    expect(result.trace.find((s) => s.t === 11)!.pokes).toBe(1);
    expect(result.trace[result.trace.length - 1]!.pokes).toBe(1);
    expect(result.archive.snapshot.vitals.hr).toBe(70);
  });

  it('carries a value, and follows a learner’s action as a reaction', () => {
    const { result } = run(poked([], onHelp), callsHelp());
    expect(result.archive.snapshot.vitals.hr).toBe(85);
    expect(labels(result)).toContain('Poked');
  });

  it('writes nothing in the log by itself', () => {
    expect(labels(run(poked(later)).result).some((l) => /poke/i.test(l))).toBe(false);
  });

  it('is reproduced exactly from the input log', () => {
    const { pack: p, result } = run(poked([], onHelp), callsHelp());
    const again = replaySession({ pack: p, inputLog: result.inputLog, totalSteps: Math.round(30 / STEP_SEC) });
    expect(JSON.stringify(again.archive)).toBe(JSON.stringify(result.archive));
  });

  it('is refused for a name the patient does not take, and for a patient that takes none', () => {
    const rule = (signal: string) => [{ id: 'r', when: { fact: 'elapsedSec', gte: 1 }, do: [{ signal }] }];
    expect(errors(poked(rule('prod')))).toMatch(/a rule signals "prod", which this pack's poked patient does not take/);
    expect(errors(poked(rule('poke')))).toBe('');
    const scripted = fixture();
    scripted.director.rules = [...(scripted.director.rules ?? []), ...rule('poke')];
    expect(errors(scripted, [])).toMatch(/a rule signals "poke", and a scripted patient takes no signals/);
  });
});
