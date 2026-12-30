# The case library curriculum

How the built-in scenario library is organized, and the published curricula it
mirrors. This is the reference for the **topic taxonomy** used in
`tags.topics`, the **difficulty → training-level tiers**, and the clinical
sources behind each scenario.

> ⚠️ **Simulation and education only. Not a medical device. Never use for
> clinical care.** Scenario numbers and drug doses are teaching
> approximations drawn from the cited guidelines; always defer to current
> local protocols in real practice.

## How top programs organize simulation topics

The library's shape follows how leading anesthesiology programs structure
simulation training:

- **Crisis resource management (Stanford ACRM/CISL).** Stanford's Anesthesia
  Crisis Resource Management courses — the model adapted from aviation by
  Gaba and Howard — run scenarios chosen to mix *common* and
  *rare-but-lethal* critical events, each followed by structured debriefing,
  with team behaviors (declaring the emergency, calling for help, role
  assignment, closed-loop communication) assessed alongside medical
  management. Every CAPNO scenario therefore carries explicit
  communication actions and a communication rubric category.
- **A shared taxonomy of critical events (Stanford Emergency Manual).** The
  Stanford Anesthesia Cognitive Aid Group's *Emergency Manual* organizes
  ~25 perioperative crises (cardiac arrest rhythms, bradycardia, myocardial
  ischemia, anaphylaxis, bronchospasm, difficult airway/CICO, hemorrhage,
  hypoxemia, embolism, pneumothorax, MH, LAST, high spinal, fires, equipment
  failures…). The library's domain tags mirror that organization.
- **Tiered progression by training year.** Published residency simulation
  curricula (e.g. Johns Hopkins; Ramaiah et al., *Cureus* 2021 —
  PMC8263316) give junior residents foundational crises (anaphylaxis,
  malignant hyperthermia, myocardial ischemia) and reserve rarer,
  procedure-heavy events (venous air embolism, LAST, obstetric hemorrhage,
  CICO/cricothyroidotomy) for senior years. The library's difficulty tiers
  map to that progression.
- **ASA/ABA MOCA scenario domains.** Simulation courses satisfying ABA
  MOCA requirements center on significant perioperative hypoxemia,
  significant hemodynamic perturbation, difficult airway, adverse
  respiratory events, and rare/equipment events — all represented below.

## Topic taxonomy

Convention: **`tags.topics[0]` is exactly one domain** from this closed
vocabulary, and **`topics[1]` names the crisis** from the catalog below
when the scenario instantiates a catalog entry; the remaining entries are
free-form specifics (mechanism, key drug or skill, cross-cutting themes
like `crisis management`). The `/scenarios` library page groups scenarios
by domain (via `domainOf()` in `src/lib/engine/lint.ts`, which matches the
first domain tag wherever it appears), so keeping a canonical domain tag
keeps the library organized — scenarios without one land under
"Custom & drafts".

| Domain | Meaning | Scenarios |
| --- | --- | --- |
| `airway` | Obstruction, failed airway, front-of-neck access, airway fire | laryngospasm-lma, difficult-airway-cico |
| `respiratory` | Gas-exchange and ventilation crises | intraop-bronchospasm, hypoxemia |
| `cardiac` | Rhythm disturbances, ischemia, and arrest | bradycardia-asystole, myocardial-ischemia |
| `hemodynamics` | Pressure/perfusion management short of hemorrhage | induction-hypotension |
| `hemorrhage` | Major bleeding and transfusion (incl. obstetric, transfusion reactions) | postpartum-hemorrhage |
| `embolic` | Air, thrombus, amniotic fluid, cement embolism | venous-air-embolism |
| `hypersensitivity` | Anaphylaxis and allergic reactions | anaphylaxis |
| `toxicity` | Drug toxicity (LAST, overdose, reversal failure) | last-nerve-block |
| `temperature/metabolic` | MH, hypermetabolic, electrolyte and metabolic crises | malignant-hyperthermia |
| `neuro` | High spinal, delayed emergence, seizure, awareness | — |
| `equipment` | Machine/pipeline/power failure, OR fire, infusion error | — |

## Difficulty tiers and training levels

Difficulty maps to a standard `trainingLevels` set, mirroring
training-year progression:

| Tier | trainingLevels | Intent |
| --- | --- | --- |
| `beginner` | medical_student, srna, saa, resident_junior | Foundational management, single-system, forgiving tempo |
| `intermediate` | srna, saa, resident_junior, resident_senior, crna, caa | Common crises with escalation decisions |
| `advanced` | resident_junior, resident_senior, crna, caa, attending | Rare/lethal events, procedural rescue, team leadership |

## The library at a glance

| Scenario | Domain | Tier | Core lesson |
| --- | --- | --- | --- |
| induction-hypotension | hemodynamics | beginner | Recognize and treat post-induction hypotension |
| laryngospasm-lma | airway | intermediate | CPAP → deepen → succinylcholine escalation |
| bradycardia-asystole | cardiac | intermediate | Remove the vagal stimulus; ACLS bradycardia → asystole |
| myocardial-ischemia | cardiac | advanced | Supply-vs-demand; rate control and perfusion pressure before nitrates |
| intraop-bronchospasm | respiratory | intermediate | Shark-fin capnograph; deepen, bronchodilate, avoid auto-PEEP |
| hypoxemia | respiratory | intermediate | Systematic hypoxemia drill; find and correct the mainstem migration |
| anaphylaxis | hypersensitivity | advanced | Early epinephrine, aggressive volume, tryptase follow-up |
| malignant-hyperthermia | temperature/metabolic | advanced | Trigger removal, dantrolene, hypermetabolic supportive care |
| last-nerve-block | toxicity | advanced | Lipid emulsion, modified ACLS for LAST |
| difficult-airway-cico | airway | advanced | Attempt discipline, declared CICO, scalpel cricothyroidotomy |
| postpartum-hemorrhage | hemorrhage | advanced | QBL over the cuff; uterotonics, TXA, massive transfusion |
| venous-air-embolism | embolic | advanced | The unexplained EtCO2 fall; stop entrainment, support the RV |

## The full catalog and coverage map

The master list of intraoperative crises the library aims to cover,
anchored to the Stanford *Emergency Manual* (~25 perioperative crises) and
the ABA MOCA scenario domains, with recognized extensions. **Tier A** =
Emergency Manual / MOCA core; **Tier B** = recognized extensions.

Catalog entries are names only. Per the source-verification rule
(`CLAUDE.md` invariant 7), a scenario authored from this list must be
verified against published guidelines or standard texts at authoring time,
with citations added to this file and the PR.

Conventions: scenario id = `<crisis-slug>[-<variant-qualifier>]`
(e.g. `pneumothorax-tension`, `anaphylaxis-rocuronium`); variants of one
crisis are separate whole scenarios sharing the slug prefix and
`topics[1]`. The ten shipped ids predate this convention and are
grandfathered unchanged.

| Domain | Crisis (slug) | Tier | Suggested difficulty | Status |
| --- | --- | --- | --- | --- |
| `airway` | laryngospasm | A | intermediate | ✓ shipped (`laryngospasm-lma`) |
| `airway` | cannot intubate, cannot oxygenate (`cico`) | A | advanced | ✓ shipped (`difficult-airway-cico`) |
| `airway` | difficult intubation, non-CICO (`difficult-intubation`) | A | intermediate | open |
| `airway` | aspiration of gastric contents (`aspiration`) | A | intermediate | open |
| `airway` | airway fire (`airway-fire`) | A | advanced | open |
| `airway` | ETT failure — obstruction/migration/cuff leak (`ett-failure`) | B | intermediate | open |
| `respiratory` | bronchospasm | A | intermediate | ✓ shipped (`intraop-bronchospasm`) |
| `respiratory` | unexplained hypoxemia (`hypoxemia`) | A | intermediate | ✓ shipped (`hypoxemia`) |
| `respiratory` | pneumothorax, incl. tension variant (`pneumothorax`) | A | advanced | open |
| `respiratory` | mainstem intubation (`mainstem-intubation`) | B | beginner | open |
| `respiratory` | hypoventilation / hypercapnia (`hypoventilation`) | B | beginner | open |
| `cardiac` | unstable bradycardia → asystole (`bradycardia`) | A | intermediate | ✓ shipped (`bradycardia-asystole`) |
| `cardiac` | myocardial ischemia (`myocardial-ischemia`) | A | advanced | ✓ shipped (`myocardial-ischemia`) |
| `cardiac` | VF / pulseless VT arrest (`vf-arrest`) | A | advanced | open |
| `cardiac` | PEA arrest (`pea-arrest`) | A | advanced | open |
| `cardiac` | unstable SVT (`unstable-svt`) | A | intermediate | open |
| `cardiac` | acute right-heart failure (`rv-failure`) | A | advanced | open |
| `cardiac` | oculocardiac reflex (`oculocardiac-reflex`) | B | beginner | open |
| `hemodynamics` | post-induction hypotension (`induction-hypotension`) | A | beginner | ✓ shipped |
| `hemodynamics` | refractory / undifferentiated hypotension (`refractory-hypotension`) | A | advanced | open |
| `hemodynamics` | hypertensive emergency (`hypertensive-emergency`) | B | intermediate | open |
| `hemodynamics` | autonomic hyperreflexia (`autonomic-hyperreflexia`) | B | intermediate | open |
| `hemodynamics` | vasoplegia / septic shock (`septic-shock`) | B | advanced | open |
| `hemorrhage` | postpartum hemorrhage | A | advanced | ✓ shipped (`postpartum-hemorrhage`) |
| `hemorrhage` | massive surgical/trauma hemorrhage + MTP (`massive-hemorrhage`) | A | advanced | open |
| `hemorrhage` | acute hemolytic transfusion reaction (`hemolytic-transfusion-reaction`) | A | advanced | open |
| `hemorrhage` | TRALI / TACO (`trali-taco`) | B | advanced | open |
| `embolic` | venous air embolism | A | advanced | ✓ shipped (`venous-air-embolism`) |
| `embolic` | intraoperative pulmonary thromboembolism (`pulmonary-embolism`) | A | advanced | open |
| `embolic` | amniotic fluid embolism (`amniotic-fluid-embolism`) | B | advanced | open |
| `embolic` | bone cement implantation syndrome (`bone-cement-syndrome`) | B | advanced | open |
| `hypersensitivity` | anaphylaxis | A | advanced | ✓ shipped (`anaphylaxis`; agent variants open) |
| `toxicity` | local anesthetic systemic toxicity (`last`) | A | advanced | ✓ shipped (`last-nerve-block`) |
| `toxicity` | opioid-induced ventilatory impairment (`oivi`) | B | intermediate | open |
| `toxicity` | residual neuromuscular blockade (`residual-nmb`) | B | intermediate | open |
| `toxicity` | methemoglobinemia | B | advanced | open |
| `temperature/metabolic` | malignant hyperthermia | A | advanced | ✓ shipped (`malignant-hyperthermia`) |
| `temperature/metabolic` | hyperkalemia | A | advanced | open |
| `temperature/metabolic` | hypoglycemia | B | intermediate | open |
| `temperature/metabolic` | TURP syndrome / acute hyponatremia (`turp-syndrome`) | B | advanced | open |
| `temperature/metabolic` | thyroid storm (`thyroid-storm`) | B | advanced | open |
| `temperature/metabolic` | severe hypothermia (`hypothermia`) | B | intermediate | open |
| `neuro` | high / total spinal (`high-spinal`) | A | advanced | open |
| `neuro` | delayed emergence (`delayed-emergence`) | A | intermediate | open |
| `neuro` | intraoperative seizure (`seizure`) | B | intermediate | open |
| `neuro` | intraoperative awareness (`awareness`) | B | intermediate | open |
| `equipment` | O₂ pipeline failure / crossover (`o2-pipeline-failure`) | A | advanced | open |
| `equipment` | ventilator failure / circuit disconnect (`ventilator-failure`) | A | intermediate | open |
| `equipment` | OR power failure (`power-failure`) | A | intermediate | open |
| `equipment` | OR fire — patient/drapes (`or-fire`) | A | advanced | open |
| `equipment` | infusion pump / line-swap error (`infusion-error`) | B | intermediate | open |

Coverage: 51 catalog entries — 12 shipped free (all Tier A), 19 open Tier A
gaps, 20 Tier B extensions. The maintainer's placement decision: these 12
ship free in this repo; the remaining open entries are delivered through
the hosted curated library (see `CLAUDE.md`, "Where features belong").

## Clinical sources by scenario

Per the project's source-verification rule (see `CLAUDE.md`), scenario
clinical content is authored against published guidance:

- **bradycardia-asystole** — AHA 2020 ACLS guidelines: adult bradycardia
  algorithm (atropine 1 mg IV q3–5 min, max 3 mg; pacing and/or
  epinephrine 2–10 mcg/min or dopamine 5–20 mcg/kg/min) and the
  non-shockable arrest pathway; Miller's Anesthesia on pneumoperitoneum
  vagal physiology.
