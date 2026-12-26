/**
 * A case as data: the file format a case is written in, the compiler that
 * turns one into a pack and a layout, and what a learner station is sent
 * to draw it. No case and no library item is kept here: both are the
 * host's, passed in.
 *
 * Simulation only — not for clinical use.
 */
export { caseFileSchema, criterionSchema, libraryItemSchema, LIMITS, type CaseFile, type Criterion, type EventEntry, type LibraryItem } from './schema';
export { assembleCase, compileCase, ENGINE_CUFF_SEC, mustCompile, tooMuch, type Compiled, type CompileOptions } from './compile';
export { caseLayoutSchema, learnerView, lintLayout, STATEMENT_KINDS, type CaseLayout, type RawCase } from './layout';
export { learnerViewSchema, OPENING_LIMITS, SYRINGE_MARKINGS, TRAY_LIMITS, type LearnerView, type OpeningLine, type SyringeMarking } from './view';
export { loadCase, type LoadedCase } from './load';
export { paced, paceSchema, type Pace } from './pace';
export {
  ACTION_PARTS,
  actionRule,
  BLANK_HINT,
  criterionFrom,
  hintFields,
  hintFrom,
  hintMissing,
  moments,
  MOST_HINTS,
  MOST_ROWS,
  MOST_SAY,
  PART_LABELS,
  rowLabel,
  rowsOf,
  rowsWith,
  saysMore,
  hintPlace,
  hintPlaceAfterRemoval,
  sameHint,
  sinceStart,
  startSeconds,
  withActionRule,
  withDone,
  withHint,
  withoutActionRule,
  withoutHint,
  type ActionPart,
  type ActionRule,
  type Hint,
  type HintFields,
  type Join,
  type Rows,
} from './counts';
export {
  authoredRule,
  blankCase,
  catalog,
  choices,
  describe,
  dropped,
  explain,
  renamed,
  standing,
  triggers,
  withAction,
  withItem,
  withoutItem,
  withShelved,
  withTrigger,
  type AuthorOptions,
  type CatalogItem,
  type Choice,
  type Draft,
  type ItemKind,
  type Named,
  type Problem,
  type Standing,
} from './author';
export {
  broughtBy,
  MOST_OTHER_ANSWERS,
  newQuestionId,
  questionId,
  questions,
  speakers,
  waitedFor,
  withAnswer,
  withoutAnswer,
  withoutQuestion,
  withQuestion,
  withSpeaker,
  type Brought,
  type OtherAnswer,
  type Question,
  type Speaker,
} from './findings';
export {
  fieldsWith,
  broughtIn,
  libraryMedication,
  MEDICATION_KINDS,
  medicationFrom,
  missingOf,
  MOST_SOURCE,
  namedInRules,
  newMedicationId,
  newShelfId,
  ownMedications,
  roomForShelf,
  shelvesFor,
  unitsFor,
  unsourced,
  withMedication,
  withoutMedication,
  withSource,
  type MedicationFields,
  type MedicationKind,
  type OwnMedication,
} from './medications';