- **intraop-bronchospasm** — Looseley, *Management of bronchospasm during
  general anaesthesia* (Anaesthesia Tutorial of the Week/e-SAFE, 2011);
  PMC3057257; BJA Education perioperative asthma reviews; GINA report
  (control criteria).
  *Machine readings (1.0.1).* Peak pressures 38, 44 and 50 cmH₂O are the
  scenario's own numbers, now drawn instead of reported. The plateau stays at
  16 through the spasm: a high peak with a normal plateau is the sign of
  airway resistance (StatPearls
  [NBK448186](https://www.ncbi.nlm.nih.gov/sites/books/NBK448186/)). Delivered
  tidal volume falls when the spasm is severe (Hodder et al., *CMAJ*
  2010;182:265, [PMC2826468](https://pmc.ncbi.nlm.nih.gov/articles/PMC2826468/);
  Garcia et al., *Cureus* 2022;14:e21521,
  [PMC8863117](https://pmc.ncbi.nlm.nih.gov/articles/PMC8863117/), where 400 mL
  set delivered 18 mL). Breath stacking raises the plateau to 28 — the value
  at the worst point in Leatherman & Ravenscraft, *Crit Care Med*
  1996;24:541 (PMID 8625647; 28 ± 2 with a peak of 76 ± 7) and under the limit
  of 30 in Gayen et al., *J Clin Med* 2024;13:859
  ([PMC10856115](https://pmc.ncbi.nlm.nih.gov/articles/PMC10856115/)), which
  also gives the disconnection (a 30–60 s apnoea trial) for the hypotension.
  Chosen, not sourced: the size of the tidal-volume fall (510 → 200 mL, enough
  to trip the low-minute-volume alarm) and the steps back down with treatment
  (peak 44, 38, 30, 24, then 18; volume 300, 400, then 510). No source gave
  peak pressures for intraoperative bronchospasm; Leatherman's intensive-care
  series (53 ± 6 after improvement, from 76) shows only that the peak falls
  while staying raised. The disconnection itself (pressure and volume at
  zero) is not scripted — an effect cannot restore "whatever the readings
  were" — so faculty zero the readings by hand if they want it shown.
- **difficult-airway-cico** — Difficult Airway Society 2025 guidelines for
  management of unanticipated difficult tracheal intubation in adults
  (*Br J Anaesth* 2026;136:283–307); 2022 ASA Practice Guidelines for
  Management of the Difficult Airway; DAS 2015 (Frerk et al.).
- **postpartum-hemorrhage** — ACOG Practice Bulletin No. 183 (uterotonic
  sequence and doses); WOMAN trial (*Lancet* 2017, TXA within 3 h);
  SOAP consensus statement and CMQCC obstetric hemorrhage toolkit (QBL,
  fibrinogen >200 mg/dL, massive transfusion practice). *1.0.1:* the
  "send serial labs" action gained a prepared CBC and coagulation panel for
  the student display's Extras screen (Hb 7.9 g/dL, Hct 24%, platelets
  132 ×10⁹/L, INR 1.3, fibrinogen 195 mg/dL). The values are the
  facilitator-verbalized labs of the SOAP Simulation Patient Design
  *Postpartum Hemorrhage in L&D* (Thenuwara K; eds. Zambare S, Abir G;
  August 2021; [OpenAnesthesia](https://openanesthesia.org/wp-content/uploads/2024/07/09/SIMOM-24-PPH2.pdf)),
  given there after a QBL of 2200 mL once massive transfusion is running —
  the same point in the hemorrhage as this case's resuscitation phase,
  though that case's source is a cervical laceration rather than atony.
  Faculty send the panel from the run screen's Results tab when learners
  send labs; no event releases it, because drawing labs is the learners'
  action, not a scripted change. Each low/high mark is set against
  MedlinePlus adult reference ranges:
  [CBC](https://medlineplus.gov/ency/article/003642.htm) (female
  hemoglobin 12–16 g/dL, hematocrit 36–48%),
  [platelets](https://medlineplus.gov/ency/article/003647.htm) (150–400
  ×10⁹/L), [PT/INR](https://medlineplus.gov/ency/article/003652.htm)
  (INR 0.8–1.1) and [fibrinogen](https://medlineplus.gov/ency/article/003650.htm)
  (200–400 mg/dL). These are nonpregnant ranges; fibrinogen rises in late
  pregnancy, so 195 mg/dL is further below this patient's own baseline than
  the mark shows, and it sits under the case's 200 mg/dL treatment target.
  No value is marked critical: critical limits vary by laboratory. Ionized
  calcium, lactate, aPTT and a blood gas are not prepared — no source
  found gives values for them in a comparable case — so faculty who want
  them type them in the Results tab during the session.
- **venous-air-embolism** — Mirski et al., *Diagnosis and treatment of
  vascular air embolism*, Anesthesiology 2007;106:164–77; OpenAnesthesia
  and StatPearls VAE summaries; AHA 2020 ACLS for the PEA arm.
- **myocardial-ischemia** — Stanford Anesthesia Cognitive Aid Group,
  *Emergency Manual* (Myocardial Ischemia event: oxygen, rate control,
  coronary perfusion pressure, nitroglycerin); ACC/AHA perioperative
  cardiovascular management guidance and ACC/AHA ACS guidelines
  (nitroglycerin start 5–10 mcg/min, avoid if hypotensive; aspirin
  162–325 mg); esmolol 0.5 mg/kg IV over 1 min then 50–300 mcg/kg/min
  (StatPearls; intraoperative bolus-esmolol studies); AHA 2020 ACLS for the
  ventricular-fibrillation arm (defibrillate 120–200 J biphasic,
  epinephrine 1 mg q3–5 min, amiodarone 300 mg then 150 mg). ST levels
  drawn on the monitor, the same in leads II and V5 as the scenario's
  narration has it ("lead II and V5 now show 2 mm"): 2 mm then 3 mm of horizontal depression and a
  return to baseline are the scenario's own authored values, above the
  ≥1 mm horizontal-depression criterion of London et al. (*Anesthesiology*
  1988;69:232–41). No published definition was found for *improvement* of
  demand-ischemia ST depression, so the two "improving" events use chosen
  values: 1.5 mm after return of circulation (half the peak — inside the
  30–70% "partial resolution" band Schröder et al., *J Am Coll Cardiol*
  1994;24:384–91, defined for ST elevation after thrombolysis) and 1 mm
  after nitroglycerin (London's threshold: improved, not resolved).
  *1.0.4:* the scenario's sentences now agree with the monitor. Four event
  descriptions, one line of the expected progression and one common error
  still had faculty reporting the ST change, from before the monitor drew
  it. The monitor draws and prints it and has no ST alarm, so nobody
  announces it. The one thing faculty still say is that the PVCs are
  multiform, because the monitor draws them all alike. No ST level and no
  effect changed.
- **hypoxemia** — Stanford *Emergency Manual* (Hypoxemia event: 100% O2 at
  10–15 L/min, hand-ventilate, exclude gas analyzer/circuit/probe,
  auscultate and suction the ETT, differential of mainstem intubation /
  plug / aspiration / pneumothorax); BJA Education / ATOTW reviews of
  intraoperative hypoxemia; literature on endotracheal tube migration in
  Trendelenburg with pneumoperitoneum (cephalad carinal shift of ~1–2 cm,
  tube tip should sit 2.5–4 cm above the carina).
  *Machine readings (1.0.1).* Insufflation raises peak pressure by 6 and
  plateau by 7 cmH₂O (to 24 and 23): Suh et al., *Korean J Anesthesiol*
  2010;59:329 ([PMC2998653](https://pmc.ncbi.nlm.nih.gov/articles/PMC2998653/)),
  12 mmHg, where head-down tilt added nothing further. The scenario says
  pressures "rise a little"; at 15 mmHg with 30° tilt Park et al., *J Clin
  Med* 2019;8:2032
  ([PMC6947332](https://pmc.ncbi.nlm.nih.gov/articles/PMC6947332/)) measured
  far more (peak 13.6 → 32.8), returning to 18.4 and 15.8 after desufflation —
  the basis for the readings going back to 18 and 16 when the surgeon
  desufflates. Peak 34 with the tube in the right main bronchus is the
  scenario's own number. The plateau rises with it because ventilating one
  lung lowers compliance: Szegedi et al., *Anesth Analg* 1997;84:1034 (PMID
  9141927) found peak up 55% and plateau up 42% on going from two lungs to
  one. Peak 24 → 34 is a 42% rise, so the plateau is set to rise in the same
  proportion to Szegedi's (about three quarters as much): 23 → 30. No source
  measured a mainstem intubation directly. When the team turns the oxygen up
  (the scenario's own step) the flowmeters go to oxygen 10 L/min with the air
  off, and inspired oxygen climbs to about 95% over three minutes (see
  "Fresh gas" under the monitor's sources); at the end the flows return to
  the starting ones and it drifts back towards 50% ("a reduced FiO₂").
For the five scenarios below — the ones that arrived with the repository's
first commit — the sources were read in November 2026 and every dose,
threshold and sequence in the scenario checked against them. Each entry ends
by saying what was corrected and what remains the scenario's own choice.

- **anaphylaxis** — ANZAAG–ANZCA *Perioperative Anaphylaxis Management
  Guidelines* (version of November 2022; the adult immediate, refractory and
  post-crisis cards and the
  [background paper](https://www.anzca.edu.au/resources/professional-documents/endorsed-guidelines/anaphylaxis-guideline-bp-2022.pdf),
  anzca.edu.au):
  epinephrine 50–100 mcg IV for a life-threatening reaction, repeated every
  1–2 min and raised if there is no response, an infusion after three
  boluses, 1 mg with CPR in arrest; vasopressin 1–2 unit boluses; glucagon
  when beta-blocked; triggers removed; minimal volatile; tryptase at 1 h, 4 h
  and after 24 h; steroids only once stable and no IV antihistamine; 35–70%
  of blood volume extravasating in 10–15 min; hypotension the first feature
  in 46%. Stanford *Emergency Manual* v4 (Anaphylaxis event: epinephrine
  10–100 mcg IV raised every 2 min, an early infusion, volatile off while
  hypotensive, ICU for 12–24 h after a severe reaction). NAP6, Harper et al.,
  *Br J Anaesth* 2018;121:172–188 (rash hidden under drapes or delayed;
  epinephrine given late or not at all in a fifth of cases); Association of
  Anaesthetists *Quick Reference Handbook* 3-1 (2023; crystalloid 20 mL/kg,
  repeated).
  Chosen, or differing from the sources: albuterol "8–10 puffs" is in none of
  them (Stanford 4–8, ANZAAG 12). The infusion range 2–10 mcg/min starts
  where the guidelines do but stops lower (ANZAAG 3–40 mcg/min; Stanford
  0.02–0.3 mcg/kg/min, about 1.4–21 mcg/min at 70 kg). Latex is listed among
  the commonest triggers as older series had it; NAP6 found none, and ANZAAG
  names muscle relaxants and antibiotics, with chlorhexidine rising. Every
  vital-sign value and time course is the scenario's own.
  *1.0.1:* two prepared tryptase results for the student display's Extras
  screen, both taken from a published cefazolin case: Hemati K, Gierat S,
  Roll GR, Barreto Chang OL, *A case report: anaphylaxis to cefazolin during
  renal transplant surgery*, *Allergy Asthma Clin Immunol* 2021;17:54
  ([PMC8164485](https://pmc.ncbi.nlm.nih.gov/articles/PMC8164485/)). The
  acute value, 51.8 µg/L, was sent once that patient was stable. The
  follow-up value, 5.5 µg/L, was drawn one month later. Both are marked
  against the case's printed reference (below 11 µg/L). The follow-up
  sample stands in for this scenario's 24-hour baseline: the background
  paper (§5.10.4) says the return to baseline can be measured 24 hours
  after the reaction, and recommends sampling as soon as possible after
  onset and again at 1 hour, 4 hours and after 24 hours. No source found
  gives values at those exact times. Real tryptase
  results come back after the case, so faculty send them from the run
  screen's Results tab rather than by an event: the acute one once
  learners send tryptase, the follow-up one in the debrief.
- **malignant-hyperthermia** — MHAUS, *Emergency Treatment for an Acute MH
  Event* ([mhaus.org](https://www.mhaus.org/healthcare-professionals/managing-a-crisis/)):
  halt surgery and stop triggers; hyperventilate with 100% O₂ at 10 L/min;
  charcoal filters on both limbs; dantrolene 2.5 mg/kg rapidly, repeated
  until EtCO₂, rigidity and heart rate respond (20 mg vial in 60 mL sterile
  water, or 250 mg Ryanodex in 5 mL); cool above 39 °C, or lower if rising
  rapidly, and stop below 38 °C; for hyperkalemia calcium chloride 10 mg/kg
  or gluconate 10–50 mg/kg, bicarbonate, and 10 units of regular insulin with
  50 mL of 50% dextrose; no calcium channel blockers; urine output above
  1 mL/kg/h; at least 24 h in recovery or ICU; hotline 800-644-9737. MHAUS
  recommendation on [dantrolene after an MH event](https://www.mhaus.org/healthcare-professionals/mhaus-recommendations/dantrolene-administration-after-an-mh-event/)
  (1 mg/kg every 4–6 h for at least 24 h; recrudescence in 20% — Burkman et
  al., *Anesthesiology* 2007;106:901–6). European Malignant Hyperthermia
  Group, Glahn et al., *Br J Anaesth* 2010;105:417–20 and the
  [2024 revision](https://www.emhg.org/recommendations-1/2024/11/4/recognising-and-managing-a-malignant-hyperthermia-crisis-v2024):
  minute volume 2–3 times normal, no time spent changing the circuit or
  machine, the differential diagnosis, and (2010) urine output above
  2 mL/kg/h.
  Association of Anaesthetists, Hopkins et al., *Anaesthesia* 2021;76:655–664:
  EtCO₂ that ventilation cannot control, re-dosing every 5 min. Rosenberg et
  al., *Orphanet J Rare Dis* 2015;10:93
  ([PMC4524368](https://pmc.ncbi.nlm.nih.gov/articles/PMC4524368/)):
  genetics, testing, amiodarone or lidocaine for dysrhythmias.
  *Corrected in 1.0.1, to MHAUS:* dextrose with the insulin was 50 g (50 mL of
  50% is 25 g); cooling started "above 38.5" (38.5 °C is where the European
  group stops cooling — no source starts there); the charcoal-filter step
  offered changing the machine or circuit instead (the European guideline
  says not to); recrudescence was "roughly a quarter" (20%).
  Chosen, or differing: "repeat every 5–10 minutes up to about 10 mg/kg"
  joins the Association's 5 min and the European 10 min — MHAUS gives no
  interval, and all three say 10 mg/kg may be exceeded, with the diagnosis
  reconsidered. "Hyperthermia is a late sign" follows the European list of
  later signs; MHAUS and Larach et al. (*Anesth Analg* 2010;110:498–507:
  among the first three signs in 63.5%) say it can come early. Dantrolene
  continued after the crisis is MHAUS practice that the Association of
  Anaesthetists advises against. Calcium gluconate 30 mg/kg is a point inside
  the MHAUS range. The blood-gas results (pH 7.06, PaCO₂ 78, lactate 7.1,
  K⁺ 6.4 then 6.9), the temperature course (to 39.8 °C at about 0.5 °C every
  few minutes; Rosenberg gives up to 1–2 °C every five) and the vital signs
  are the scenario's own. *1.0.2:* the blood gas became a prepared result
  for the student display's Extras screen, with its values unchanged. Each
  value's low/high mark is set against MedlinePlus adult reference ranges:
  [blood gases](https://medlineplus.gov/ency/article/003855.htm) (pH
  7.38–7.42, PaCO₂ 38–42, PaO₂ 75–100 mmHg, HCO₃⁻ 22–28 mmol/L),
  [potassium](https://medlineplus.gov/ency/article/003484.htm) (3.7–5.2
  mmol/L) and [lactate](https://medlineplus.gov/ency/article/003507.htm)
  (0.5–2.2 mmol/L). PaO₂ 141 is marked high against the room-air range,
  as expected on 100% O₂. No value is marked critical: critical limits
  vary by laboratory.
- **last-nerve-block** — ASRA *Local Anesthetic Systemic Toxicity Checklist*,
  2020 version ([asra.com](https://asra.com/docs/default-source/guidelines-articles/local-anesthetic-systemic-toxicity-rgb.pdf)):
  under 70 kg, 20% lipid emulsion 1.5 mL/kg over 2–3 min then
  0.25 mL/kg/min; repeat the bolus and double the infusion if still
  unstable; continue at least 15 min once stable; maximum 12 mL/kg;
  benzodiazepine for seizures; epinephrine 1 mcg/kg or less; no vasopressin,
  calcium channel blockers, beta-blockers or local anesthetics; observe 2 h
  after a seizure and 4–6 h after cardiovascular instability. Third ASRA
  Practice Advisory, Neal et al., *Reg Anesth Pain Med* 2018;43:113–123:
  the prodrome and its timing, risk factors (age over 60, low muscle mass,
  cardiac disease), injection in 3–5 mL increments with aspiration,
  propofol avoided once the circulation is compromised, amiodarone preferred
  and lidocaine not recommended, early notice to a cardiopulmonary bypass
  centre, and hypoxia, hypercapnia and acidosis making toxicity worse.
  Association of Anaesthetists safety guideline (2010) and *Quick Reference
  Handbook* 3-10 (2023): stop injecting, 100% oxygen, at most two repeat
  boluses, recovery that may take over an hour. El-Boghdadly et al., *Local
  Reg Anesth* 2018;11:35–44
  ([PMC6087022](https://pmc.ncbi.nlm.nih.gov/articles/PMC6087022/)):
  ropivacaine 3 mg/kg, registry reporting. Ropivacaine prescribing
  information (brachial plexus block with 0.5%: 175–250 mg).
  *Corrected in 1.0.1:* the lipid infusion ran "at least 10 minutes" past
  recovery, the 2017 advisory's figure; the 2020 checklist says 15.
  Chosen, or differing: midazolam 2 mg — no source gives a benzodiazepine
  dose. "ECMO" beside bypass is the scenario's addition; the sources name
  cardiopulmonary bypass. "Less cardiotoxic than bupivacaine" is the
  prescribing information's position; the 2017 advisory holds that
  ropivacaine in equipotent doses is likely similar. The "lipid sink" is the
  older account — the advisory describes a shuttle with a direct cardiotonic
  effect. The dose (150 mg, 2.6 mg/kg) is within labelled limits by design.
  The minute-by-minute course and the vital signs are the scenario's own.
- **laryngospasm-lma** — Gavel & Walker, *Laryngospasm in anaesthesia*
  (*Contin Educ Anaesth Crit Care Pain* 2014;14:47–51): risk factors (light
  anesthesia, secretions, airway instrumentation, an LMA, smoking, a
  respiratory infection in the last 6 weeks), the first-line sequence (remove
  the stimulus, clear the airway, jaw thrust, CPAP with 100% oxygen by tight
  mask, no forceful inflation that fills the stomach), propofol in 0.5 mg/kg
  increments, succinylcholine 0.1–2 mg/kg IV or 4 mg/kg IM, atropine kept
  ready. Visvanathan et al., *Crisis management during anaesthesia:
  laryngospasm* (*Qual Saf Health Care* 2005;14:e3,
  [PMC1744026](https://pmc.ncbi.nlm.nih.gov/articles/PMC1744026/)):
  succinylcholine 0.5 mg/kg IV to relieve the spasm and 1–1.5 mg/kg to
  intubate, 4 mg/kg IM with no IV, atropine, the check for post-obstructive
  edema. Association of Anaesthetists *Quick Reference Handbook* 3-6,
  *Laryngospasm and stridor* (2018). Hampson-Evans et al., *Paediatr Anaesth*
  2008;18:303–7: partial against complete spasm, and Larson's point (Larson's
  own letter, *Anesthesiology* 1998;89:1293–4, could not be obtained and is
  cited as these reviews quote it; Gavel & Walker class the manoeuvre as
  anecdotal). Negative pressure pulmonary edema: Bhaskar & Fraser, *Saudi J
  Anaesth* 2011;5:308–13
  ([PMC3168351](https://pmc.ncbi.nlm.nih.gov/articles/PMC3168351/); usually
  within an hour, sometimes delayed by hours; observe for 2–12 h) and Lemyze
  & Mallat, *Intensive Care Med* 2014;40:1140–3 (oxygen and positive
  pressure).
  Chosen, or differing: CPAP "15–20 cmH₂O" — no source read gives a pressure.
  Propofol 0.5–1 mg/kg — the upper figure is two of Gavel's increments and
  above the Handbook's 0.25–0.5 mg/kg. The Handbook says to remove airway
  devices, where the scenario counts removing the LMA at a light plane as an
  error (Gavel: take a supraglottic airway out deep or fully awake, not in
  between). 4 mg/kg IM is 304 mg for this patient, over Gavel's suggested
  200 mg maximum. The infection evidence is from children, and the largest
  cohort (von Ungern-Sternberg et al., *Lancet* 2010;376:773–83) found the
  excess risk with symptoms present or within 2 weeks. The fall in SpO₂ (to
  76% over two minutes) and the heart rate in the 40s are the scenario's own.
- **induction-hypotension** — Perioperative Quality Initiative consensus,
  Sessler et al., *Br J Anaesth* 2019;122:563–574 (mean pressure below
  60–70 mmHg is associated with myocardial injury, kidney injury and death,
  by severity and duration) and Salmasi et al., *Anesthesiology*
  2017;126:47–65 (the 65 mmHg threshold; longer exposure, higher odds) —
  both read as abstracts. Predictors: Reich et al., *Anesth Analg*
  2005;101:622–8 (age 50 or over, ASA III–V, propofol, more fentanyl) and
  Südfeld et al., *Br J Anaesth* 2017;119:57–64 (age, lower pre-induction
  pressure), abstracts; Kouz et al., *Indian J Anaesth* 2020;64:90–96
  ([PMC7017666](https://pmc.ncbi.nlm.nih.gov/articles/PMC7017666/); ACE
  inhibitors and ARBs predispose; a third of episodes fall between induction
  and incision). ACE inhibitors: the Stop-or-Not trial, Legrand et al., *JAMA*
  2024;332:970–978
  ([PMC11365013](https://pmc.ncbi.nlm.nih.gov/articles/PMC11365013/);
  hypotension during surgery in 54% when continued against 41% when stopped,
  with no difference in complications); Hollmann et al., *Anesth Analg*
  2018;127:678–687 (abstract); Lonjaret et al., *Integr Blood Press Control*
  2014;7:49–59 ([PMC4178624](https://pmc.ncbi.nlm.nih.gov/articles/PMC4178624/);
  mechanism, hypotension that resists ephedrine and phenylephrine). Drug
  labels on DailyMed: propofol (Diprivan: 2–2.5 mg/kg under 65 and ASA I–II;
  about 1–1.5 mg/kg and no rapid bolus in elderly or ASA III–IV patients),
  phenylephrine (Biorphen: 40–100 mcg bolus, repeated every 1–2 min; reflex
  bradycardia), ephedrine (Akovaz: 5–10 mg bolus, to 50 mg; raises heart
  rate), sevoflurane (Ultane: dose-dependent fall in pressure, corrected by
  lowering the concentration). Association of Anaesthetists *Quick Reference
  Handbook* 2-4, *Hypotension* (fluid bolus 250 mL; the differential).
  Preoxygenation: Difficult Airway Society 2015, Frerk et al., *Br J Anaesth*
  2015;115:827–48 ([PMC4650961](https://pmc.ncbi.nlm.nih.gov/articles/PMC4650961/);
  end-tidal oxygen fraction 0.87–0.9); Nimmagadda et al., *Anesth Analg*
  2017;124:507–517 (end-tidal oxygen 90%) and Baraka et al., *Anesthesiology*
  1999;91:612–6 (3 min of tidal breathing or 8 deep breaths in 60 s), both
  abstracts.
  *Corrected in 1.0.1:* the preoxygenation target was end-tidal oxygen above
  80%; every source read gives about 90%.
  Chosen, or differing: the scripted induction dose of 1.5–2 mg/kg sits
  between the label's two ranges. "Some centers hold them the morning of
  surgery" is practice the trials tested; the 2024 AHA/ACC perioperative
  guideline is reported to say that omission 24 hours before surgery "may be
  beneficial" (class 2b) — its own text could not be opened, so it is not
  cited as read. Chronic hypertension as a risk factor is weaker than the
  scenario implies: Reich and Südfeld found a *lower* starting pressure
  predicted hypotension. Phenylephrine with an adequate heart rate and
  ephedrine with a slow one follows from the labels' pharmacology; no source
  read states it as a rule. A 1–2 minute cuff cycle and the 500 mL upper
  fluid volume have no source (standards say at least every 5 minutes, more
  often when unstable). The fall to 72/40 three minutes after induction — a
  drop of about half in mean pressure, larger than the cohorts' averages —
  is the scenario's own.

**Wording only, December 2026.** Eight scenarios went up one patch version
for changes to their text alone: anaphylaxis 1.0.2, bradycardia and asystole
1.0.1, the difficult airway 1.0.1, bronchospasm 1.0.2, laryngospasm 1.0.1,
myocardial ischemia 1.0.4, postpartum hemorrhage 1.0.2 and venous air
embolism 1.0.1. Learners can read a patient block (the pre-brief prints
it), so it now says only what a chart would. A remark written for faculty
moved, in its own words, to the setup notes or to the event it belongs to;
"at scenario start" came out where the setup notes already said it. In the
venous air embolism scenario a quoted excuse had the wrong pronoun. No
dose, figure, sequence or effect changed, so no source is added. A test
(`src/lib/engine/schema.test.ts`) refuses a built-in patient block that
names the scenario, the learners or the faculty.

## Clinical sources for a scenario's rules

A scenario can ship with rules (`src/lib/rules/cases/`): what counts as each
of its expected actions, and what sets off each of its events, when the
faculty controller is run with the case's rules on. The rule for this
content is stricter than for a scenario. **Every number is the scenario's
own reviewed text or a published source's.** Where the simulation would
need a number no source gives (how far the pressure moves for half a dose,
how long to wait before prompting a learner), the behaviour is left out
and stays the instructor's to fire or mark by hand.

### Rules for induction hypotension (`induction-hypotension`, rules 1.0.0)

The scenario is unchanged: every event the rules fire is one of its own,
with its own numbers.

| What the rules do | The number | Where it comes from |
|---|---|---|
| "Low" pressure: opens recognising, treating and reducing the volatile agent | mean pressure under 65 mmHg | The scenario: "Reassess after each intervention and confirm MAP > 65 before proceeding" |
| Reduced induction dose marked done | propofol 1 to 1.5 mg/kg in total, with the volatile agent started | The scenario: "about 1-1.5 mg/kg" |
| Induction dose marked incorrect | propofol 2 mg/kg or more | The scenario's common errors: "a full 2 mg/kg propofol push" |
| Induction dose between 1.5 and 2 mg/kg | not marked | No source: left to the instructor |
| Vasopressor marked done | phenylephrine or ephedrine, any dose, once the pressure is low | The scenario's action; the mark does not look at the dose |
| Phenylephrine response (the scenario's event) | 100 mcg in total, given while the pressure is low | The scenario: "phenylephrine 100 mcg IV" |
| Phenylephrine under 100 mcg in total | nothing happens | No source gives a response to a smaller dose |
| Ephedrine response (the scenario's event) | 5 mg in total, given while the pressure is low | The scenario: "ephedrine 5-10 mg IV" |
| A log line past the ephedrine total | more than 50 mg in total | Ephedrine sulfate injection labels, section 2.2: additional boluses as needed, "not to exceed a total dosage of 50 mg" (Fresenius Kabi, [DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=5ecd9746-25c7-4bd4-9503-eb97e7db5aa5); EMERPHED, Nexus, [DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=e1323592-dc57-4c9d-b84d-442648a7b114)) |
| Fluid bolus marked done | 250 mL or more in total | The scenario: "250-500 mL" |
| Fluid bolus response (the scenario's event) | one bolus of 250 mL or more, given while the pressure is low | The scenario: "250-500 mL" |
| A treatment given while the pressure is not low | recorded and marked; no response | The scenario writes each response as where a low pressure goes (98/56, 100/58, 94/54, 88/50). Fired on a normal pressure it would lower it |
| Shortened cuff cycle marked done | 60 to 120 seconds | The scenario: "Shorten the NIBP cycle (1-2 min)" |
| The fall in pressure | at 180 seconds, and not before propofol is given | The scenario's own time for the event |
| Hemodynamics stabilize | when the last of a vasopressor, the fluid and a reduction of the volatile agent is done, by something done after the fall has come | The scenario: "With vasopressor support, fluid, and an adjusted anesthetic" |
| A differential marked done | two different causes from the scenario's six | The scenario lists the six; two is the least that is a differential |

Left out on purpose, because no source gives the number: a partial
response to a small dose, an excess response to a large one, a deeper fall
after a full induction dose, any rule that makes an untreated or
mistreated patient worse (the scenario's "Hypotension worsens" stays the
instructor's to fire), and every prompt to the learner.

There is no upper limit on phenylephrine. The current label (BIORPHEN,
section 2.2, revised 2/2026,
[DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=2f715e4e-b269-b935-d2c9-003cb29770be))
gives an initial bolus of 40 mcg to 100 mcg and additional boluses of up
to 200 mcg every 1 to 2 minutes: 200 mcg is the most for one further
bolus, not a total.

What a learner station is given for this case (`cases/library.json`):

| Item | The number | Where it comes from |
|---|---|---|
| Propofol syringe | 10 mg/mL | DIPRIVAN (propofol) injectable emulsion, Description ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=5cec3b97-5183-4a9d-accd-21e76c99d3dd)) |
| Fentanyl syringe | 50 mcg/mL | Fentanyl citrate injection, USP, section 3 (Hikma, [DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=ce5db1c2-feb1-4ad2-847a-d02e865bd47e)) |
| Rocuronium syringe | 10 mg/mL | Rocuronium bromide injection, Dosage forms and strengths (Hikma, [DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=d3a172a5-01ab-47d8-92ac-a8539b1d4dc4)) |
| Phenylephrine syringe | 100 mcg/mL | The scenario's setup ("phenylephrine 100 mcg/mL"); supplied ready to use at that strength (BIORPHEN, section 3) |
| Ephedrine syringe | 5 mg/mL | The scenario's setup ("ephedrine 5 mg/mL"); supplied ready to use at that strength (EMERPHED, section 3) |
| Propofol syringe size | 20 mL | A volume the label supplies it in: a 20 mL single-dose vial (DIPRIVAN, section 16, [DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=e3105799-a4b6-f3f4-e6e2-b2b29bbdb538)). It holds the scenario's 2 mg/kg for its 82 kg patient (164 mg) |
| Fentanyl syringe size | 5 mL | A volume the label supplies it in: 5 mL single-dose vials (Hikma, How supplied, the label above). It holds the scenario's 2 mcg/kg (164 mcg) |
| Rocuronium syringe size | 10 mL | A volume the label supplies it in: 10 mL multiple-dose vials of 100 mg (Hikma, section 16, the label above) |
| Phenylephrine syringe size | 10 mL | A volume it is supplied ready to use in at 100 mcg/mL: 1,000 mcg in 10 mL (IMMPHENTIV, section 16, [DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=e1a7ab4b-0afe-4463-a039-5be0323cf2f7)). BIORPHEN at the same strength is 5 mL |
| Ephedrine syringe size | 10 mL | A volume it is supplied ready to use in at 5 mg/mL: 50 mg in 10 mL (EMERPHED, section 16, [DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=e1323592-dc57-4c9d-b84d-442648a7b114)) |
| Dose one tap away: phenylephrine | 100 mcg | The scenario |
| Doses one tap away: ephedrine | 5 and 10 mg | The scenario |
| Volumes one tap away: lactated Ringer's | 250 and 500 mL | The scenario |
| Doses one tap away: propofol, fentanyl, rocuronium | none | The scenario gives these per kilogram or not at all |
| Flowmeters | 0 to 15 L/min | The engine's own range for the fresh gas flows |
| Sevoflurane dial | 0 to 8 % | A sevoflurane vaporizer's range, as the engine notes |
| Cuff interval | 30 to 300 seconds | The runtime's shortest cycle; the five minutes the scenario sets at the start |

Fentanyl and rocuronium are on the tray because the scenario prepares
them; it has no event for either, so giving one is recorded and changes
nothing. The amount one press of a stepper changes (half or one
millilitre of a syringe, half a litre a minute) is the control's, not a
dose. A syringe label's colour follows its drug's class in a published
table, and the colour on the screen is the app's own choice for that
class: see "Label colours" under the standard tray, below.

A syringe's size is the length of the barrel a learner station draws. It
is not a dose and it is not a limit: an amount that does not fit is drawn
in a second barrel. Each size above is a volume the drug is supplied in;
which of a label's volumes a syringe is drawn as is a choice.

## Clinical sources for the standard tray

The library (`src/lib/rules/cases/library.json`) holds a **standard
tray**: five shelves of items a case can `use`, the same for any case.
They are Standard, Emergency, Other, Fluids and Pumps, and
docs/scenario.schema.md says how a case uses them. An item of the tray is
a name, a strength as supplied where a source gives one, a route where
one is written, and a label: the label's colour,
the class that colour stands for, and on seven syringes a marking. It has
nothing else. None has a rule, an effect or a mark: what a drug does in a
case, and what counts, is for that case's rules to say. None of the items
this tray added has a dose one tap away, and on the tray's shelves no
item has one: each shelf is written `manualOnly`, so every amount is set
by hand. No bundled scenario has the tray.

The rule for its numbers is the rule for a scenario's rules, read
narrowly. **A strength, a container's size, a route and an infusion's
range come only from a US label opened on DailyMed or from a bundled
scenario's own reviewed text.** A figure got by arithmetic is not shown as
a strength. An attribute no such source gives is left off, and listed
below. Every label here was opened in December 2026.

| Item | The number | Where it comes from |
|---|---|---|
| Midazolam syringe | 1 mg/mL | Midazolam Injection, USP, Fresenius Kabi ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=1cc9ba6e-fa1b-405e-9de8-720c567b2a73)). How supplied: 2 mg in 2 mL (1 mg/mL) |
| Midazolam syringe size | 2 mL | A volume the label above supplies it in. How supplied: a 2 mL single-dose prefilled syringe |
| Lidocaine 2% syringe | 20 mg/mL | Lidocaine Hydrochloride Injection, USP, Hospira ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=ad1ef0a8-88db-4648-c098-d009eaeb4e5b)). How supplied: 2%, 100 mg in 5 mL (20 mg/mL) |
| Lidocaine 2% syringe size | 5 mL | A volume the label above supplies it in. How supplied: a 5 mL single-dose syringe |
| Succinylcholine syringe | 20 mg/mL | Succinylcholine Chloride Injection, USP, Baxter ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=30f58922-3c74-4813-ace0-fcd2024acd09)). Section 3: 200 mg in 10 mL (20 mg/mL). The bundled laryngospasm scenario prepares the same strength |
| Succinylcholine syringe size | 10 mL | A volume the label above supplies it in. Section 16: a 10 mL single-dose prefilled syringe (a 5 mL one is also listed) |
| Epinephrine 10 mcg/mL syringe | 10 mcg/mL | The bundled anaphylaxis, bradycardia, bronchospasm and venous air embolism scenarios: "epinephrine 10 mcg/mL and 100 mcg/mL dilutions". A dilution drawn up by hand: no label is cited |
| Epinephrine 10 mcg/mL syringe size | none | No source says what volume the dilution is drawn up in |
| Epinephrine 100 mcg/mL syringe | 100 mcg/mL | The bundled anaphylaxis, bradycardia, bronchospasm and venous air embolism scenarios: "epinephrine 10 mcg/mL and 100 mcg/mL dilutions". It is the strength of the 10 mL prefilled syringe, 1 mg in 10 mL, which its label writes as 0.1 mg/mL (Epinephrine Injection USP, 1 mg/10 mL, International Medication Systems, section 3, [DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=f2b5f15b-8541-466a-a27a-ee57bc4aac67)) |
| Epinephrine 100 mcg/mL syringe size | 10 mL | A volume the label above supplies it in. Section 3: a 10 mL single-dose prefilled syringe |
| Norepinephrine infusion dial | 0 to 12 mcg/min | LEVOPHED (norepinephrine bitartrate) injection, Hospira ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=2c7dd2b0-cc10-4db6-bf56-6eb154ebeb10)). Section 2.2: the starting range, 8 to 12 mcg per minute. The label gives no maximum, so the dial stops at the top of the range it does state |
| Vasopressin syringe | 1 unit/mL | The bundled anaphylaxis scenario: "vasopressin 1 unit/mL". The label has the same strength as its dilution for infusion and as a premixed 50 mL vial (VASOSTRICT, Par, sections 2.1 and 3, [DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=b1147beb-743e-4c62-8927-91192447f8b8)) |
| Vasopressin syringe size | none | The scenario does not say what volume the syringe is drawn up in |
| Atropine syringe | 0.4 mg/mL | The bundled bradycardia and laryngospasm scenarios: "atropine 0.4 mg/mL". The label supplies the same strength (Atropine Sulfate Injection, USP, Hikma, section 3, [DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=a66eecf9-2d8b-4e2d-8a05-d718dcbc3542)) |
| Atropine syringe size | none | The scenarios do not say what volume the syringe is drawn up in |
| Glycopyrrolate syringe | 0.2 mg/mL | Glycopyrrolate Injection, USP, Fresenius Kabi ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=88d3e865-8dca-4c89-b6f7-a34c481f75b9)). How supplied: 0.4 mg in 2 mL (0.2 mg/mL) |
| Glycopyrrolate syringe size | 2 mL | A volume the label above supplies it in. How supplied: a 2 mL prefilled syringe (a 1 mL one is also listed) |
| Calcium chloride 10% syringe | 100 mg/mL | 10% Calcium Chloride Injection, USP, Hospira ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=c4c65e48-85f8-4dcf-6281-06e40959cc79)). Section 3: 10%, 1,000 mg in 10 mL (100 mg/mL) |
| Calcium chloride 10% syringe size | 10 mL | A volume the label above supplies it in. Section 16: a 10 mL syringe |
| Sodium bicarbonate 8.4% | 50 mEq/50 mL (1 mEq/mL), counted in mL | Sodium Bicarbonate Injection USP, 8.4%, Hospira ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=8664c7ce-707b-4c6c-9ce4-7160b5f877f8)). Vial label: 8.4%, 50 mEq/50 mL (1 mEq/mL). Counted in millilitres of that solution: the case format has no mEq |
| Amiodarone syringe | 50 mg/mL | Amiodarone Hydrochloride Injection, USP, Fresenius Kabi ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=d8d04647-8e25-4127-8ecf-360ce1991c2f)). Sections 3 and 16: 150 mg in 3 mL (50 mg/mL) |
| Amiodarone syringe size | 3 mL | A volume the label above supplies it in. Section 16: 3 mL in a single-dose vial (a 9 mL vial is also listed) |
| Esmolol syringe | 10 mg/mL | BREVIBLOC (esmolol hydrochloride) injection, Baxter ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=595cc3d5-1306-4828-aefa-5595219ffd62)). Section 3, Table 2: 100 mg in 10 mL (10 mg/mL) |
| Esmolol syringe size | 10 mL | A volume the label above supplies it in. Section 3, Table 2: a 10 mL vial (a 250 mL bag at the same strength is also listed) |
| Dantrolene | 20 mg vial + 60 mL sterile water, 20 mg a press | DANTRIUM Intravenous (dantrolene sodium for injection), Par ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=4df35098-8702-46be-ac67-30cfdf1aa570)). How supplied: 20 mg in a vial. Preparation: 60 mL of sterile water for each vial. The bundled malignant hyperthermia scenario says the same. The label prints no strength per millilitre, so none is shown. Counted by the vial, in the milligrams a vial holds |
| Lipid emulsion 20% | 500 mL bag, counted in mL | INTRALIPID 20% (lipid injectable emulsion), Fresenius Kabi ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=61e025f1-a38e-4af2-9e18-13ea12977cf5)). Section 3: 20%, 100 g in 500 mL, in a 500 mL container. The bundled local anesthetic toxicity scenario stages the same: "20% lipid emulsion 500 mL bags" |
| Sugammadex syringe | 100 mg/mL | BRIDION (sugammadex) injection, Merck ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=5171d883-fe8f-482c-97ab-40b00975b64a)). Section 3: 200 mg in 2 mL (100 mg/mL) |
| Sugammadex syringe size | 2 mL | A volume the label above supplies it in. Section 16: a 2 mL single-dose vial (a 5 mL vial is also listed) |
| Naloxone 0.4 mg/mL syringe | 400 mcg/mL | Naloxone Hydrochloride Injection, USP, Hospira ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=8535cc84-ad4a-4d67-8480-fb5a2e3406f8)). How supplied: 0.4 mg in 1 mL (0.4 mg/mL). The amount is counted in micrograms, so the tile reads the same strength in that unit and the name carries the label's own 0.4 mg/mL |
| Naloxone 0.4 mg/mL syringe size | 1 mL | A volume the label above supplies it in. How supplied: a 1 mL single-dose vial (a 10 mL vial is also listed) |
| Insulin with dextrose syringe | 100 units/mL | HUMULIN R (insulin human) injection, Lilly ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=b519bd83-038c-4ec5-a231-a51ec5cc291f)). Section 3: 100 units/mL, the insulin as supplied. One item for the pair the bundled malignant hyperthermia scenario gives together ("regular insulin 10 units with 50 mL of 50% dextrose"), counted in units of insulin |
| Insulin with dextrose syringe size | none | The label supplies insulin in vials, and no source says what an amount is drawn up in |
| Insulin with dextrose: the dextrose | 50%, 25 g in 50 mL | Dextrose Injection, USP 50%, section 3 (Hospira, [DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=4ed365da-4e62-4329-c1b9-c197ab4fb6e1)). It is in the item's note and not on its tile, which reads one strength |
| Magnesium sulfate | 2 g/50 mL (40 mg/mL), 2 g a press | Magnesium Sulfate in Water for Injection, Hospira ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=22ca78b4-f5a3-4144-cf89-5f633acf1e6d)). Bag label: 2 g/50 mL (40 mg/mL). The bundled bronchospasm scenario stages a bag. Counted by the bag, in the grams a bag holds |
| Albuterol inhaler | 90 mcg/puff | VENTOLIN HFA (albuterol sulfate) inhalation aerosol, GlaxoSmithKline ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=d92c5d6b-ff10-4087-36a2-1cfc464cb967)). Section 3: each puff delivers 90 mcg of albuterol base (108 mcg of albuterol sulfate). The bundled bronchospasm scenario stages an inhaler |
| Hydrocortisone | 100 mg in 2 mL when mixed, 100 mg a press | SOLU-CORTEF (hydrocortisone sodium succinate for injection, USP), Pharmacia & Upjohn ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=65eefd58-b166-4d71-ade6-45c8fdf86922)). Description and How supplied: the 100 mg ACT-O-VIAL holds 100 mg in each 2 mL when mixed. The label prints no strength per millilitre, so none is shown. Counted by the vial, in the milligrams a vial holds |
| Ketamine syringe | 10 mg/mL | Ketamine Hydrochloride Injection, USP, Baxter ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=549d6ed3-3c9b-4ea2-8aaf-f61d43e04602)). Section 3: 100 mg in 10 mL (10 mg/mL) |
| Ketamine syringe size | 10 mL | A volume the label above supplies it in. Section 16: a 10 mL single-dose prefilled syringe |
| Ipratropium inhaler | 17 mcg/puff | ATROVENT HFA (ipratropium bromide HFA) inhalation aerosol, Boehringer Ingelheim ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=170e98ef-5560-4068-be7d-e649068eb884)). Section 3: each puff delivers 17 mcg of ipratropium bromide. The bundled bronchospasm scenario stages an inhaler |
| Diphenhydramine syringe | 50 mg/mL | Diphenhydramine Hydrochloride Injection, USP, Fresenius Kabi ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=6d1aa0e2-036d-4382-a458-fc0300dba7cb)). How supplied: 50 mg/mL |
| Diphenhydramine syringe size | 1 mL | A volume the label above supplies it in. How supplied: a 1 mL prefilled syringe |
| Tranexamic acid syringe | 100 mg/mL | CYKLOKAPRON (tranexamic acid) injection, Pfizer ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=6e89a7d9-4da4-42aa-b7f8-c602c24eefe5)). Section 3: 1,000 mg in 10 mL (100 mg/mL). The bundled hemorrhage scenario stages the same vial |
| Tranexamic acid syringe size | 10 mL | A volume the label above supplies it in. Section 16: a 10 mL single-dose vial |
| Oxytocin infusion | none shown, counted in mL | The bundled hemorrhage scenario stages an "oxytocin infusion" and gives it no strength. Neither label supplies a bag ready mixed. For bleeding after delivery one adds 10 to 40 units to 1,000 mL (Oxytocin Injection, USP, Fresenius Kabi, Dosage and administration, [DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=c7fd585a-99b7-4309-b003-a6cbef05372c)). The other adds 10 to 40 units to the bottle already running, by how much is left in it, and at most 40 units to 1,000 mL (PITOCIN, Par, Dosage and administration, [DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=969d5b35-0add-4c23-9605-6a5b6ab65c95)). So no one strength is theirs and the tile reads "bag" |
| Methylergonovine syringe | 0.2 mg/mL | Methylergonovine Maleate Injection, USP, American Regent ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=a9a3079e-b62b-4858-920e-d8f5cb38481e)). How supplied: 0.2 mg/mL. The bundled hemorrhage scenario stages the same vial |
| Methylergonovine syringe size | 1 mL | A volume the label above supplies it in. How supplied: a 1 mL single-dose vial |
| Carboprost syringe | 250 mcg/mL | HEMABATE (carboprost tromethamine) injection, Pharmacia & Upjohn ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=3d282998-ff0c-480a-bd80-155606ef0a65)). How supplied: 250 mcg of carboprost in each mL. The bundled hemorrhage scenario stages the same amount |
| Carboprost syringe size | 1 mL | A volume the label above supplies it in. How supplied: a 1 mL ampoule |
| Ondansetron syringe | 2 mg/mL | Ondansetron Injection, USP, Fresenius Kabi ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=d89017aa-b8c3-4fd2-8e68-44e2cfd6f290)). Sections 3 and 16: 4 mg in 2 mL (2 mg/mL) |
| Ondansetron syringe size | 2 mL | A volume the label above supplies it in. Section 3: a 2 mL prefilled syringe |
| Neostigmine syringe | 1 mg/mL | BLOXIVERZ (neostigmine methylsulfate) injection, Exela ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=d2f55643-2b0d-4ef9-a9d8-b7138b314372)). Section 3: 5 mg in 5 mL (1 mg/mL) |
| Neostigmine syringe size | 5 mL | A volume the label above supplies it in. Section 16: a 5 mL single-dose prefilled syringe (a 10 mL multiple-dose vial at the same strength is also listed) |
| Flumazenil syringe | 0.1 mg/mL | Flumazenil Injection, USP, Hikma ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=436f5616-9626-4b6a-9deb-2986444179d0)). How supplied: 0.1 mg/mL |
| Flumazenil syringe size | 10 mL | A volume the label above supplies it in. How supplied: a 10 mL multiple-dose vial (a 5 mL vial is also listed) |
| Adenosine syringe | 3 mg/mL | Adenosine Injection, USP, Fresenius Kabi ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=6785cf30-360f-409b-a4b2-fc910728f01f)). How supplied: 3 mg in each mL |
| Adenosine syringe size | 4 mL | A volume the label above supplies it in. How supplied: 12 mg in 4 mL, the larger of the two prefilled syringes (6 mg in 2 mL is also listed) |
| Aspirin | 325 mg tablet, 325 mg a press | Aspirin 325 mg tablet, Allegiant Health ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=88b54062-8b3d-4024-a957-62b3255184b9)). Title and Active ingredient: aspirin 325 mg, a tablet taken by mouth. The bundled myocardial ischemia scenario stages the same strength: "aspirin 325 mg" |
| Misoprostol | 200 mcg tablet, 200 mcg a press | CYTOTEC (misoprostol) tablets, Pfizer ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=4ab12da7-5731-4e06-bf1c-bc3f2e711f12)). Description and How supplied: tablets of 100 mcg and of 200 mcg, taken by mouth. The tray counts the larger. The bundled hemorrhage scenario stages tablets: "misoprostol tablets" |
| 0.9% sodium chloride | 1,000 mL bag, counted in mL | Sodium Chloride Injection, USP in VIAFLEX plastic container, Baxter ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=f55bd888-5e01-474d-871b-24654c070178)). How supplied: 0.9%, in containers up to 1,000 mL. The tile reads the size of the bag: the name carries the 0.9% |
| Red blood cells | none shown, 1 unit a press | The bundled hemorrhage scenario counts blood in units: "cooler with labeled RBC/FFP/platelet units". It gives a unit no volume and no strength, and no label is cited, so none is shown |
| Plasma | none shown, 1 unit a press | As for red blood cells, from the same words of the same scenario, which write plasma as FFP |
| Platelets | none shown, 1 unit a press | As for red blood cells, from the same words of the same scenario |
| Epinephrine infusion dial | 0 to 10 mcg/min | The bundled anaphylaxis and bradycardia scenarios: "epinephrine infusion (2-10 mcg/min)". The label doses the infusion by weight, which is another unit (Epinephrine Injection USP, 1 mg/10 mL, International Medication Systems, section 2, [DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=f2b5f15b-8541-466a-a27a-ee57bc4aac67)) |
| Nitroglycerin infusion dial | 0 to 640 mcg/min | Nitroglycerin Injection, USP, American Regent ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=8c52cdf6-87be-4719-b105-f08be096d462)). Dosage and administration, Table 1: the highest rate in its column of doses. The table is a chart of dilutions and flow rates, and the label gives no maximum |
| Esmolol infusion dial | 0 to 300 mcg/kg/min | BREVIBLOC (esmolol hydrochloride) injection, Baxter ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=595cc3d5-1306-4828-aefa-5595219ffd62)). Section 2.2: 250 to 300 mcg/kg/min may be needed for hypertension, and more than 300 has not been studied. The bundled myocardial ischemia scenario states the same top: "50-300 mcg/kg/min" |
| Lipid emulsion infusion dial | 0 to 0.25 mL/kg/min | The bundled local anesthetic toxicity scenario: "0.25 mL/kg/min", the one rate it prints. The label is for nutrition and gives no rate for this use (INTRALIPID 20%, Fresenius Kabi, section 1, [DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=61e025f1-a38e-4af2-9e18-13ea12977cf5)) |
| Propofol infusion dial | 0 to 200 mcg/kg/min | DIPRIVAN (propofol) injectable emulsion, Fresenius Kabi ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=e3105799-a4b6-f3f4-e6e2-b2b29bbdb538)). Section 2.7: 100 to 200 mcg/kg/min to keep an adult anesthetized. The label states a higher range for children, which the tray does not use: every bundled patient is an adult |

Propofol, fentanyl, rocuronium, phenylephrine, ephedrine and lactated
Ringer's are on the tray as the bundled case has them, every number
unchanged: their sources are in the table under "Rules for induction
hypotension", above. Three of them carry amounts one tap away
(phenylephrine 100 mcg, ephedrine 5 and 10 mg, lactated Ringer's
250 and 500 mL), which are that scenario's own figures. A case that
has those items and none of the tray's shelves, as the bundled case
does, offers them. On the tray's shelves they are not offered: the
shelves are written `manualOnly`, and every amount there is set by hand.

**Routes.** An item has at most one route, and the session's log writes
it. All but nine are given into a vein, which is a route each cited label
gives for its drug. The epinephrine dilution has no label: its route is
that of
the bundled anaphylaxis scenario: "epinephrine 50-100 mcg IV".
Methylergonovine and carboprost are given into a muscle, a route their
labels give and the one written in
the bundled hemorrhage scenario: "methylergonovine 0.2 mg IM", and in
the same scenario: "carboprost 250 mcg IM".
Albuterol and ipratropium are inhaled, as their labels have them.
Aspirin and misoprostol are tablets taken by mouth, as their labels have
them. The case format has no oral route, so each is written `other` and
the log writes no route for it. For misoprostol
the bundled hemorrhage scenario leaves the route open: "misoprostol 600-1000 mcg by route".
Red blood cells, plasma and platelets have no route written, and the log
writes none. How blood is run is said in
the same scenario: "transfuse RBCs, plasma, and platelets in a balanced ratio through a warmer and rapid infuser",
which names no route beside the blood. A tile on a learner station does
not show a route.

**What is the tray's own, and not a dose.** The amount one press of a
stepper changes is a share of the item's own container: one millilitre of
a syringe, or half, a quarter, a tenth or a twentieth of one where the
syringe is small or an amount its source states could not otherwise be
set; one unit of insulin; one puff of an inhaler; one tablet, one vial,
one bag or one unit of what is counted one at a time; one 50 mL container
of the bicarbonate; 10 mL of the lipid bag; 250 mL of a litre of fluid. A dial's lowest setting is 0, which is
off, and its step is the dial's own. Each item's note in the library says
which.

**Where a dial stops.** At the highest infusion rate its label, or a
bundled scenario's text, itself states for an adult: every bundled
patient is one, and the propofol label states a higher rate for children
that the dial does not reach. Where a label states no maximum the dial
stops at the top of the range the label does state, and the item's note
says so. Where a dial stops is how far the control turns. It is not a
recommended dose.

**Label colours.** A syringe's label takes the colour of its drug's class
in the Association of Anaesthetists' *Syringe labelling in anaesthesia
and critical care areas: review 2022*
([PDF](https://anaesthetists.org/Portals/0/PDFs/Guidelines%20PDFs/Syringe%20labelling%202022%20v1.1.pdf?ver=2022-10-26-140938-370)),
a UK guideline whose table (its pages 3 to 5) sets the classes out under
their UK names: benzodiazepines orange, induction drugs yellow, muscle
relaxants warm red, opioids blue, vasopressors violet, anticholinergic
drugs green, local anaesthetics grey, anti-emetics salmon. A drug that
reverses or opposes one of those classes (sugammadex, neostigmine,
naloxone, flumazenil) takes that class's colour with diagonal white
stripes, and epinephrine and succinylcholine have their names on a black
bar, as that table draws them. Vasopressin and ondansetron are coloured
by their class, though the table prints neither as an example. **The
class is the table's; the colour on the screen is the app's own.** The
review says the colours of its example labels are not to be used for
colour matching (page 5), so the nine screen colours are chosen here, to
be told apart on a light screen and on a dark one, and are not a
rendering of the review's inks. Everything outside those classes is drawn
white, esmolol included, because the table names no beta-blocker. White
for those is this tray's choice and not the review's, whose row for other
drugs shows no example label. Two details of the
review's drawings are not drawn: a name it prints in white on its colour
(midazolam), and the black line it puts under the name of a drug that
reverses a muscle relaxant. The table itself is not reproduced here, and
nothing here says a US label follows it: no US colour table was opened.
A drug's `class` in the library, which is what a rule's `giveClass`
matches, is the same class in the library's own lower-case words;
`crystalloid`, `blood-product`, the two tablets' classes and the classes
of the drugs drawn white are the library's own. Each class, with what on
the tray has it:

| Class | On the tray | Its label |
|---|---|---|
| `benzodiazepine` | Midazolam | orange |
| `opioid` | Fentanyl | blue |
| `induction` | Propofol, Ketamine | yellow |
| `local-anesthetic` | Lidocaine 2% | grey |
| `relaxant` | Rocuronium, Succinylcholine | warm red; succinylcholine's name is on a black bar |
| `vasopressor` | Phenylephrine, Ephedrine, Epinephrine 10 mcg/mL, Epinephrine 100 mcg/mL, Vasopressin | violet; each epinephrine syringe's name is on a black bar |
| `anticholinergic` | Atropine, Glycopyrrolate | green |
| `calcium` | Calcium chloride 10% | white |
| `buffer` | Sodium bicarbonate 8.4% | none: it is counted in millilitres and drawn as a bag |
| `antiarrhythmic` | Amiodarone, Adenosine | white |
| `beta-blocker` | Esmolol | white |
| `dantrolene` | Dantrolene | none: counted by the vial |
| `lipid` | Lipid emulsion 20% | none: a bag |
| `relaxant-reversal` | Sugammadex, Neostigmine | warm red, striped |
| `opioid-antagonist` | Naloxone 0.4 mg/mL | blue, striped |
| `insulin` | Insulin with dextrose | white |
| `magnesium` | Magnesium sulfate | none: counted by the bag |
| `beta-agonist` | Albuterol inhaler | white |
| `corticosteroid` | Hydrocortisone | none: counted by the vial |
| `inhaled-anticholinergic` | Ipratropium inhaler | white |
| `antihistamine` | Diphenhydramine | white |
| `antifibrinolytic` | Tranexamic acid | white |
| `oxytocic` | Oxytocin infusion | none: a bag |
| `ergot-alkaloid` | Methylergonovine | white |
| `prostaglandin` | Carboprost | white |
| `antiemetic` | Ondansetron | salmon |
| `benzodiazepine-antagonist` | Flumazenil | orange, striped |
| `antiplatelet` | Aspirin | none: a tablet, counted one at a time |
| `misoprostol` | Misoprostol | none: a tablet, counted one at a time |
| `crystalloid` | Lactated Ringer's, 0.9% sodium chloride | none: a bag |
| `blood-product` | Red blood cells, Plasma, Platelets | none: counted in units |

An infusion is a control and has no class: a rule names it by its id.
The review is about labels for syringes, and an inhaler is not one: the
two inhalers are drawn white, and ipratropium's class is its own
(`inhaled-anticholinergic`), which a rule that looks for an
`anticholinergic` does not match. Misoprostol's class is its own too
(`misoprostol`), so a rule that looks for carboprost's `prostaglandin`
is not met by a tablet of misoprostol. A tablet and a unit of blood have
no label to colour: each is an outlined tile with no colour band.

**Left off, and why.**

- **A volume or a strength for a unit of blood.** No source of a kind
  the tray takes gives one, so each of the three tiles reads 1 unit and
  an amount is a count of units.
- **A route for blood.** The scenario says how blood is run and names no
  route beside it, so none is written and the log writes none.
- **An oral route.** The format has none; the two tablets are `other`,
  and the log writes no route for them.
- **The 100 mcg tablet of misoprostol.** The label lists two tablets and
  the tray has one, the larger.
- **A strength for the oxytocin bag.** Each label gives a range of units
  to add and no one strength, and the scenario gives none, so the tile
  reads "bag". Its stepper moves by 250 mL, a quarter of the 1,000 mL
  both labels count their units against. With no rate in a label or a
  scenario, it has no dial either.
- **A size for four syringes:** epinephrine 10 mcg/mL, vasopressin,
  atropine, and insulin with dextrose. No source says what volume each is
  drawn up in, so a learner station draws each twenty steps long, which
  is a drawing and not a figure about the drug. An inhaler has no size.
- **The bag or vial behind each infusion.** A control has a name, a unit
  and a range, and no strength.
- **A marker colour** on the nitroglycerin, esmolol and lipid dials.
  Nitroglycerin's class is striped, which a marker cannot be, and the
  other two have no class colour.
- **A second route.** An item has at most one. Many of the labels give another,
  among them a muscle for succinylcholine, midazolam, ketamine, fentanyl,
  glycopyrrolate, naloxone, hydrocortisone, diphenhydramine, ondansetron
  and oxytocin, a vein for methylergonovine, and under the skin for
  naloxone and insulin. None of those is offered.
- **A bag size on the lactated Ringer's tile.** That item is the bundled
  case's and is unchanged, so its tile reads "bag" where the saline's
  reads "1,000 mL bag".
- **A dose one tap away,** on every item this tray added.

**Choices, where a source could be read more than one way.**

- The epinephrine 100 mcg/mL and amiodarone syringes are shown as
  syringes to give from because the bundled scenarios give them so. Their
  labels say the solution is to be diluted (epinephrine, section 11;
  amiodarone, the vial's label). Giving vasopressin and insulin as one
  dose is likewise the scenarios': the vasopressin label doses it as an
  infusion, and the insulin label gives it into a vein only as one.
- Naloxone is counted in micrograms, so its tile reads 400 mcg/mL where
  its label writes 0.4 mg/mL: the same strength in another unit. Its name
  carries the label's own figure.
- The norepinephrine dial stops at 12 mcg/min, the top of the label's
  starting range: a learner cannot set more. The nitroglycerin dial stops
  at 640 mcg/min, the last row of a chart and not a stated limit. The
  propofol dial stops at the label's 200 mcg/kg/min for adults and not at
  the 300 it states for children. The epinephrine dial stops at the
  scenarios' 10 mcg/min, though the guidelines the anaphylaxis scenario
  follows go higher (that scenario's sources, above). The lipid dial has
  one setting, 0.25 mL/kg/min, because the scenario says to double it and
  prints no doubled figure.
- Dantrolene, hydrocortisone and magnesium sulfate are counted one at a
  time, in the unit their labels count them in: one press is one 20 mg
  vial, one 100 mg vial or the 2 g bag, and the log reads in milligrams
  or grams. No strength per millilitre is shown for the two powders:
  their labels print none. Sodium bicarbonate is still counted in
  millilitres, 50 mL a press, which its label writes as 50 mEq: the
  format has no mEq.
- Where a label lists more than one vial or bag, the tray counts one.
  Hydrocortisone is the 100 mg ACT-O-VIAL: its label also lists
  ACT-O-VIALs of 250 mg, 500 mg and 1,000 mg, and a plain 100 mg vial
  with no diluent. Magnesium sulfate is the 2 g bag: its label also
  lists bags of 4 g/100 mL, 20 g/500 mL and 40 g/1000 mL.
- Aspirin, misoprostol, red blood cells, plasma and platelets are
  counted one at a time too: one press of the stepper is one tablet or
  one unit. A tablet's amount is shown and logged as a mass (325 mg, then
  650 mg), not as a number of tablets, and a rule totals it in the same
  unit. Aspirin is the 325 mg tablet because that is the strength the
  scenario stages. One unit of blood is logged as "1 unit".
- Blood has no route written. That is the narrow reading of
  the bundled hemorrhage scenario: "Establish a second large-bore IV with a rapid infuser and fluid warmer",
  and blood is then run through that infuser. The scenario writes no
  route beside the blood itself, so the tray writes none. Read the other
  way, the three would be given into a vein, and their log lines would
  end in IV.
- Insulin with dextrose is one item, counted in units of insulin. Its
  tile reads the insulin's 100 units/mL, which is the vial's strength and
  not the mixture's.
- Where a label supplies more than one size at a strength, one is drawn:
  glycopyrrolate as 2 mL, adenosine as 4 mL, flumazenil as 10 mL,
  sugammadex as 2 mL, succinylcholine as 10 mL, amiodarone as 3 mL,
  naloxone as 1 mL, neostigmine as 5 mL, esmolol as 10 mL.
- Albuterol is counted as the base, 90 mcg a puff, which its label also
  writes as 108 mcg of albuterol sulfate.
- Norepinephrine is on the Emergency shelf as an infusion only, so it is
  a dial there, third, between the epinephrine syringes and vasopressin.

A test (`src/lib/rules/cases/tray.test.ts`) holds what each tile reads,
each syringe's size, each stepper's step, each dial's range, each item's
route and each drug's class to figures written in the test, and holds
this page's two tables and its links to the library.

## Sources for a learner station's controls

A learner station draws a gas flow as a flowmeter tube, any other control
as a dial laid flat, and a drug's amount as a syringe. What each is drawn
from:

| What is drawn | Where it comes from |
|---|---|
| A flowmeter's scale: the low flows spread out, numbered at 0.5, 1, 2, 5, 10 and 15 L/min | The monitor's own fresh gas tubes, one definition for both (`src/lib/flowScale.ts`), so a flow set on a station sits at the same height on the monitor. The marks are a choice, as there |
| A flowmeter's float is a bobbin, read at its top edge | Gurudatt CL. The basic anaesthesia machine. *Indian J Anaesth* 2013;57:438–45 ([PMC3821260](https://pmc.ncbi.nlm.nih.gov/articles/PMC3821260)): "Flow is read from the top of the bobbin." Carter JB. Flowmeters. In: Raj TD, ed. *Data Interpretation in Anesthesia*. Springer; 2017 ([abstract](https://link.springer.com/chapter/10.1007/978-3-319-55862-2_80)): read at the top of a bobbin and the middle of a ball |
| The marks on a dial and on a syringe's barrel | **No device's graduations.** A mark at each stop the control's own range and step give; a barrel in mL at each step of its drug. A vaporizer's dial and a syringe are graded more finely than a case steps, and a mark a control cannot stop on would mislead |
| The length of a syringe's barrel | The size the case gives the syringe (the table above for the bundled case). A case that gives none is drawn twenty steps long, or to the largest amount it offers: a drawing, not a figure about the drug |
| A time in seconds read in minutes ("2:30") | Arithmetic |

None of this changes what a station sends: a setting or an amount, as
before, from the case's own ranges.

## Clinical sources for the monitor display

The monitor's drawing and sound constants are held to published values. The
tests in `src/components/monitor/` assert the ranges below, so a change that
leaves a range fails the build. Where no source was found, that is said.

**ECG**

| What the monitor does | Source |
| --- | --- |
| 1 mm = 0.1 mV; the R wave is drawn 10 mm tall | Hegde & Ahmed, *Electrocardiogram*, StatPearls ([NBK549803](https://www.ncbi.nlm.nih.gov/books/NBK549803/)); Thygesen et al., Fourth Universal Definition of MI, *Eur Heart J* 2019;40:237–69 |
| PR about 150 ms (normal 120–200); QRS about 95 ms (normal 60–100) | StatPearls NBK549803 |
| "Wide" QRS about 150 ms (wide is ≥120 ms) | Surawicz et al., AHA/ACCF/HRS recommendations Part III, 2009, as tabulated in Blondeel et al., *Rev Cardiovasc Med* 2025 (PMC11759958) |
| QT follows √RR (Bazett); normal QTc about 380 ms; "prolonged" about 515 ms (>500 ms is highly abnormal; 99th percentile 470 ms men, 480 ms women) | Drew et al., AHA/ACCF statement on torsade de pointes, *Circulation* 2010 ([PMC3056123](https://pmc.ncbi.nlm.nih.gov/articles/PMC3056123/)) |
| ST level is a level (horizontal) offset from the J point; ischemic depression is ≥0.5 mm at the J point, ≥1 mm 60–80 ms after it for monitoring | Fourth Universal Definition of MI; London et al., *Anesthesiology* 1988;69:232–41 (PMID 3407971); Vaidya, *Indian Heart J* 2017 (PMC5560878) |
| Peaked T: tall, narrow, symmetrical, 6.6 mm (normal limb-lead T is under 5 mm; the normal T here is 3 mm) | McMahon & Ahmed, *ECG T Wave*, StatPearls ([NBK538264](https://www.ncbi.nlm.nih.gov/books/NBK538264/)); Simon & Rout, *Hyperkalemia*, StatPearls ([NBK470284](https://www.ncbi.nlm.nih.gov/books/NBK470284/)) |
| Flat T 0.6 mm; inverted T −2.4 mm | **No source.** The AHA/ACCF/HRS Part IV amplitude definitions could not be obtained; these two are drawing choices |
| PVC: wide (>120 ms), no P wave, full compensatory pause (the interval spanning it is twice the sinus cycle); bigeminy and trigeminy | Sattar & Hashmi, *Premature Ventricular Complex*, StatPearls ([NBK547713](https://www.ncbi.nlm.nih.gov/books/NBK547713/)) |
| PVC coupling at 0.6 of the cycle; PVC pulse about 0.4 of normal; the beat after the pause about 10% stronger | Voss et al., *J Physiol* 2002;538:271 ([PMC2290033](https://pmc.ncbi.nlm.nih.gov/articles/PMC2290033)): coupling 0.52 s and pause 1.13 s, ectopic systolic about −20%, post-ectopic pulse amplitude +9.8% |
| PAC: early P of different shape, normal QRS, incomplete pause | Heaton & Yandrapalli, *Premature Atrial Contractions*, StatPearls ([NBK559204](https://www.ncbi.nlm.nih.gov/books/NBK559204/)) |
| AF: irregular R-R, no P waves, fibrillatory waves at 365–487/min (published 350–500/min); pulse size follows the preceding interval | January et al., 2014 AHA/ACC/HRS AF guideline ([PMC4676081](https://pmc.ncbi.nlm.nih.gov/articles/PMC4676081/)); Kwon & Kim, *Korean J Anesthesiol* 2017 (PMC5370296); Greenfield et al., *J Clin Invest* 1968;47:2411; Muntinga et al., *Heart* 1999;82:575. The 0.6–1.4 range of AF intervals is a drawing choice |
| First-degree AV block: every P conducted, PR about 260 ms (over 200 ms) | Varghese & Makaryus, *First-Degree Heart Block*, StatPearls ([NBK448164](https://www.ncbi.nlm.nih.gov/sites/books/NBK448164/)) |
| Mobitz I, 4:3: PR lengthens by less each beat, shortest after the dropped beat; R-R shortens; pause under two P-P intervals | Hansom et al., *Curr Cardiol Rev* 2021;17:10 ([PMC8142363](https://pmc.ncbi.nlm.nih.gov/articles/PMC8142363/)); Barold, *Clin Cardiol* 2018;41:282 (PMC6489887) |
| Mobitz II, 3:2: constant PR, a single dropped beat, wide QRS | Barold & Herweg, *Front Cardiovasc Med* 2024;11:1450705 ([PMC11390567](https://pmc.ncbi.nlm.nih.gov/articles/PMC11390567/)): infranodal, bundle branch block in 70–80%, needs two conducted beats in a row. The 3:2 ratio itself is a choice |
| Complete block: regular P waves unrelated to the QRS and faster than it; junctional escape narrow at 40–60/min (selected at 45), ventricular escape wide | Knabben et al., *Third-Degree Atrioventricular Block*, StatPearls ([NBK545199](https://www.ncbi.nlm.nih.gov/sites/books/NBK545199/)) |
| Junctional rhythm: regular, narrow, no P wave; escape rate 40–60/min (selected at 50) | Hafeez et al., *Junctional Rhythm*, StatPearls ([NBK507715](https://www.ncbi.nlm.nih.gov/sites/books/NBK507715/)) |
| Atrial flutter: sawtooth waves, negative-going in lead II, no flat baseline; atrial rate kept in 250–350/min, conducted 2:1 near 150/min or 4:1 near 75 | Goodacre & Irons, *BMJ* 2002;324:594 ([PMC1122515](https://pmc.ncbi.nlm.nih.gov/articles/PMC1122515/)); Rodriguez Ziccardi et al., *Atrial Flutter*, StatPearls ([NBK540985](https://www.ncbi.nlm.nih.gov/sites/books/NBK540985/)) |
| Torsades: polymorphic VT twisting about the baseline at 220/min (published 160–240) | Drew et al., *Circulation* 2010 (PMC3056123); Cohagan & Brandis, *Torsade de Pointes*, StatPearls ([NBK459388](https://www.ncbi.nlm.nih.gov/sites/books/NBK459388/)). Drawn without a pulse; torsades with a pulse is not modelled |
| Ventricular paced: a spike, then a wide QRS that is mainly negative in lead II, with a T wave the other way | Ebrille et al., *Indian Pacing Electrophysiol J* 2016;16:19 ([PMC4936653](https://pmc.ncbi.nlm.nih.gov/articles/PMC4936653/)): left-bundle-like pattern, left superior axis; Du & Zhang, *BMC Cardiovasc Disord* 2022;22:12 (secondary repolarization changes). That the spike sits just ahead of the QRS is inferred from the definition of non-capture |
| Idioventricular: regular wide complexes, no P waves, under 40/min (selected at 35) | Gangwani & Nagalli, *Idioventricular Rhythm*, StatPearls ([NBK554520](https://www.ncbi.nlm.nih.gov/sites/books/NBK554520/)). Sources disagree on where "accelerated" begins (40, 50 or 100/min) |
| PEA is any organized rhythm without a pulse; pulseless VT is VT without one. The ECG and heart rate carry on, and only the oximeter alarms | Oliver et al., *Pulseless Electrical Activity*, StatPearls ([NBK513349](https://www.ncbi.nlm.nih.gov/sites/books/NBK513349/)); Fulton & Nordquist, *Advanced Cardiac Life Support*, StatPearls (NBK613285). A narrow QRS suggests a mechanical cause and a wide one a metabolic or ischemic cause (Littmann et al., *Med Princ Pract* 2014;23:1 — a teaching tool) |
| Optional V5 lead with its own ST level | London et al., *Anesthesiology* 1988;69:232–41 (PMID 3407971): single-lead sensitivity for intraoperative ischemia II 33%, V5 75%, V4 61%; II + V5 80%; II + V4 + V5 96%. A later study in vascular patients found V3 (87%) and V4 (79%) ahead of V5 (66%): Landesberg et al., *Anesthesiology* 2002;96:264–70 (PMID 11818754). The site of demand-ischemia ST depression does not identify the artery and is most often V4–V6: Dunn et al., *Am J Cardiol* 1981;48:837; Fox et al., *Am J Cardiol* 1984;53:1529 |
| V5's normal complex: a small septal q (under 2 mm deep, 40 ms wide and a quarter of the R wave), a dominant R, a small or absent s, an upright T | Meek & Morris, *BMJ* 2002;324:470–3 ([PMC1122394](https://pmc.ncbi.nlm.nih.gov/articles/PMC1122394/)); StatPearls NBK549803 and NBK538264. P-wave polarity in V5 specifically was not found; it is drawn upright |
| Ectopic, paced and ventricular complexes are drawn alike in II and V5 | **A simplification, not sourced.** Their polarity differs by lead in life; sources on a paced complex in V5–V6 were inconsistent |

**Pulse, pressure and breathing**

| What the monitor does | Source |
| --- | --- |
| Arterial upstroke 185 ms after the R wave (radial line: means 174–200 ms, range 140–232) | Escobar-Restrepo et al., *Front Physiol* 2018;9:1848 ([PMC6308183](https://pmc.ncbi.nlm.nih.gov/articles/PMC6308183)) |
| Pleth upstroke 270 ms after the R wave (finger: means 267–284 ms, range 230–330) | Kortekaas et al., *PLoS One* 2018;13:e0204105 ([PMC6179208](https://pmc.ncbi.nlm.nih.gov/articles/PMC6179208)) |
| Pulse wave shortens with rate by the ejection-time regression LVET = 244 − 0.926·HR + 1.08·SV ms (taken at SV 70 mL) | Charlton et al., *Am J Physiol Heart Circ Physiol* 2019 ([PMC6879924](https://pmc.ncbi.nlm.nih.gov/articles/PMC6879924)), fitted to Weissler's data |
| Sinus intervals vary ±3.5% beat to beat: successive differences of about 24 ms RMS at 72 bpm | Lan et al., *Sensors* 2022;22:9258 ([PMC9740393](https://pmc.ncbi.nlm.nih.gov/articles/PMC9740393)): RMSSD 24–31 ms under propofol; Shaffer & Ginsberg, *Front Public Health* 2017;5:258: resting norm 42 ± 15 ms |
| Heart rate counted from the 12 most recent R-R intervals, or the last 4 once three in a row exceed 1200 ms | Philips IntelliVue MP20–MP90 Instructions for Use, Rel. G.0 (M8000-9001K), Performance Specifications. One manufacturer |
| Pulses 8% smaller in expiration than at end-inspiration (a pulse pressure variation of about 8%: below the 9–13% grey zone and the 13% threshold) | Michard & Teboul, *Crit Care* 2000;4:282–9 ([PMC137257](https://pmc.ncbi.nlm.nih.gov/articles/PMC137257)); Cannesson et al., *Br J Anaesth* 2008;101:200–6; Biais et al., *Crit Care* 2014;18:587 |
| SpO₂ shows `--` with no pulse; the pulse tone's pitch falls with SpO₂ | Jubran, *Crit Care* 1999;3:R11; ASA Standards for Basic Anesthetic Monitoring (variable-pitch pulse tone audible); Philips manual above |
| NIBP shows `--/--` below 30 mmHg systolic (the lower limit of the adult oscillometric range), and whenever the cuff cycles with no pulse | Philips manual above (measurement "may be inaccurate or impossible" without a regular pulse). One manufacturer |
| Capnogram plateau up to 4% under the EtCO₂ number | Consistent with a 2.4% median variation of repeated EtCO₂ readings in stable ventilated patients: Hess & Agarwal, *J Clin Monit* 1992;8:111 |
| Breath length varies ±4% | **No source.** No breath-to-breath figure was found for ventilated patients; kept small by choice |

**Capnography**

| What the monitor does | Source |
| --- | --- |
| Normal trace: baseline at zero (inspired gas is CO₂-free), upstroke, plateau ending at the end-tidal value | Kodali & Urman, *J Emerg Trauma Shock* 2014;7:332–40 ([PMC4231274](https://pmc.ncbi.nlm.nih.gov/articles/PMC4231274/)); Anderson & Breen, *Crit Care* 2000;4:207–15 ([PMC150038](https://pmc.ncbi.nlm.nih.gov/articles/PMC150038/)); Goldin et al., *Capnography*, StatPearls ([NBK482169](https://www.ncbi.nlm.nih.gov/sites/books/NBK482169/)) |
| Esophageal intubation: a first reading of at most 7 mmHg, shrinking each breath, nothing from the seventh breath on | Chrimes et al., *Anaesthesia* 2022;77:1395–415 ([PMC9804892](https://pmc.ncbi.nlm.nih.gov/articles/PMC9804892/)): usually no trace, but CO₂ can appear after mask ventilation; a tracheal trace must hold consistent or rising amplitude for at least seven breaths and peak more than 7.5 mmHg above baseline. Anderson & Breen 2000: the first reading is usually under 10 mmHg and falls each breath. The 0.7 step per breath is a choice |
| Rebreathing: the baseline rises to the inspired CO₂ (0–30 mmHg), shown as "Fi" | StatPearls NBK482169 (baseline fails to return to zero; causes); case reports with inspired CO₂ of 4 to 30 mmHg, EtCO₂ rising too: Lee et al., *Korean J Anesthesiol* 2013;65:337 (PMC3822027); Vasudevan et al., *J Anaesthesiol Clin Pharmacol* 2013;29:108 (PMC3590513). The sim does not raise EtCO₂ by itself |
| Inspired CO₂ alarm above 4 mmHg | Philips IntelliVue MX750/MX850 Instructions for Use and IntelliVue Configuration Guide Rel. G.0: "imCO2 High" factory default 4 mmHg. Whether that alarm is switched on by default was not clear from the manual. One manufacturer |
| Cardiogenic oscillations: ripples at the heart rate | Suarez-Sipmann et al., *J Clin Monit Comput* 2013;27:47 (PMID 22911273); *Indian J Anaesth* 2023;67:760 (PMC10488579). That they sit on the tail of a long expiration is from a vendor guide only (GE, *CO₂ Monitoring and Capnometry*) — a drawing choice |
| Leak: an early peak that sags | StatPearls NBK482169: a leak dilutes the sample, giving low values and a distorted trace. **No source describes one shape**; this one is a drawing choice, and the number is not lowered automatically |
| Bronchospasm "shark fin"; curare cleft | StatPearls NBK482169 (prolonged sloping upstroke and upsloping plateau); *Turk J Anaesthesiol Reanim* 2020;48:84 (PMC7001811) |
| Scale 0–50 mmHg, or 0–75 above 50 | Dräger Vamos operating instructions (0–50 default, 0–75); Philips IntelliVue (50 mmHg default). Switching between them automatically is a choice |

**Anesthesia machine**

| What the monitor does | Source |
| --- | --- |
| Default tidal volume 7 mL/kg predicted body weight; default PEEP 5 cmH₂O | Young et al., *Br J Anaesth* 2019;123:898–913 (PMID 31587835, abstract): initial tidal volume 6–8 mL/kg predicted body weight, PEEP 5. Hol et al., *Anesth Analg* 2020;131:1721 gives PEEP 0–5 |
| Predicted body weight: 50 (men) or 45.5 (women) + 0.91 × (height cm − 152.4) | ARDS Network, *NEJM* 2000;342:1301, as given in Sasko et al., *PLoS One* 2018;13:e0199917 ([PMC6025863](https://pmc.ncbi.nlm.nih.gov/articles/PMC6025863)) |
| Default peak 18 and plateau 16 cmH₂O; default FiO₂ 50% | LAS VEGAS investigators, *Eur J Anaesthesiol* 2017;34:492–507 ([PMC5502122](https://pmc.ncbi.nlm.nih.gov/articles/PMC5502122/)): medians in 9,864 surgical patients — peak 17.5, plateau 15.5, FiO₂ 0.52. FiO₂ guidance conflicts: WHO 2018 recommends 0.8; Hol 2020 recommends 0.21–0.4; 0.5 is common practice (Morkane et al., *Perioper Med* 2018;7:17). The default follows practice and is not advice |
| Peak with a normal plateau means resistance; both raised means reduced compliance | Mora Carpio & Mora, *Ventilator Management*, StatPearls ([NBK448186](https://www.ncbi.nlm.nih.gov/sites/books/NBK448186/)); Gertler, *Anesthesiol Clin* 2021;39:415 (PMC8360707). The sim does not model either — these are the faculty guide's hints for which reading to move; the Vent / airway screen only works compliance out from the readings (next rows) |
| Vent / airway screen: compliance is tidal volume ÷ (plateau − PEEP) | Silva & Rocco, *Ann Transl Med* 2018;6:376 ([PMC6212352](https://pmc.ncbi.nlm.nih.gov/articles/PMC6212352/)): driving pressure is plateau − PEEP, or tidal volume normalised to compliance |
| Pressure and flow traces: constant inspiratory flow, pressure rising to the peak, falling to the plateau in an end-inspiratory pause, passive expiration | Silva & Rocco 2018: with constant flow the peak-to-plateau difference, seen in an inspiratory pause, divided by the flow is the airway resistance; plateau is alveolar pressure at zero flow. The traces are drawn from the readings, not from a lung model: volume control with a pause is assumed, the straight climb and exponential breath out are a one-compartment drawing choice, and the breath is split to keep step with the capnogram (I:E near 1:1.2) — a choice |
| Expiratory flow decays with a time constant of resistance × compliance, taken from the readings as inspiratory time × (peak − plateau) ÷ (plateau − PEEP), never under 0.5 s; a wide peak-to-plateau gap leaves flow still running at the next breath | Ikeda et al., *BMC Pulm Med* 2019;19:208 (PMID 31711456, abstract): the expiratory time constant is the product of resistance and compliance; above 0.6 s marked airway obstruction. Silva & Rocco 2018: intrinsic PEEP is expiration not completed, usual in obstructive disease. The 0.5 s floor is a choice inside the unobstructed range. The sim shows no intrinsic PEEP number |
| Mean airway pressure | **No source.** The average of the drawn pressure trace over one breath |
| Pressure scale 0–40 cmH₂O, or 0–80 above 40; flow scale ±45, ±90 or ±180 L/min | **No source** — chosen to hold the trace; switching automatically is a choice |
| Alarms: airway pressure above 40 or below 8 cmH₂O; minute volume under 3 or over 12 L/min; oxygen under 20% | Dräger Fabius GS premium Instructions for Use, SW 3.n (9038906, ed. 7) factory defaults. A Mindray A7 ships with 50/10, minute volume low 1 and oxygen low 18%. The real machine waits 15–30 s below the pressure threshold; the sim alarms at once |
| MAC at 40: sevoflurane 1.8%, isoflurane 1.17%, desflurane 6.6%; adjusted by 10^(−0.00269 × (age − 40)) | Mapleson, *Br J Anaesth* 1996;76:179–85 (PMID 8777094); Nickalls & Mapleson, *Br J Anaesth* 2003;91:170–4. For teaching: awareness trials alerted below 0.7 age-adjusted MAC (Avidan et al., *NEJM* 2008;358:1097 and 2011;365:591). The sim shows MAC and raises no alarm on it |
| Disconnection: no pressure, no tidal volume, no capnogram | Russell et al., *Anaesth Intensive Care* 1993;21:617 (the low-pressure alarm caught 37% of disconnections); Peng, Paulus & Gravenstein in *Capnography*, Cambridge University Press 2011 (capnography is the best monitor of a complete disconnection). The sim does not link these: set each |
| Fresh gas: inspired oxygen follows the oxygen and air flows, exponentially, with a time constant of 10 L ÷ total flow — 95% of the change in 3 minutes at 10 L/min, 15 minutes at 2 L/min | Upadya & Saneesh, *Indian J Anaesth* 2018;62:166–72 ([PMC5881317](https://pmc.ncbi.nlm.nih.gov/articles/PMC5881317/)): fresh gas is added to a reserve volume of "approximately 9–10 litres" (tubing, bag, ventilator, absorber and the patient's FRC); the change is exponential; the time constant is that volume divided by the fresh gas flow, and three of them give a 95% change; 10 L/min brings the circuit to the wanted concentration by 3 minutes. The sim uses 10 L and leaves out oxygen uptake (200–250 mL/min in the same paper), so at low flow its inspired oxygen settles at the fresh gas value instead of a little under it |
| Fresh gas mixture: oxygen % = (100 × O₂ flow + 21 × air flow) ÷ total flow | Arithmetic, with air taken as 21% oxygen |
| Starting fresh gas flow 2 L/min in total, split to give the starting FiO₂ | Upadya & Saneesh 2018: low-flow anaesthesia is a fresh gas flow of 2 L/min or less, which modern machines manage. The exact figure is a choice |
| Flowmeters 0–15 L/min each | **No source** — a choice |
| A stated FiO₂ is held whatever the flowmeters deliver | The sim's way of drawing a supply fault (next row): the flowmeter reads oxygen, the analyzer does not |
| Oxygen supply failure: inspired oxygen falls, the low-oxygen alarm sounds, saturation follows | Mudumbai et al., *Anesth Analg* 2010;110:1292; Bohringer et al., AHRQ PSNet WebM&M 2024 |

**Twitch monitor (train-of-four)**

| What the monitor does | Source |
| --- | --- |
| Depth of block named on the controller: complete (post-tetanic count 0), deep (post-tetanic count ≥ 1, no train-of-four response), moderate (count 1–3), shallow (ratio < 0.4), minimal (0.4 to < 0.9), acceptable recovery (≥ 0.9) | Thilen et al., 2023 ASA Practice Guidelines for Monitoring and Antagonism of Neuromuscular Blockade, *Anesthesiology* 2023;138:13–41 (PMID 36520073), depth-of-block table; the same scheme in Fuchs-Buder et al., *Acta Anaesthesiol Scand* 2023;67:994–1017 (PMID 37345870), Table 10. The ESAIC guideline (Fuchs-Buder et al., *Eur J Anaesthesiol* 2023;40:82) writes deep as post-tetanic count > 1 |
| Recovery threshold 90% | ASA 2023, recommendation 3: confirm a train-of-four ratio ≥ 0.9 before extubation |
| Measures every 15 s | Organon TOF-Watch SX Operator Manual 33.512/A (15-second cycles); an option on the IDMED TOFscan (User Manual v1.8). Trains at least 12 s apart: Fuchs-Buder 2023, Table 3. A Blink TwitchView repeats every 20 s; a Philips IntelliVue NMT offers 12 s to 60 min (default 30 s, manual mode) |
| Four stimuli 0.5 s apart (the bars appear at that spacing) | ASA 2023: four pulses at 2 Hz; Fuchs-Buder 2023, Table 3 |
| Ratio shown only with four twitches; the count alone with fewer | Philips IntelliVue MX750/MX850 Instructions for Use (453564861711), NMT chapter: with fewer than four twitches the monitor shows the count instead. TOF-Watch SX manual: only the number of responses is displayed. GE NMT quick guide (JB16515XX): TOF% not calculated below four responses |
| Post-tetanic count shown when the count is 0, up to 15 | Blink TwitchView user guide (post-tetanic count 0–15, taken automatically when the count is 0); TOF-Watch SX counts 15 single twitches. A Philips counts to 20, a TOFscan to 10 |
| Ratio capped at 100% | A raw acceleromyograph often reads above 1.0 at baseline (1.1–1.15) and should be normalised (ASA 2023; Suzuki et al., *Br J Anaesth* 2006;96:44; Claudius et al., *Anesthesiology* 2009;110:1261). The sim shows a normalised reading, as a TOFscan does (capped at 100%) |
| Twitches disappear fourth first, then third, second, first; fade shows as a slope in the bars | ASA 2023; Lee, *Anesth Analg* 1975;54:649 (PMID 1237253); GE NMT quick guide |
| Reversal hints in the faculty guide: sugammadex 2 mg/kg at return of the second twitch, 4 mg/kg at post-tetanic count 1–2, 16 mg/kg about 3 min after rocuronium 1.2 mg/kg; neostigmine at minimal block | Bridion prescribing information (Merck, section 2.2); ASA 2023, recommendations 6–7 |

Simplifications, none sourced: the bars slope evenly from the first twitch to
the fourth (no source gives the second and third twitches as a function of the
ratio) and are drawn relative to the first twitch — the sim holds no
pre-relaxant reference, so it cannot show a depolarising block, where all four
fall together. The post-tetanic count is taken at every measurement; a real
monitor leaves at least 2 minutes between them (Fuchs-Buder 2023). The block
is a reading, not a drug model.

**Alarm limits**

| What the monitor does | Source |
| --- | --- |
| Pediatric and neonatal warning limits — HR 75–160 and 100–200; systolic pressure (cuff) 70–120 and 40–90; breathing rate 8–30 and 30–100; neonatal saturation low 85 | Philips IntelliVue MX750/MX850 Instructions for Use (453564861711), "Alarm and Measurement Default Settings", pp. 525–540: factory defaults by patient category |
| Critical heart rate 20 bpm beyond each limit (55/180 pediatric, 80/220 neonatal) | Same manual: extreme bradycardia and extreme tachycardia default to 20 bpm beyond the limits (clamped at 40/220 pediatric, 50/240 neonatal) |
| Critical neonatal saturation 80 | Same manual: desaturation limit 80, a red alarm |
| Critical systolic pressure 10 (pediatric) or 5 mmHg (neonatal) beyond each limit | Same manual: the extreme-pressure differences for invasive pressure. The monitor ships with extreme pressure alarms switched off; the sim uses the differences so blood pressure keeps a critical tier |
| EtCO₂ and temperature limits the same for every category | Same manual: EtCO₂ 25–60 and temperature 36–39 for adult, pediatric and neonatal alike |
| The category is chosen, not derived from age | Same manual: patient category is a setting of the monitor's profile |
| Selecting a number opens its alarm setup: high and low limit, alarms on/off; the critical limit is shown, not set, and moves only if a limit passes it | Same manual, "Alarm Limits": the measurement alarm-limits window has the high and low yellow limit fields, an Alarms On/Off key and view-only red limits; "if you set the yellow alarm limit outside the red alarm limit, the monitor will automatically adapt the red alarm limit" |
| A limit at the end of its range is off | Same manual: "setting the high alarm limit to 100 switches the high alarm off, or setting the low alarm limit to 0 switches it off" |
| Limits print beside the number; an alarms-off mark replaces them when that measurement's alarms are off | Same manual: the limits are shown "next to the measurement numeric", and "the alarms off symbol is shown beside the measurement numeric" |
| Silence acknowledges the alarms active now: they stop sounding and flashing, and stay listed with a tick while the cause persists | Same manual, "Acknowledging Alarms": the Acknowledge key (labelled Silence on older devices) "switches off the audible alarm indicators and alarm lamps"; "the alarm message stays on the screen with a check mark symbol beside it" |
| When the cause clears the alarm is reset, so its return sounds again | Same manual: "If the alarm condition is no longer present, all alarm indicators stop and the alarm is reset" |
| A silenced cuff-pressure alarm disappears until the next reading | Same manual: "except for NBP alarms and alarms from other intermittent measurements. When such an alarm is acknowledged the alarm message disappears" |

The adult limits are the sim's long-standing set and are not from that
manual: they are a little tighter than its adult defaults (HR 50–120, SpO₂
low 90 with desaturation at 80, systolic 90–160, breathing rate 8–30, EtCO₂
25–60, temperature 36–39), and the sim adds a critical tier for pressure,
EtCO₂, breathing rate and temperature that the monitor does not have. The
pediatric and neonatal critical breathing-rate limit (under 4) is carried
over from the adult set, not sourced. The monitor also alarms on a neonatal
saturation above 95; the sim has no high-saturation alarm. The step each
press moves a limit (5 for heart rate and pressure, 1 for saturation, EtCO₂
and breathing rate, 0.5 °C) is a choice — the monitor offers a list of
values. With a number's alarms off, the oximeter's lost-signal alarm and the
rhythm alarms still sound; the manual treats technical alarms separately
from limit alarms, and keeping the rhythm alarms is the sim's choice. What
counts as a new alarm after Silence — another number, a higher priority, a
different rhythm — is the sim's reading of "a new alarm"; the manual's
optional alarm reminder (the tone repeating after 1–3 minutes) is not
modelled.

The machine's alarms (airway pressure, minute volume, inspired oxygen) start
from the Dräger Fabius GS factory defaults listed under "Anesthesia machine"
in every patient category — that manual's defaults are not per category, so
a small child's minute volume sits under 3 L/min until the limit is lowered.
They are set and switched off through the same alarm setup. Not sourced: the
step each press moves them (1 cmH₂O, 0.5 L/min, 1%), the 0–30 L/min range
the minute-volume limits can take, and treating the limits' ranges as the
readings' own. The sim has no high inspired-oxygen alarm.

**Alarm sounds**

| What the monitor does | Source |
| --- | --- |
| Critical: ten pulses of 120 ms as 3 + 2, 3 + 2 (spacing x = 80 ms, 2x + pulse before the fourth and ninth, 0.7 s between the fifth and sixth), repeating after 3 s. Warning: three pulses of 220 ms spaced 180 ms, repeating after 9 s. Fundamental under 1000 Hz with three further harmonics; rise 15% of the pulse | IEC 60601-1-8:2006 + Amd 1:2012, Tables 3–4, as reproduced in Texas Instruments application report [SLOA273](https://www.ti.com/lit/pdf/sloa273) (2019), with the x and y values from the IEC Amendment 1 text. The standard itself is paywalled; the table is a manufacturer's reproduction |
| Critical is pitched higher than warning | A choice. The standard separates priorities by rhythm and speed, not pitch (Edworthy, Forum Acusticum 2023) |

Only burst timing and spectrum follow the standard. Sound level, the rest of
the standard, and Amendment 2's auditory icons are not addressed: this is a
teaching simulator, not an alarm system.

## Debrief structure sources

The debrief walkthrough (`src/lib/debrief/`, `src/components/debrief/DebriefDeck.tsx`)
follows a published debriefing framework. Its wording is our own and it adds
no clinical content: clinical text on the cards comes from the scenario and
the session log.

| Design choice | Source |
| --- | --- |
| Card order — setting the scene, reactions, description, analysis, application/summary — and the three analysis approaches (learner self-assessment such as plus/delta, focused facilitation, direct teaching) | Eppich W, Cheng A. Promoting Excellence and Reflective Learning in Simulation (PEARLS). *Simul Healthc* 2015;10(2):106–115. doi:10.1097/SIH.0000000000000072 |
| A scripted aid per phase, kept as optional facilitator cues | Bajaj K, Meguerdichian M, Thoma B, Huang S, Eppich W, Cheng A. The PEARLS Healthcare Debriefing Tool. *Acad Med* 2018;93(2):336. doi:10.1097/ACM.0000000000002035 |
| The gap cards ask for the learner's reasoning before any teaching | Rudolph JW, Simon R, Dufresne RL, Raemer DB. There's no such thing as "nonjudgmental" debriefing: a theory and method for debriefing with good judgment. *Simul Healthc* 2006;1(1):49–55 |
| PEARLS is chosen for its structure, not because it outperforms other frameworks — none has been shown to | Sawyer T, Eppich W, Brett-Fleegler M, Grant V, Cheng A. More than one way to debrief. *Simul Healthc* 2016;11(3):209–217; Cheng A, et al. Debriefing for technology-enhanced simulation: a systematic review and meta-analysis. *Med Educ* 2014;48(7):657–666. doi:10.1111/medu.12432 |
| No vitals graph or playback in the debrief: adding video to an oral debrief did not improve outcomes | Cheng 2014 (above); Savoldelli GL, et al. Value of debriefing during simulated crisis management: oral versus video-assisted oral feedback. *Anesthesiology* 2006;105(2):279–285 (anesthesia residents) |
| No score in the debrief | An inference, not a tested result: no simulation study was found that tests showing a score in a formative debrief. Feedback that draws attention to the self rather than the task tends to work less well (Kluger AN, DeNisi A. *Psychol Bull* 1996;119(2):254–284), and grades lowered interest compared with comments (Butler R. *Br J Educ Psychol* 1988;58(1):1–14) |

## Adding scenarios to the curriculum

Pick the crisis from the catalog above first (it fixes the domain for
`topics[0]`, the crisis slug for `topics[1]`, and the id convention),
match the tier table, follow the authoring recipe in `CLAUDE.md`, keep the
field reference (`docs/scenario.schema.md`) at hand, and cite your
clinical sources in the PR description and — ideally — in this file.
